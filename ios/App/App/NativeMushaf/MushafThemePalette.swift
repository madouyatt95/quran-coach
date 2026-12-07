// Visual Ambiance System (3 Premium Mushaf Themes: Médine Ivoire, Parchemin Royal, Nuit Émeraude OLED)
// + Paper grain & open-book spine visual effects + 60fps Live Voice Waveform component
import QvpKit
import SwiftUI

enum MushafAmbiance: String, CaseIterable, Identifiable {
    case ivory = "ivory"
    case royalSepia = "sepia"
    case nightEmerald = "night"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ivory: return "Médine Ivoire"
        case .royalSepia: return "Parchemin Royal"
        case .nightEmerald: return "Nuit Émeraude"
        }
    }

    var shortName: String {
        switch self {
        case .ivory: return "Ivoire"
        case .royalSepia: return "Sépia"
        case .nightEmerald: return "Nuit"
        }
    }

    var icon: String {
        switch self {
        case .ivory: return "sun.max.fill"
        case .royalSepia: return "book.closed.fill"
        case .nightEmerald: return "moon.stars.fill"
        }
    }

    var qvpThemeKey: String {
        switch self {
        case .ivory: return "light"
        case .royalSepia: return "sepia"
        case .nightEmerald: return "dark"
        }
    }

    var colorScheme: ColorScheme {
        self == .nightEmerald ? .dark : .light
    }

    var bgColor: Color {
        switch self {
        case .ivory: return Color(red: 0.965, green: 0.945, blue: 0.902)
        case .royalSepia: return Color(red: 0.910, green: 0.855, blue: 0.750)
        case .nightEmerald: return Color(red: 0.055, green: 0.075, blue: 0.070)
        }
    }

    var paperColor: Color {
        switch self {
        case .ivory: return Color(red: 0.996, green: 0.992, blue: 0.968)
        case .royalSepia: return Color(red: 0.953, green: 0.906, blue: 0.812)
        case .nightEmerald: return Color(red: 0.095, green: 0.125, blue: 0.118)
        }
    }

    var cardSurface: Color {
        switch self {
        case .ivory: return Color(red: 0.980, green: 0.964, blue: 0.932)
        case .royalSepia: return Color(red: 0.945, green: 0.892, blue: 0.795)
        case .nightEmerald: return Color(red: 0.115, green: 0.155, blue: 0.145)
        }
    }

    var accentGold: Color {
        switch self {
        case .ivory: return Color(red: 0.42, green: 0.31, blue: 0.14)
        case .royalSepia: return Color(red: 0.38, green: 0.25, blue: 0.10)
        case .nightEmerald: return Color(red: 0.86, green: 0.74, blue: 0.46)
        }
    }

    var emerald: Color {
        switch self {
        case .nightEmerald: return Color(red: 0.24, green: 0.78, blue: 0.50)
        default: return Color(red: 0.13, green: 0.56, blue: 0.30)
        }
    }

    var trackBlue: Color {
        switch self {
        case .nightEmerald: return Color(red: 0.34, green: 0.65, blue: 0.98)
        default: return Color(red: 0.12, green: 0.44, blue: 0.90)
        }
    }

    var coral: Color {
        switch self {
        case .nightEmerald: return Color(red: 0.95, green: 0.38, blue: 0.35)
        default: return Color(red: 0.84, green: 0.22, blue: 0.20)
        }
    }

    var amber: Color {
        switch self {
        case .nightEmerald: return Color(red: 0.95, green: 0.66, blue: 0.24)
        default: return Color(red: 0.82, green: 0.47, blue: 0.08)
        }
    }

    var primaryText: Color {
        self == .nightEmerald ? Color(red: 0.93, green: 0.91, blue: 0.86) : Color(red: 0.18, green: 0.15, blue: 0.11)
    }

    var subtleSurface: Color {
        self == .nightEmerald ? Color.white.opacity(0.08) : Color.white.opacity(0.68)
    }

    var bottomReciteBarBg: Color {
        self == .nightEmerald
            ? Color(red: 0.09, green: 0.22, blue: 0.16).opacity(0.95)
            : Color(red: 0.80, green: 0.91, blue: 0.82).opacity(0.94)
    }

    var maskBlockRGBA: UInt32 {
        switch self {
        case .ivory: return 0xe6dec9ff
        case .royalSepia: return 0xd9c7a4ff
        case .nightEmerald: return 0x24332eff
        }
    }

    var qvpInkRGBA: UInt32 {
        switch self {
        case .ivory: return 0x231f20ff
        case .royalSepia: return 0x3b2a14ff
        case .nightEmerald: return 0xebe5d8ff
        }
    }

    var qvpPaperRGBA: UInt32 {
        switch self {
        case .ivory: return 0xfffdf7ff
        case .royalSepia: return 0xf3e7cfff
        case .nightEmerald: return 0x18201eff
        }
    }
}

// MARK: - 3 Native Visual Styles for Mushaf Fantôme (Brume / Cartouche / Invisible)

enum GhostMaskVisualStyle: String, CaseIterable, Identifiable {
    case blur = "blur"
    case block = "block"
    case hide = "hide"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .blur: return "Brume douce"
        case .block: return "Cartouche"
        case .hide: return "Invisible pur"
        }
    }

    var qvpMode: MaskMode {
        switch self {
        case .blur: return .blur
        case .block: return .block
        case .hide: return .hide
        }
    }
}

// MARK: - 60fps Live Voice Waveform Equalizer

struct LiveVoiceWaveformView: View {
    let level: Double      // 0.0 ... 1.0 real-time mic RMS
    let tint: Color
    let active: Bool

    private let weights: [Double] = [0.35, 0.62, 0.88, 1.0, 0.78, 0.94, 0.56, 0.38]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !active)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2.5) {
                ForEach(0..<weights.count, id: \.self) { i in
                    let wave = 0.5 + 0.5 * sin(t * 7.5 + Double(i) * 0.95)
                    let energy = active ? max(0.14, min(1.0, (0.18 + level * 1.15) * weights[i] * (0.65 + 0.35 * wave))) : 0.14
                    Capsule()
                        .fill(tint.opacity(active ? 0.88 : 0.30))
                        .frame(width: 2.8, height: CGFloat(4 + energy * 16))
                }
            }
            .frame(height: 20)
        }
    }
}

// MARK: - Open Book Central Spine Shadow (for iPhone Duo Double-Page Spread)

struct BookSpineOverlay: View {
    let isDark: Bool

    var body: some View {
        HStack(spacing: 0) {
            LinearGradient(
                colors: [.clear, Color.black.opacity(isDark ? 0.34 : 0.11)],
                startPoint: .leading,
                endPoint: .trailing
            )
            .frame(width: 18)

            Rectangle()
                .fill(Color.black.opacity(isDark ? 0.48 : 0.16))
                .frame(width: 1)

            LinearGradient(
                colors: [Color.black.opacity(isDark ? 0.28 : 0.08), .clear],
                startPoint: .leading,
                endPoint: .trailing
            )
            .frame(width: 18)
        }
        .allowsHitTesting(false)
    }
}
