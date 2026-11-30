import SwiftUI

/// Blocks with sample data, to compare with Figma. Debug: launch with `-galleryBlocks` (add `-galleryBottom` to scroll down).
struct BlocksGallery: View {
    @State private var text = ""

    static func at(_ h: Int, _ m: Int = 0) -> Date {
        Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: .now) ?? .now
    }
    static let events: [TimelineItem] = [
        .init(id: "1", title: "Lunch with Marta", start: at(13, 30), end: at(14, 30), color: Color(hex: "FF9F0A"), calendar: "Personal"),
        .init(id: "2", title: "Team sync", start: at(15), end: at(16), color: Color(hex: "64D2FF"), calendar: "Work"),
        .init(id: "3", title: "Gym", start: at(17, 30), end: at(18, 30), color: Color(hex: "FF9F0A"), calendar: "Personal"),
        .init(id: "4", title: "Dinner at home", start: at(19, 30), end: at(20, 30), color: Color(hex: "FFD60A"), calendar: "Family"),
    ]
    static let newEvent = TimelineItem(id: "new", title: "Agentes con LLM", start: at(16), end: at(18), color: Hopla.Palette.pink)

    static let sessions: [Session] = {
        let now = Date.now.timeIntervalSince1970 * 1000
        let json = """
        [{"id":"a","goal":"Sign me up for the AI workshop after 15:00","status":"submitted","host":"ai-week.es","startedAt":\(now - 3_600_000),"updatedAt":\(now - 3_591_600),
          "plan":{"itemKind":"workshop"},
          "steps":[{"n":1,"action":"click","label":"Agentes con LLM · 16:00","ms":1856,"modelMs":1200,"engine":"device"},
                   {"n":2,"action":"type","label":"Correo electrónico","ms":513,"modelMs":400,"engine":"cloud"},
                   {"n":3,"action":"type","label":"Empresa","ms":120}]},
         {"id":"b","goal":"Fill the trial-class form","status":"needs_help","host":"escuela.es","message":"1 field","startedAt":\(now - 7_200_000)},
         {"id":"c","goal":"Workshop after 15:00","status":"failed","host":"ai-week.es","message":"No matching item","startedAt":\(now - 90_000_000)}]
        """
        return (try? JSONDecoder().decode([Session].self, from: Data(json.utf8))) ?? []
    }()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SuccessHeader(title: "You’re registered", subtitle: "Agentes con LLM · Fri 4 Dec", pill: "1.2 s")

                VStack(alignment: .leading, spacing: 10) {
                    Label("Your Friday", systemImage: "calendar").font(Hopla.Font.cardTitle).foregroundStyle(.white)
                    DayTimelineView(items: Self.events, newEvent: Self.newEvent)
                    ConflictBanner(conflicts: Self.events.filter { $0.overlaps(Self.newEvent.start, Self.newEvent.end) }, newEvent: Self.newEvent)
                }
                .hoplaCard(padding: 14, radius: Hopla.Radius.largeCard)

                SectionLabel(text: "Chat")
                UserBubble(text: "What do I have on Friday?", voice: true)
                AgentMessage(text: "Friday has 4 events; you’re free 16:00–17:30.") {
                    DayEventsCard(title: "Fri 4 Dec", subtitle: "from 6 calendars", items: Self.events)
                }
                UserBubble(text: "Sign me up again on lu.ma")
                AgentMessage(text: "Ready on lu.ma. Tap Start to open it in Safari; you’ll review everything before Submit.") {
                    TaskActionCard(host: "lu.ma", goal: "Sign me up again on lu.ma", note: "Same page as your last task there", onStart: {}, onCancel: {})
                }
                ChatNote(text: "Submitted · added to Family calendar", symbol: "checkmark", color: Hopla.Palette.device)
                ComposerBar(text: $text, onMic: {}, onSend: {})

                SectionLabel(text: "History")
                SuggestionBanner(title: "Fridays on lu.ma", subtitle: "You signed up 3 weeks in a row") {}
                VStack(spacing: 0) {
                    ForEach(Self.sessions) { s in HistoryRow(session: s).padding(.vertical, 10); Divider().overlay(Hopla.Palette.separator) }
                }
                .hoplaCard(padding: 14)

                SectionLabel(text: "Steps")
                VStack(spacing: 12) { ForEach(Array((Self.sessions.first?.steps ?? []).enumerated()), id: \.offset) { StepRow(step: $0.element) } }
                    .hoplaCard(padding: 14)
            }
            .padding(20)
        }
        .defaultScrollAnchor(ProcessInfo.processInfo.arguments.contains("-galleryBottom") ? .bottom : .top)
        .hoplaBackground()
    }
}

#Preview { BlocksGallery().preferredColorScheme(.dark) }
