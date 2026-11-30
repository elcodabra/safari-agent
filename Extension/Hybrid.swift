import Foundation
import FoundationModels
#if canImport(FirebaseAILogic)
import FirebaseCore
import FirebaseAppCheck
import FirebaseAILogic
#endif

/// Hybrid inference: the same `LanguageModelSession` API runs either Apple's on-device model
/// or Gemini in the cloud through Firebase AI Logic (Gemini plugged into Foundation Models as a `LanguageModel`).
///
/// Policy (Settings.modelMode):
/// - "auto": on device when Apple Intelligence is available, otherwise Gemini; an on-device failure
///   (context window, language, guardrail) is retried once in the cloud.
/// - "device": on device only, never the cloud.
/// - "cloud": always Gemini.
enum Hybrid {
    static let cloudModelName = "gemini-3.5-flash-lite"

    enum Engine: String { case device, cloud }

    static var mode: String { Settings.load().modelMode }

    static var deviceAvailable: Bool {
        if case .available = SystemLanguageModel.default.availability { return true }
        return false
    }

    static var cloudAvailable: Bool {
        #if canImport(FirebaseAILogic)
        if #available(iOS 27.0, macOS 27.0, *) { return configure() }
        #endif
        return false
    }

    /// Which engine to use first for this call.
    static func primary() -> Engine {
        switch mode {
        case "cloud": return cloudAvailable ? .cloud : .device
        case "device": return .device
        default: return deviceAvailable ? .device : (cloudAvailable ? .cloud : .device)
        }
    }

    /// Fallback to the cloud after an on-device error (auto mode only).
    static func canFallback(from e: Engine) -> Bool { e == .device && mode == "auto" && cloudAvailable }

    #if canImport(FirebaseAILogic)
    private static var configured = false
    private static let lock = NSLock()
    /// Configure Firebase once per extension process. App Check uses the debug provider; the debug token
    /// comes from an optional bundled file (not in git) so a fresh checkout still builds.
    @discardableResult
    static func configure() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if configured { return true }
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else { return false }
        if let url = Bundle.main.url(forResource: "AppCheckDebugToken", withExtension: "txt"),
           let t = try? String(contentsOf: url, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
            UserDefaults.standard.set(t, forKey: "GACAppCheckDebugToken")
        }
        AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
        if FirebaseApp.app() == nil { FirebaseApp.configure() }
        configured = true
        return true
    }
    #endif

    /// A session on the requested engine, with the same instructions and @Generable schemas on both.
    static func session(_ engine: Engine, instructions: String) -> LanguageModelSession {
        #if canImport(FirebaseAILogic)
        if engine == .cloud, #available(iOS 27.0, macOS 27.0, *), configure() {
            let model = FirebaseAI.firebaseAI(backend: .vertexAI(location: "global")).geminiLanguageModel(name: cloudModelName)
            return LanguageModelSession(model: model, instructions: instructions)
        }
        #endif
        return LanguageModelSession(instructions: instructions)
    }

    /// Run `body` on the primary engine; in auto mode retry once in the cloud if the device fails.
    static func run<T>(instructions: String, _ body: (LanguageModelSession) async throws -> T) async throws -> (T, Engine) {
        try await run(instructions: instructions) { s, _ in try await body(s) }
    }

    /// Same, but `body` knows the engine, so it can build a redacted prompt for the cloud (see `CloudRedactor`).
    static func run<T>(instructions: String, _ body: (LanguageModelSession, Engine) async throws -> T) async throws -> (T, Engine) {
        let first = primary()
        do { return (try await body(session(first, instructions: instructions), first), first) }
        catch {
            guard canFallback(from: first) else { throw error }
            return (try await body(session(.cloud, instructions: instructions), .cloud), .cloud)
        }
    }
}

/// Keeps profile values on the device. Before a prompt goes to Gemini, every profile value (and every answer the
/// user gave) is replaced by a placeholder like `{email}` in the profile block, the page snapshot (filled fields
/// show their values), the history and the goal. The model answers with placeholders; `restore` puts the real
/// values back on the device. On-device prompts are not changed.
struct CloudRedactor {
    /// (placeholder key, real value), longest values first so "Sam Rivera" is replaced before "Sam".
    let pairs: [(key: String, value: String)]
    private let profileLines: [String]

    /// `profile` is the text built by background.js: "key: value" lines, then optional "question => answer" lines.
    init(profile: String) {
        var pairs: [(String, String)] = []
        var lines: [String] = []
        var answer = 0
        for raw in profile.split(separator: "\n", omittingEmptySubsequences: true).map(String.init) {
            if let r = raw.range(of: " => ") {
                answer += 1
                let key = "answer\(answer)"
                pairs.append((key, String(raw[r.upperBound...]).trimmingCharacters(in: .whitespaces)))
                lines.append("\(raw[..<r.lowerBound]) => {\(key)}")
            } else if let r = raw.range(of: ": ") {
                let key = String(raw[..<r.lowerBound]).trimmingCharacters(in: .whitespaces)
                pairs.append((key, String(raw[r.upperBound...]).trimmingCharacters(in: .whitespaces)))
                lines.append("\(key): {\(key)}")
            }
        }
        self.pairs = pairs.filter { !$0.1.isEmpty }.sorted { $0.1.count > $1.1.count }.map { (key: $0.0, value: $0.1) }
        self.profileLines = lines
    }

    /// The profile block for the cloud: keys with placeholders, no values.
    var profileForCloud: String { profileLines.joined(separator: "\n") }

    /// Replace profile values in any text. Values shorter than 3 characters (sizes like "M", "5") are left as is;
    /// the snapshot cuts values at 40 characters, so the 40-character prefix is replaced too.
    func redact(_ text: String) -> String {
        var s = text
        for p in pairs where p.value.count >= 3 {
            s = s.replacingOccurrences(of: p.value, with: "{\(p.key)}", options: .caseInsensitive)
            let prefix = String(p.value.prefix(40))
            if prefix != p.value { s = s.replacingOccurrences(of: prefix, with: "{\(p.key)}", options: .caseInsensitive) }
        }
        return s
    }

    /// Put real values back into the model's answer (only placeholders the profile actually has).
    func restore(_ text: String) -> String {
        var s = text
        for p in pairs { s = s.replacingOccurrences(of: "{\(p.key)}", with: p.value) }
        return s
    }

    static let note = """
    PRIVACY: the user's personal values are hidden as placeholders like {email} or {fullName}. \
    To type one of them, put the placeholder itself in "value" (for example {email}); the app fills in the real value on the device.
    """
}

/// Debug trace of native calls, kept as a session-like JSON file so the device runner copies it with the sessions
/// (`sessions/zz-native-log.json`, last 200 lines). No page data or profile values: message types and errors only.
enum NativeLog {
    private static let lock = NSLock()
    static func add(_ line: String) {
        #if DEBUG
        lock.lock(); defer { lock.unlock() }
        let url = AppGroup.dir("sessions").appendingPathComponent("zz-native-log.json")
        var j = (try? JSONSerialization.jsonObject(with: Data(contentsOf: url))) as? [String: Any] ?? [:]
        var lines = j["lines"] as? [String] ?? []
        lines.append("\(Int(Date().timeIntervalSince1970)) \(line.prefix(300))")
        j["lines"] = Array(lines.suffix(200)); j["host"] = "native-log"; j["startedAt"] = 0
        if let d = try? JSONSerialization.data(withJSONObject: j) { try? d.write(to: url, options: .atomic) }
        #endif
    }
}
