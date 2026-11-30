import SwiftUI
import EventKit
import AppIntents

/// Writes busy times (no titles) of the checked calendars for the next 14 days into the App Group,
/// so the Safari extension can show "fits / overlaps" on the review card. Clears it without read access.
enum BusySync {
    static func refresh(days: Int = 14) {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { BusyCache.clear(); return }
        let cal = Calendar.current
        let from = cal.startOfDay(for: .now)
        guard let to = cal.date(byAdding: .day, value: days, to: from) else { return }
        let store = EKEventStore()
        let excluded = CalendarPrefs.excluded
        let calendars = store.calendars(for: .event).filter { !excluded.contains($0.calendarIdentifier) }
        let events = calendars.isEmpty ? [] : store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars))
        let busy = events.filter { !$0.isAllDay && $0.availability != .free }
            .map { BusyInterval(start: $0.startDate.timeIntervalSince1970, end: $0.endDate.timeIntervalSince1970) }
        BusyCache.save(busy, from: from, to: to)
    }
}

/// Which calendars Hopla looks at, and where new events go. Stored on this device only.
enum CalendarPrefs {
    private static let d = UserDefaults.standard
    /// Unchecked calendars (by calendarIdentifier). Stored as "excluded" so calendars added later are on by default.
    static var excluded: Set<String> {
        get { Set(d.stringArray(forKey: "cal.excluded") ?? []) }
        set { d.set(Array(newValue), forKey: "cal.excluded") }
    }
    /// True when every calendar is unchecked (needs full access to know).
    static var allExcluded: Bool {
        let all = EKEventStore().calendars(for: .event)
        return !all.isEmpty && all.allSatisfy { excluded.contains($0.calendarIdentifier) }
    }
    /// Calendar for new events; nil = the system default calendar.
    static var defaultCalendarID: String? {
        get { d.string(forKey: "cal.default") }
        set { d.set(newValue, forKey: "cal.default") }
    }
}

/// Read-only look at the user's day around a new event, so overlaps show up before they tap Add.
/// Needs full calendar access, asked only when the user taps "Show my day". Events stay on this iPhone.
@MainActor final class DayAgenda: ObservableObject {
    struct Item: Identifiable {
        let id: String; let title: String; let start: Date; let end: Date; let color: Color; let allDay: Bool
        func overlaps(_ s: Date, _ e: Date) -> Bool { !allDay && start < e && end > s }
    }
    @Published var items: [Item] = []
    @Published var canRead = EKEventStore.authorizationStatus(for: .event) == .fullAccess
    @Published var denied = false
    let store = EKEventStore()

    func requestAndLoad(day: Date) async {
        if !canRead {
            canRead = (try? await store.requestFullAccessToEvents()) ?? false
            denied = !canRead
        }
        if canRead { load(day: day); BusySync.refresh() }
    }

    func load(day: Date) {
        guard canRead else { return }
        let cal = Calendar.current
        let from = cal.startOfDay(for: day)
        guard let to = cal.date(byAdding: .day, value: 1, to: from) else { return }
        let excluded = CalendarPrefs.excluded
        let calendars = store.calendars(for: .event).filter { !excluded.contains($0.calendarIdentifier) }
        guard !calendars.isEmpty else { items = []; return }   // nil would mean "all calendars"
        let pred = store.predicateForEvents(withStart: from, end: to, calendars: calendars)
        items = store.events(matching: pred)
            .sorted { $0.startDate < $1.startDate }
            .map { Item(id: $0.calendarItemIdentifier, title: $0.title ?? "Busy", start: $0.startDate, end: $0.endDate,
                        color: Color(cgColor: $0.calendar.cgColor), allDay: $0.isAllDay) }
    }
}

/// "Add to Calendar" after a submit. The event is created only after the user taps Add.
/// Write-only access is enough to add; full access is optional and only used to show the day.
struct AddToCalendarView: View {
    @Environment(\.dismiss) var dismiss
    @State var title: String
    @State var start: Date
    @State var durationMin = 60
    @State private var status: String?
    @StateObject private var agenda = DayAgenda()
    let hadTime: Bool

    private var end: Date { start.addingTimeInterval(Double(durationMin) * 60) }

    init(parsed: EventParser.Parsed) {
        _title = State(initialValue: parsed.title)
        _start = State(initialValue: parsed.start ?? Date().addingTimeInterval(3600))
        hadTime = parsed.start != nil
    }

    /// Calendar for this event; starts from Settings → Calendars → "Add new events to".
    @State private var calendarID = CalendarPrefs.defaultCalendarID ?? ""
    @State private var alertMin = 30

    private var newItem: TimelineItem { TimelineItem(id: "new", title: title.isEmpty ? "New event" : title, start: start, end: end, color: Hopla.Palette.pink) }
    private var dayItems: [TimelineItem] {
        agenda.items.map { TimelineItem(id: $0.id, title: $0.title, start: $0.start, end: $0.end, color: $0.color, allDay: $0.allDay) }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    SuccessHeader(title: "Add to your day", subtitle: "\(title) · \(start.formatted(.dateTime.weekday(.abbreviated).day().month()))")
                    dayCard
                    optionsCard
                    if !hadTime { Label("No time was found on the page. Check the start time.", systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote).foregroundStyle(Hopla.Palette.warning) }
                    if let status { Text(status).font(.footnote).foregroundStyle(Hopla.Palette.danger) }
                }
                .padding()
            }
            .hoplaBackground()
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 6) {
                    Button { Task { await add() } } label: { Label("Add to Calendar", systemImage: "calendar.badge.plus") }
                        .buttonStyle(.hoplaPrimary)
                    Button("Not now") { dismiss() }.font(.subheadline.weight(.medium)).foregroundStyle(Hopla.Palette.textSecondary)
                }
                .padding(.horizontal).padding(.bottom, 6)
                .background(Hopla.Palette.background.opacity(0.9))
            }
            .task(id: Calendar.current.startOfDay(for: start)) { agenda.load(day: start) }
            .navigationTitle("Add to Calendar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Cancel")
                }
            }
        }
        .presentationBackground(Hopla.Palette.background)
    }

    /// "Your Friday": the day with existing events, the new block and the overlap banner (Figma B4).
    @ViewBuilder private var dayCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Your \(start.formatted(.dateTime.weekday(.wide)))", systemImage: "calendar").font(Hopla.Font.cardTitle).foregroundStyle(.white)
                Spacer()
            }
            if agenda.canRead {
                DayTimelineView(items: dayItems, newEvent: newItem)
                ConflictBanner(conflicts: dayItems.filter { $0.overlaps(start, end) }, newEvent: newItem)
            } else {
                Text("See what you already have that day before adding it.").font(.subheadline).foregroundStyle(Hopla.Palette.textSecondary)
                Button { Task { await agenda.requestAndLoad(day: start) } } label: { Label("Show my day", systemImage: "calendar.day.timeline.left") }
                    .buttonStyle(.hoplaPill)
                if agenda.denied {
                    Text("Calendar reading is off. You can still add the event.").font(.footnote).foregroundStyle(Hopla.Palette.textSecondary)
                }
            }
            PrivacyNote(text: "Read on this iPhone only. Nothing from your calendar is uploaded.", symbol: "lock.fill")
                .font(.caption)
        }
        .hoplaCard(padding: 14, radius: Hopla.Radius.largeCard)
    }

    /// Title, time, duration, calendar and alert.
    private var optionsCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Title", text: $title).font(.callout.weight(.medium)).foregroundStyle(.white)
            Divider().overlay(Hopla.Palette.separator)
            DatePicker("Starts", selection: $start).foregroundStyle(.white)
            Stepper("Duration: \(durationMin) min", value: $durationMin, in: 15...480, step: 15).foregroundStyle(.white)
            if agenda.canRead {
                LabeledContent("Calendar") {
                    Picker("Calendar", selection: $calendarID) {
                        Text("Default").tag("")
                        ForEach(agenda.store.calendars(for: .event).filter(\.allowsContentModifications), id: \.calendarIdentifier) {
                            Text($0.title).tag($0.calendarIdentifier)
                        }
                    }
                    .labelsHidden()
                }
                .foregroundStyle(.white)
            }
            LabeledContent("Alert") {
                Picker("Alert", selection: $alertMin) {
                    Text("None").tag(0); Text("15 min before").tag(15); Text("30 min before").tag(30); Text("1 hour before").tag(60)
                }
                .labelsHidden()
            }
            .foregroundStyle(.white)
        }
        .hoplaCard(padding: 14)
    }

    func add() async {
        let store = agenda.store
        do {
            let auth = EKEventStore.authorizationStatus(for: .event)
            if auth != .fullAccess && auth != .writeOnly {
                guard try await store.requestWriteOnlyAccessToEvents() else { status = "Calendar access was denied."; return }
            }
            let e = EKEvent(eventStore: store)
            e.title = title; e.startDate = start; e.endDate = end
            if let c = store.calendar(withIdentifier: calendarID.isEmpty ? (CalendarPrefs.defaultCalendarID ?? "") : calendarID), c.allowsContentModifications {
                e.calendar = c
            } else {
                e.calendar = store.defaultCalendarForNewEvents
            }
            if alertMin > 0 { e.addAlarm(EKAlarm(relativeOffset: -Double(alertMin) * 60)) }
            try store.save(e, span: .thisEvent)
            dismiss()
        } catch { status = "Could not add the event: \(error.localizedDescription)" }
    }
}

// MARK: - Calendars settings (like the Calendar app's list)

/// Calendars grouped by account (iCloud, Google, Exchange…) with coloured checkboxes.
/// Unchecked calendars are ignored for overlaps; one writable calendar can be picked for new events.
struct CalendarsSettingsView: View {
    @StateObject private var agenda = DayAgenda()
    @State private var excluded = CalendarPrefs.excluded
    @State private var defaultID = CalendarPrefs.defaultCalendarID ?? ""

    private var all: [EKCalendar] { agenda.canRead ? agenda.store.calendars(for: .event) : [] }
    private var groups: [(title: String, calendars: [EKCalendar])] {
        Dictionary(grouping: all, by: { $0.source.title })
            .map { (title: $0.key, calendars: $0.value.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }) }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }
    private var writable: [EKCalendar] { all.filter(\.allowsContentModifications) }

    var body: some View {
        Form {
            if !agenda.canRead {
                Section {
                    Button { Task { await agenda.requestAndLoad(day: .now) } } label: {
                        Label("Allow reading calendars", systemImage: "calendar")
                    }
                } footer: {
                    Text(agenda.denied
                         ? "Access is off. Turn it on in Settings → Apps → Hopla → Calendars → Full Access."
                         : "Hopla reads your calendars on this iPhone to spot overlaps. Nothing is uploaded.")
                }
                .hoplaRow()
            } else {
                ForEach(groups, id: \.title) { group in
                    Section(group.title.uppercased()) {
                        ForEach(group.calendars, id: \.calendarIdentifier) { c in
                            let on = !excluded.contains(c.calendarIdentifier)
                            Button { toggle(c.calendarIdentifier) } label: {
                                HStack(spacing: 12) {
                                    CalendarCheckbox(color: Color(cgColor: c.cgColor), on: on)
                                    Text(c.title).foregroundStyle(.primary)
                                }
                            }
                            .accessibilityLabel(c.title)
                            .accessibilityValue(on ? "On" : "Off")
                            .accessibilityAddTraits(.isToggle)
                        }
                    }
                    .hoplaRow()
                }
                Section {
                    Picker("Add new events to", selection: $defaultID) {
                        Text("Default (\(agenda.store.defaultCalendarForNewEvents?.title ?? "—"))").tag("")
                        ForEach(writable, id: \.calendarIdentifier) { Text($0.title).tag($0.calendarIdentifier) }
                    }
                } footer: {
                    Text("Unchecked calendars are ignored when Hopla looks for overlaps. Calendars stay on this iPhone.")
                }
                .hoplaRow()
            }
        }
        .hoplaForm()
        .navigationTitle("Calendars")
        .onChange(of: defaultID) { CalendarPrefs.defaultCalendarID = defaultID.isEmpty ? nil : defaultID }
    }

    private func toggle(_ id: String) {
        if excluded.contains(id) { excluded.remove(id) } else { excluded.insert(id) }
        CalendarPrefs.excluded = excluded
        BusySync.refresh()
    }
}

/// Square checkbox in the calendar's colour, as in the Calendar app.
struct CalendarCheckbox: View {
    let color: Color
    let on: Bool
    var body: some View {
        RoundedRectangle(cornerRadius: 5)
            .fill(on ? color : color.opacity(0.35))
            .frame(width: 22, height: 22)
            .overlay { if on { Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(.white) } }
    }
}

// MARK: - Siri / Shortcuts

struct AskSafariAgentIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask Hopla"
    static let description = IntentDescription("Opens a site in Safari and lets the on-device agent do a task there. You confirm before anything is sent.")
    static let openAppWhenRun = true

    @Parameter(title: "Goal", requestValueDialog: IntentDialog("What should Hopla do?")) var goal: String
    @Parameter(title: "Website") var url: URL?

    static var parameterSummary: some ParameterSummary { Summary("Ask Hopla to \(\.$goal) on \(\.$url)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        if let url {
            PendingTask.create(url: url.absoluteString, goal: goal)
            await UIApplication.shared.open(SafariLink.url(url.absoluteString) ?? url)
        } else if let link = URL(string: "safariagent://new?goal=\(goal.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")") {
            // No site given: open the app's New task with the goal filled in.
            await UIApplication.shared.open(link)
        }
        return .result()
    }
}

struct SafariAgentShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        // Siri: "Hey Siri, ask Hopla" → "What should Hopla do?" → the goal is dictated as the answer.
        // Phrases must contain the app name; free-text goals can't be part of the phrase itself.
        AppShortcut(intent: AskSafariAgentIntent(),
                    phrases: ["Ask \(.applicationName)",
                              "\(.applicationName), fill this form",
                              "Fill a form with \(.applicationName)",
                              "Sign me up with \(.applicationName)",
                              "Run a task with \(.applicationName)"],
                    shortTitle: "Ask Hopla", systemImageName: "wand.and.sparkles")
    }
}
