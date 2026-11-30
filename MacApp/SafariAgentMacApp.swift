import SwiftUI
import AppKit
import SafariServices
import FoundationModels

/// macOS container: the same Safari Web Extension, plus model status, sessions and session detail.
@main
struct SafariAgentMacApp: App {
    var body: some Scene {
        WindowGroup { MacHome().frame(minWidth: 760, minHeight: 480) }
    }
}

struct MacHome: View {
    @State private var sessions = SessionStore.all()
    @State private var selection: String?

    var body: some View {
        NavigationSplitView {
            List(selection: $selection) {
                Section("Status") {
                    switch SystemLanguageModel.default.availability {
                    case .available: Label("On-device model ready", systemImage: "checkmark.circle")
                    case .unavailable(let r): Label("Model unavailable: \(String(describing: r))", systemImage: "xmark.octagon")
                    }
                    Button("Open Safari extension settings") {
                        SFSafariApplication.showPreferencesForExtension(withIdentifier: "dev.elcodabra.safariagent.mac.extension") { _ in }
                    }
                }
                Section("Recent sessions") {
                    if sessions.isEmpty { Text("No sessions yet").foregroundStyle(.secondary) }
                    ForEach(sessions) { s in
                        MacSessionRow(s: s).tag(s.id)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 260, ideal: 300)
            .toolbar { Button { reload() } label: { Label("Refresh", systemImage: "arrow.clockwise") } }
        } detail: {
            if let id = selection, let s = sessions.first(where: { $0.id == id }) {
                MacSessionDetail(session: s) { SessionStore.delete(s.id); selection = nil; reload() }
                    .id(s.id)
            } else {
                Text("Select a session").foregroundStyle(.secondary)
            }
        }
        .onAppear {
            if let i = ProcessInfo.processInfo.environment["SAFARI_AGENT_SELECT_FIRST"], !i.isEmpty { selection = sessions.first?.id }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in reload() }
    }

    private func reload() { sessions = SessionStore.all() }
}

struct MacSessionRow: View {
    let s: Session
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text(s.statusIcon); Text(s.displayHost).bold(); Spacer(); Text(s.started, style: .relative).font(.caption).foregroundStyle(.secondary) }
            Text(s.goal).lineLimit(2)
            Text("\(s.status) · \(String(format: "%.1f", s.durationSec)) s · \(s.modelCalls) model calls")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}

struct MacSessionDetail: View {
    let session: Session
    let onDelete: () -> Void
    @State private var reveal = false
    @State private var confirmDelete = false

    var body: some View {
        Form {
            Section("Goal") { Text(session.goal).textSelection(.enabled) }
            Section("Result") {
                Text("\(session.statusIcon) \(session.status)")
                if let m = session.message, !m.isEmpty { Text(m).foregroundStyle(session.isSuccess ? Color.primary : Color.red) }
                LabeledContent("Duration", value: String(format: "%.1f s", session.durationSec))
                LabeledContent("Model calls", value: "\(session.modelCalls)")
                LabeledContent("Started", value: session.started.formatted(date: .abbreviated, time: .standard))
            }
            if let p = session.plan {
                Section("Plan") {
                    LabeledContent("Item", value: p.itemKind ?? "")
                    LabeledContent("Topic", value: (p.topicKeywords ?? []).joined(separator: ", "))
                    LabeledContent("Time", value: "\(p.timeCondition ?? "none") \(p.time ?? "")")
                }
            }
            Section("Steps (\(session.steps?.count ?? 0))") {
                ForEach(Array((session.steps ?? []).enumerated()), id: \.offset) { _, st in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(st.n ?? 0). \(st.action ?? "") \(st.label ?? "")").bold()
                        if let v = st.value, !v.isEmpty { Text("value: \(reveal ? v : SessionStore.mask(v))").font(.caption) }
                        Text(st.outcome ?? "…").font(.caption).foregroundStyle(.secondary)
                        Text("\(Int(st.ms ?? 0)) ms · model \(Int(st.modelMs ?? 0)) ms").font(.caption2).foregroundStyle(.secondary)
                    }
                }
            }
            if let f = session.reviewFields, !f.isEmpty {
                Section("Review fields\(session.confirm?.changed == true ? " (edited by you)" : "")") {
                    if let c = session.confirm?.choice, !c.isEmpty { LabeledContent("Chosen", value: c) }
                    ForEach(Array(f.enumerated()), id: \.offset) { _, x in
                        LabeledContent(x.label ?? "", value: reveal ? (x.value ?? "") : SessionStore.mask(x.value ?? ""))
                    }
                }
            }
            Section {
                Toggle("Show values", isOn: $reveal)
                HStack {
                    if let o = session.origin, !o.isEmpty {
                        Button("Repeat on this site") { repeatRun(o) }
                    }
                    ShareLink("Share log", item: SessionStore.export(session, reveal: false))
                    Spacer()
                    Button("Delete", role: .destructive) { confirmDelete = true }
                }
            }
        }
        .formStyle(.grouped)
        .navigationTitle(session.displayHost)
        .confirmationDialog("Delete this session?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive, action: onDelete)
        }
    }

    /// Same handoff as iOS: queue a PendingTask the extension picks up for this host, then open the site in Safari.
    private func repeatRun(_ url: String) {
        var u = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !u.contains("://") { u = "https://" + u }
        PendingTask.create(url: u, goal: session.goal)
        guard let link = URL(string: u) else { return }
        if let safari = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari") {
            NSWorkspace.shared.open([link], withApplicationAt: safari, configuration: NSWorkspace.OpenConfiguration())
        } else { NSWorkspace.shared.open(link) }
    }
}
