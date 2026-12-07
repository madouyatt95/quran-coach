// True Interactive Finger-Tracked Physical Page-Curl Engine over UIPageViewController (.pageCurl)
// - Follows the user's finger in real time with genuine 3D cylindrical paper curvature,
//   translucent back-of-sheet ink, dynamic cast shadow, and natural spring snap-back!
// - Supports BOTH:
//     * Single-Page RTL (.spineLocation = .max, spine on right edge)
//     * Double-Page Open Mushaf RTL (.spineLocation = .mid, isDoubleSided = true, spine down center!)
import QvpKit
import SwiftUI
import UIKit

/// Visual snapshot of rendering settings so cached curl pages invalidate cleanly whenever
/// ambiance, Tajwid rules, ornaments, or Ghost Mask change.
struct CurlRenderSignature: Equatable {
    let ambiance: MushafAmbiance
    let tajwidEnabled: Bool
    let disabledTajwid: Set<Int>
    let dressStyle: String
    let dressPageFrame: Int
    let dressLineArt: Set<OrnamentKind>
    let hideMarks: Bool
    let goldAyahMarks: Bool
    let ghostLevel: GhostMaskLevel
    let ghostStyle: GhostMaskVisualStyle
    let xRayEnabled: Bool
    let isDoublePage: Bool
}

/// Visual selection highlighted directly on the live curl pages without invalidating cached vector pages.
struct MushafVisualSelection: Equatable {
    let surah: Int
    let ayah: Int
    let focusWordInAyah: Int?
    var loopWordKeys: Set<String> = []       // "surah:ayah:word" for word-to-word loop selection
    var activeLoopWordKey: String? = nil     // "surah:ayah:word" for live playing word glow
}

struct MushafPageCurlView: UIViewControllerRepresentable {
    @ObservedObject var mushaf: DemoModel
    @ObservedObject var tajwid: TajwidRuleEngine
    let pageNo: Int
    let isDoublePage: Bool
    let signature: CurlRenderSignature
    let selection: MushafVisualSelection?
    let resetZoomToken: Int
    let onPageChanged: (Int) -> Void
    let onWordTap: (QvpWord, Int) -> Void
    let onWordLongPress: (QvpWord, Int) -> Void
    let onZoomStateChanged: (Bool) -> Void
    let onEmptyTap: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIViewController(context: Context) -> UIPageViewController {
        let spine: UIPageViewController.SpineLocation = isDoublePage ? .mid : .max
        let pvc = UIPageViewController(
            transitionStyle: .pageCurl,
            navigationOrientation: .horizontal,
            options: [.spineLocation: NSNumber(value: spine.rawValue)]
        )
        pvc.isDoubleSided = isDoublePage
        pvc.dataSource = context.coordinator
        pvc.delegate = context.coordinator
        pvc.view.backgroundColor = UIColor(rgba: signature.ambiance.qvpPaperRGBA)
        // Restrict page-curl pan to 1 finger so 2-finger continuous pinch-to-zoom reflow triggers instantly on frame 1!
        for gr in pvc.gestureRecognizers {
            if let pan = gr as? UIPanGestureRecognizer {
                pan.maximumNumberOfTouches = 1
            }
        }
        context.coordinator.pageVC = pvc
        context.coordinator.syncDisplayedPages(targetPage: pageNo, isDouble: isDoublePage, animated: false)
        return pvc
    }

    func updateUIViewController(_ pvc: UIPageViewController, context: Context) {
        let coord = context.coordinator
        coord.parent = self
        pvc.view.backgroundColor = UIColor(rgba: signature.ambiance.qvpPaperRGBA)

        if coord.lastResetZoomToken != resetZoomToken {
            coord.lastResetZoomToken = resetZoomToken
            coord.resetAllPagesZoom()
        }

        if coord.lastSignature != signature {
            coord.invalidateCache(newSignature: signature)
            coord.syncDisplayedPages(targetPage: pageNo, isDouble: isDoublePage, animated: false)
            coord.applySelectionToCachedPages(selection)
            return
        }

        if coord.displayedRightPage != pageNo && !coord.isUserDraggingCurl {
            coord.syncDisplayedPages(targetPage: pageNo, isDouble: isDoublePage, animated: false)
        }

        if coord.lastSelection != selection {
            coord.applySelectionToCachedPages(selection)
        }
    }

    // MARK: - Coordinator (RTL DataSource + Delegate + Fast Vector Page Cache)

    @MainActor
    final class Coordinator: NSObject, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
        var parent: MushafPageCurlView
        weak var pageVC: UIPageViewController?
        var lastSignature: CurlRenderSignature
        var lastSelection: MushafVisualSelection?
        var lastResetZoomToken: Int = 0
        var displayedRightPage: Int = -1
        var isUserDraggingCurl = false
        private var isAnyPageZoomed = false

        private var cache: [Int: CurlPageController] = [:]
        private var cacheOrder: [Int] = []
        private let maxCached = 8

        init(parent: MushafPageCurlView) {
            self.parent = parent
            self.lastSignature = parent.signature
            self.lastSelection = parent.selection
            self.lastResetZoomToken = parent.resetZoomToken
            super.init()
        }

        func setPageZoomed(_ zoomed: Bool) {
            let visibleZoomed = (pageVC?.viewControllers as? [CurlPageController])?.contains(where: { $0.isZoomed }) ?? false
            let currentlyZoomed = zoomed || visibleZoomed
            guard currentlyZoomed != isAnyPageZoomed else { return }
            isAnyPageZoomed = currentlyZoomed
            // Pause page-curl recognizers while zoomed so vertical scrolling & continuous pinch-in/out are 100% silky smooth!
            if let pvc = pageVC {
                for gr in pvc.gestureRecognizers {
                    gr.isEnabled = !currentlyZoomed
                }
            }
            parent.onZoomStateChanged(currentlyZoomed)
        }

        func resetAllPagesZoom() {
            for (_, vc) in cache { vc.resetZoom() }
            setPageZoomed(false)
        }

        func applySelectionToCachedPages(_ sel: MushafVisualSelection?) {
            lastSelection = sel
            for (_, vc) in cache {
                vc.applySelection(sel)
            }
        }

        func invalidateCache(newSignature: CurlRenderSignature) {
            lastSignature = newSignature
            for (_, vc) in cache { vc.closePage() }
            cache.removeAll()
            cacheOrder.removeAll()
            displayedRightPage = -1
            setPageZoomed(false)
        }

        func syncDisplayedPages(targetPage: Int, isDouble: Bool, animated: Bool) {
            guard let pvc = pageVC else { return }
            let clamped = max(1, min(604, targetPage))
            displayedRightPage = clamped

            if isDouble {
                let rightNo = min(clamped, 603)
                let leftNo = min(604, rightNo + 1)
                let leftVC = controller(for: leftNo)
                let rightVC = controller(for: rightNo)
                pvc.isDoubleSided = true
                pvc.setViewControllers([leftVC, rightVC], direction: .forward, animated: animated, completion: nil)
            } else {
                let vc = controller(for: clamped)
                pvc.isDoubleSided = false
                pvc.setViewControllers([vc], direction: .forward, animated: animated, completion: nil)
            }
        }

        private func controller(for pageNo: Int) -> CurlPageController {
            if let existing = cache[pageNo] {
                if let idx = cacheOrder.firstIndex(of: pageNo) {
                    cacheOrder.remove(at: idx)
                    cacheOrder.append(pageNo)
                }
                return existing
            }

            let vc = CurlPageController(
                pageNo: pageNo,
                mushaf: parent.mushaf,
                signature: lastSignature,
                initialSelection: lastSelection,
                onWordTap: { [weak self] word, pg in
                    self?.parent.onWordTap(word, pg)
                },
                onWordLongPress: { [weak self] word, pg in
                    self?.parent.onWordLongPress(word, pg)
                },
                onZoomStateChanged: { [weak self] zoomed in
                    self?.setPageZoomed(zoomed)
                },
                onEmptyTap: { [weak self] in
                    self?.parent.onEmptyTap()
                }
            )
            cache[pageNo] = vc
            cacheOrder.append(pageNo)
            while cacheOrder.count > maxCached {
                let oldest = cacheOrder.removeFirst()
                if oldest != pageNo && oldest != displayedRightPage && oldest != displayedRightPage + 1 {
                    cache[oldest]?.closePage()
                    cache.removeValue(forKey: oldest)
                }
            }
            return vc
        }

        // MARK: - RTL UIPageViewControllerDataSource
        // In horizontal UIPageViewController:
        //   before(N) = page to the LEFT  -> in RTL Arabic Mushaf, LEFT = NEXT PAGE (N + 1)!
        //   after(N)  = page to the RIGHT -> in RTL Arabic Mushaf, RIGHT = PREVIOUS PAGE (N - 1)!

        func pageViewController(_ pageViewController: UIPageViewController, viewControllerBefore viewController: UIViewController) -> UIViewController? {
            guard let cur = viewController as? CurlPageController else { return nil }
            let nextNo = cur.pageNo + 1
            if lastSignature.isDoublePage {
                // Allow a graceful parchment closing leaf (605) so double-sided spreads never hit an odd count!
                guard nextNo <= 605 else { return nil }
                if cur.pageNo == 604 {
                    // Only return closing leaf if we are completing the second half of a curl from 603
                    if let vcs = pageViewController.viewControllers as? [CurlPageController], vcs.first?.pageNo == 604 {
                        return nil
                    }
                }
                return controller(for: nextNo)
            }
            guard nextNo <= 604 else { return nil }
            return controller(for: nextNo)
        }

        func pageViewController(_ pageViewController: UIPageViewController, viewControllerAfter viewController: UIViewController) -> UIViewController? {
            guard let cur = viewController as? CurlPageController else { return nil }
            let prevNo = cur.pageNo - 1
            if lastSignature.isDoublePage {
                // Stop cleanly if page 1 is already on the right; otherwise supply opening leaf (0) if needed to keep pairs even
                if cur.pageNo <= 1 {
                    if let vcs = pageViewController.viewControllers as? [CurlPageController], vcs.last?.pageNo == 1 {
                        return nil
                    }
                    guard prevNo >= 0 else { return nil }
                    return controller(for: 0)
                }
                return controller(for: prevNo)
            }
            guard prevNo >= 1 else { return nil }
            return controller(for: prevNo)
        }

        // MARK: - UIPageViewControllerDelegate

        func pageViewController(_ pageViewController: UIPageViewController, willTransitionTo pendingViewControllers: [UIViewController]) {
            isUserDraggingCurl = true
        }

        func pageViewController(
            _ pageViewController: UIPageViewController,
            didFinishAnimating finished: Bool,
            previousViewControllers: [UIViewController],
            transitionCompleted completed: Bool
        ) {
            isUserDraggingCurl = false
            guard completed, let vcs = pageViewController.viewControllers as? [CurlPageController], !vcs.isEmpty else { return }
            let rawRight = vcs.last!.pageNo
            let rawLeft = vcs.first!.pageNo
            let newPage = max(1, min(604, rawRight > 0 && rawRight <= 604 ? rawRight : rawLeft))
            displayedRightPage = newPage
            UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.45)
            if newPage != parent.pageNo {
                parent.onPageChanged(newPage)
            }
        }
    }
}

// MARK: - Individual Vector Page VC inside the Physical Page-Curl Book

@MainActor
final class CurlPageController: UIViewController {
    let pageNo: Int
    private let qvpView = QvpPageView()
    private var qvpPage: QvpPage?
    private let onWordTap: (QvpWord, Int) -> Void
    private let onWordLongPress: (QvpWord, Int) -> Void
    private let onZoomStateChanged: (Bool) -> Void
    private let onEmptyTap: () -> Void
    private var selAyahHandle: Int = 0
    private var selWordHandle: Int = 0
    private var loopRangeHandle: Int = 0
    private var loopActiveWordHandle: Int = 0
    private var isDarkAmbiance: Bool = false

    var isZoomed: Bool { qvpView.zoom.step > 0 || qvpView.zoom.zoom > 1.03 }

    init(
        pageNo: Int,
        mushaf: DemoModel,
        signature: CurlRenderSignature,
        initialSelection: MushafVisualSelection?,
        onWordTap: @escaping (QvpWord, Int) -> Void,
        onWordLongPress: @escaping (QvpWord, Int) -> Void,
        onZoomStateChanged: @escaping (Bool) -> Void,
        onEmptyTap: @escaping () -> Void
    ) {
        self.pageNo = pageNo
        self.isDarkAmbiance = (signature.ambiance == .nightEmerald)
        self.onWordTap = onWordTap
        self.onWordLongPress = onWordLongPress
        self.onZoomStateChanged = onZoomStateChanged
        self.onEmptyTap = onEmptyTap
        super.init(nibName: nil, bundle: nil)
        configurePage(mushaf: mushaf, signature: signature)
        if let sel = initialSelection {
            applySelection(sel)
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        qvpView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(qvpView)
        NSLayoutConstraint.activate([
            qvpView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            qvpView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            qvpView.topAnchor.constraint(equalTo: view.topAnchor),
            qvpView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
    }

    func resetZoom() {
        guard isZoomed || qvpView.isZoomed else { return }
        qvpView.zoomToStep(0)
        qvpView.resetView()
        onZoomStateChanged(false)
    }

    func closePage() {
        qvpView.page = nil
        qvpPage?.close()
        qvpPage = nil
        selAyahHandle = 0
        selWordHandle = 0
        loopRangeHandle = 0
        loopActiveWordHandle = 0
    }

    /// Instantly updates the selected verse, word-to-word loop range & live playing word band on this page (0ms, no rebuild!).
    func applySelection(_ sel: MushafVisualSelection?) {
        guard let p = qvpPage else { return }
        if selAyahHandle != 0 { p.removeHighlight(selAyahHandle); selAyahHandle = 0 }
        if selWordHandle != 0 { p.removeHighlight(selWordHandle); selWordHandle = 0 }
        if loopRangeHandle != 0 { p.removeHighlight(loopRangeHandle); loopRangeHandle = 0 }
        if loopActiveWordHandle != 0 { p.removeHighlight(loopActiveWordHandle); loopActiveWordHandle = 0 }

        if let sel {
            if !sel.loopWordKeys.isEmpty {
                let matchedIndices = p.words
                    .filter { sel.loopWordKeys.contains("\($0.surah):\($0.ayah):\($0.word)") }
                    .map(\.index)
                if !matchedIndices.isEmpty {
                    let rangeBand: UInt32 = isDarkAmbiance
                        ? QvpColor.withAlpha(0x3a86ffff, 0.28)
                        : QvpColor.withAlpha(0x1a73e8ff, 0.18)
                    let rangeStyle = QvpHighlightStyle(
                        mode: .band,
                        ink: isDarkAmbiance ? 0x8cc2ffff : 0x104fa6ff,
                        band: rangeBand,
                        height: .ink,
                        padY: 3,
                        radius: 4,
                        transitionMs: 70,
                        layer: QvpLayer.HIGHLIGHT + 1
                    )
                    loopRangeHandle = p.highlight(Target.words(matchedIndices), rangeStyle)
                }

                if let activeKey = sel.activeLoopWordKey,
                   let activeW = p.words.first(where: { "\($0.surah):\($0.ayah):\($0.word)" == activeKey }) {
                    let activeBand: UInt32 = isDarkAmbiance
                        ? QvpColor.withAlpha(0x34d399ff, 0.42)
                        : QvpColor.withAlpha(0x16a34aff, 0.34)
                    let activeStyle = QvpHighlightStyle(
                        mode: .band,
                        ink: isDarkAmbiance ? 0x6ee7b7ff : 0x0b5e2aff,
                        band: activeBand,
                        height: .ink,
                        padY: 3.5,
                        radius: 4,
                        transitionMs: 50,
                        layer: QvpLayer.SELECTION
                    )
                    loopActiveWordHandle = p.highlight(Target.word(activeW.index), activeStyle)
                }
            } else if sel.surah > 0 && sel.ayah > 0,
                      p.words.contains(where: { $0.surah == sel.surah && $0.ayah == sel.ayah }) {
                let bandColor: UInt32 = isDarkAmbiance
                    ? QvpColor.withAlpha(0xd9b35aff, 0.20)
                    : QvpColor.withAlpha(0xb8860bff, 0.14)
                let ayahStyle = QvpHighlightStyle(
                    mode: .band,
                    ink: isDarkAmbiance ? 0xf2e4baff : 0x3b2a14ff,
                    band: bandColor,
                    height: .ink,
                    padY: 3,
                    radius: 4,
                    transitionMs: 120,
                    layer: QvpLayer.HIGHLIGHT
                )
                selAyahHandle = p.highlight(Target.ayah(sel.surah, sel.ayah), ayahStyle)

                if let wNum = sel.focusWordInAyah,
                   let targetWord = p.words.first(where: { $0.surah == sel.surah && $0.ayah == sel.ayah && $0.word == wNum }) {
                    let wordBand: UInt32 = isDarkAmbiance
                        ? QvpColor.withAlpha(0x3dc780ff, 0.34)
                        : QvpColor.withAlpha(0x188c4bff, 0.26)
                    let wordStyle = QvpHighlightStyle(
                        mode: .band,
                        ink: isDarkAmbiance ? 0x62e6a0ff : 0x0f5c30ff,
                        band: wordBand,
                        height: .ink,
                        padY: 3.5,
                        radius: 4,
                        transitionMs: 90,
                        layer: QvpLayer.SELECTION
                    )
                    selWordHandle = p.highlight(Target.word(targetWord.index), wordStyle)
                }
            }
        }
        qvpView.setNeedsDisplay()
    }

    deinit {
        qvpPage?.close()
    }

    private func configurePage(mushaf: DemoModel, signature: CurlRenderSignature) {
        let paper = UIColor(rgba: signature.ambiance.qvpPaperRGBA)
        view.backgroundColor = paper
        qvpView.backgroundColor = paper
        qvpView.paperColor = paper
        qvpView.selectionEnabled = false
        qvpView.zoomEnabled = true // Live 120fps continuous two-finger pinch-to-zoom reflow right in place!
        qvpView.fillHeight = true

        if signature.isDoublePage {
            qvpView.padTop = 2
            qvpView.padBottom = 2
            qvpView.padSide = 1
        } else {
            qvpView.padTop = 6
            qvpView.padBottom = 6
            qvpView.padSide = 5
        }

        // Disable QvpPageView's internal pan & swipe recognizers so UIPageViewController owns 1-finger page-curl
        // when at 100%, while qvpView's native pinch + scroller own continuous reflow zoom & vertical scroll!
        for gr in qvpView.gestureRecognizers ?? [] {
            if gr is UIPanGestureRecognizer || gr is UISwipeGestureRecognizer {
                gr.isEnabled = false
            }
        }

        qvpView.onZoomChanged = { [weak self] z in
            guard let self else { return }
            // Use the new QvpZoom `z` directly (QvpPageView fires onZoomChanged BEFORE updating viewScale!).
            let zoomed = (z.step > 0) || (z.zoom > 1.03)
            if !zoomed && z.zoom > 1.001 {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.qvpView.zoom.zoom <= 1.03 else { return }
                    self.qvpView.zoomToStep(0)
                    self.qvpView.resetView()
                    self.onZoomStateChanged(false)
                }
            }
            self.onZoomStateChanged(zoomed)
        }
        qvpView.onDoubleTap = { [weak self] _ in
            guard let self else { return }
            if self.isZoomed {
                self.qvpView.zoomToStep(0)
                self.qvpView.resetView()
                self.onZoomStateChanged(false)
            } else if !self.qvpView.zoomSteps.isEmpty {
                self.qvpView.zoomToStep(1)
                self.onZoomStateChanged(self.isZoomed)
            }
        }

        qvpView.onWordTap = { [weak self] w, _ in
            guard let self else { return }
            self.onWordTap(w, self.pageNo)
        }
        qvpView.longPressDuration = 0.35
        qvpView.onLongPress = { [weak self] hit in
            guard let self, let p = self.qvpPage, let hit, hit.word >= 0, hit.word < p.words.count else { return }
            let w = p.words[hit.word]
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            self.onWordLongPress(w, self.pageNo)
        }
        qvpView.onEmptyTap = { [weak self] in
            self?.onEmptyTap()
        }

        // Decorative parchment end-leaf for Mushaf opening (0) or Khatm closing (605)
        guard pageNo >= 1 && pageNo <= 604 else {
            let lbl = UILabel()
            lbl.text = pageNo == 0 ? "القرآن الكريم" : "صَدَقَ اللَّهُ الْعَظِيمُ"
            lbl.font = UIFont.systemFont(ofSize: 28, weight: .semibold)
            lbl.textColor = UIColor(rgba: signature.ambiance.qvpInkRGBA).withAlphaComponent(0.55)
            lbl.textAlignment = .center
            lbl.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(lbl)
            NSLayoutConstraint.activate([
                lbl.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                lbl.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            ])
            return
        }

        let name = String(format: "%03d", pageNo)
        guard let u = Bundle.main.url(forResource: name, withExtension: "qvp", subdirectory: "pages"),
              let bytes = try? Data(contentsOf: u),
              let p = try? QvpPage(bytes: bytes) else { return }
        _ = p.buildPaths()
        if let wu = Bundle.main.url(forResource: "\(name).words", withExtension: "json", subdirectory: "pages"),
           let wd = try? Data(contentsOf: wu) {
            _ = p.attachWords(wd)
        }
        var hasLetters = false
        if let lu = Bundle.main.url(forResource: name, withExtension: "qvl", subdirectory: "pages"),
           let ld = try? Data(contentsOf: lu) {
            hasLetters = p.attachLetters(ld)
        }

        p.setDefaultColor(signature.ambiance.qvpInkRGBA)

        // Apply Ornaments
        if let set = mushaf.ornaments,
           !(mushaf.dressAyahMark < 0 && mushaf.dressSurahHeader < 0 && mushaf.dressPageFrame < 0) {
            let pick = { (i: Int) -> OrnamentChoice in i >= 0 ? .index(i) : .absent }
            let spec = DressSpec(
                ayahMark: pick(mushaf.dressAyahMark),
                surahHeader: pick(mushaf.dressSurahHeader),
                pageFrame: pick(mushaf.dressPageFrame),
                gap: signature.isDoublePage ? 3.0 : 4.5,
                bandGap: Float(mushaf.dressBandGap),
                ayahMarkScale: Float(mushaf.dressMarkScale),
                pageFrameScale: Float(mushaf.dressFrameScale),
                lineArt: signature.dressLineArt,
                colors: mushaf.dressColors
            )
            _ = p.dress(set, spec)
        }

        // Apply optional Hide Tashkil / Gold Ayah Marks
        if signature.hideMarks {
            _ = p.hide(Selector.kind(QvpKind.MARK))
        }
        if signature.goldAyahMarks {
            _ = p.style(Selector.decoration(QvpDecorationKind.AYAH_MARK), 0xb8860bff, transitionMs: 0, layer: QvpLayer.THEME + 1)
        }

        qvpPage = p
        qvpView.page = p
        // Must be set AFTER `qvpView.page = p` so QvpPageView updates its active QvpZoom mode to `.continuous`!
        qvpView.zoomMode = .continuous

        // Paint exact 604-page letter-by-letter Tajwid!
        let tajwidPass = TajwidRuleEngine()
        tajwidPass.enabled = signature.tajwidEnabled
        tajwidPass.disabledFamilies = signature.disabledTajwid
        tajwidPass.computeMarks(for: p)
        tajwidPass.paint(on: p, hasLetters: hasLetters, view: qvpView)

        // Apply Ghost Mask if enabled
        if signature.ghostLevel != .off {
            GhostMaskRenderer.apply(
                level: signature.ghostLevel,
                visualStyle: signature.ghostStyle,
                blockColor: signature.ambiance.maskBlockRGBA,
                on: p,
                view: qvpView,
                startWordIndex: nil,
                revealedIndices: []
            )
        }

        // Apply X-Ray Memory Heatmap if enabled
        if CoachHistoryStore.shared.xRayHeatmapEnabled {
            _ = XRayHeatmapRenderer.apply(on: p, view: qvpView, store: CoachHistoryStore.shared)
        }
    }
}

// MARK: - 100% Uniform Full-Width Scrollable Page for Mode Pupitre (Every page 1..604 identical size & buttery vertical scroll!)

struct PupitreUniformScrollPageView: UIViewRepresentable {
    @ObservedObject var mushaf: DemoModel
    let pageNo: Int
    let signature: CurlRenderSignature
    let selection: MushafVisualSelection?
    let widthScale: CGFloat   // 0.85 ... 1.15 (default 1.0 = full screen width!)
    let onSwipePage: (Int) -> Void
    let onWordTap: (QvpWord, Int) -> Void
    let onWordLongPress: (QvpWord, Int) -> Void
    let onEmptyTap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    func makeUIView(context: Context) -> UIScrollView {
        let sv = UIScrollView()
        sv.showsVerticalScrollIndicator = true
        sv.showsHorizontalScrollIndicator = false
        sv.alwaysBounceVertical = true
        sv.bounces = true
        sv.contentInsetAdjustmentBehavior = .never
        sv.backgroundColor = UIColor(rgba: signature.ambiance.qvpPaperRGBA)

        let qv = context.coordinator.qvpView
        qv.selectionEnabled = false
        qv.zoomEnabled = false
        qv.fillHeight = true
        qv.padTop = 6
        qv.padBottom = 6
        qv.padSide = 8
        for gr in qv.gestureRecognizers ?? [] {
            if gr is UIPanGestureRecognizer {
                gr.isEnabled = false
            }
        }
        qv.onSwipe = { [weak coord = context.coordinator] dir in
            coord?.parent.onSwipePage(dir)
        }
        qv.onWordTap = { [weak coord = context.coordinator] w, _ in
            guard let coord else { return }
            coord.parent.onWordTap(w, coord.loadedPageNo)
        }
        qv.longPressDuration = 0.35
        qv.onLongPress = { [weak coord = context.coordinator] hit in
            guard let coord, let p = coord.qvpPage, let hit, hit.word >= 0, hit.word < p.words.count else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            coord.parent.onWordLongPress(p.words[hit.word], coord.loadedPageNo)
        }
        qv.onEmptyTap = { [weak coord = context.coordinator] in
            coord?.parent.onEmptyTap()
        }

        sv.addSubview(qv)
        context.coordinator.scrollView = sv
        context.coordinator.loadPageIfNeeded(pageNo: pageNo, signature: signature, selection: selection)
        return sv
    }

    func updateUIView(_ sv: UIScrollView, context: Context) {
        let coord = context.coordinator
        coord.parent = self
        let paper = UIColor(rgba: signature.ambiance.qvpPaperRGBA)
        sv.backgroundColor = paper
        coord.qvpView.backgroundColor = paper
        coord.qvpView.paperColor = paper

        coord.loadPageIfNeeded(pageNo: pageNo, signature: signature, selection: selection)
        coord.layoutUniformContent(in: sv, widthScale: widthScale)
    }

    @MainActor
    final class Coordinator {
        var parent: PupitreUniformScrollPageView
        weak var scrollView: UIScrollView?
        let qvpView = QvpPageView()
        var qvpPage: QvpPage?
        var loadedPageNo: Int = -1
        var loadedSignature: CurlRenderSignature?
        var lastSelection: MushafVisualSelection?
        var lastLayoutSize: CGSize = .zero
        private var selAyahHandle = 0
        private var selWordHandle = 0
        private var loopRangeHandle = 0
        private var loopActiveHandle = 0

        init(parent: PupitreUniformScrollPageView) {
            self.parent = parent
        }

        deinit {
            qvpPage?.close()
        }

        func layoutUniformContent(in sv: UIScrollView, widthScale: CGFloat) {
            let vw = sv.bounds.width
            guard vw > 80 else { return }
            let targetW = max(280, min(vw, vw * max(0.75, min(1.0, widthScale))))
            // Exact uniform Madinah Mushaf aspect ratio (1 : 1.46) for ALL 604 pages!
            let targetH = round(targetW * 1.46)
            let size = CGSize(width: targetW, height: targetH)
            if abs(size.width - lastLayoutSize.width) > 1 || abs(size.height - lastLayoutSize.height) > 1 {
                lastLayoutSize = size
                let x = max(0, (vw - targetW) * 0.5)
                qvpView.frame = CGRect(x: x, y: 0, width: targetW, height: targetH)
                sv.contentSize = CGSize(width: vw, height: max(targetH + 16, sv.bounds.height + 1))
                qvpView.relayout()
                qvpView.resetView()
                qvpView.setNeedsDisplay()
            }
        }

        func loadPageIfNeeded(pageNo: Int, signature: CurlRenderSignature, selection: MushafVisualSelection?) {
            let needsReload = (loadedPageNo != pageNo || loadedSignature != signature)
            if needsReload {
                loadedPageNo = pageNo
                loadedSignature = signature
                selAyahHandle = 0; selWordHandle = 0; loopRangeHandle = 0; loopActiveHandle = 0
                qvpView.page = nil
                qvpPage?.close()
                qvpPage = nil

                let name = String(format: "%03d", max(1, min(604, pageNo)))
                if let u = Bundle.main.url(forResource: name, withExtension: "qvp", subdirectory: "pages"),
                   let bytes = try? Data(contentsOf: u),
                   let p = try? QvpPage(bytes: bytes) {
                    _ = p.buildPaths()
                    if let wu = Bundle.main.url(forResource: "\(name).words", withExtension: "json", subdirectory: "pages"),
                       let wd = try? Data(contentsOf: wu) {
                        _ = p.attachWords(wd)
                    }
                    var hasLetters = false
                    if let lu = Bundle.main.url(forResource: name, withExtension: "qvl", subdirectory: "pages"),
                       let ld = try? Data(contentsOf: lu) {
                        hasLetters = p.attachLetters(ld)
                    }
                    p.setDefaultColor(signature.ambiance.qvpInkRGBA)

                    let mushaf = parent.mushaf
                    if let set = mushaf.ornaments,
                       !(mushaf.dressAyahMark < 0 && mushaf.dressSurahHeader < 0 && mushaf.dressPageFrame < 0) {
                        let pick = { (i: Int) -> OrnamentChoice in i >= 0 ? .index(i) : .absent }
                        let spec = DressSpec(
                            ayahMark: pick(mushaf.dressAyahMark),
                            surahHeader: pick(mushaf.dressSurahHeader),
                            pageFrame: pick(mushaf.dressPageFrame),
                            gap: 4.5,
                            bandGap: Float(mushaf.dressBandGap),
                            ayahMarkScale: Float(mushaf.dressMarkScale),
                            pageFrameScale: Float(mushaf.dressFrameScale),
                            lineArt: signature.dressLineArt,
                            colors: mushaf.dressColors
                        )
                        _ = p.dress(set, spec)
                    }
                    if signature.hideMarks { _ = p.hide(Selector.kind(QvpKind.MARK)) }
                    if signature.goldAyahMarks {
                        _ = p.style(Selector.decoration(QvpDecorationKind.AYAH_MARK), 0xb8860bff, transitionMs: 0, layer: QvpLayer.THEME + 1)
                    }

                    qvpPage = p
                    qvpView.page = p
                    let tajwidPass = TajwidRuleEngine()
                    tajwidPass.enabled = signature.tajwidEnabled
                    tajwidPass.disabledFamilies = signature.disabledTajwid
                    tajwidPass.computeMarks(for: p)
                    tajwidPass.paint(on: p, hasLetters: hasLetters, view: qvpView)

                    if signature.ghostLevel != .off {
                        GhostMaskRenderer.apply(
                            level: signature.ghostLevel,
                            visualStyle: signature.ghostStyle,
                            blockColor: signature.ambiance.maskBlockRGBA,
                            on: p,
                            view: qvpView,
                            startWordIndex: nil,
                            revealedIndices: []
                        )
                    }
                    if CoachHistoryStore.shared.xRayHeatmapEnabled {
                        _ = XRayHeatmapRenderer.apply(on: p, view: qvpView, store: CoachHistoryStore.shared)
                    }
                    scrollView?.setContentOffset(.zero, animated: false)
                    lastLayoutSize = .zero // Force clean layout fit for new page
                }
                applySelection(selection, isDark: signature.ambiance == .nightEmerald)
            } else if lastSelection != selection {
                applySelection(selection, isDark: signature.ambiance == .nightEmerald)
            }
        }

        private func applySelection(_ sel: MushafVisualSelection?, isDark: Bool) {
            lastSelection = sel
            guard let p = qvpPage else { return }
            if selAyahHandle != 0 { p.removeHighlight(selAyahHandle); selAyahHandle = 0 }
            if selWordHandle != 0 { p.removeHighlight(selWordHandle); selWordHandle = 0 }
            if loopRangeHandle != 0 { p.removeHighlight(loopRangeHandle); loopRangeHandle = 0 }
            if loopActiveHandle != 0 { p.removeHighlight(loopActiveHandle); loopActiveHandle = 0 }
            if let sel {
                if !sel.loopWordKeys.isEmpty {
                    let indices = p.words.filter { sel.loopWordKeys.contains("\($0.surah):\($0.ayah):\($0.word)") }.map(\.index)
                    if !indices.isEmpty {
                        let style = QvpHighlightStyle(mode: .band, ink: isDark ? 0x8cc2ffff : 0x104fa6ff, band: QvpColor.withAlpha(0x1a73e8ff, isDark ? 0.28 : 0.18), height: .ink, padY: 3, radius: 4, transitionMs: 70, layer: QvpLayer.HIGHLIGHT + 1)
                        loopRangeHandle = p.highlight(Target.words(indices), style)
                    }
                    if let activeKey = sel.activeLoopWordKey,
                       let aw = p.words.first(where: { "\($0.surah):\($0.ayah):\($0.word)" == activeKey }) {
                        let style = QvpHighlightStyle(mode: .band, ink: isDark ? 0x6ee7b7ff : 0x0b5e2aff, band: QvpColor.withAlpha(0x16a34aff, isDark ? 0.42 : 0.34), height: .ink, padY: 3.5, radius: 4, transitionMs: 50, layer: QvpLayer.SELECTION)
                        loopActiveHandle = p.highlight(Target.word(aw.index), style)
                    }
                } else if sel.surah > 0 && sel.ayah > 0, p.words.contains(where: { $0.surah == sel.surah && $0.ayah == sel.ayah }) {
                    let style = QvpHighlightStyle(mode: .band, ink: isDark ? 0xf2e4baff : 0x3b2a14ff, band: QvpColor.withAlpha(0xb8860bff, isDark ? 0.20 : 0.14), height: .ink, padY: 3, radius: 4, transitionMs: 120, layer: QvpLayer.HIGHLIGHT)
                    selAyahHandle = p.highlight(Target.ayah(sel.surah, sel.ayah), style)
                }
            }
            qvpView.setNeedsDisplay()
        }
    }
}
