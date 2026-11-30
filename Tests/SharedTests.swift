// Logic tests for Shared/*.swift. Run: scripts/test-shared.sh (macOS swiftc, no device, no simulator).
import Foundation

var failures = 0
func check(_ cond: Bool, _ name: String) { print(cond ? "ok   \(name)" : "FAIL \(name)"); if !cond { failures += 1 } }

@main struct SharedTests {
    static func main() {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("sa-tests-\(UUID().uuidString)")
        setenv("SAFARI_AGENT_GROUP_DIR", tmp.path, 1)

        // Session save / load / mask / delete
        let raw: [String: Any] = ["id": "abc-1", "goal": "sign up", "status": "confirm", "origin": "https://www.example.com/events",
                                  "startedAt": 1_000_000.0, "steps": [["n": 1, "action": "type", "label": "Email", "value": "me@example.com", "ms": 900, "modelMs": 400]],
                                  "confirm": ["site": "example.com/x", "choice": "AI workshop, 15:15", "fields": [["label": "Email", "value": "me@example.com", "required": true]]],
                                  "plan": ["itemKind": "workshop", "topicKeywords": ["AI"], "timeCondition": "after", "time": "15:00"], "test": NSNull()]
        check(SessionStore.save(raw: raw), "save session")
        let s = SessionStore.load("abc-1")
        check(s?.host == "www.example.com", "host derived from origin")
        check(s?.reviewFields?.first?.value == "me@example.com", "review fields copied from confirm")
        check(s?.test == false, "null test flag stored as false")
        check(s?.modelCalls == 2, "model calls = steps with model time + plan")
        let exp = s.map { SessionStore.export($0) } ?? ""
        check(!exp.contains("me@example.com") && exp.contains("m••••••••m"), "export masks values")
        check(s.map { SessionStore.export($0, reveal: true) }?.contains("me@example.com") == true, "export reveal keeps values")
        check(SessionStore.save(raw: ["goal": "x"]) == false, "save without id is rejected")
        // Loosely typed values from Safari (number value, 0/1 bool, numeric step label) must not drop the session.
        _ = SessionStore.save(raw: ["id": "loose1", "goal": "g", "status": "submitted", "startedAt": 1000.0,
            "steps": [["n": 1, "action": "type", "label": 42, "value": 5, "modelMs": "12"]],
            "confirm": ["fields": [["label": "Seats", "value": 3, "required": 1]]]])
        let loose = SessionStore.load("loose1")
        check(loose != nil, "loosely typed session decodes")
        check(loose?.steps?.first?.value == "5" && loose?.confirm?.fields?.first?.value == "3", "numbers become strings")
        check(loose?.confirm?.fields?.first?.required == true, "1 becomes true")
        // Seen on a Mac Safari run: the model put objects into plan.topicKeywords; the whole session was dropped.
        _ = SessionStore.save(raw: ["id": "plan1", "goal": "g", "status": "done", "startedAt": 1000.0,
                                    "plan": ["itemKind": "workshop", "topicKeywords": [["k": "AI"], "LLM"], "time": 15]])
        let p = SessionStore.load("plan1")
        check(p != nil, "session with odd plan decodes")
        check(p?.plan?.topicKeywords == ["LLM"] && p?.plan?.itemKind == "workshop", "plan keeps strings, drops objects")
        SessionStore.delete("loose1")
        check(SafariLink.url("https://a.com/x?y=1")?.absoluteString == "x-safari-https://a.com/x?y=1", "https links open in Safari, not the default browser")
        check(SafariLink.url("safariagent://new")?.absoluteString == "safariagent://new", "app links unchanged")
        check(SessionStore.url("../../etc").lastPathComponent == "etc.json", "id is sanitized for the file name")

        // Retention
        for i in 0..<3 { _ = SessionStore.save(raw: ["id": "old\(i)", "goal": "g", "status": "done", "startedAt": 1000.0]) }
        SessionStore.prune(days: 30)
        check(SessionStore.load("old0") == nil, "prune removes sessions older than retention")
        SessionStore.delete("abc-1"); check(SessionStore.load("abc-1") == nil, "delete")

        // Pending task: host match, one-shot, 2 min TTL
        PendingTask.create(url: "https://www.site2.dev/list", goal: "g1")
        check(PendingTask.take(host: "other.dev") == nil, "pending: other host does not take it")
        check(PendingTask.take(host: "site2.dev")?.goal == "g1", "pending: same host (www ignored) takes it")
        check(PendingTask.take(host: "site2.dev") == nil, "pending: runs once")
        PendingTask.create(url: "https://site2.dev/", goal: "g2")
        check(PendingTask.take(host: "site2.dev", now: Date().addingTimeInterval(121)) == nil, "pending: expires after 2 min")
        check(PendingTask.take(host: "site2.dev") == nil, "pending: expired task is deleted")

        // Suggestions: >=2 successes on the same key within 60 days
        let now = Date()
        let ms = now.timeIntervalSince1970 * 1000
        func sess(_ id: String, _ host: String, status: String = "submitted", daysAgo: Double = 1, test: Bool = false) -> Session {
            Session(id: id, goal: "sign me up for an evening workshop", status: status, origin: "https://\(host)/", host: host, message: nil,
                    startedAt: ms - daysAgo * 86_400_000, updatedAt: nil, steps: [], plan: SessionPlan(itemKind: "workshop", kindKeywords: nil, topicKeywords: ["AI"], timeCondition: "after", time: "18:00"),
                    confirm: nil, fingerprint: "fp1", reviewFields: nil, test: test)
        }
        check(Suggestions.mine([sess("a", "site2.dev")], now: now, feedback: [:]).isEmpty, "suggest: one success is not enough")
        let two = [sess("a", "site2.dev"), sess("b", "site2.dev", daysAgo: 8)]
        let sug = Suggestions.mine(two, now: now, feedback: [:])
        check(sug.count == 1 && sug[0].count == 2 && sug[0].host == "site2.dev", "suggest: two successes give a suggestion")
        check(Suggestions.mine([sess("a", "site2.dev"), sess("b", "site2.dev", daysAgo: 61)], now: now, feedback: [:]).isEmpty, "suggest: 60 day window")
        check(Suggestions.mine([sess("a", "site2.dev"), sess("b", "site2.dev", status: "failed")], now: now, feedback: [:]).isEmpty, "suggest: failures do not count")
        check(Suggestions.mine([sess("a", "x.dev", test: true), sess("b", "x.dev", test: true)], now: now, feedback: [:]).isEmpty, "suggest: test runs do not count")
        let k = sug[0].key
        check(Suggestions.mine(two, now: now, feedback: [k: SuggestionFeedback(never: true)]).isEmpty, "suggest: never hides")
        Suggestions.feedback(key: k, action: "notNow", now: now); Suggestions.feedback(key: k, action: "notNow", now: now)
        check(!Suggestions.mine(two, now: now).isEmpty, "suggest: 2x not now still shows")
        Suggestions.feedback(key: k, action: "notNow", now: now)
        check(Suggestions.mine(two, now: now).isEmpty, "suggest: 3x not now hides for 30 days")

        // Event parsing
        let cal = Calendar.current
        let e1 = EventParser.parse("Generative AI workshop, 15:15", now: now)
        check(e1.title == "Generative AI workshop", "event: title before time")
        check(e1.start.map { cal.component(.hour, from: $0) == 15 && cal.component(.minute, from: $0) == 15 } == true, "event: time parsed")
        let e2 = EventParser.parse("Локальные LLM и агенты (AI) 03.12.2026 в 15:45", now: now)
        check(e2.start.map { cal.component(.day, from: $0) == 3 && cal.component(.month, from: $0) == 12 && cal.component(.hour, from: $0) == 15 } == true, "event: ru date + time")
        check(e2.title.hasPrefix("Локальные LLM"), "event: ru title")
        check(EventParser.parse("Registered, thanks").start == nil, "event: no time gives nil start")

        // Settings: a partial file keeps the other defaults (seen: {"shareRecipes":true} was ignored entirely)
        let ps = try? JSONDecoder().decode(Settings.self, from: Data(#"{"shareRecipes":true}"#.utf8))
        check(ps?.shareRecipes == true && ps?.retentionDays == 30 && ps?.voiceLanguage == "auto", "settings: partial file decodes")

        try? FileManager.default.removeItem(at: tmp)
        print(failures == 0 ? "ALL PASSED" : "\(failures) FAILED")
        exit(failures == 0 ? 0 : 1)
    }
}
