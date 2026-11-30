import SafariServices
import Foundation
import UserNotifications

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let msg = item?.userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]
        let type = msg["type"] as? String ?? ""
        if type != "log" { NativeLog.add(type) }

        func reply(_ body: [String: Any]) {
            if body["ok"] as? Bool == false { NativeLog.add("\(type) error: \(body["error"] ?? "")") }
            let out = NSExtensionItem()
            out.userInfo = [SFExtensionMessageKey: body]
            context.completeRequest(returningItems: [out], completionHandler: nil)
        }

        switch type {
        case "log":
            NativeLog.add("js: \(msg["line"] as? String ?? "")")
            reply(["ok": true])
        case "availability":
            reply(AgentModel.availability())
        case "config":
            // Remote test mode (?agent-test=) is only allowed in Debug builds.
            // shareRecipes: the app's Settings toggle (App Group), read on every call so changes apply at once.
            // idToken: Firebase ID token of the signed-in app user (Sign in with Apple), if any; used only for uploads.
            let auth = (try? JSONSerialization.jsonObject(with: Data(contentsOf: AppGroup.file("auth.json")))) as? [String: Any]
            #if DEBUG
            reply(["testMode": true, "shareRecipes": Settings.load().shareRecipes, "idToken": auth?["idToken"] as? String ?? ""])
            #else
            reply(["testMode": false, "shareRecipes": Settings.load().shareRecipes, "idToken": auth?["idToken"] as? String ?? ""])
            #endif
        case "prewarm":
            // Load model assets ahead of the first real request (cold first call can time out on iOS).
            AgentModel.prewarm()
            reply(["ok": true])
        case "plan":
            Task {
                do { reply(["ok": true, "result": try await AgentModel.plan(msg["goal"] as? String ?? "")]) }
                catch { reply(["ok": false, "error": String(describing: error)]) }
            }
        case "decide":
            Task {
                do { reply(["ok": true, "result": try await AgentModel.decide(msg)]) }
                catch { reply(["ok": false, "error": String(describing: error)]) }
            }
        case "session.save":
            let ok = (msg["session"] as? [String: Any]).map { SessionStore.save(raw: $0) } ?? false
            if ok, Int.random(in: 0..<20) == 0 { SessionStore.prune() }
            reply(["ok": ok])
        case "pending.take":
            if let p = PendingTask.take(host: msg["host"] as? String ?? "") { reply(["ok": true, "goal": p.goal, "url": p.url, "id": p.id]) }
            else { reply(["ok": false]) }
        case "profile.get":
            let p = ProfileStore.active()
            reply(["ok": true, "name": p.name, "profile": p.fields.filter { !$0.value.isEmpty }])
        case "suggest.get":
            if let s = Suggestions.forHost(msg["host"] as? String ?? "") { reply(["ok": true, "key": s.key, "goal": s.goal, "count": s.count]) }
            else { reply(["ok": false]) }
        case "suggest.feedback":
            Suggestions.feedback(key: msg["key"] as? String ?? "", action: msg["action"] as? String ?? "")
            reply(["ok": true])
        case "calendar.parse":
            // The extension cannot show EventKit UI; it parses and hands off to the app via a URL.
            let e = EventParser.parse(msg["text"] as? String ?? "")
            var c = URLComponents(string: "safariagent://calendar")!
            c.queryItems = [URLQueryItem(name: "title", value: e.title)] + (e.start.map { [URLQueryItem(name: "start", value: String(Int($0.timeIntervalSince1970)))] } ?? [])
            reply(["ok": e.start != nil, "title": e.title, "start": e.start.map { $0.timeIntervalSince1970 * 1000 } ?? 0, "link": c.url!.absoluteString])
        case "calendar.check":
            // Review card: does the event time from the page clash with the user's busy time? Uses the app's
            // busy cache (times only). Unknown time or no fresh cache → ok:false, and the card shows nothing.
            let e = EventParser.parse(msg["text"] as? String ?? "")
            guard let start = e.start else { reply(["ok": false]); break }
            let minutes = (msg["minutes"] as? Double).map { max(15, min(480, $0)) } ?? 60
            let end = start.addingTimeInterval(minutes * 60)
            let c = BusyCache.check(start: start, end: end)
            let ms = { (i: BusyInterval) in ["start": i.start * 1000, "end": i.end * 1000] }
            reply(["ok": c.known, "start": start.timeIntervalSince1970 * 1000, "end": end.timeIntervalSince1970 * 1000,
                   "overlaps": c.overlaps.map(ms), "day": c.day.map(ms)])
        case "notify":
            // Local notification when the agent waits for the person (handoff / question). The app asks for
            // permission once; without it this is a silent no-op.
            let content = UNMutableNotificationContent()
            content.title = msg["title"] as? String ?? "Hopla"
            content.body = msg["body"] as? String ?? ""
            content.sound = .default
            content.threadIdentifier = "hopla-handoff"
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "hopla-handoff", content: content, trigger: nil)) { err in
                reply(err == nil ? ["ok": true] : ["ok": false, "error": String(describing: err!)])
            }
        default:
            reply(["ok": false, "error": "unknown message type \(type)"])
        }
    }
}
