import Foundation

/// Local pattern mining: "you usually do X on this site". No model calls, never uploaded.
struct Suggestion: Codable, Identifiable, Hashable {
    var key: String
    var host: String
    var goal: String          // goal of the most recent successful session
    var url: String           // where to start
    var count: Int
    var lastAt: Double        // ms
    var score: Double
    var id: String { key }
}

struct SuggestionFeedback: Codable {
    var notNow: Int = 0
    var hiddenUntil: Double = 0   // ms
    var never: Bool = false
    var accepted: Int = 0
}

enum Suggestions {
    static let windowDays = 60.0
    static let minSuccesses = 2
    static var feedbackURL: URL { AppGroup.file("patterns.json") }

    /// key = host + normalized intent (from the plan) + form fingerprint.
    static func key(for s: Session) -> String {
        let p = s.plan
        let kind = (p?.itemKind ?? "").lowercased().trimmingCharacters(in: .whitespaces)
        let topics = (p?.topicKeywords ?? []).map { $0.lowercased() }.sorted().prefix(3).joined(separator: ",")
        let time = (p?.timeCondition ?? "none").lowercased()
        let intent = kind.isEmpty && topics.isEmpty ? normalize(s.goal) : "\(kind)|\(topics)|\(time)"
        return "\(s.displayHost.lowercased())#\(intent)#\(s.fingerprint ?? "")"
    }

    static func normalize(_ goal: String) -> String {
        goal.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { $0.count > 3 }.prefix(6).joined(separator: " ")
    }

    static func mine(_ sessions: [Session], now: Date = Date(), feedback: [String: SuggestionFeedback] = loadFeedback()) -> [Suggestion] {
        let nowMs = now.timeIntervalSince1970 * 1000
        let cutoff = nowMs - windowDays * 86400 * 1000
        let ok = sessions.filter { $0.isSuccess && $0.test != true && $0.startedAt >= cutoff }
        let weekday = Calendar.current.component(.weekday, from: now)
        var out: [Suggestion] = []
        for (k, group) in Dictionary(grouping: ok, by: key(for:)) where group.count >= minSuccesses {
            let fb = feedback[k] ?? SuggestionFeedback()
            if fb.never || fb.hiddenUntil > nowMs { continue }
            let latest = group.max { $0.startedAt < $1.startedAt }!
            let ageDays = (nowMs - latest.startedAt) / 86400000
            let sameWeekday = group.filter { Calendar.current.component(.weekday, from: $0.started) == weekday }.count
            let score = Double(group.count) + Double(fb.accepted) * 0.5 + max(0, 3 - ageDays / 10) + (sameWeekday >= 2 ? 2 : 0)
            out.append(Suggestion(key: k, host: latest.displayHost, goal: latest.goal, url: latest.origin ?? "https://\(latest.displayHost)/",
                                  count: group.count, lastAt: latest.startedAt, score: score))
        }
        return out.sorted { $0.score > $1.score }
    }

    static func forHost(_ host: String) -> Suggestion? {
        mine(SessionStore.all()).first { PendingTask.hostMatches($0.host, host) }
    }

    static func loadFeedback() -> [String: SuggestionFeedback] {
        guard let d = try? Data(contentsOf: feedbackURL) else { return [:] }
        return (try? JSONDecoder().decode([String: SuggestionFeedback].self, from: d)) ?? [:]
    }

    /// action: run, notNow, never
    static func feedback(key: String, action: String, now: Date = Date()) {
        var all = loadFeedback()
        var f = all[key] ?? SuggestionFeedback()
        switch action {
        case "never": f.never = true
        case "notNow":
            f.notNow += 1
            if f.notNow >= 3 { f.hiddenUntil = (now.timeIntervalSince1970 + 30 * 86400) * 1000; f.notNow = 0 }
        case "run": f.accepted += 1
        default: break
        }
        all[key] = f
        if let d = try? JSONEncoder().encode(all) { try? AppGroup.writeAtomic(d, to: feedbackURL) }
    }
}

/// Parses a title and a start time out of the review text (e.g. "Generative AI workshop, 15:15").
enum EventParser {
    struct Parsed: Equatable { var title: String; var start: Date? }

    static func parse(_ text: String, now: Date = Date()) -> Parsed {
        let cal = Calendar.current
        var day = cal.startOfDay(for: now)
        let lower = text.lowercased()
        if lower.contains("tomorrow") || lower.contains("завтра") { day = cal.date(byAdding: .day, value: 1, to: day)! }
        // Explicit date: 2026-12-03, 03.12.2026, 03.12
        if let m = firstMatch(#"(\d{4})-(\d{2})-(\d{2})"#, text), let d = cal.date(from: DateComponents(year: m[0], month: m[1], day: m[2])) { day = d }
        else if let m = firstMatch(#"\b(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\b"#, text), (1...12).contains(m[1]), (1...31).contains(m[0]),
                let d = cal.date(from: DateComponents(year: m.count > 2 ? m[2] : cal.component(.year, from: now), month: m[1], day: m[0])) { day = d }
        var start: Date?
        if let m = firstMatch(#"\b([01]?\d|2[0-3]):([0-5]\d)\b"#, text) {
            start = cal.date(bySettingHour: m[0], minute: m[1], second: 0, of: day)
        }
        // Title: the text before the time, trimmed of separators.
        var title = text
        if let r = text.range(of: #"\s*[,·—-]?\s*(?:at\s+|в\s+)?([01]?\d|2[0-3]):[0-5]\d.*$"#, options: .regularExpression) { title = String(text[..<r.lowerBound]) }
        title = title.trimmingCharacters(in: CharacterSet(charactersIn: " ,.·-—:\n"))
        if title.isEmpty { title = "Registration" }
        if title.count > 80 { title = String(title.prefix(80)) }
        return Parsed(title: title, start: start)
    }

    private static func firstMatch(_ pattern: String, _ s: String) -> [Int]? {
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        var out: [Int] = []
        for i in 1..<m.numberOfRanges { if let r = Range(m.range(at: i), in: s), let v = Int(s[r]) { out.append(v) } }
        return out
    }
}
