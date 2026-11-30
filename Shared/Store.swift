import Foundation

/// Shared data layer for the app, the Safari extension and the share extension.
/// Everything lives in the App Group container. Each file has one writer and is written atomically.
enum AppGroup {
    #if os(macOS)
    static let id = "FWM92L553T.group.dev.elcodabra.safariagent" // macOS app groups use the team prefix
    #else
    static let id = "group.dev.elcodabra.safariagent"
    #endif

    static var root: URL {
        if let d = getenv("SAFARI_AGENT_GROUP_DIR").map({ String(cString: $0) }) {
            return URL(fileURLWithPath: d, isDirectory: true) // tests only
        }
        if let u = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) { return u }
        // Simulator/unsigned fallback so the code still runs without the entitlement.
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("SafariAgentGroup")
    }
    static func dir(_ name: String) -> URL {
        let u = root.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }
    static var sessions: URL { dir("sessions") }
    static func file(_ name: String) -> URL { dir("").appendingPathComponent(name) }

    /// temp file + rename, so a reader never sees a half-written file.
    static func writeAtomic(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: .atomic)
    }
    static func readJSON(_ url: URL) -> Any? {
        guard let d = try? Data(contentsOf: url) else { return nil }
        return try? JSONSerialization.jsonObject(with: d)
    }
    static func writeJSON(_ obj: Any, to url: URL) {
        guard JSONSerialization.isValidJSONObject(obj),
              let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
        try? writeAtomic(d, to: url)
    }
}

// MARK: - Sessions

/// Lenient decoding: Safari sends loosely typed JSON (numbers as strings, bools as 0/1, null). A strict
/// decoder dropped whole sessions when a single field had an unexpected type.
extension KeyedDecodingContainer {
    func looseString(_ k: Key) -> String? {
        if let s = try? decodeIfPresent(String.self, forKey: k) { return s }
        if let d = try? decodeIfPresent(Double.self, forKey: k) { return d == d.rounded() ? String(Int(d)) : String(d) }
        if let b = try? decodeIfPresent(Bool.self, forKey: k) { return b ? "true" : "false" }
        return nil
    }
    func looseDouble(_ k: Key) -> Double? {
        if let d = try? decodeIfPresent(Double.self, forKey: k) { return d }
        if let s = try? decodeIfPresent(String.self, forKey: k) { return Double(s) }
        return nil
    }
    func looseBool(_ k: Key) -> Bool? {
        if let b = try? decodeIfPresent(Bool.self, forKey: k) { return b }
        if let d = try? decodeIfPresent(Double.self, forKey: k) { return d != 0 }
        if let s = try? decodeIfPresent(String.self, forKey: k) { return ["true", "1", "yes"].contains(s.lowercased()) }
        return nil
    }
}

struct SessionStep: Codable, Hashable {
    var n: Int?
    var action: String?
    var label: String?
    var value: String?
    var outcome: String?
    var ms: Double?
    var modelMs: Double?
    var url: String?
    var reason: String?
    /// "device" | "cloud" for model-made steps (set by background.js); nil for code-only steps.
    var engine: String?
    enum CodingKeys: String, CodingKey { case n, action, label, value, outcome, ms, modelMs, url, reason, engine }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        n = c.looseDouble(.n).map { Int($0) }; action = c.looseString(.action); label = c.looseString(.label)
        value = c.looseString(.value); outcome = c.looseString(.outcome); ms = c.looseDouble(.ms)
        modelMs = c.looseDouble(.modelMs); url = c.looseString(.url); reason = c.looseString(.reason)
        engine = c.looseString(.engine)
    }
}

struct SessionField: Codable, Hashable {
    var label: String?
    var value: String?
    var required: Bool?
    enum CodingKeys: String, CodingKey { case label, value, required }
    init(label: String?, value: String?, required: Bool?) { self.label = label; self.value = value; self.required = required }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        label = c.looseString(.label); value = c.looseString(.value); required = c.looseBool(.required)
    }
}

struct SessionConfirm: Codable, Hashable {
    var site: String?
    var choice: String?
    var fields: [SessionField]?
    var changed: Bool?
}

struct SessionPlan: Codable, Hashable {
    var itemKind: String?
    var kindKeywords: [String]?
    var topicKeywords: [String]?
    var timeCondition: String?
    var time: String?

    init(itemKind: String?, kindKeywords: [String]?, topicKeywords: [String]?, timeCondition: String?, time: String?) {
        self.itemKind = itemKind; self.kindKeywords = kindKeywords; self.topicKeywords = topicKeywords
        self.timeCondition = timeCondition; self.time = time
    }

    // The model sometimes returns objects inside keyword arrays. Keep the strings, drop the rest.
    private struct AnyJSON: Decodable { init(from d: Decoder) throws {} }
    private enum K: String, CodingKey { case itemKind, kindKeywords, topicKeywords, timeCondition, time }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func str(_ k: K) -> String? { (try? c.decodeIfPresent(String.self, forKey: k)) ?? nil }
        func list(_ k: K) -> [String]? {
            guard var a = try? c.nestedUnkeyedContainer(forKey: k) else { return nil }
            var out: [String] = []
            while !a.isAtEnd {
                if let s = try? a.decode(String.self) { out.append(s) } else if (try? a.decode(AnyJSON.self)) == nil { break }
            }
            return out
        }
        itemKind = str(.itemKind); timeCondition = str(.timeCondition); time = str(.time)
        kindKeywords = list(.kindKeywords); topicKeywords = list(.topicKeywords)
    }
}

struct Session: Codable, Identifiable, Hashable {
    var id: String
    var goal: String
    var status: String
    var origin: String?
    var host: String?
    var message: String?
    var startedAt: Double
    var updatedAt: Double?
    var steps: [SessionStep]?
    var plan: SessionPlan?
    var confirm: SessionConfirm?
    var fingerprint: String?
    var reviewFields: [SessionField]?
    var test: Bool?

    // Only id/goal/status/startedAt are required. Any optional part that fails to decode is dropped,
    // so one odd value from the model never hides the whole session from the app.
    private enum K: String, CodingKey { case id, goal, status, origin, host, message, startedAt, updatedAt, steps, plan, confirm, fingerprint, reviewFields, test }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        goal = (try? c.decode(String.self, forKey: .goal)) ?? ""
        status = (try? c.decode(String.self, forKey: .status)) ?? "unknown"
        startedAt = try c.decode(Double.self, forKey: .startedAt)
        origin = try? c.decodeIfPresent(String.self, forKey: .origin)
        host = try? c.decodeIfPresent(String.self, forKey: .host)
        message = try? c.decodeIfPresent(String.self, forKey: .message)
        updatedAt = try? c.decodeIfPresent(Double.self, forKey: .updatedAt)
        steps = try? c.decodeIfPresent([SessionStep].self, forKey: .steps)
        plan = try? c.decodeIfPresent(SessionPlan.self, forKey: .plan)
        confirm = try? c.decodeIfPresent(SessionConfirm.self, forKey: .confirm)
        fingerprint = try? c.decodeIfPresent(String.self, forKey: .fingerprint)
        reviewFields = try? c.decodeIfPresent([SessionField].self, forKey: .reviewFields)
        test = try? c.decodeIfPresent(Bool.self, forKey: .test)
    }
    init(id: String, goal: String, status: String, origin: String? = nil, host: String? = nil, message: String? = nil,
         startedAt: Double, updatedAt: Double? = nil, steps: [SessionStep]? = nil, plan: SessionPlan? = nil,
         confirm: SessionConfirm? = nil, fingerprint: String? = nil, reviewFields: [SessionField]? = nil, test: Bool? = nil) {
        self.id = id; self.goal = goal; self.status = status; self.origin = origin; self.host = host; self.message = message
        self.startedAt = startedAt; self.updatedAt = updatedAt; self.steps = steps; self.plan = plan; self.confirm = confirm
        self.fingerprint = fingerprint; self.reviewFields = reviewFields; self.test = test
    }

    var started: Date { Date(timeIntervalSince1970: startedAt / 1000) }
    var durationSec: Double { max(0, ((updatedAt ?? startedAt) - startedAt) / 1000) }
    var modelCalls: Int { (steps ?? []).filter { ($0.modelMs ?? 0) > 0 }.count + (plan == nil ? 0 : 1) }
    var displayHost: String { host ?? URL(string: origin ?? "")?.host ?? "?" }
    var isSuccess: Bool { status == "submitted" || status == "done" }
    var statusIcon: String {
        switch status {
        case "submitted", "done": return "✅"
        case "needs_help", "confirm", "handoff": return "⏸"
        case "running": return "▶️"
        case "stopped": return message?.lowercased().contains("no matching") == true ? "🔍" : "⏹"
        default: return message?.lowercased().contains("no matching") == true ? "🔍" : "❌"
        }
    }
}

enum SessionStore {
    static let maxCount = 200

    static func url(_ id: String) -> URL {
        let safe = id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        return AppGroup.sessions.appendingPathComponent(safe + ".json")
    }

    /// Writes the raw task JSON from background.js (one file per session, atomic).
    static func save(raw: [String: Any]) -> Bool {
        guard let id = raw["id"] as? String, !id.isEmpty else { return false }
        var obj = raw
        obj["updatedAt"] = Date().timeIntervalSince1970 * 1000
        if obj["host"] == nil, let o = obj["origin"] as? String, let h = URL(string: o)?.host { obj["host"] = h }
        if let c = obj["confirm"] as? [String: Any], let f = c["fields"] { obj["reviewFields"] = f }
        obj["test"] = (raw["test"] is NSNull || raw["test"] == nil || raw["test"] as? Bool == false) ? false : true
        AppGroup.writeJSON(sanitize(obj), to: url(id))
        return true
    }

    /// JSONSerialization rejects some Safari-bridged values; keep only plain JSON types.
    static func sanitize(_ v: Any) -> Any {
        switch v {
        case let d as [String: Any]: return d.compactMapValues { sanitize($0) }
        case let a as [Any]: return a.map { sanitize($0) }
        case let s as String: return s
        case let n as NSNumber: return n
        case is NSNull: return NSNull()
        default: return String(describing: v)
        }
    }

    static func load(_ id: String) -> Session? {
        guard let d = try? Data(contentsOf: url(id)) else { return nil }
        return try? JSONDecoder().decode(Session.self, from: d)
    }

    static func all() -> [Session] {
        let files = (try? FileManager.default.contentsOfDirectory(at: AppGroup.sessions, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }
            .compactMap { try? JSONDecoder().decode(Session.self, from: Data(contentsOf: $0)) }
            .sorted { $0.startedAt > $1.startedAt }
    }

    static func delete(_ id: String) { try? FileManager.default.removeItem(at: url(id)) }
    static func deleteAll() { for s in all() { delete(s.id) } }

    /// Keep the last `maxCount` sessions or `days` days, whichever is smaller.
    static func prune(days: Int = Settings.load().retentionDays) {
        let cutoff = (Date().timeIntervalSince1970 - Double(days) * 86400) * 1000
        for (i, s) in all().enumerated() where i >= maxCount || s.startedAt < cutoff { delete(s.id) }
    }

    /// JSON export for "Share log". Field and step values are masked unless `reveal`.
    static func export(_ s: Session, reveal: Bool = false) -> String {
        var c = s
        if !reveal {
            c.steps = c.steps?.map { var x = $0; if let v = x.value, !v.isEmpty, x.action == "type" || x.action == "select" { x.value = mask(v) }; return x }
            c.reviewFields = c.reviewFields?.map { var f = $0; f.value = f.value.map(mask); return f }
            let cf = c.confirm?.fields?.map { var f = $0; f.value = f.value.map(mask); return f }
            c.confirm?.fields = cf
        }
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        return String(data: (try? enc.encode(c)) ?? Data(), encoding: .utf8) ?? "{}"
    }
    static func mask(_ v: String) -> String {
        guard v.count > 2 else { return String(repeating: "•", count: v.count) }
        return String(v.prefix(1)) + String(repeating: "•", count: min(8, v.count - 2)) + String(v.suffix(1))
    }
}

// MARK: - Settings

struct Settings: Codable {
    var retentionDays: Int = 30
    var voiceLanguage: String = "auto"   // auto, ru-RU, en-US
    var shareRecipes: Bool = false
    var onboarded: Bool = false
    var activeProfile: String = "Default"
    /// Hybrid inference policy: auto (device, cloud fallback), device (never cloud), cloud (always Gemini).
    var modelMode: String = "auto"
    init() {}
    // Lenient: a missing key (older or partial file) keeps its default instead of resetting every setting.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        retentionDays = (try? c.decode(Int.self, forKey: .retentionDays)) ?? 30
        voiceLanguage = (try? c.decode(String.self, forKey: .voiceLanguage)) ?? "auto"
        shareRecipes = (try? c.decode(Bool.self, forKey: .shareRecipes)) ?? false
        onboarded = (try? c.decode(Bool.self, forKey: .onboarded)) ?? false
        activeProfile = (try? c.decode(String.self, forKey: .activeProfile)) ?? "Default"
        modelMode = (try? c.decode(String.self, forKey: .modelMode)) ?? "auto"
    }

    static var url: URL { AppGroup.file("settings.json") }
    static func load() -> Settings {
        guard let d = try? Data(contentsOf: url), let s = try? JSONDecoder().decode(Settings.self, from: d) else { return Settings() }
        return s
    }
    func save() { if let d = try? JSONEncoder().encode(self) { try? AppGroup.writeAtomic(d, to: Settings.url) } }
}

// MARK: - Pending task (app / Siri / share sheet -> Safari content script)

struct PendingTask: Codable {
    var url: String
    var goal: String
    var createdAt: Double   // seconds since 1970
    var id: String = UUID().uuidString

    static let ttl: Double = 120
    static var url: URL { AppGroup.file("pending.json") }

    static func create(url: String, goal: String) {
        let p = PendingTask(url: url, goal: goal, createdAt: Date().timeIntervalSince1970)
        if let d = try? JSONEncoder().encode(p) { try? AppGroup.writeAtomic(d, to: PendingTask.url) }
    }

    /// Returns the pending task if it is fresh and its host matches, and deletes it (run once).
    static func take(host: String, now: Date = Date()) -> PendingTask? {
        guard let d = try? Data(contentsOf: url), let p = try? JSONDecoder().decode(PendingTask.self, from: d) else { return nil }
        if now.timeIntervalSince1970 - p.createdAt > ttl { try? FileManager.default.removeItem(at: url); return nil }
        guard let h = URL(string: p.url)?.host, hostMatches(h, host) else { return nil }
        try? FileManager.default.removeItem(at: url)
        return p
    }
    static func hostMatches(_ a: String, _ b: String) -> Bool {
        let n = { (s: String) in s.lowercased().replacingOccurrences(of: "www.", with: "") }
        return n(a) == n(b)
    }
}

/// The extension runs only in Safari. `UIApplication.open(https://...)` goes to the user's default browser
/// (seen: Chrome), so links that should start the agent use the `x-safari-https://` scheme (iOS 17+),
/// which always opens Safari. Non-http(s) links are returned unchanged.
enum SafariLink {
    static func url(_ s: String) -> URL? {
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return URL(string: s) }
        return URL(string: "x-safari-" + s)
    }
}
