import SwiftUI

/// All shared components on one screen, to compare with Figma.
/// Debug builds: launch with `-designGallery` to open it instead of the app.
struct DesignGallery: View {
    @State private var chip = "3–5"
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack { Wordmark(size: 30); Spacer(); EngineBadge(engine: .device); EngineBadge(engine: .cloud) }

                HStack(spacing: 24) {
                    OrbView(size: 110, symbol: "mic.fill")
                    VStack(spacing: 16) { OrbView(size: 44, glow: false); OrbView(size: 26, glow: false) }
                }
                .frame(maxWidth: .infinity)

                Text("What should I fill?").font(Hopla.Font.hero).foregroundStyle(.white)
                Text("Settings").font(Hopla.Font.screenTitle).foregroundStyle(.white)

                SectionLabel(text: "Buttons")
                Button("Add to Calendar", systemImage: "calendar") {}.buttonStyle(.hoplaPrimary)
                Button("Not now") {}.buttonStyle(.hoplaSecondary)
                HStack { Button("Sign me up") {}.buttonStyle(.hoplaPillProminent); Button("Open page") {}.buttonStyle(.hoplaPill); CircleIconButton(symbol: "xmark", label: "Close") {} }

                SectionLabel(text: "Chips and tags")
                HStack { ForEach(["1–2", "3–5", "5+"], id: \.self) { c in HoplaChip(title: c, selected: chip == c) { chip = c } } }
                HStack { TagPill(text: "Fits · after Team sync", color: Hopla.Palette.device); TagPill(text: "1 overlap", color: Hopla.Palette.warning); TagPill(text: "Paused", color: Hopla.Palette.warning) }
                PrivacyNote(text: "Nothing sent yet. Values never left your iPhone.")

                SectionLabel(text: "Card with events")
                VStack(alignment: .leading, spacing: 10) {
                    Label("Fri 4 Dec", systemImage: "calendar").font(.footnote.weight(.semibold)).foregroundStyle(.white)
                    EventRow(title: "Lunch with Marta", time: "13:30–14:30 · Family", color: Color(hex: "FFC53D"))
                    EventRow(title: "Team sync", time: "15:00–16:00 · Work", color: Color(hex: "C64BEB"))
                    EventRow(title: "Gym", time: "17:30–18:30 · Family", color: Color(hex: "FF9F0A"), flag: ("Overlaps", Hopla.Palette.danger))
                }
                .hoplaCard()

                SectionLabel(text: "Status")
                HStack(spacing: 12) { StatusIcon(status: .submitted); StatusIcon(status: .needsYou); StatusIcon(status: .failed); StatusIcon(status: .stopped) }

                SectionLabel(text: "Frequent tasks")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        TaskCard(symbol: "ticket", title: "Join an event", example: "“AI workshop after 15:00”")
                        TaskCard(symbol: "doc.text", title: "Fill from profile", example: "“Fill this with my details”", tint: Color(hex: "16324A"))
                        TaskCard(symbol: "calendar", title: "Book a slot", example: "“Table for 2 at 20:30”", tint: Color(hex: "4A2A16"))
                    }
                }
            }
            .padding(20)
        }
        .defaultScrollAnchor(ProcessInfo.processInfo.arguments.contains("-galleryBottom") ? .bottom : .top)
        .hoplaBackground(glow: true)
        .preferredColorScheme(.dark)
    }
}

#Preview { DesignGallery() }
