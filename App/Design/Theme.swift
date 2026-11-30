import SwiftUI

/// Hopla design tokens (Figma: "Safari Agent — Hackathon UI" → page "B · Voice Orb").
/// The app is dark-only; the root view sets `.preferredColorScheme(.dark)`.
enum Hopla {
    // MARK: Colors
    enum Palette {
        static let background = Color(hex: "0B0B10")      // screen background
        static let surface = Color(hex: "15151C")         // cards, grouped rows
        static let surfaceRaised = Color(hex: "17171F")   // HUD, sheets on top of content
        static let stroke = Color.white.opacity(0.08)     // hairline around cards
        static let separator = Color.white.opacity(0.06)  // between rows inside a card
        static let fill = Color.white.opacity(0.08)       // chips, inputs, secondary buttons
        static let fillStrong = Color.white.opacity(0.12) // round icon buttons

        static let coral = Color(hex: "FF7A45")           // accent start (links, selected tab)
        static let pink = Color(hex: "FF3D77")            // accent end
        static let violet = Color(hex: "8B5CF6")          // orb only

        static let device = Color(hex: "32D74B")          // on-device engine, success, privacy notes
        static let cloud = Color(hex: "409CFF")           // cloud engine (Gemini)
        static let warning = Color(hex: "FF9F0A")         // calendar overlaps, "needs you"
        static let danger = Color(hex: "FF453A")          // conflicts, destructive

        static let textPrimary = Color.white
        static let textSecondary = Color.white.opacity(0.66) // ≥ 66 % keeps 4.5:1 on the background
        static let textTertiary = Color.white.opacity(0.5)
    }

    // MARK: Gradients
    enum Gradient {
        /// Primary buttons, user chat bubbles, "new" calendar block.
        static let accent = LinearGradient(colors: [Palette.coral, Palette.pink], startPoint: .leading, endPoint: .trailing)
        /// The orb.
        static let orb = AngularGradient(colors: [Palette.coral, Palette.pink, Palette.violet, Palette.coral], center: .center)
        /// Soft glow behind the orb and on onboarding backgrounds.
        static let glow = LinearGradient(colors: [Palette.coral, Palette.violet], startPoint: .topLeading, endPoint: .bottomTrailing)
        /// Success circle.
        static let success = LinearGradient(colors: [Palette.device, Color(hex: "0FB5AE")], startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    // MARK: Shape
    enum Radius {
        static let row: CGFloat = 14
        static let card: CGFloat = 18
        static let largeCard: CGFloat = 24
        static let sheet: CGFloat = 34
    }

    // MARK: Typography (Dynamic Type text styles; rounded design for display text)
    enum Font {
        static let hero = SwiftUI.Font.system(.largeTitle, design: .rounded, weight: .bold)   // "What should I fill?"
        static let screenTitle = SwiftUI.Font.system(.title, design: .rounded, weight: .bold) // "Settings", "History"
        static let cardTitle = SwiftUI.Font.system(.headline, design: .rounded, weight: .semibold)
        static let button = SwiftUI.Font.system(.headline, design: .rounded, weight: .semibold)
        static let body = SwiftUI.Font.callout
        static let rowTitle = SwiftUI.Font.callout.weight(.medium)
        static let meta = SwiftUI.Font.caption
        static let sectionLabel = SwiftUI.Font.caption.weight(.semibold)
    }
}

extension Color {
    /// "FF7A45" or "#FF7A45".
    init(hex: String) {
        let s = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        let v = UInt64(s, radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

// MARK: - Shared modifiers

extension View {
    /// Card surface: dark fill, 18 pt corners, hairline stroke.
    func hoplaCard(padding: CGFloat = 14, radius: CGFloat = Hopla.Radius.card) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Hopla.Palette.surface, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Hopla.Palette.stroke))
    }

    /// Full-screen Hopla background, optionally with the soft coloured glow used on hero screens.
    func hoplaBackground(glow: Bool = false) -> some View {
        self.background {
            ZStack {
                Hopla.Palette.background
                if glow {
                    Ellipse()
                        .fill(LinearGradient(colors: [Color(hex: "3B1C6B"), Color(hex: "5A1E3A")], startPoint: .topLeading, endPoint: .bottomTrailing))
                        .frame(width: 480, height: 440)
                        .blur(radius: 120)
                        .opacity(0.5)
                        .offset(y: -120)
                        .accessibilityHidden(true)
                }
            }
            .ignoresSafeArea()
        }
    }
}
