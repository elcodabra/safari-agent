import SwiftUI

/// Home (Figma B1 / B1a): greeting, the voice orb, a suggestion, frequent tasks and recent runs.
struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @State private var showNew = false
    @State private var startVoice = false

    private struct Frequent: Identifiable { let id = UUID(); let symbol, title, example, goal: String; let tint: String }
    private let frequent: [Frequent] = [
        .init(symbol: "ticket", title: "Join an event", example: "“AI workshop after 15:00”", goal: "Sign me up for the AI workshop after 15:00", tint: "3A1D52"),
        .init(symbol: "doc.text", title: "Fill from profile", example: "“Fill this with my details”", goal: "Fill this form with my details", tint: "16324A"),
        .init(symbol: "calendar", title: "Book a slot", example: "“Table for 2 at 20:30”", goal: "Book a table for 2 at 20:30", tint: "4A2A16"),
        .init(symbol: "briefcase", title: "Apply", example: "“Apply with my CV info”", goal: "Apply with my profile details", tint: "173D2C"),
        .init(symbol: "character.bubble", title: "Foreign form", example: "“Labels are in Spanish”", goal: "Fill this form, the labels are in Spanish", tint: "43163A"),
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    topBar
                    hero
                    if let s = model.suggestions.first { suggestion(s) }
                    frequentRow
                    if model.sessions.isEmpty { trySaying } else { recent }
                }
                .padding(.bottom, 24)
            }
            .hoplaBackground(glow: true)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Session.self) { SessionDetailView(session: $0) }
            .sheet(isPresented: $showNew) { NewTaskView(startVoice: startVoice) }
            .onChange(of: model.newTaskPrefill?.goal) { if model.newTaskPrefill != nil { startVoice = false; showNew = true } }
            .onAppear { if model.newTaskPrefill != nil { startVoice = false; showNew = true } }   // link opened at launch
            .refreshable { model.reload() }
        }
    }

    // MARK: Sections

    private var topBar: some View {
        HStack {
            Wordmark(size: 22)
            Spacer()
            if let e = EngineStatus.current(modelMode: model.settings.modelMode) { EngineBadge(engine: e) }
            else { TagPill(text: "Model off", color: Hopla.Palette.warning) }
        }
        .padding(.horizontal)
        .padding(.top, 4)
    }

    private var hero: some View {
        VStack(spacing: 6) {
            Text(greeting).font(.subheadline.weight(.medium)).foregroundStyle(Hopla.Palette.textSecondary)
            Text("What should I fill?").font(Hopla.Font.hero).foregroundStyle(.white).multilineTextAlignment(.center)
            Button { startVoice = true; showNew = true } label: {
                OrbView(size: 150, symbol: "mic.fill")
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dictate a task")
            .accessibilityHint("Opens a new task and starts listening")
            Text("Tap to talk").font(Hopla.Font.cardTitle).foregroundStyle(.white)
            Text("Russian · English — recognised on this iPhone").font(.footnote).foregroundStyle(Hopla.Palette.textSecondary)
            Button { startVoice = false; showNew = true } label: { Label("or type a task", systemImage: "keyboard") }
                .buttonStyle(.hoplaPill)
                .padding(.top, 6)
        }
        .padding(.top, 8)
        .padding(.horizontal)
    }

    private func suggestion(_ s: Suggestion) -> some View {
        SuggestionBanner(title: "On \(s.host) you often:", subtitle: s.goal, actionTitle: "Run") {
            Suggestions.feedback(key: s.key, action: "run"); model.run(url: s.url, goal: s.goal)
        }
        .contextMenu {
            Button("Not now") { Suggestions.feedback(key: s.key, action: "notNow"); model.reload() }
            Button("Never suggest this", role: .destructive) { Suggestions.feedback(key: s.key, action: "never"); model.reload() }
        }
        .padding(.horizontal)
    }

    private var frequentRow: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Frequent").font(.system(.title3, design: .rounded, weight: .bold)).foregroundStyle(.white).padding(.horizontal)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) {
                    ForEach(frequent) { f in
                        TaskCard(symbol: f.symbol, title: f.title, example: f.example, tint: Color(hex: f.tint)) {
                            model.newTaskPrefill = ("", f.goal)
                        }
                    }
                }
                .padding(.horizontal)
            }
        }
    }

    private var trySaying: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: "Try saying")
            ForEach(["Sign me up for the AI workshop after 15:00", "Book a table for two at 20:30", "Fill this form, it’s in Spanish"], id: \.self) { t in
                Button { model.newTaskPrefill = ("", t) } label: {
                    Text("“\(t)”").font(.subheadline.weight(.medium)).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .background(Hopla.Palette.fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
            }
            Label("Turn on the extension: Settings → Apps → Safari → Extensions → Hopla", systemImage: "puzzlepiece.extension")
                .font(.footnote).foregroundStyle(Hopla.Palette.textSecondary).padding(.top, 4)
        }
        .padding(.horizontal)
    }

    private var recent: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionLabel(text: "Recent")
                Button("See all") { model.tab = .history }.font(.footnote.weight(.semibold))
            }
            VStack(spacing: 0) {
                ForEach(Array(model.sessions.prefix(3).enumerated()), id: \.element.id) { i, s in
                    if i > 0 { Divider().overlay(Hopla.Palette.separator) }
                    NavigationLink(value: s) {
                        HStack { HistoryRow(session: s); Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Hopla.Palette.textTertiary) }
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.plain)
                }
            }
            .hoplaCard(padding: 14)
        }
        .padding(.horizontal)
    }

    private var greeting: String {
        let h = Calendar.current.component(.hour, from: .now)
        let part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
        if let name = ProfileStore.all().first(where: { $0.name == model.settings.activeProfile })?.fields["fullName"]?
            .split(separator: " ").first, !name.isEmpty { return "\(part), \(name)" }
        return part
    }
}
