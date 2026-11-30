import SwiftUI
import FoundationModels
import UIKit
import UserNotifications

@main
struct SafariAgentApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var phase
    init() { RootView.debugPendingFromArgs(); AuthModel.configure() }
    var body: some Scene {
        WindowGroup {
            RootView()
                .onAppear {
                    AuthModel.shared.start()
                    // Banner when the Safari agent hands control back to the person ("Hopla needs you").
                    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
                }
                .environmentObject(model)
                .onOpenURL { model.handle(url: $0) }
        }
        // Busy times for the Safari review card: refreshed whenever the app comes to the foreground.
        .onChange(of: phase) { if phase == .active { BusySync.refresh() } }
    }
}

/// App-wide state. Reads the App Group; the extension is the writer of sessions.
@MainActor
final class AppModel: ObservableObject {
    @Published var sessions: [Session] = []
    @Published var suggestions: [Suggestion] = []
    @Published var settings = Settings.load()
    @Published var calendarRequest: EventParser.Parsed?
    @Published var newTaskPrefill: (url: String, goal: String)?
    @Published var tab: AppTab = .home
    private var timer: Timer?

    init() {
        reload()
        // Sessions are written by another process: poll while the app is in the foreground.
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in Task { @MainActor in self?.reload() } }
    }

    func reload() {
        #if DEBUG
        // -sampleSessions: sample History for simulator screenshots (no extension runs there).
        if ProcessInfo.processInfo.arguments.contains("-sampleSessions") {
            if sessions.isEmpty { sessions = BlocksGallery.sessions }
            return
        }
        #endif
        let all = SessionStore.all()
        if all != sessions { sessions = all }
        let sug = Suggestions.mine(all)
        if sug != suggestions { suggestions = sug }
    }

    func saveSettings() { settings.save() }

    /// Writes a pending task and opens the URL in Safari. The content script on that host starts it once (2 min TTL).
    func run(url: String, goal: String) {
        var u = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !u.contains("://") { u = "https://" + u }
        PendingTask.create(url: u, goal: goal)
        if let link = SafariLink.url(u) { UIApplication.shared.open(link) }
    }

    func delete(_ s: Session) { SessionStore.delete(s.id); reload() }

    /// safariagent://calendar?title=..&start=<unix s>   (from the in-page "Add to Calendar")
    /// safariagent://new?url=..&goal=..
    func handle(url: URL) {
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let v = { (k: String) in q.first { $0.name == k }?.value }
        switch url.host {
        case "calendar":
            calendarRequest = EventParser.Parsed(title: v("title") ?? "Registration",
                                                 start: v("start").flatMap(Double.init).map { Date(timeIntervalSince1970: $0) })
        case "new":
            newTaskPrefill = (v("url") ?? "", v("goal") ?? "")
        default: break
        }
    }
}

struct RootView: View {
    /// Debug-only: `-pendingURL <url> -pendingGoal <goal>` writes a pending task exactly like `AppModel.run`
    /// (without opening Safari), so the device runner can test the app → Safari handoff without taps.
    static func debugPendingFromArgs() {
        #if DEBUG
        let a = ProcessInfo.processInfo.arguments
        // -dumpSessions: copy App Group sessions into the app's own Documents/sessions, readable by
        // `devicectl device copy from --domain-type appDataContainer` (App Group listing fails on device).
        // -shareRecipes on|off: flip the Settings toggle without taps (device test of the shared recipe base).
        if let i = a.firstIndex(of: "-shareRecipes"), i + 1 < a.count {
            var s = Settings.load(); s.shareRecipes = a[i + 1] == "on"; s.save()
        }
        // -modelMode auto|device|cloud: hybrid inference policy without taps.
        if let i = a.firstIndex(of: "-modelMode"), i + 1 < a.count {
            var s = Settings.load(); s.modelMode = a[i + 1]; s.save()
        }
        if a.contains("-dumpSessions") {
            let fm = FileManager.default
            let dst = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("sessions")
            try? fm.removeItem(at: dst)
            try? fm.copyItem(at: AppGroup.dir("sessions"), to: dst)
        }
        if let i = a.firstIndex(of: "-pendingURL"), i + 1 < a.count,
           let j = a.firstIndex(of: "-pendingGoal"), j + 1 < a.count {
            PendingTask.create(url: a[i + 1], goal: a[j + 1])
        }
        #endif
    }
    /// Debug-only: `-skipOnboarding` launch argument, used to screenshot Home on a device without taps.
    static var skipOnboarding: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("-skipOnboarding")
        #else
        return false
        #endif
    }
    /// Debug-only: `-designGallery` shows all shared components (compare with Figma).
    static var showGallery: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("-designGallery")
        #else
        return false
        #endif
    }
    static var showBlocks: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("-galleryBlocks")
        #else
        return false
        #endif
    }
    @EnvironmentObject var model: AppModel
    var body: some View {
        content
            .preferredColorScheme(.dark)   // Hopla is dark-only (Figma direction B)
            .tint(Hopla.Palette.coral)
            .onAppear {
                #if DEBUG
                // -tab home|chat|history|settings: open a tab without taps (simulator screenshots).
                let a = ProcessInfo.processInfo.arguments
                if let i = a.firstIndex(of: "-tab"), i + 1 < a.count {
                    model.tab = ["chat": .chat, "history": .history, "settings": .settings][a[i + 1]] ?? .home
                }
                // -openURL safariagent://…: same as opening the link, without the system "Open in Hopla?" prompt.
                if let i = a.firstIndex(of: "-openURL"), i + 1 < a.count, let u = URL(string: a[i + 1]) { model.handle(url: u) }
                #endif
            }
    }

    @ViewBuilder private var content: some View {
        if Self.showBlocks {
            BlocksGallery()
        } else if Self.showGallery {
            DesignGallery()
        } else if model.settings.onboarded || Self.skipOnboarding {
            TabView(selection: $model.tab) {
                Tab("Home", systemImage: "sparkles", value: AppTab.home) { HomeView() }
                Tab("Chat", systemImage: "bubble.left.and.text.bubble.right", value: AppTab.chat) { ChatView() }
                Tab("History", systemImage: "clock.arrow.circlepath", value: AppTab.history) { HistoryView() }
                Tab("Settings", systemImage: "slider.horizontal.3", value: AppTab.settings) { NavigationStack { SettingsView() } }
            }
                .sheet(item: Binding(get: { model.calendarRequest.map(CalendarItem.init) }, set: { if $0 == nil { model.calendarRequest = nil } })) {
                    AddToCalendarView(parsed: $0.parsed)
                }
        } else {
            OnboardingView()
        }
    }
}

struct CalendarItem: Identifiable { let parsed: EventParser.Parsed; var id: String { parsed.title + "\(parsed.start?.timeIntervalSince1970 ?? 0)" } }

enum AppTab: Hashable { case home, chat, history, settings }

/// Which engine Home shows: on device when the Apple model is ready, else cloud if allowed.
enum EngineStatus {
    static func current(modelMode: String) -> Engine? {
        if modelMode == "cloud" { return .cloud }
        if case .available = SystemLanguageModel.default.availability { return .device }
        return modelMode == "device" ? nil : .cloud
    }
}

struct ModelStatusView: View {
    var body: some View {
        switch SystemLanguageModel.default.availability {
        case .available: Label("On-device model ready", systemImage: "checkmark.circle")
        case .unavailable(let r): Label("Model unavailable: \(String(describing: r))", systemImage: "xmark.octagon")
        }
    }
}
