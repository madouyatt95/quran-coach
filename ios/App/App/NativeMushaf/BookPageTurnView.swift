// True 120fps ProMotion 3D Physical Book Page-Turn Animation + Realistic Spine & Stacked Paper Edges
// Driven by TimelineView(.animation) so EVERY single frame (0° -> 90° -> 180°) renders smoothly
// with zero SwiftUI state-branch skipping!
import SwiftUI
import UIKit

struct PageTurnAnimationState: Equatable {
    let id = UUID()
    let direction: Int          // +1 = next (RTL: flip left -> right), -1 = previous (flip right -> left)
    let isDoublePage: Bool
    let outgoingImage: UIImage
    let incomingImage: UIImage?
    let paperColor: Color
    let startedAt: Date = Date()

    static func == (lhs: PageTurnAnimationState, rhs: PageTurnAnimationState) -> Bool {
        lhs.id == rhs.id
    }
}

/// Renders a true 120fps 3D hinged parchment leaf turning across the central book spine
/// (or across the page in single-page mode) with moving cast shadow and specular paper-bend highlight!
struct BookPageTurnOverlay: View {
    let state: PageTurnAnimationState
    let isDark: Bool
    let onFinished: () -> Void

    private let duration: TimeInterval = 0.52
    @State private var finished = false

    /// Smooth cubic ease-in-out curve
    private func easeInOut(_ x: Double) -> Double {
        let t = max(0.0, min(1.0, x))
        return t < 0.5 ? (4 * t * t * t) : (1 - pow(-2 * t + 2, 3) / 2)
    }

    var body: some View {
        TimelineView(.animation(paused: finished)) { timeline in
            let raw = timeline.date.timeIntervalSince(state.startedAt) / duration
            let progress = easeInOut(raw)
            let goingNext = state.direction > 0

            GeometryReader { geo in
                let w = geo.size.width
                let h = geo.size.height
                let halfW = w * 0.5

                ZStack {
                    if state.isDoublePage {
                        // Moving cast shadow on the open spread beneath the lifting leaf
                        let shadowAlpha = sin(progress * .pi) * (isDark ? 0.58 : 0.30)
                        HStack(spacing: 0) {
                            if goingNext {
                                LinearGradient(
                                    colors: [.clear, Color.black.opacity(shadowAlpha)],
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                                .frame(width: halfW)
                                Spacer(minLength: 0)
                            } else {
                                Spacer(minLength: 0)
                                LinearGradient(
                                    colors: [Color.black.opacity(shadowAlpha), .clear],
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                                .frame(width: halfW)
                            }
                        }

                        if progress < 0.5 {
                            // Phase 1 (0 -> 0.5): Outgoing leaf lifts 0° -> 90° anchored at the central spine!
                            let t = progress * 2.0
                            let angle = goingNext ? (t * 90.0) : (-t * 90.0)
                            let shade = t * (isDark ? 0.45 : 0.24)

                            HStack(spacing: 0) {
                                if !goingNext { Spacer(minLength: 0) }
                                ZStack {
                                    state.paperColor
                                    Image(uiImage: state.outgoingImage)
                                        .resizable()
                                        .frame(width: halfW, height: h)
                                    // Curved paper light + darkening toward the turning outer edge
                                    LinearGradient(
                                        stops: [
                                            .init(color: Color.black.opacity(shade), location: 0.0),
                                            .init(color: Color.white.opacity(isDark ? 0.06 : 0.22 * t), location: 0.38),
                                            .init(color: .clear, location: 0.72),
                                            .init(color: Color.black.opacity(0.14 * t), location: 1.0)
                                        ],
                                        startPoint: goingNext ? .leading : .trailing,
                                        endPoint: goingNext ? .trailing : .leading
                                    )
                                }
                                .frame(width: halfW, height: h)
                                .clipped()
                                .overlay(
                                    Rectangle()
                                        .stroke(Color.black.opacity(isDark ? 0.35 : 0.16), lineWidth: 1)
                                )
                                .rotation3DEffect(
                                    .degrees(angle),
                                    axis: (x: 0, y: 1, z: 0),
                                    anchor: goingNext ? .trailing : .leading,
                                    perspective: 0.45
                                )
                                .shadow(color: .black.opacity(0.32 * t), radius: 18, x: goingNext ? -12 : 12, y: 3)
                                if goingNext { Spacer(minLength: 0) }
                            }
                        } else {
                            // Phase 2 (0.5 -> 1.0): Back of turning leaf lands 90° -> 0° onto the opposite half!
                            let t = (progress - 0.5) * 2.0
                            let rem = 1.0 - t
                            let angle = goingNext ? (-rem * 90.0) : (rem * 90.0)
                            let shade = rem * (isDark ? 0.42 : 0.22)

                            HStack(spacing: 0) {
                                if goingNext { Spacer(minLength: 0) }
                                ZStack {
                                    state.paperColor
                                    if let incoming = state.incomingImage {
                                        Image(uiImage: incoming)
                                            .resizable()
                                            .frame(width: halfW, height: h)
                                    }
                                    LinearGradient(
                                        stops: [
                                            .init(color: Color.black.opacity(0.14 * rem), location: 0.0),
                                            .init(color: .clear, location: 0.30),
                                            .init(color: Color.white.opacity(isDark ? 0.05 : 0.18 * rem), location: 0.62),
                                            .init(color: Color.black.opacity(shade), location: 1.0)
                                        ],
                                        startPoint: goingNext ? .leading : .trailing,
                                        endPoint: goingNext ? .trailing : .leading
                                    )
                                }
                                .frame(width: halfW, height: h)
                                .clipped()
                                .overlay(
                                    Rectangle()
                                        .stroke(Color.black.opacity(isDark ? 0.32 : 0.14), lineWidth: 1)
                                )
                                .rotation3DEffect(
                                    .degrees(angle),
                                    axis: (x: 0, y: 1, z: 0),
                                    anchor: goingNext ? .leading : .trailing,
                                    perspective: 0.45
                                )
                                .shadow(color: .black.opacity(0.28 * rem), radius: 16, x: goingNext ? 10 : -10, y: 3)
                                if !goingNext { Spacer(minLength: 0) }
                            }
                        }
                    } else {
                        // Single-Page: smooth 3D hinged leaf turn from the right/left spine edge!
                        let angle = goingNext ? (progress * 102.0) : (-progress * 102.0)
                        let fade = progress > 0.78 ? max(0.0, 1.0 - (progress - 0.78) / 0.22) : 1.0

                        // Underlying page cast shadow fading out as the leaf turns away
                        LinearGradient(
                            colors: [
                                Color.black.opacity((isDark ? 0.48 : 0.26) * (1.0 - progress)),
                                .clear
                            ],
                            startPoint: goingNext ? .trailing : .leading,
                            endPoint: goingNext ? .leading : .trailing
                        )

                        ZStack {
                            state.paperColor
                            Image(uiImage: state.outgoingImage)
                                .resizable()
                                .frame(width: w, height: h)
                            LinearGradient(
                                stops: [
                                    .init(color: Color.black.opacity((isDark ? 0.40 : 0.22) * progress), location: 0.0),
                                    .init(color: Color.white.opacity(isDark ? 0.05 : 0.18 * sin(progress * .pi)), location: 0.45),
                                    .init(color: .clear, location: 1.0)
                                ],
                                startPoint: goingNext ? .leading : .trailing,
                                endPoint: goingNext ? .trailing : .leading
                            )
                        }
                        .frame(width: w, height: h)
                        .clipped()
                        .rotation3DEffect(
                            .degrees(angle),
                            axis: (x: 0, y: 1, z: 0),
                            anchor: goingNext ? .trailing : .leading,
                            perspective: 0.38
                        )
                        .opacity(fade)
                        .shadow(color: .black.opacity(0.32 * sin(progress * .pi)), radius: 20, x: goingNext ? -14 : 14, y: 3)
                    }
                }
            }
        }
        .allowsHitTesting(false)
        .onAppear {
            UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.75)
            DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.03) {
                finished = true
                onFinished()
            }
        }
    }
}

/// Realistic multi-stop curved central spine shading + subtle outer stacked-pages book edges!
struct RealisticBookBindingOverlay: View {
    let isDark: Bool
    let intensified: Bool

    var body: some View {
        let valleyAlpha = (isDark ? 0.58 : 0.22) * (intensified ? 1.35 : 1.0)
        let midAlpha = (isDark ? 0.32 : 0.11) * (intensified ? 1.3 : 1.0)
        let catchLight = isDark ? 0.06 : 0.28

        ZStack {
            HStack(spacing: 0) {
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: 0.0),
                        .init(color: Color.white.opacity(catchLight), location: 0.22),
                        .init(color: Color.black.opacity(midAlpha), location: 0.68),
                        .init(color: Color.black.opacity(valleyAlpha), location: 1.0)
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: intensified ? 36 : 28)

                Rectangle()
                    .fill(Color.black.opacity(isDark ? 0.68 : 0.26))
                    .frame(width: 1.2)

                LinearGradient(
                    stops: [
                        .init(color: Color.black.opacity(valleyAlpha * 0.92), location: 0.0),
                        .init(color: Color.black.opacity(midAlpha * 0.85), location: 0.32),
                        .init(color: Color.white.opacity(catchLight * 0.9), location: 0.78),
                        .init(color: .clear, location: 1.0)
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: intensified ? 36 : 28)
            }

            HStack {
                paperStackEdge(isDark: isDark, leading: true)
                Spacer()
                paperStackEdge(isDark: isDark, leading: false)
            }
        }
        .allowsHitTesting(false)
    }

    private func paperStackEdge(isDark: Bool, leading: Bool) -> some View {
        let stroke = isDark ? Color.white.opacity(0.11) : Color(red: 0.45, green: 0.35, blue: 0.20).opacity(0.24)
        return HStack(spacing: 1.5) {
            ForEach(0..<3, id: \.self) { _ in
                Rectangle()
                    .fill(stroke)
                    .frame(width: 0.8)
            }
        }
        .padding(.vertical, 6)
        .padding(leading ? .leading : .trailing, 2)
    }
}
