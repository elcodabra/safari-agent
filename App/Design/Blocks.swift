import SwiftUI

// Hopla blocks: composed pieces built from Components.swift, used by several screens.

// MARK: - Day timeline (Figma B4 "Your Friday", B3 calendar check)

/// One block on the day timeline.
struct TimelineItem: Identifiable, Hashable {
    let id: String
    let title: String
    let start: Date
    let end: Date
    let color: Color
    var calendar: String = ""
    var allDay = false

    func overlaps(_ s: Date, _ e: Date) -> Bool { !allDay && start < e && end > s }
    var minutes: Int { Int(end.timeIntervalSince(start) / 60) }
}

/// Hour grid with the user's events and the new event. Events that clash with the new one sit next to it
/// with a dashed red border. Hours are fitted around the events (at least 13:00–20:00 style windows).
struct DayTimelineView: View {
    let items: [TimelineItem]
    var newEvent: TimelineItem? = nil
    var hourHeight: CGFloat = 48
    private let labelWidth: CGFloat = 42

    private var timed: [TimelineItem] { items.filter { !$0.allDay } }
    private var range: (start: Int, end: Int) {
        let cal = Calendar.current
        let all = timed + (newEvent.map { [$0] } ?? [])
        guard let first = all.map(\.start).min(), let last = all.map(\.end).max() else { return (9, 18) }
        let a = max(0, cal.component(.hour, from: first) - 1)
        let endH = cal.component(.hour, from: last) + (cal.component(.minute, from: last) > 0 ? 1 : 0)
        return (a, min(24, max(endH, a + 4)))
    }

    var body: some View {
        let r = range
        let height = CGFloat(r.end - r.start) * hourHeight
        GeometryReader { geo in
            let width = geo.size.width - labelWidth
            ZStack(alignment: .topLeading) {
                ForEach(r.start...r.end, id: \.self) { h in
                    HStack(spacing: 6) {
                        Text(String(format: "%d:00", h)).font(.caption2.weight(.medium)).foregroundStyle(Hopla.Palette.textTertiary)
                            .frame(width: labelWidth - 6, alignment: .leading)
                        Rectangle().fill(Color.white.opacity(0.07)).frame(height: 1)
                    }
                    .offset(y: y(hour: Double(h), from: r.start) - 7)
                }
                ForEach(timed) { item in
                    let clash = newEvent.map { item.overlaps($0.start, $0.end) } ?? false
                    block(item, clash: clash)
                        .frame(width: (clash ? width / 2 : width) - 6, height: max(22, CGFloat(item.minutes) / 60 * hourHeight - 3))
                        .offset(x: labelWidth + (clash ? width / 2 : 0) + 2, y: y(date: item.start, from: r.start) + 1.5)
                }
                if let n = newEvent {
                    let hasClash = timed.contains { $0.overlaps(n.start, n.end) }
                    newBlock(n)
                        .frame(width: (hasClash ? width / 2 : width) - 6, height: max(28, CGFloat(n.minutes) / 60 * hourHeight - 3))
                        .offset(x: labelWidth + 2, y: y(date: n.start, from: r.start) + 1.5)
                }
            }
        }
        .frame(height: height + 8)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
    }

    private func y(hour: Double, from start: Int) -> CGFloat { CGFloat(hour - Double(start)) * hourHeight + 7 }
    private func y(date: Date, from start: Int) -> CGFloat {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return y(hour: Double(c.hour ?? 0) + Double(c.minute ?? 0) / 60, from: start)
    }

    private func block(_ item: TimelineItem, clash: Bool) -> some View {
        HStack(spacing: 6) {
            Rectangle().fill(item.color).frame(width: 3)
            VStack(alignment: .leading, spacing: 0) {
                Text(item.title).font(.caption.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                if item.minutes >= 45 {
                    Text(Self.timeRange(item) + (item.calendar.isEmpty ? "" : " · \(item.calendar)"))
                        .font(.caption2).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
                }
            }
            .padding(.vertical, 4)
            Spacer(minLength: 0)
        }
        .background(item.color.opacity(0.2))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay {
            if clash {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(Hopla.Palette.danger, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            }
        }
    }

    private func newBlock(_ n: TimelineItem) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("NEW").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                .padding(.horizontal, 5).padding(.vertical, 1)
                .background(.white.opacity(0.28), in: RoundedRectangle(cornerRadius: 4))
            Text(n.title).font(.subheadline.weight(.bold)).foregroundStyle(.white).lineLimit(2)
            Text(Self.timeRange(n)).font(.caption.weight(.medium)).foregroundStyle(.white)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).padding(.top, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Hopla.Gradient.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .shadow(color: Hopla.Palette.pink.opacity(0.45), radius: 8, y: 4)
    }

    static func timeRange(_ i: TimelineItem) -> String {
        "\(i.start.formatted(date: .omitted, time: .shortened))–\(i.end.formatted(date: .omitted, time: .shortened))"
    }

    private var accessibilitySummary: String {
        var parts = timed.map { "\($0.title), \(Self.timeRange($0))" }
        if let n = newEvent { parts.insert("New: \(n.title), \(Self.timeRange(n))", at: 0) }
        return parts.isEmpty ? "No events" : parts.joined(separator: ". ")
    }
}

/// Red banner under the timeline: "Overlaps Gym by 30 min".
struct ConflictBanner: View {
    let conflicts: [TimelineItem]
    let newEvent: TimelineItem
    var body: some View {
        if conflicts.isEmpty {
            Label("Everything else that day is free", systemImage: "checkmark.circle.fill")
                .font(.footnote.weight(.semibold)).foregroundStyle(Hopla.Palette.device)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Hopla.Palette.device.opacity(0.12), in: RoundedRectangle(cornerRadius: Hopla.Radius.row, style: .continuous))
        } else {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color(hex: "FF6961"))
                Text("You can still add it — this is only a heads-up.").font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Hopla.Palette.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: Hopla.Radius.row, style: .continuous))
        }
    }
    private var title: String {
        guard let c = conflicts.first else { return "" }
        let overlap = Int((min(c.end, newEvent.end).timeIntervalSince(max(c.start, newEvent.start))) / 60)
        return conflicts.count == 1 ? "Overlaps \(c.title) by \(overlap) min" : "Overlaps \(conflicts.count) events"
    }
}

// MARK: - Chat

/// User message: gradient bubble on the right. `voice` adds a small mic marker.
struct UserBubble: View {
    let text: String
    var voice = false
    var body: some View {
        HStack(spacing: 6) {
            Spacer(minLength: 48)
            if voice { Image(systemName: "mic.fill").font(.caption2).foregroundStyle(Hopla.Palette.textTertiary).accessibilityLabel("Dictated") }
            Text(text)
                .font(.callout.weight(.medium)).foregroundStyle(.white)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Hopla.Gradient.accent, in: UnevenRoundedRectangle(topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6, topTrailingRadius: 20, style: .continuous))
        }
    }
}

/// Agent message: small orb avatar + text, with optional attachments below (cards), indented under the text.
struct AgentMessage<Attachments: View>: View {
    let text: String
    @ViewBuilder var attachments: Attachments
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            OrbView(size: 26, glow: false).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 10) {
                Text(text).font(.callout).foregroundStyle(.white.opacity(0.92)).textSelection(.enabled)
                attachments
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
extension AgentMessage where Attachments == EmptyView {
    init(text: String) { self.text = text; self.attachments = EmptyView() }
}

/// Grey system line in the thread ("Submitted · added to Family calendar", errors).
struct ChatNote: View {
    let text: String
    var symbol = "info.circle"
    var color: Color = Hopla.Palette.textSecondary
    var body: some View {
        Label(text, systemImage: symbol).font(.footnote.weight(.medium)).foregroundStyle(color)
            .frame(maxWidth: .infinity, alignment: .center)
    }
}

/// Day card in chat: header + event rows (Figma CH1).
struct DayEventsCard: View {
    let title: String
    var subtitle: String? = nil
    let items: [TimelineItem]
    var limit = 8
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(title, systemImage: "calendar").font(.footnote.weight(.semibold)).foregroundStyle(.white)
                Spacer()
                if let subtitle { Text(subtitle).font(.caption2).foregroundStyle(Hopla.Palette.textTertiary) }
            }
            ForEach(items.prefix(limit)) { i in
                EventRow(title: i.title,
                         time: i.allDay ? "All day · \(i.calendar)" : "\(DayTimelineView.timeRange(i))\(i.calendar.isEmpty ? "" : " · \(i.calendar)")",
                         color: i.color)
            }
            if items.count > limit { Text("+\(items.count - limit) more").font(.caption).foregroundStyle(Hopla.Palette.textSecondary) }
        }
        .hoplaCard(padding: 14)
    }
}

/// "Ready to send / Start in Safari" card (Figma CH2 run card, act-from-chat).
struct TaskActionCard: View {
    let host: String
    let goal: String
    var note: String? = nil
    var startTitle = "Start in Safari"
    var onStart: () -> Void
    var onCancel: () -> Void
    @State private var state: String?   // "started" | "cancelled"

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                OrbView(size: 34, glow: false)
                VStack(alignment: .leading, spacing: 1) {
                    Text("“\(goal)”").font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(3)
                    Label(host, systemImage: "safari").font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
                }
            }
            if let note { Text(note).font(.caption).foregroundStyle(Hopla.Palette.textSecondary) }
            if let state {
                Label(state == "started" ? "Opened in Safari" : "Cancelled", systemImage: state == "started" ? "checkmark.circle.fill" : "xmark.circle")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(state == "started" ? Hopla.Palette.device : Hopla.Palette.textSecondary)
            } else {
                HStack(spacing: 8) {
                    Button { onStart(); state = "started" } label: { Label(startTitle, systemImage: "play.fill") }.buttonStyle(.hoplaPillProminent)
                    Button("Cancel") { onCancel(); state = "cancelled" }.buttonStyle(.hoplaPill)
                }
            }
        }
        .hoplaCard(padding: 14)
    }
}

/// Bottom composer: text field, mic, send (Figma CH1/CH2).
struct ComposerBar: View {
    @Binding var text: String
    var placeholder = "Ask about your day or a page…"
    var busy = false
    var onMic: (() -> Void)? = nil
    var onSend: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            TextField(placeholder, text: $text, axis: .vertical)
                .lineLimit(1...4)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit(onSend)
                .foregroundStyle(.white)
                .padding(.leading, 16).padding(.vertical, 12)
            if let onMic {
                Button(action: onMic) { Image(systemName: "mic.fill") }
                    .buttonStyle(.bordered).buttonBorderShape(.circle).tint(.white)
                    .accessibilityLabel("Dictate")
            }
            Button(action: onSend) {
                Image(systemName: "arrow.up").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(Hopla.Gradient.accent, in: Circle())
            }
            .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            .opacity(text.trimmingCharacters(in: .whitespaces).isEmpty || busy ? 0.5 : 1)
            .accessibilityLabel("Send")
        }
        .padding(.trailing, 6)
        .background(Hopla.Palette.fill, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Color.white.opacity(0.1)))
    }
}

// MARK: - History & steps

/// History list row (Figma B7): status icon, host, goal, meta.
struct HistoryRow: View {
    let session: Session
    var body: some View {
        let status = TaskStatus(sessionStatus: session.status)
        HStack(spacing: 12) {
            StatusIcon(status: status)
            VStack(alignment: .leading, spacing: 1) {
                Text(session.displayHost).font(.caption.weight(.medium)).foregroundStyle(Hopla.Palette.textSecondary)
                Text(session.goal).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                Text(meta(status)).font(.caption).foregroundStyle(Hopla.Palette.textSecondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
    private func meta(_ s: TaskStatus) -> String {
        let when = session.started.formatted(.relative(presentation: .named))
        switch s {
        case .submitted: return "\(s.label) · \(String(format: "%.1f", session.durationSec)) s · \(session.modelCalls == 0 ? "recipe · 0 model calls" : "\(session.modelCalls) model calls") · \(when)"
        default: return "\(s.label)\(session.message.map { " · \($0)" } ?? "") · \(when)"
        }
    }
}

/// One agent step (Figma B8): action, element, engine badge, time.
struct StepRow: View {
    let step: SessionStep
    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text((step.action ?? "step").capitalized).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                if let l = step.label, !l.isEmpty { Text(l).font(.caption).foregroundStyle(Hopla.Palette.textSecondary).lineLimit(2) }
            }
            Spacer(minLength: 8)
            if let e = step.engine, let engine = Engine(rawValue: e) { EngineBadge(engine: engine) }
            if let ms = step.ms, ms > 0 {
                Text(ms >= 1000 ? String(format: "%.1f s", ms / 1000) : "\(Int(ms)) ms")
                    .font(.caption2).foregroundStyle(Hopla.Palette.textSecondary).monospacedDigit()
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// "Fridays on lu.ma · Repeat" banner (Figma B7, Home suggestions).
struct SuggestionBanner: View {
    let title: String
    let subtitle: String
    var actionTitle = "Repeat"
    var action: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "sparkles").font(.title3).foregroundStyle(Hopla.Palette.coral).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(2)
                Text(subtitle).font(.caption).foregroundStyle(Hopla.Palette.textSecondary).lineLimit(2)
            }
            Spacer(minLength: 8)
            Button(actionTitle, action: action).buttonStyle(.hoplaPillProminent)
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .background(LinearGradient(colors: [Color(hex: "2A1A3E"), Color(hex: "1A1A26")], startPoint: .leading, endPoint: .trailing),
                    in: RoundedRectangle(cornerRadius: Hopla.Radius.card, style: .continuous))
    }
}

// MARK: - Settings rows (use inside Form/List with .hoplaForm())

/// Icon + title + subtitle; trailing content is whatever the caller puts in the row (toggle, value, chevron from NavigationLink).
struct SettingsRowLabel: View {
    let symbol: String
    let title: String
    var subtitle: String? = nil
    var tint: Color = .white
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.body).foregroundStyle(tint).frame(width: 24)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.callout.weight(.medium)).foregroundStyle(.white)
                if let subtitle { Text(subtitle).font(.caption).foregroundStyle(Hopla.Palette.textSecondary) }
            }
        }
    }
}

extension View {
    /// Dark Hopla look for Form/List: hides the system background, uses the Hopla surface for rows.
    func hoplaForm() -> some View {
        self.scrollContentBackground(.hidden)
            .background(Hopla.Palette.background.ignoresSafeArea())
            .listRowSpacing(0)
    }
    /// Row background inside a Hopla form.
    func hoplaRow() -> some View {
        self.listRowBackground(Hopla.Palette.surface)
            .listRowSeparatorTint(Hopla.Palette.separator)
    }
}

// MARK: - Done

/// Success header (Figma B4): gradient check, title, subtitle, optional speed pill.
struct SuccessHeader: View {
    let title: String
    let subtitle: String
    var pill: String? = nil
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "checkmark").font(.system(size: 22, weight: .bold)).foregroundStyle(Hopla.Palette.background)
                .frame(width: 48, height: 48).background(Hopla.Gradient.success, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(.title2, design: .rounded, weight: .bold)).foregroundStyle(.white)
                    .lineLimit(2).minimumScaleFactor(0.8)
                Text(subtitle).font(.subheadline).foregroundStyle(Hopla.Palette.textSecondary)
            }
            Spacer(minLength: 8)
            if let pill {
                Label(pill, systemImage: "bolt.fill").font(.caption.weight(.semibold)).foregroundStyle(Hopla.Palette.device)
                    .padding(.horizontal, 9).padding(.vertical, 5).background(Hopla.Palette.device.opacity(0.14), in: Capsule())
            }
        }
        .accessibilityElement(children: .combine)
    }
}
