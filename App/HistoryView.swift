import SwiftUI

/// History tab (Figma B7): filters, a suggestion, sessions grouped by day.
struct HistoryView: View {
    @EnvironmentObject var model: AppModel
    @State private var filter: Filter = .all

    enum Filter: String, CaseIterable, Identifiable {
        case all = "All", submitted = "Submitted", needsYou = "Needs you", failed = "Failed"
        var id: String { rawValue }
        func matches(_ s: Session) -> Bool {
            let st = TaskStatus(sessionStatus: s.status)
            switch self {
            case .all: return true
            case .submitted: return st == .submitted
            case .needsYou: return st == .needsYou
            case .failed: return st == .failed || st == .stopped
            }
        }
    }

    private var groups: [(title: String, items: [Session])] {
        let cal = Calendar.current
        let list = model.sessions.filter(filter.matches)
        let today = list.filter { cal.isDateInToday($0.started) }
        let week = list.filter { !cal.isDateInToday($0.started) && $0.started > Date.now.addingTimeInterval(-7 * 86_400) }
        let older = list.filter { $0.started <= Date.now.addingTimeInterval(-7 * 86_400) }
        return [("Today", today), ("This week", week), ("Earlier", older)].filter { !$0.1.isEmpty }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Filter.allCases) { f in HoplaChip(title: f.rawValue, selected: filter == f) { filter = f } }
                        }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 4, trailing: 0))
                    if let s = model.suggestions.first {
                        SuggestionBanner(title: "\(s.host): \(s.count)× before", subtitle: s.goal) {
                            Suggestions.feedback(key: s.key, action: "run"); model.run(url: s.url, goal: s.goal)
                        }
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                    }
                }
                if groups.isEmpty {
                    ContentUnavailableView("No tasks yet", systemImage: "clock.arrow.circlepath",
                                           description: Text("Run a task in Safari and it appears here with every step."))
                        .listRowBackground(Color.clear)
                }
                ForEach(groups, id: \.title) { g in
                    Section(g.title) {
                        ForEach(g.items) { s in
                            NavigationLink(value: s) { HistoryRow(session: s) }
                        }
                        .onDelete { idx in idx.map { g.items[$0] }.forEach(model.delete) }
                    }
                    .hoplaRow()
                }
            }
            .hoplaForm()
            .navigationTitle("History")
            .navigationDestination(for: Session.self) { SessionDetailView(session: $0) }
            .refreshable { model.reload() }
            .toolbar { EditButton() }
        }
    }
}

/// One run (Figma B8): status, goal + plan, steps with engine, sent fields (masked), actions.
struct SessionDetailView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    let session: Session
    @State private var reveal = false
    @State private var confirmDelete = false

    var body: some View {
        let status = TaskStatus(sessionStatus: session.status)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    StatusIcon(status: status, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(session.displayHost) · \(status.label)").font(Hopla.Font.cardTitle).foregroundStyle(.white)
                        Text("\(session.started.formatted(date: .abbreviated, time: .shortened)) · \(String(format: "%.1f", session.durationSec)) s · \(session.modelCalls) model calls")
                            .font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
                    }
                }
                if let m = session.message, !m.isEmpty {
                    Text(m).font(.subheadline).foregroundStyle(status == .submitted ? .white : Color(hex: "FF6961"))
                }

                VStack(alignment: .leading, spacing: 8) {
                    SectionLabel(text: "Goal")
                    Text("“\(session.goal)”").font(.callout.weight(.medium)).foregroundStyle(.white).textSelection(.enabled)
                    if let p = session.plan {
                        let tags = [p.itemKind] + (p.topicKeywords ?? []).map(Optional.some) + [p.timeCondition.flatMap { $0 == "none" ? nil : "\($0) \(p.time ?? "")" }]
                        HStack(spacing: 6) {
                            ForEach(tags.compactMap { $0 }.filter { !$0.isEmpty }.prefix(4), id: \.self) { TagPill(text: $0, color: Hopla.Palette.coral) }
                        }
                    }
                }
                .hoplaCard()

                if let steps = session.steps, !steps.isEmpty {
                    SectionLabel(text: "Steps")
                    VStack(spacing: 12) {
                        ForEach(Array(steps.enumerated()), id: \.offset) { _, st in StepRow(step: st) }
                    }
                    .hoplaCard()
                }

                if let f = session.reviewFields, !f.isEmpty {
                    SectionLabel(text: session.confirm?.changed == true ? "Sent fields · edited by you" : "Sent fields")
                    VStack(alignment: .leading, spacing: 10) {
                        if let c = session.confirm?.choice, !c.isEmpty { LabeledContent("Chosen", value: c) }
                        ForEach(Array(f.enumerated()), id: \.offset) { _, x in
                            VStack(alignment: .leading, spacing: 1) {
                                Text(reveal ? (x.value ?? "") : SessionStore.mask(x.value ?? "")).font(.callout.weight(.medium)).foregroundStyle(.white)
                                Text(x.label ?? "").font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
                            }
                        }
                        Toggle("Show values", isOn: $reveal).tint(Hopla.Palette.device)
                    }
                    .hoplaCard()
                }

                HStack(spacing: 8) {
                    if let o = session.origin, !o.isEmpty {
                        Button { model.run(url: o, goal: session.goal) } label: { Label("Repeat", systemImage: "arrow.clockwise") }
                            .buttonStyle(HoplaPrimaryButtonStyle())
                    }
                    if session.status == "submitted", let c = session.confirm?.choice {
                        Button { model.calendarRequest = EventParser.parse(c) } label: { Label("Calendar", systemImage: "calendar") }
                            .buttonStyle(HoplaSecondaryButtonStyle())
                    }
                    ShareLink(item: SessionStore.export(session, reveal: false)) { Label("Log", systemImage: "square.and.arrow.up") }
                        .buttonStyle(HoplaSecondaryButtonStyle())
                }
                Button("Delete", role: .destructive) { confirmDelete = true }
                    .buttonStyle(HoplaSecondaryButtonStyle(destructive: true))
                    .confirmationDialog("Delete this task?", isPresented: $confirmDelete) {
                        Button("Delete", role: .destructive) { model.delete(session); dismiss() }
                    }
            }
            .padding()
        }
        .hoplaBackground()
        .navigationTitle(session.displayHost)
        .navigationBarTitleDisplayMode(.inline)
    }
}
