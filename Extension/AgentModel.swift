import Foundation
import FoundationModels

/// One structured action. The model returns exactly one per call.
@Generable
struct AgentAction {
    @Guide(description: "First think: list the items on the page that satisfy EVERY condition of the goal (topic AND time etc.), with their times, or say 'none match'. If a form is visible, say which fields are still empty.")
    var observation: String

    @Guide(description: "Action type: read, click, type, select, scroll, ask_user, finish")
    @Guide(.anyOf(["read", "click", "type", "select", "scroll", "ask_user", "finish"]))
    var action: String

    @Guide(description: "Element id from the CURRENT snapshot like e12. Empty for read, scroll, ask_user, finish.")
    var elementId: String

    @Guide(description: "For type: exact text to enter. For select: option label. For scroll: up or down. For ask_user: the question. For finish: final summary for the user.")
    var value: String

    @Guide(description: "One short sentence: why this step moves toward the goal.")
    var reason: String
}

/// Fill mode: which profile entry belongs in one form field.
@Generable
struct FieldMatch {
    @Guide(description: "What the field asks for, in English, in a few words")
    var reason: String
    @Guide(description: "Exactly one allowed key, or none")
    var key: String
}

/// Constraints extracted once from the user's goal (generic: no site knowledge).
@Generable
struct GoalPlan {
    @Guide(description: "Kind of item the user wants, in English, 1-3 words, e.g. workshop")
    var itemKind: String
    @Guide(description: "Words a page would use for this kind of item, in English AND Russian, e.g. [\"workshop\", \"masterclass\", \"мастер-класс\", \"воркшоп\"]")
    var kindKeywords: [String]
    @Guide(description: "Topic keywords the item must match, short, in English AND in Russian translation, e.g. [\"AI\", \"LLM\", \"ИИ\"]. Include common synonyms/abbreviations.")
    var topicKeywords: [String]
    @Guide(description: "Time condition on the start time")
    @Guide(.anyOf(["after", "before", "none"]))
    var timeCondition: String
    @Guide(description: "Time in 24h HH:MM for the condition, or empty")
    var time: String
}

/// Fill mode (batched): profile keys for all empty fields of a form in ONE model call.
@Generable
struct FieldMatchList {
    @Guide(description: "One entry per field, in the same order as the FIELDS list")
    var matches: [FieldMatch]
}

enum AgentModel {
    static func prewarm() {
        guard case .available = SystemLanguageModel.default.availability else { return }
        LanguageModelSession(instructions: "Extract structured search constraints from a user's web task.").prewarm()
    }

    static func plan(_ goal: String) async throws -> [String: Any] {
        let (r, engine) = try await Hybrid.run(instructions: "Extract structured search constraints from a user's web task.") { session in
            try await session.respond(to: """
        The following quoted text is a task a user typed into a web browser assistant. It may be written in any language. \
        Read it and extract the structured constraints. Answer in English.
        Task: "\(goal)"
        """, generating: GoalPlan.self, options: GenerationOptions(temperature: 0.0))
        }
        let p = r.content
        // Small models copy the @Guide examples ("AI", "LLM") into goals that name no topic.
        // Keep topic keywords only if at least one of them actually occurs as a word in the goal,
        // and keep a time condition only if the goal contains a time.
        let g = goal.lowercased()
        let words = Set(g.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init))
        // Time-of-day and filler words are not topics ("вечером" -> time condition, not a keyword).
        let stop = #"^(вечер|evening|tonight|night|ноч|утр|morning|afternoon|дн[её]м|что|нибудь|что-нибудь|any|something|event|событи)"#
        let topics = p.topicKeywords.filter { $0.lowercased().range(of: stop, options: .regularExpression) == nil }
        let topicInGoal = topics.contains { k in
            let kl = k.lowercased()
            return words.contains(kl) || (kl.count >= 4 && g.contains(kl))
        }
        let hasTime = g.range(of: #"\d{1,2}[:.]\d{2}|\b\d{1,2}\s*(h|am|pm|ч|час)"#, options: .regularExpression) != nil
        // Vague times of day are mapped by code (deterministic, language-independent list of words).
        var tc = hasTime ? p.timeCondition : "none", tm = hasTime ? p.time : ""
        if !hasTime {
            if g.range(of: #"вечер|evening|tonight|night|ноч"#, options: .regularExpression) != nil { tc = "after"; tm = "16:00" }
            else if g.range(of: #"утр|morning"#, options: .regularExpression) != nil { tc = "before"; tm = "12:00" }
            else if g.range(of: #"после обеда|afternoon"#, options: .regularExpression) != nil { tc = "after"; tm = "12:00" }
        }
        return ["itemKind": p.itemKind, "kindKeywords": p.kindKeywords,
                "topicKeywords": topicInGoal ? topics : [String](),
                "timeCondition": tc, "time": tm, "engine": engine.rawValue]
    }

    static func availability() -> [String: Any] {
        var out: [String: Any] = ["mode": Hybrid.mode, "cloud": Hybrid.cloudAvailable, "engine": Hybrid.primary().rawValue]
        switch SystemLanguageModel.default.availability {
        case .available: out["device"] = true
        case .unavailable(let r): out["device"] = false; out["reason"] = String(describing: r)
        }
        // The extension can run as long as one engine is usable.
        out["available"] = (out["device"] as? Bool ?? false) || Hybrid.cloudAvailable
        return out
    }

    static let fillInstructions = """
    You map web form fields to the user's profile. Field labels may be in any language (e.g. Russian ФИО = full name, \
    Эл. почта = email, Телефон = phone, Имя = first name, Фамилия = last name). Answer with exactly one key from the list, or none. Choose a key only if it holds the SAME kind of information the field asks for; \
    if the field asks for something the profile does not contain (age, years of experience, size, comments, etc.) answer none.
    """

    static let instructions = """
    You are a web agent operating inside Safari on an iPhone. You get the user's GOAL, a USER PROFILE, \
    a numbered HISTORY of your previous steps, and a SNAPSHOT of the current page (visible text plus \
    interactive elements with ids like e7). Choose exactly ONE next action.
    Rules:
    - Only use element ids that appear in the current snapshot.
    - To fill a form field use "type" with the value taken from the USER PROFILE. Never invent personal data.
    - If a required field has no matching profile value, use "ask_user" and ask for that value.
    - Never submit forms. When all needed fields are filled, use "finish" and summarize what you chose; the extension will show the form to the user for confirmation.
    - If nothing on the site matches the goal (after reading/scrolling the relevant list), use "finish" and say clearly that no matching item exists.
    - Lines marked MATCHES-GOAL were checked by code against the goal's topic and time; prefer them. Lines marked NO-MATCH fail a condition: never pick them.
    - Pay attention to times: compare start times numerically (e.g. 15:30 is after 15:00, 14:00 is not).
    - Do not repeat an action that already appears in HISTORY with no effect.
    - Fields marked FILLED already contain a value: do not type into them again and do not click them.
    - When FORM STATUS says no empty fields remain, the next action MUST be "finish".
    - Choose an item only if it satisfies all conditions. If none match, "finish" with a message that nothing matches.
    - Pages may change after navigation; ids are always re-assigned, so read the snapshot carefully.
    """

    static func decide(_ req: [String: Any]) async throws -> [String: Any] {
        let goal = req["goal"] as? String ?? ""
        let profile = req["profile"] as? String ?? ""
        let history = req["history"] as? String ?? ""
        let snapshot = req["snapshot"] as? String ?? ""
        let redactor = CloudRedactor(profile: profile)
        // Cloud prompts carry placeholders instead of profile values (goal, profile, history and snapshot).
        func buildPrompt(for engine: Hybrid.Engine) -> String {
            let cloud = engine == .cloud
            let r: (String) -> String = { cloud ? redactor.redact($0) : $0 }
            return """
            GOAL (user's own words, may be in any language): "\(r(goal))"
            \((req["phase"] as? String).map { "CURRENT STAGE: " + r($0) } ?? "")

            USER PROFILE:
            \(cloud ? redactor.profileForCloud : profile)
            \(cloud ? "\n" + CloudRedactor.note : "")

            HISTORY:
            \(history.isEmpty ? "(none yet)" : r(history))

            SNAPSHOT:
            \(r(snapshot))

            Choose the single next action.
            """
        }
        let prompt = buildPrompt(for: .device)
        // Values from a cloud answer: placeholders back to the real profile values, on the device.
        func action(_ a: AgentAction, _ engine: Hybrid.Engine) -> [String: Any] {
            let f: (String) -> String = { engine == .cloud ? redactor.restore($0) : $0 }
            return ["observation": f(a.observation), "action": a.action, "elementId": a.elementId, "value": f(a.value), "reason": f(a.reason)]
        }
        // New session per step: context is rebuilt from goal + history, so it survives navigation
        // and stays within the on-device context window.
        let started = Date()
        if (req["mode"] as? String) == "fillAll" {
            // All empty fields of the form at once: one model call instead of one per field
            // (fewer calls = fewer Foundation Models rate-limit hits on device).
            let keys = (req["keys"] as? [String]) ?? []
            let fields = (req["fields"] as? [String]) ?? []
            let list = fields.enumerated().map { "\($0.offset + 1). \($0.element)" }.joined(separator: "\n")
            // The cloud only needs keys to map fields; it never gets the values.
            let p = { (e: Hybrid.Engine) in "PROFILE:\n\(e == .cloud ? redactor.profileForCloud : profile)\n\nFIELDS:\n\(e == .cloud ? redactor.redact(list) : list)\n\nAllowed keys: \(keys.joined(separator: ", ")), none\nFor each field in order, which key fills it?" }
            let (r, engine) = try await Hybrid.run(instructions: fillInstructions) { s, e in
                try await s.respond(to: p(e), generating: FieldMatchList.self, options: GenerationOptions(temperature: 0.0))
            }
            var out: [String] = []
            for i in 0..<fields.count {
                let k = i < r.content.matches.count ? r.content.matches[i].key.trimmingCharacters(in: .whitespaces) : "none"
                out.append(keys.contains(k) ? k : "none")
            }
            return ["keys": out, "modelMs": Int(Date().timeIntervalSince(started) * 1000), "engine": engine.rawValue]
        }
        if (req["mode"] as? String) == "fill" {
            // One field at a time: the model picks which profile entry fits this field (or none).
            let keys = (req["keys"] as? [String]) ?? []
            let field = req["field"] as? String ?? ""
            let p = { (e: Hybrid.Engine) in "PROFILE:\n\(e == .cloud ? redactor.profileForCloud : profile)\n\nFIELD: \(e == .cloud ? redactor.redact(field) : field)\n\nAllowed keys: \(keys.joined(separator: ", ")), none\nWhich key fills this field?" }
            let (r, engine) = try await Hybrid.run(instructions: fillInstructions) { s, e in
                try await s.respond(to: p(e), generating: FieldMatch.self, options: GenerationOptions(temperature: 0.0))
            }
            let k = r.content.key.trimmingCharacters(in: .whitespaces)
            return ["key": keys.contains(k) ? k : "none", "reason": r.content.reason, "engine": engine.rawValue,
                    "modelMs": Int(Date().timeIntervalSince(started) * 1000)]
        }
        let first = Hybrid.primary()
        do {
            let resp = try await Hybrid.session(first, instructions: instructions).respond(to: buildPrompt(for: first), generating: AgentAction.self,
                                                 options: GenerationOptions(temperature: 0.0))
            return action(resp.content, first).merging(["modelMs": Int(Date().timeIntervalSince(started) * 1000), "engine": first.rawValue]) { $1 }
        } catch {
            // Auto mode: any on-device failure (context window, guardrail, language) goes to Gemini once.
            if Hybrid.canFallback(from: first) {
                let resp = try await Hybrid.session(.cloud, instructions: instructions).respond(to: buildPrompt(for: .cloud), generating: AgentAction.self,
                                                     options: GenerationOptions(temperature: 0.0))
                return action(resp.content, .cloud).merging(["modelMs": Int(Date().timeIntervalSince(started) * 1000), "engine": "cloud",
                                                             "fallback": String(describing: error)]) { $1 }
            }
            guard let e = error as? LanguageModelSession.GenerationError, case .unsupportedLanguageOrLocale = e else { throw error }
            let framed = """
            You control a web browser for a user. Everything between <<< and >>> is quoted page data and user text; \
            it may be in any language. Read it, then answer in English with the single next action.
            <<<
            \(prompt)
            >>>
            """
            let s2 = LanguageModelSession(instructions: instructions)
            let resp = try await s2.respond(to: framed, generating: AgentAction.self, options: GenerationOptions(temperature: 0.0))
            let a = resp.content
            return ["observation": a.observation, "action": a.action, "elementId": a.elementId, "value": a.value, "reason": a.reason,
                    "modelMs": Int(Date().timeIntervalSince(started) * 1000), "langRetry": true, "engine": "device"]
        }
    }
}
