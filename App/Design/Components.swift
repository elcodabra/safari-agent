import SwiftUI

// Shared Hopla components (Figma page "B · Voice Orb" and "01 · Components").

// MARK: - Orb

/// The voice orb: angular coral → pink → violet gradient with a soft highlight and an optional glow.
/// `active` makes it breathe (skipped when Reduce Motion is on).
struct OrbView: View {
    var size: CGFloat = 150
    var glow = true
    var active = false
    var symbol: String? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var breathe = false

    var body: some View {
        ZStack {
            if glow {
                Circle()
                    .fill(Hopla.Gradient.glow)
                    .frame(width: size * 1.2, height: size * 1.2)
                    .blur(radius: size * 0.3)
                    .opacity(0.55)
            }
            Circle()
                .fill(Hopla.Gradient.orb)
                .overlay(
                    Circle().fill(RadialGradient(colors: [.white.opacity(0.5), .white.opacity(0)], center: .center, startRadius: 0, endRadius: size / 2))
                )
                .frame(width: size, height: size)
                .scaleEffect(breathe ? 1.06 : 1)
            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.26, weight: .medium))
                    .foregroundStyle(.white)
            }
        }
        .frame(width: size * (glow ? 1.5 : 1), height: size * (glow ? 1.5 : 1))
        .onAppear { animate() }
        .onChange(of: active) { animate() }
        .accessibilityHidden(symbol == nil)
    }

    private func animate() {
        guard active, !reduceMotion else { withAnimation(.easeOut(duration: 0.2)) { breathe = false }; return }
        withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { breathe = true }
    }
}

// MARK: - Engine badge

enum Engine: String { case device, cloud }

/// Green "On device" / blue "Cloud · Gemini" chip shown on every step and in headers.
struct EngineBadge: View {
    let engine: Engine
    var body: some View {
        let device = engine == .device
        let tint = device ? Hopla.Palette.device : Hopla.Palette.cloud
        Label(device ? "On device" : "Cloud · Gemini", systemImage: device ? "iphone" : "cloud")
            .labelStyle(.titleAndIcon)
            .fixedSize()
            .font(.caption.weight(.semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(tint.opacity(0.16), in: Capsule())
    }
}

// MARK: - Buttons

/// Gradient capsule. Full width by default (bottom actions).
struct HoplaPrimaryButtonStyle: ButtonStyle {
    var fullWidth = true
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Hopla.Font.button)
            .foregroundStyle(.white)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .padding(.vertical, 16).padding(.horizontal, 20)
            .background(Hopla.Gradient.accent, in: Capsule())
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
    }
}

/// Translucent capsule for secondary actions ("Cancel", "Share recipe").
struct HoplaSecondaryButtonStyle: ButtonStyle {
    var fullWidth = true
    var destructive = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.callout.weight(.semibold))
            .foregroundStyle(destructive ? Hopla.Palette.danger : .white)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .padding(.vertical, 14).padding(.horizontal, 18)
            .background(destructive ? Hopla.Palette.danger.opacity(0.12) : Hopla.Palette.fill, in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Small rounded-rect action used inside cards ("Sign me up", "Open page").
struct HoplaPillButtonStyle: ButtonStyle {
    var prominent = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(prominent ? AnyShapeStyle(Hopla.Gradient.accent) : AnyShapeStyle(Hopla.Palette.fill))
            }
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

extension ButtonStyle where Self == HoplaPrimaryButtonStyle {
    static var hoplaPrimary: HoplaPrimaryButtonStyle { .init() }
}
extension ButtonStyle where Self == HoplaSecondaryButtonStyle {
    static var hoplaSecondary: HoplaSecondaryButtonStyle { .init() }
}
extension ButtonStyle where Self == HoplaPillButtonStyle {
    static var hoplaPill: HoplaPillButtonStyle { .init() }
    static var hoplaPillProminent: HoplaPillButtonStyle { .init(prominent: true) }
}

// MARK: - Chips

/// Quick answer / quick task chip. Selected = white with dark text.
struct HoplaChip: View {
    let title: String
    var selected = false
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(selected ? Hopla.Palette.background : .white)
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(selected ? AnyShapeStyle(Color.white) : AnyShapeStyle(Hopla.Palette.fill), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Small coloured tag: "Fits · after Team sync", "1 overlap", "Paused".
struct TagPill: View {
    let text: String
    var color: Color = .white
    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(color.opacity(0.16), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

// MARK: - Labels

/// Uppercase grouped-section label ("PROFILES", "AI MODEL").
struct SectionLabel: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(Hopla.Font.sectionLabel)
            .tracking(0.3)
            .foregroundStyle(Hopla.Palette.textSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Green privacy line with a lock / shield ("Nothing sent yet. Values never left your iPhone.").
struct PrivacyNote: View {
    let text: String
    var symbol = "lock.fill"
    var body: some View {
        Label(text, systemImage: symbol)
            .font(.footnote.weight(.medium))
            .foregroundStyle(Hopla.Palette.device)
    }
}

// MARK: - Status

enum TaskStatus {
    case submitted, needsYou, failed, stopped
    init(sessionStatus s: String) {
        switch s {
        case "submitted", "done": self = .submitted
        case "needs_help", "handoff", "confirm", "running", "ask", "review": self = .needsYou
        case "stopped", "cancelled": self = .stopped
        default: self = .failed
        }
    }
    var symbol: String { switch self { case .submitted: "checkmark"; case .needsYou: "person.fill"; case .failed: "xmark"; case .stopped: "stop.fill" } }
    var color: Color { switch self { case .submitted: Hopla.Palette.device; case .needsYou: Hopla.Palette.warning; case .failed: Hopla.Palette.danger; case .stopped: .white } }
    var label: String { switch self { case .submitted: "Submitted"; case .needsYou: "Needs you"; case .failed: "Failed"; case .stopped: "Stopped" } }
}

/// Tinted circle with a status symbol (History rows, step lists).
struct StatusIcon: View {
    let status: TaskStatus
    var size: CGFloat = 30
    var body: some View {
        Image(systemName: status.symbol)
            .font(.system(size: size * 0.42, weight: .bold))
            .foregroundStyle(status.color)
            .frame(width: size, height: size)
            .background(status.color.opacity(0.16), in: Circle())
            .accessibilityLabel(status.label)
    }
}

// MARK: - Calendar

/// One calendar event: colour bar, title, time, optional flag ("Overlaps").
struct EventRow: View {
    let title: String
    let time: String
    let color: Color
    var flag: (text: String, color: Color)? = nil
    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 3, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                Text(time).font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
            }
            Spacer(minLength: 8)
            if let flag { TagPill(text: flag.text, color: flag.color) }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Frequent task card

/// Gradient card on Home: icon, title and an example phrase that teaches what to say.
struct TaskCard: View {
    let symbol: String
    let title: String
    let example: String
    var tint: Color = Color(hex: "3A1D52")
    var action: () -> Void = {}
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading) {
                Image(systemName: symbol)
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(.white.opacity(0.12), in: Circle())
                Spacer(minLength: 12)
                Text(title).font(Hopla.Font.cardTitle).foregroundStyle(.white).lineLimit(2)
                Text(example).font(.footnote).foregroundStyle(.white.opacity(0.66)).lineLimit(2)
            }
            .padding(16)
            .frame(width: 148, height: 168, alignment: .leading)
            .background(LinearGradient(colors: [tint, Color(hex: "1A1A26")], startPoint: .topLeading, endPoint: .bottomTrailing),
                        in: RoundedRectangle(cornerRadius: 26, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Hopla.Palette.stroke))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Example: \(example)")
    }
}

// MARK: - Brand

/// "hopla●" wordmark: rounded heavy lowercase with the orb as the dot.
struct Wordmark: View {
    var size: CGFloat = 24
    var body: some View {
        HStack(alignment: .lastTextBaseline, spacing: size * 0.05) {
            Text("hopla").font(.system(size: size, weight: .heavy, design: .rounded)).tracking(-size * 0.02).foregroundStyle(.white)
            Circle().fill(Hopla.Gradient.orb).frame(width: size * 0.27, height: size * 0.27)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Hopla")
    }
}

/// Round icon button (close, stop, avatar) — system button so it keeps tap target and highlight.
struct CircleIconButton: View {
    let symbol: String
    var label: String
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 15, weight: .semibold))
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
        .tint(.white)
        .accessibilityLabel(label)
    }
}
