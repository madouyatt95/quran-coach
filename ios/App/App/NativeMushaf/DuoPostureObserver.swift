// Native iPhone Duo Hinge & Posture Observer over UIKit's UIHingeInteraction (iOS 27.1+) + CoreMotion gravity
// Attaches directly to the live UIWindow so hardware hinge updates ALWAYS fire smoothly!
// Automatically detects:
// - Compact / Closed (outer single screen)
// - Unfolded Flat (~168-180deg) -> Authentic RTL Double-Page Open Mushaf
// - Tabletop / Pupitre (half-folded landscape OR resting flat on table even with Rotation Lock ON!) -> Mushaf TOP half, Sheikh & Controls BOTTOM half
// - Book Half-Open (half-folded upright portrait) -> Double-Page Book (idle) / Side-by-Side Studio (reciting)
import CoreMotion
import SwiftUI
import UIKit

enum DuoHingeState: Equatable {
    case unavailable
    case closed
    case partiallyOpen(angleDegrees: Double)
    case fullyOpen

    var angleDegrees: Double? {
        switch self {
        case .partiallyOpen(let deg): return deg
        case .fullyOpen: return 180
        case .closed: return 0
        case .unavailable: return nil
        }
    }
}

enum DuoLayoutModePreference: String, CaseIterable, Identifiable {
    case auto = "auto"
    case doublePage = "double"
    case pupitre = "pupitre"
    case singlePage = "single"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .auto: return "Auto Duo"
        case .doublePage: return "2 pages"
        case .pupitre: return "Pupitre"
        case .singlePage: return "1 page"
        }
    }

    var icon: String {
        switch self {
        case .auto: return "sparkles.rectangle.stack"
        case .doublePage: return "book.pages.fill"
        case .pupitre: return "laptopcomputer"
        case .singlePage: return "doc.plaintext"
        }
    }
}

enum DuoResolvedPosture: Equatable {
    case compactPhone            // Folded / outer screen (< 540pt)
    case unfoldedDoublePage      // Flat unfolded wide screen -> authentic RTL 2-page spread
    case tabletopPupitre         // Half-folded tabletop -> TOP half = Mushaf, BOTTOM half = Sheikh / Options!
    case bookHalfOpen            // Half-folded upright portrait -> 2-page book idle / side-by-side reciting
    case unfoldedSinglePage      // User explicitly picked 1-page on wide screen

    var pillLabel: String {
        switch self {
        case .tabletopPupitre: return "Pupitre"
        case .bookHalfOpen: return "Livre"
        case .unfoldedDoublePage: return "2 pages"
        case .unfoldedSinglePage: return "1 page"
        case .compactPhone: return "1 page"
        }
    }

    var pillIcon: String {
        switch self {
        case .tabletopPupitre: return "laptopcomputer"
        case .bookHalfOpen: return "book.fill"
        case .unfoldedDoublePage: return "book.pages.fill"
        case .unfoldedSinglePage: return "doc.plaintext"
        case .compactPhone: return "iphone"
        }
    }
}

@MainActor
final class DuoPostureObserver: ObservableObject {
    @Published var hingeState: DuoHingeState = .unavailable
    /// True when gravity indicates the device is resting horizontally / in tabletop orientation (even if Rotation Lock is ON!)
    @Published var isPhysicallyTabletopOrLandscape: Bool = false

    private let motionManager = CMMotionManager()
    private var motionStarted = false

    init() {
        startMotionIfAvailable()
    }

    deinit {
        motionManager.stopDeviceMotionUpdates()
    }

    private func startMotionIfAvailable() {
        guard !motionStarted, motionManager.isDeviceMotionAvailable else { return }
        motionStarted = true
        motionManager.deviceMotionUpdateInterval = 0.25
        motionManager.startDeviceMotionUpdates(to: .main) { [weak self] motion, _ in
            guard let self, let g = motion?.gravity else { return }
            // In tabletop/pupitre mode, either the base sits flat (|z| > 0.72) or device is turned sideways (|x| > |y| * 1.15)
            let flatBase = abs(g.z) > 0.72 && abs(g.x) > 0.25
            let sideways = abs(g.x) > abs(g.y) * 1.15
            let next = flatBase || sideways
            if self.isPhysicallyTabletopOrLandscape != next {
                self.isPhysicallyTabletopOrLandscape = next
            }
        }
    }

    /// Resolves the live Duo layout from hardware UIHingeInteraction + CoreMotion + geometry + user preference.
    func resolvePosture(for size: CGSize, preference: DuoLayoutModePreference) -> DuoResolvedPosture {
        let isWide = size.width >= 520 || size.height >= 860
        let isUnfoldedCanvas = size.width >= 520
        let isLandscapeWindow = size.width > size.height

        // Folded outer screen always stays compact single page
        if !isUnfoldedCanvas {
            if case .closed = hingeState { return .compactPhone }
            if preference == .pupitre && size.height >= 640 { return .tabletopPupitre }
            return .compactPhone
        }

        // Manual overrides when user explicitly picks a mode
        switch preference {
        case .pupitre:
            return .tabletopPupitre
        case .doublePage:
            return .unfoldedDoublePage
        case .singlePage:
            return .unfoldedSinglePage
        case .auto:
            break
        }

        // AUTOMATIC HARDWARE HINGE ADAPTATION:
        // - Unfolded Portrait (vertical, height >= width) -> 1 large majestic single page!
        // - Unfolded Landscape (horizontal, width > height) -> True RTL 2-page Open Mushaf!
        // - Half-folded Tabletop / Pupitre -> Mushaf TOP half, Sheikh & Controls BOTTOM half!
        // - Closed (outer screen) -> 1 compact phone page!
        switch hingeState {
        case .closed:
            return .compactPhone
        case .partiallyOpen(let deg):
            if deg >= 25 && deg <= 168 {
                if isLandscapeWindow || isPhysicallyTabletopOrLandscape {
                    return .tabletopPupitre
                }
                return .bookHalfOpen
            }
            return isLandscapeWindow ? .unfoldedDoublePage : .unfoldedSinglePage
        case .fullyOpen:
            return isLandscapeWindow ? .unfoldedDoublePage : .unfoldedSinglePage
        case .unavailable:
            return isLandscapeWindow ? .unfoldedDoublePage : .unfoldedSinglePage
        }
    }
}

/// Invisible zero-hit-test UIKit anchor that attaches `UIHingeInteraction` directly to the live `UIWindow`
/// (and fallback to self) in `didMoveToWindow()` so hinge updates are ALWAYS delivered reliably on iPhone Duo!
struct DuoHingeAnchor: UIViewRepresentable {
    @ObservedObject var observer: DuoPostureObserver

    func makeUIView(context: Context) -> HingeTrackingUIView {
        let v = HingeTrackingUIView()
        v.onUpdate = { [weak observer] state in
            Task { @MainActor in
                guard let observer, observer.hingeState != state else { return }
                observer.hingeState = state
            }
        }
        return v
    }

    func updateUIView(_ uiView: HingeTrackingUIView, context: Context) {}

    final class HingeTrackingUIView: UIView {
        var onUpdate: ((DuoHingeState) -> Void)?
        private weak var attachedHost: UIView?
        private var installedInteraction: AnyObject?

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            backgroundColor = .clear
        }

        required init?(coder: NSCoder) {
            fatalError("init(coder:) has not been implemented")
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            attachHingeToBestHost()
        }

        private func attachHingeToBestHost() {
            if #available(iOS 27.1, *) {
                let targetHost: UIView? = self.window ?? self
                guard let host = targetHost else { return }
                if attachedHost === host { return }

                if let prevHost = attachedHost, let prev = installedInteraction as? UIHingeInteraction {
                    prevHost.removeInteraction(prev)
                }

                let interaction = UIHingeInteraction { [weak self] _, update in
                    guard let self else { return }
                    guard let hinge = update.hinge else {
                        self.onUpdate?(.unavailable)
                        return
                    }
                    let deg = Double(hinge.angle) * 180.0 / .pi
                    let mapped: DuoHingeState
                    switch hinge.status {
                    case .closed:
                        mapped = .closed
                    case .partiallyOpen:
                        mapped = .partiallyOpen(angleDegrees: deg)
                    case .fullyOpen:
                        mapped = .fullyOpen
                    case .unknown:
                        mapped = .unavailable
                    @unknown default:
                        mapped = .unavailable
                    }
                    NSLog("[DUO_HINGE] host=%@ status=%ld angle=%.1fdeg", String(describing: type(of: host)), hinge.status.rawValue, deg)
                    self.onUpdate?(mapped)
                }
                host.addInteraction(interaction)
                attachedHost = host
                installedInteraction = interaction
            }
        }

        deinit {
            if #available(iOS 27.1, *),
               let prevHost = attachedHost,
               let prev = installedInteraction as? UIHingeInteraction {
                prevHost.removeInteraction(prev)
            }
        }
    }
}
