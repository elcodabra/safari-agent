import SwiftUI

/// First run (Figma B-S1 Welcome + B-O1…O4): voice → privacy → Safari extension → calendar (optional) → try it.
struct OnboardingView: View {
    @EnvironmentObject var model: AppModel
    @StateObject private var agenda = DayAgenda()
    @State private var page = 0
    private let last = 4

    var body: some View {
        VStack(spacing: 0) {
            TabView(selection: $page) {
                welcome.tag(0)
                privacy.tag(1)
                extensionStep.tag(2)
                calendar.tag(3)
                tryIt.tag(4)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))

            pageDots.padding(.bottom, 16)
            actions.padding(.horizontal, 24).padding(.bottom, 8)
        }
        .hoplaBackground(glow: true)
        .animation(.easeInOut, value: page)
    }

    // MARK: Pages

    private var welcome: some View {
        step(title: "Hi, I’m Hopla",
             text: "Tell me what you want on a web page. I pick the right option and fill the form. You always press Submit.") {
            VStack(spacing: 18) {
                OrbView(size: 130, symbol: "mic.fill")
                VStack(alignment: .leading, spacing: 8) {
                    example("ticket", "“Sign me up for the AI workshop after 15:00”")
                    example("doc.text", "“Fill this with my details”")
                    example("character.bubble", "“Заполни, тут всё по-испански”")
                }
            }
        }
    }

    private var privacy: some View {
        step(title: "Private by default",
             text: "The model runs on your iPhone. Your name, email and phone never leave it. If there’s no on-device model, Gemini helps, but it only sees field labels.") {
            VStack(spacing: 16) {
                Image(systemName: "lock.fill").font(.system(size: 40, weight: .semibold)).foregroundStyle(Hopla.Palette.background)
                    .frame(width: 96, height: 96).background(Hopla.Gradient.success, in: Circle())
                HStack(spacing: 8) { EngineBadge(engine: .device); EngineBadge(engine: .cloud) }
                Text("Cloud fallback: labels only").font(.footnote).foregroundStyle(Hopla.Palette.textSecondary)
            }
        }
    }

    private var extensionStep: some View {
        step(title: "Turn on the Safari extension",
             text: "Two toggles, once. Then tap aA on any page and choose Hopla.") {
            VStack(alignment: .leading, spacing: 0) {
                settingsRow(1, "Settings → Apps → Safari → Extensions", trailing: Image(systemName: "chevron.right"))
                Divider().overlay(Hopla.Palette.separator)
                settingsRow(2, "Hopla → On", trailing: Image(systemName: "checkmark.circle.fill").foregroundStyle(Hopla.Palette.device))
                Divider().overlay(Hopla.Palette.separator)
                settingsRow(3, "All Websites → Allow", trailing: Image(systemName: "checkmark.circle.fill").foregroundStyle(Hopla.Palette.device))
            }
            .hoplaCard(padding: 0)
            .padding(.horizontal, 8)
        }
    }

    private var calendar: some View {
        step(title: "See your day before you sign up",
             text: "Hopla can read your calendar on this iPhone to pick slots that fit and warn about overlaps. Events are never uploaded.") {
            VStack(spacing: 10) {
                DayEventsCard(title: "Fri", items: BlocksGallery.events.prefix(3).map { $0 } + [BlocksGallery.newEvent], limit: 4)
                    .padding(.horizontal, 24)
                if agenda.canRead {
                    PrivacyNote(text: "Calendar connected · read on device", symbol: "checkmark.circle.fill")
                } else if agenda.denied {
                    Text("Calendar reading is off. You can turn it on later in Settings.").font(.footnote).foregroundStyle(Hopla.Palette.textSecondary)
                }
            }
        }
    }

    private var tryIt: some View {
        step(title: "Try it in 30 seconds",
             text: "Open any https page in Safari, tap aA → Hopla → Try demo. The demo page is built in: run the suggested task and confirm on the review screen. It uses sample data.") {
            OrbView(size: 110, symbol: "sparkles")
        }
    }

    // MARK: Bottom actions

    @ViewBuilder private var actions: some View {
        VStack(spacing: 4) {
            switch page {
            case 2:
                Button("Open Settings") { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                    .buttonStyle(.hoplaPrimary)
                Button("I’ve done it") { page += 1 }.buttonStyle(.hoplaSecondary)
            case 3:
                Button { Task { await agenda.requestAndLoad(day: .now); page += 1 } } label: { Label("Connect calendar", systemImage: "calendar") }
                    .buttonStyle(.hoplaPrimary)
                Button("Not now · only add events") { page += 1 }.buttonStyle(.hoplaSecondary)
            case last:
                Button("Open Safari") { if let u = URL(string: "https://www.apple.com") { UIApplication.shared.open(u) } }
                    .buttonStyle(.hoplaSecondary)
                Button("Start") { model.settings.onboarded = true; model.saveSettings() }.buttonStyle(.hoplaPrimary)
            default:
                Button(page == 0 ? "Get started" : "Continue") { page += 1 }.buttonStyle(.hoplaPrimary)
                Button("Skip") { page = last }.font(.subheadline.weight(.medium)).foregroundStyle(Hopla.Palette.textSecondary).padding(.vertical, 10)
            }
        }
    }

    private var pageDots: some View {
        HStack(spacing: 6) {
            ForEach(0...last, id: \.self) { i in
                Capsule().fill(i == page ? AnyShapeStyle(Hopla.Gradient.accent) : AnyShapeStyle(Color.white.opacity(0.25)))
                    .frame(width: i == page ? 22 : 7, height: 7)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(page + 1) of \(last + 1)")
    }

    // MARK: Helpers

    private func step(title: String, text: String, @ViewBuilder art: () -> some View) -> some View {
        VStack(spacing: 18) {
            Spacer(minLength: 0)
            art()
            Text(title).font(Hopla.Font.screenTitle).foregroundStyle(.white).multilineTextAlignment(.center)
            Text(text).font(.callout).foregroundStyle(Hopla.Palette.textSecondary).multilineTextAlignment(.center)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 28)
    }

    private func example(_ symbol: String, _ text: String) -> some View {
        Label { Text(text).font(.subheadline.weight(.medium)).foregroundStyle(.white).fixedSize(horizontal: false, vertical: true) } icon: {
            Image(systemName: symbol).foregroundStyle(Hopla.Palette.coral)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Hopla.Palette.fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func settingsRow(_ n: Int, _ text: String, trailing: some View) -> some View {
        HStack(spacing: 12) {
            Text("\(n)").font(.footnote.weight(.bold)).foregroundStyle(.white)
                .frame(width: 26, height: 26).background(Hopla.Gradient.accent, in: Circle())
            Text(text).font(.subheadline.weight(.medium)).foregroundStyle(.white)
            Spacer()
            trailing.font(.subheadline)
        }
        .padding(14)
    }
}
