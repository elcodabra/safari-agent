import SwiftUI
import EventKit
import FoundationModels

// Chat tab: ask about your calendar and your Hopla history.
// Runs on the on-device model only. Calendar events and history never leave the iPhone.

// MARK: - Tools

/// Events the calendar tool returned during the last answer, so the UI can show them as a card.
final class ChatToolLog: @unchecked Sendable {
    private let lock = NSLock()
    private var events: [ChatEvent] = []
    private var action: ChatAction?
    func reset() { lock.lock(); events = []; action = nil; lock.unlock() }
    func add(_ e: [ChatEvent]) { lock.lock(); events += e; lock.unlock() }
    func take() -> [ChatEvent] { lock.lock(); defer { events = []; lock.unlock() }; return events }
    func propose(_ a: ChatAction) { lock.lock(); action = a; lock.unlock() }
    func takeAction() -> ChatAction? { lock.lock(); defer { action = nil; lock.unlock() }; return action }
}

/// A web task the chat prepared. Nothing runs until the user taps Start.
struct ChatAction: Hashable, Sendable {
    let url: String
    let host: String
    let goal: String
    let fromHistory: Bool
}

/// "Sign me up again on lu.ma" / "repeat my last task": prepares a pending task; the user starts it.
struct ProposeTaskTool: Tool {
    let name = "proposeWebTask"
    let description = "Prepares a task on a website for the user to start in Safari: sign up, fill a form, book, apply, or repeat a past task. It does not run anything; the user taps Start on a card."
    let log: ChatToolLog

    @Generable
    struct Arguments {
        @Guide(description: "The website: a host like 'lu.ma' or 'ai-week.es', or 'last' for the site of the most recent task")
        var site: String
        @Guide(description: "The task in the user's words, with all constraints (topic, time, number of people)")
        var goal: String
    }

    func call(arguments: Arguments) async throws -> String {
        guard let a = Self.resolve(site: arguments.site, goal: arguments.goal, sessions: SessionStore.all()) else {
            return "Unknown website. Ask the user which website to open."
        }
        log.propose(a)
        return "Prepared a task on \(a.host): \(a.goal). Tell the user to tap Start to open it in Safari. Do not say it is done."
    }

    /// Site → URL: the last session on that host (or the very last session for "last"), else https://<host>.
    static func resolve(site raw: String, goal: String, sessions: [Session]) -> ChatAction? {
        let site = raw.lowercased().trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
            .replacingOccurrences(of: "www.", with: "")
        let g = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        if site == "last" || site.isEmpty {
            guard let s = sessions.first(where: { ($0.origin ?? "").hasPrefix("http") }), let o = s.origin else { return nil }
            return ChatAction(url: o, host: s.displayHost, goal: g.isEmpty ? s.goal : g, fromHistory: true)
        }
        let host = String(site.split(separator: "/").first ?? Substring(site))
        if let s = sessions.first(where: { $0.displayHost.lowercased().replacingOccurrences(of: "www.", with: "").contains(host) }),
           let o = s.origin, o.hasPrefix("http") {
            return ChatAction(url: o, host: s.displayHost, goal: g.isEmpty ? s.goal : g, fromHistory: true)
        }
        guard host.contains("."), !host.contains(" "), !g.isEmpty else { return nil }
        return ChatAction(url: "https://" + site, host: host, goal: g, fromHistory: false)
    }
}

struct ChatEvent: Identifiable, Hashable, Sendable {
    let id: String; let title: String; let start: Date; let end: Date; let allDay: Bool
    let calendar: String; let colorHex: String
}

/// Reads events from the calendars the user checked in Settings → Calendars.
struct CalendarEventsTool: Tool {
    let name = "getCalendarEvents"
    let description = "Returns the user's calendar events for a date range, from the calendars they enabled. Use it for any question about their schedule, free time or clashes."
    let log: ChatToolLog

    @Generable
    struct Arguments {
        @Guide(description: "First day as a word: 'today', 'tomorrow' or an English weekday like 'friday'. Use yyyy-MM-dd only for dates more than 6 days away")
        var startDay: String
        @Guide(description: "How many days to read, starting from startDay", .range(1...14))
        var days: Int
    }

    func call(arguments: Arguments) async throws -> String {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
            return "Calendar reading is off. Tell the user to allow it in Settings → Calendars."
        }
        let cal = Calendar.current
        let from = ChatDates.resolve(arguments.startDay)
        let days = max(1, min(arguments.days, 14))
        guard let to = cal.date(byAdding: .day, value: days, to: from) else { return "Bad date." }
        if CalendarPrefs.allExcluded { return "All calendars are unchecked in Settings → Calendars, so there is nothing to read." }
        let events = Self.fetch(from: from, to: to)
        log.add(events)
        return ChatDates.describe(events: events, from: from, days: days)
    }

    /// Events from the checked calendars, at most 40.
    static func fetch(from: Date, to: Date) -> [ChatEvent] {
        let store = EKEventStore()
        let excluded = CalendarPrefs.excluded
        let calendars = store.calendars(for: .event).filter { !excluded.contains($0.calendarIdentifier) }
        guard !calendars.isEmpty else { return [] }
        return store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars))
            .sorted { $0.startDate < $1.startDate }
            .prefix(40)
            .map { ChatEvent(id: $0.calendarItemIdentifier, title: $0.title ?? "Busy", start: $0.startDate, end: $0.endDate,
                             allDay: $0.isAllDay, calendar: $0.calendar.title, colorHex: hex($0.calendar.cgColor)) }
    }

    static func hex(_ c: CGColor) -> String {
        let comps = c.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil)?.components ?? [0.5, 0.5, 0.5]
        let rgb = comps.count >= 3 ? comps : [comps[0], comps[0], comps[0]]
        return String(format: "%02X%02X%02X", Int(rgb[0] * 255), Int(rgb[1] * 255), Int(rgb[2] * 255))
    }
}

/// Date handling the small model is bad at: resolving "friday" and computing free gaps.
enum ChatDates {
    static let posix = Locale(identifier: "en_US_POSIX")

    /// "today", "tomorrow", weekday names (English or Russian, next occurrence incl. today), or yyyy-MM-dd.
    static func resolve(_ raw: String, now: Date = .now) -> Date {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        let s = raw.lowercased().trimmingCharacters(in: .whitespaces)
        if s.isEmpty || s.hasPrefix("today") || s.hasPrefix("сегодня") { return today }
        if s.hasPrefix("tomorrow") || s.hasPrefix("завтра") { return cal.date(byAdding: .day, value: 1, to: today) ?? today }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = posix
        if let d = f.date(from: String(s.prefix(10))) { return cal.startOfDay(for: d) }
        // Calendar weekday: 1 = Sunday … 7 = Saturday.
        let names: [(String, Int)] = [("sun", 1), ("mon", 2), ("tue", 3), ("wed", 4), ("thu", 5), ("fri", 6), ("sat", 7),
                                      ("воскрес", 1), ("понедель", 2), ("вторник", 3), ("сред", 4), ("четверг", 5), ("пятниц", 6), ("суббот", 7)]
        if let wd = names.first(where: { s.hasPrefix($0.0) || s.contains($0.0) })?.1 {
            for i in 0..<7 {
                if let d = cal.date(byAdding: .day, value: i, to: today), cal.component(.weekday, from: d) == wd { return d }
            }
        }
        return today
    }

    /// "(Date hints: пятница = friday = Friday 2026-12-04)" for day words found in the question.
    static func hints(for q: String, now: Date = .now) -> String {
        let s = q.lowercased()
        let words: [(String, String)] = [("today", "today"), ("сегодня", "today"), ("tomorrow", "tomorrow"), ("завтра", "tomorrow"),
            ("monday", "monday"), ("понедельник", "monday"), ("tuesday", "tuesday"), ("вторник", "tuesday"),
            ("wednesday", "wednesday"), ("сред", "wednesday"), ("thursday", "thursday"), ("четверг", "thursday"),
            ("friday", "friday"), ("пятниц", "friday"), ("saturday", "saturday"), ("суббот", "saturday"),
            ("sunday", "sunday"), ("воскресень", "sunday")]
        let f = DateFormatter(); f.dateFormat = "EEEE yyyy-MM-dd"; f.locale = posix
        var seen = Set<String>()
        let found = words.compactMap { (w, key) -> String? in
            guard s.contains(w), seen.insert(key).inserted else { return nil }
            return "\(key) = \(f.string(from: resolve(key, now: now)))"
        }
        return found.isEmpty ? "" : "\n(Date hints: \(found.joined(separator: "; ")). Pass the English word, e.g. '\(found[0].prefix { $0 != " " })', as the day.)"
    }

    /// When a card shows the events, keep only the first paragraph and drop any list the model wrote anyway.
    static func brief(_ text: String, hasCard: Bool) -> String {
        guard hasCard else { return text }
        var kept: [String] = []
        for line in text.components(separatedBy: "\n") {
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.isEmpty { if kept.isEmpty { continue } else { break } }
            if t.hasPrefix("-") || t.hasPrefix("*") || t.hasPrefix("•") || (t.first?.isNumber == true && t.dropFirst().hasPrefix(".")) { break }
            kept.append(t)
        }
        let out = kept.joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " :"))
        return out.isEmpty ? text : out
    }

    /// The next 14 days as "Friday 2026-12-04" lines, for the instructions.
    static func table(now: Date = .now) -> String {
        let cal = Calendar.current
        let f = DateFormatter(); f.dateFormat = "EEEE yyyy-MM-dd"; f.locale = posix
        return (0..<14).compactMap { cal.date(byAdding: .day, value: $0, to: cal.startOfDay(for: now)) }
            .map { f.string(from: $0) }.joined(separator: ", ")
    }

    /// Per-day events plus free gaps (09:00–22:00, at least 30 min) so the model doesn't do time arithmetic.
    static func describe(events: [ChatEvent], from: Date, days: Int) -> String {
        let cal = Calendar.current
        let day = DateFormatter(); day.dateFormat = "EEEE d MMMM yyyy"; day.locale = posix
        let t = DateFormatter(); t.dateFormat = "HH:mm"; t.locale = posix
        var out: [String] = []
        for i in 0..<days {
            guard let d0 = cal.date(byAdding: .day, value: i, to: from), let d1 = cal.date(byAdding: .day, value: 1, to: d0) else { continue }
            let todays = events.filter { $0.start < d1 && $0.end > d0 }
            out.append("\(day.string(from: d0)):")
            if todays.isEmpty { out.append("  no events") }
            for e in todays {
                out.append(e.allDay ? "  all day: \(e.title) [\(e.calendar)]"
                                    : "  \(t.string(from: max(e.start, d0)))–\(t.string(from: min(e.end, d1))): \(e.title) [\(e.calendar)]")
            }
            let g = gaps(events: todays, day: d0, fromHour: 9, toHour: 22).map(fmt)
            out.append(todays.isEmpty ? "  free: the whole day" : "  free: " + (g.isEmpty ? "none" : g.joined(separator: ", ")))
        }
        return out.joined(separator: "\n")
    }

    /// Free intervals of at least 30 min between two hours of a day, ignoring all-day events.
    static func gaps(events: [ChatEvent], day: Date, fromHour: Int, toHour: Int) -> [(Date, Date)] {
        let cal = Calendar.current
        guard let open = cal.date(bySettingHour: fromHour, minute: 0, second: 0, of: day),
              let close = cal.date(bySettingHour: min(toHour, 23), minute: toHour >= 24 ? 59 : 0, second: 0, of: day) else { return [] }
        var cursor = open
        var out: [(Date, Date)] = []
        for e in events.filter({ !$0.allDay && $0.end > open && $0.start < close }).sorted(by: { $0.start < $1.start }) {
            let end = min(e.start, close)
            if end.timeIntervalSince(cursor) >= 1800 { out.append((cursor, end)) }
            cursor = max(cursor, e.end)
            if cursor >= close { break }
        }
        if close.timeIntervalSince(cursor) >= 1800 { out.append((cursor, close)) }
        return out
    }

    static func fmt(_ g: (Date, Date)) -> String {
        let t = DateFormatter(); t.dateFormat = "HH:mm"; t.locale = posix
        return "\(t.string(from: g.0))–\(t.string(from: g.1)) (\(Int(g.1.timeIntervalSince(g.0) / 60)) min)"
    }

    /// A ready-made verdict for "can I fit N minutes on <day> <part>?", so the model only has to repeat it.
    static func findSlot(events: [ChatEvent], day: Date, minutes: Int, part: String) -> String {
        let (a, b): (Int, Int) = switch part { case "morning": (8, 12); case "afternoon": (12, 18); case "evening": (18, 22); default: (8, 22) }
        let d = DateFormatter(); d.dateFormat = "EEEE d MMMM"; d.locale = posix
        let todays = events.filter { Calendar.current.isDate($0.start, inSameDayAs: day) || ($0.start < day && $0.end > day) }
        let g = gaps(events: todays, day: day, fromHour: a, toHour: b)
        let fits = g.filter { Int($0.1.timeIntervalSince($0.0) / 60) >= minutes }
        let when = "\(d.string(from: day)), \(part == "any" ? "09:00–22:00" : part) (\(a):00–\(b):00)"
        if let first = fits.first {
            return "YES. A \(minutes)-minute slot fits on \(when): " + fits.map(fmt).joined(separator: ", ") + ". Earliest start: \(fmt(first).prefix(5))."
        }
        let longest = g.max { $0.1.timeIntervalSince($0.0) < $1.1.timeIntervalSince($1.0) }
        return "NO. No free \(minutes)-minute slot on \(when)." + (longest.map { " Longest free gap there: \(fmt($0))." } ?? " It is fully booked.")
    }
}

/// "Can I fit a 2-hour thing on Friday afternoon?" Computed in code; the model just relays the verdict.
struct FreeSlotTool: Tool {
    let name = "findFreeSlot"
    let description = "Checks whether an activity of a given length fits into the user's calendar on a day. Use it for 'can I go', 'do I have time', 'when am I free for N hours'."
    let log: ChatToolLog

    @Generable
    struct Arguments {
        @Guide(description: "Day as a word: 'today', 'tomorrow' or an English weekday like 'friday'. Use yyyy-MM-dd only for dates more than 6 days away")
        var day: String
        @Guide(description: "Length of the activity in minutes", .range(15...480))
        var minutes: Int
        @Guide(description: "Part of the day", .anyOf(["any", "morning", "afternoon", "evening"]))
        var part: String
    }

    func call(arguments: Arguments) async throws -> String {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
            return "Calendar reading is off. Tell the user to allow it in Settings → Calendars."
        }
        let day = ChatDates.resolve(arguments.day)
        guard let next = Calendar.current.date(byAdding: .day, value: 1, to: day) else { return "Bad date." }
        let events = CalendarEventsTool.fetch(from: day, to: next)
        log.add(events)
        return ChatDates.findSlot(events: events, day: day, minutes: arguments.minutes, part: arguments.part)
    }
}

/// Reads the user's Hopla sessions (what they signed up for, what failed, what waits for them).
struct HistoryTool: Tool {
    let name = "getHoplaHistory"
    let description = "Returns the user's recent Hopla tasks: site, goal, status and date. Use it for questions about what they signed up for, filled or tried before."

    @Generable
    struct Arguments {
        @Guide(description: "How many days back to look", .range(1...90))
        var days: Int
        @Guide(description: "Only 'submitted' tasks, or 'all'", .anyOf(["submitted", "all"]))
        var filter: String
    }

    func call(arguments: Arguments) async throws -> String {
        let since = Date.now.addingTimeInterval(-Double(arguments.days) * 86_400)
        let f = DateFormatter(); f.dateFormat = "EEE d MMM HH:mm"; f.locale = Locale(identifier: "en_US_POSIX")
        let rows = SessionStore.all()
            .filter { $0.started >= since && (arguments.filter == "all" || $0.isSuccess) }
            .prefix(30)
            .map { s in "- \(f.string(from: s.started)) · \(s.displayHost) · \(s.status) · goal: \(s.goal)\(s.confirm?.choice.map { " · chosen: \($0)" } ?? "")" }
        return rows.isEmpty ? "No tasks in the last \(arguments.days) days." : rows.joined(separator: "\n")
    }
}

// MARK: - Model

struct ChatMessage: Identifiable, Hashable {
    enum Role { case user, agent, note }
    let id = UUID()
    let role: Role
    var text: String
    var events: [ChatEvent] = []
    var action: ChatAction?
}

@MainActor
final class ChatModel: ObservableObject {
    @Published var messages: [ChatMessage] = [
        ChatMessage(role: .agent, text: "Ask me about your calendar or what you did with Hopla. Everything stays on this iPhone.")
    ]
    @Published var busy = false
    private let log = ChatToolLog()
    private var session: LanguageModelSession?
    private var lastQuestion: String?

    var available: Bool { if case .available = SystemLanguageModel.default.availability { return true }; return false }

    private func makeSession() -> LanguageModelSession {
        let f = DateFormatter(); f.dateFormat = "EEEE yyyy-MM-dd HH:mm"; f.locale = Locale(identifier: "en_US_POSIX")
        let instructions = """
        You are Hopla, a private assistant on the user's iPhone. Now is \(f.string(from: .now)).
        Dates of the next two weeks: \(ChatDates.table()).
        Answer questions about the user's calendar with getCalendarEvents and about their past Hopla tasks with getHoplaHistory.
        For "can I fit / do I have time for N hours" questions, call findFreeSlot and repeat its YES or NO verdict.
        When the user asks you to do something on a website (sign up, register, fill, book, apply, repeat), call proposeWebTask.
        You cannot open websites or submit forms yourself; the user taps Start on the card, and later presses Submit in Safari.
        Always call a tool before answering about schedule or history; never invent events.
        For free time, use only the "free:" lines the tool returns, with their minutes. Afternoon means 12:00–18:00, evening 18:00–22:00.
        Keep event titles exactly as written; never translate them.
        Do not list the events; the app shows them as a card. Reply with one short sentence, for example:
        "Friday has 4 events; you're free 16:00–17:30." or "В пятницу 4 события, свободно 16:00–17:30."
        Reply in the language of the question.
        """
        return LanguageModelSession(tools: [CalendarEventsTool(log: log), FreeSlotTool(log: log), HistoryTool(), ProposeTaskTool(log: log)],
                                    instructions: instructions)
    }

    func send(_ text: String) async {
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !busy else { return }
        messages.append(ChatMessage(role: .user, text: q))
        lastQuestion = q
        guard available else {
            messages.append(ChatMessage(role: .note, text: "The on-device model isn’t available on this iPhone right now, so chat is off. Turn on Apple Intelligence and wait for the model to download."))
            return
        }
        busy = true; defer { busy = false }
        log.reset()
        if session == nil { session = makeSession() }
        let prompt = q + ChatDates.hints(for: q)   // the small model mixes up weekdays, esp. in Russian
        do {
            let r = try await session!.respond(to: prompt)
            appendAnswer(r.content)
        } catch LanguageModelSession.GenerationError.exceededContextWindowSize {
            session = makeSession()   // start fresh and try once more
            if let r = try? await session!.respond(to: prompt) {
                appendAnswer(r.content)
            } else {
                messages.append(ChatMessage(role: .note, text: "That was too long for the on-device model. Try a shorter question."))
            }
        } catch {
            messages.append(ChatMessage(role: .note, text: "Couldn’t answer: \(error.localizedDescription)"))
        }
    }

    private func appendAnswer(_ content: String) {
        let ev = log.take()
        var action = log.takeAction()
        // The model shortens goals and drops constraints ("после 15:00"). Unless the user asked to repeat a past task,
        // the goal is the user's own words.
        if let a = action, let q = lastQuestion, !Self.isRepeat(q) {
            action = ChatAction(url: a.url, host: a.host, goal: q, fromHistory: a.fromHistory)
        }
        let text = action.map { "Ready on \($0.host). Tap Start to open it in Safari; you’ll review everything before Submit." }
            ?? ChatDates.brief(content, hasCard: !ev.isEmpty)
        messages.append(ChatMessage(role: .agent, text: text, events: ev, action: action))
    }

    static func isRepeat(_ q: String) -> Bool {
        let s = q.lowercased()
        return ["repeat", "again", "same as", "повтор", "снова", "ещё раз", "еще раз", "как в прошлый"].contains { s.contains($0) }
    }

    func clear() {
        session = nil
        messages = [messages[0]]
    }
}

// MARK: - Views (Figma CH1 / CH2)

struct ChatView: View {
    @EnvironmentObject var model: AppModel
    @StateObject private var chat = ChatModel()
    @StateObject private var agenda = DayAgenda()   // only for the calendar permission state
    @State private var text = ""
    private let starters = ["What do I have today?", "Am I free on Friday after 16:00?", "What did I sign up for this month?", "Repeat my last task"]

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        if !agenda.canRead {
                            Button { Task { await agenda.requestAndLoad(day: .now) } } label: {
                                Label("Allow calendar reading for answers about your schedule", systemImage: "calendar.badge.exclamationmark")
                            }
                            .buttonStyle(.hoplaPill)
                        }
                        ForEach(chat.messages) { m in ChatBubble(message: m).id(m.id) }
                        if chat.busy {
                            HStack(spacing: 10) {
                                OrbView(size: 26, glow: false, active: true)
                                Text("Thinking on device…").font(.footnote).foregroundStyle(Hopla.Palette.textSecondary)
                            }
                            .id("busy")
                        }
                        if chat.messages.count == 1 {
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(starters, id: \.self) { s in HoplaChip(title: s) { Task { await chat.send(s) } } }
                            }
                            .padding(.leading, 36)
                        }
                    }
                    .padding()
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: chat.messages.count) { withAnimation { proxy.scrollTo(chat.messages.last?.id, anchor: .bottom) } }
                .onChange(of: chat.busy) { if chat.busy { withAnimation { proxy.scrollTo("busy", anchor: .bottom) } } }
            }
            .hoplaBackground()
            .safeAreaInset(edge: .bottom) {
                ComposerBar(text: $text, busy: chat.busy) { send() }
                    .padding(.horizontal).padding(.vertical, 8)
            }
            .navigationTitle("Chat")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { EngineBadge(engine: .device) }
                    .sharedBackgroundVisibility(.hidden)
                ToolbarItem(placement: .topBarTrailing) { Button("Clear") { chat.clear() }.disabled(chat.messages.count == 1) }
            }
        }
    }

    private func send() {
        let q = text; text = ""
        Task { await chat.send(q) }
    }
}

struct ChatBubble: View {
    @EnvironmentObject var model: AppModel
    let message: ChatMessage
    var body: some View {
        switch message.role {
        case .user:
            UserBubble(text: message.text)
        case .note:
            ChatNote(text: message.text)
        case .agent:
            AgentMessage(text: message.text) {
                if !message.events.isEmpty {
                    DayEventsCard(title: Self.dayTitle(message.events), items: message.events.map {
                        TimelineItem(id: $0.id, title: $0.title, start: $0.start, end: $0.end, color: Color(hex: $0.colorHex), calendar: $0.calendar, allDay: $0.allDay)
                    })
                }
                if let a = message.action {
                    TaskActionCard(host: a.host, goal: a.goal, note: a.fromHistory ? "Same page as your last task there" : nil,
                                   onStart: { model.run(url: a.url, goal: a.goal) }, onCancel: {})
                }
            }
        }
    }

    static func dayTitle(_ events: [ChatEvent]) -> String {
        let days = Set(events.map { Calendar.current.startOfDay(for: $0.start) }).sorted()
        guard let first = days.first else { return "" }
        let f = first.formatted(.dateTime.weekday(.abbreviated).day().month())
        return days.count == 1 ? f : "\(f) – \(days.last!.formatted(.dateTime.weekday(.abbreviated).day().month()))"
    }
}
