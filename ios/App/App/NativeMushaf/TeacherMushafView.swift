// Native French/Arabic SwiftUI Quran Coach over QvpKit (604 .qvl letter-by-letter Tajwid)
// + TajweedFormer 4.0.5 + QuranCoachBrain + Natural Virtual Sheikh Coach (FR default / AR selector)
import QvpKit
import SwiftUI
import UIKit

/// Breaks deep SwiftUI -Onone Debug generic TupleView stack frames so Pupitre / Split layouts never overflow the 1MB main thread stack.
private struct ViewStackBreaker: View {
    let build: () -> AnyView
    init<V: View>(@ViewBuilder _ content: @escaping () -> V) {
        self.build = { AnyView(content()) }
    }
    var body: some View { build() }
}

private struct LongPressWordTarget: Identifiable {
    let id = UUID()
    let word: QvpWord
    let pageNo: Int
}

struct TeacherMushafView: View {
    var initialSurah: Int? = nil
    var initialAyah: Int? = nil
    var initialPage: Int? = nil
    var openIkhtibarOnLaunch: Bool = false
    var openDashboardOnLaunch: Bool = false
    var onClose: ((Int, Int, Int) -> Void)? = nil

    @StateObject private var mushaf = DemoModel()
    @StateObject private var voice = RawTajweedVoiceController()
    @StateObject private var tajwid = TajwidRuleEngine()
    @ObservedObject private var history = CoachHistoryStore.shared
    @ObservedObject private var personal = MushafPersonalStore.shared
    @StateObject private var rabt = RabtSessionController()
    @StateObject private var loopEngine = PassageLoopEngine()
    @StateObject private var duo = DuoPostureObserver()

    @AppStorage("quranCoach.ambiance") private var ambianceRaw: String = MushafAmbiance.ivory.rawValue
    @AppStorage("quranCoach.ghostStyle") private var ghostStyleRaw: String = GhostMaskVisualStyle.blur.rawValue
    @AppStorage("quranCoach.duoMode") private var duoModeRaw: String = DuoLayoutModePreference.auto.rawValue
    @AppStorage("quranCoach.pupitreStyle") private var pupitreStyleRaw: String = "large" // "large" (1 page large uniforme) | "double" (2 pages)
    @AppStorage("quranCoach.pupitreScale") private var pupitreWidthScale: Double = 1.0

    private var duoModePref: DuoLayoutModePreference {
        DuoLayoutModePreference(rawValue: duoModeRaw) ?? .auto
    }

    @State private var showIntro = true
    @State private var showAdvancedIntro = false
    @State private var pureReadingMode = false
    @State private var isScrubbingPage = false
    @State private var scrubPageValue: Double = 598
    @State private var ghostMaskLevel: GhostMaskLevel = .off
    @State private var revealedGhostWords: Set<Int> = []
    @State private var selectedStartWord: QvpWord?
    @State private var inspectedWord: QvpWord?
    @State private var selectedVerseHighlight: MushafVisualSelection? = nil
    @State private var disputedMistake: StoredCoachMistake?
    @State private var comparisonStyle: (page: QvpPage, handle: Int)?
    @State private var longPressTarget: LongPressWordTarget? = nil
    @State private var showGoTo = false
    @State private var showAppearance = false
    @State private var showTajwidSheet = false
    @State private var showDashboard = false
    @State private var showHifzStudio = false
    @State private var showIkhtibar = false
    @State private var showMutashabihat = false
    @State private var showPageAnchor = false
    @State private var showVoiceCompare = false
    @State private var showDailySession = false
    @State private var showOfflinePacks = false
    @State private var showPageNotes = false
    @State private var showLoopSpeedSlider = false
    @State private var curlIsZoomed = false
    @State private var curlResetZoomToken = 0
    @State private var resultDismissTask: Task<Void, Never>?
    @State private var resultCountdownProgress: Double = 1.0

    private var ambiance: MushafAmbiance { MushafAmbiance(rawValue: ambianceRaw) ?? .ivory }
    private var ghostMaskStyle: GhostMaskVisualStyle { GhostMaskVisualStyle(rawValue: ghostStyleRaw) ?? .blur }
    private var ghostStyleBinding: Binding<GhostMaskVisualStyle> {
        Binding(
            get: { GhostMaskVisualStyle(rawValue: ghostStyleRaw) ?? .blur },
            set: { ghostStyleRaw = $0.rawValue }
        )
    }
    private var hifdhMaskMode: Bool { ghostMaskLevel != .off }

    // Native QvpPage highlight handles: active verse band + progressive green read trail + active blue word + persistent mistakes + X-Ray heatmap
    @State private var hlActiveVerseHandle = 0
    @State private var hlReadWordsHandle = 0
    @State private var hlWordHandle = 0
    @State private var hlAyahSelectHandle = 0
    @State private var xRayHandles: [Int] = []
    @State private var readWordIndices: [Int] = []
    @State private var readWordSet: Set<Int> = []
    @State private var activeHighlightedAyahKey: String = ""
    @State private var persistentErrorHandles: [Int: Int] = [:]
    @State private var scrollAnimTask: Task<Void, Never>?
    @State private var rabtTask: Task<Void, Never>?

    // Dynamic palette synced with chosen Ambiance (Médine Ivoire / Parchemin Royal / Nuit Émeraude OLED)
    private var parchmentBg: Color { ambiance.bgColor }
    private var cardSurface: Color { ambiance.cardSurface }
    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var trackBlue: Color { ambiance.trackBlue }
    private var coralRed: Color { ambiance.coral }
    private var warmAmber: Color { ambiance.amber }

    private var isReciting: Bool {
        switch voice.phase {
        case .greeting, .listening, .correctingAudio, .correctingListening, .validatedFlash:
            return true
        default:
            return false
        }
    }

    private func surahDisplayName(_ number: Int) -> String {
        if let s = mushaf.atlas?.surah(number) {
            return s.latin.isEmpty ? s.arabic : s.latin
        }
        return number == 97 ? "Al-Qadr" : "Sourate \(number)"
    }

    private var startSurahNumber: Int {
        selectedStartWord?.surah ?? (mushaf.page?.words.first(where: { $0.surah == 97 })?.surah ?? mushaf.page?.words.first?.surah ?? 97)
    }

    private var startSurahName: String { surahDisplayName(startSurahNumber) }

    private var startAyahNumber: Int {
        selectedStartWord?.ayah ?? (mushaf.page?.words.first(where: { $0.surah == 97 })?.ayah ?? mushaf.page?.words.first?.ayah ?? 1)
    }

    private var activeSurahName: String { surahDisplayName(voice.currentSurah) }

    /// Unified visual selection for MushafPageCurlView (word-to-word loop range + live playing word OR single-tap verse highlight!)
    private var effectiveVisualSelection: MushafVisualSelection? {
        if loopEngine.hasSelection {
            let keys = Set(loopEngine.selectedWords.map { "\($0.surah):\($0.ayah):\($0.wordInAyah)" })
            let activeKey = loopEngine.activePlayingWord.map { "\($0.surah):\($0.ayah):\($0.wordInAyah)" }
            let first = loopEngine.selectedWords.first
            return MushafVisualSelection(
                surah: first?.surah ?? 0,
                ayah: first?.ayah ?? 0,
                focusWordInAyah: nil,
                loopWordKeys: keys,
                activeLoopWordKey: activeKey
            )
        }
        return selectedVerseHighlight
    }

    var body: some View {
        GeometryReader { geo in
            let posture = duo.resolvePosture(for: geo.size, preference: duoModePref)
            let isUnfoldedWide = geo.size.width >= 520
            let isLandscapeWide = geo.size.width > geo.size.height && geo.size.width >= 660
            let showDoubleSpread = (posture == .unfoldedDoublePage || posture == .bookHalfOpen)
                && !isReciting && !rabt.isActive && mushaf.pageNo < 604
            let sheetMaxWidth: CGFloat = isUnfoldedWide ? 500 : .infinity

            ZStack(alignment: .bottom) {
                parchmentBg.ignoresSafeArea()
                DuoHingeAnchor(observer: duo)
                    .frame(width: 1, height: 1)
                    .allowsHitTesting(false)

                if posture == .tabletopPupitre {
                    // ── MODE PUPITRE / REHAL (Charnière horizontale demi-pliée) ──
                    // MOITIÉ HAUTE = 100 % MUSHAF UNIFORME (1 page plein cadre scrollable uniforme sur les 604 pages OU 2 pages côte à côte!)
                    // MOITIÉ BASSE = Barre d'outils + Compagnon live (Sens / Tajwid / Boucle / Comparer) / Sheikh posés à plat!
                    let pupitreDouble = (pupitreStyleRaw == "double") && !isReciting && !rabt.isActive && mushaf.pageNo < 604
                    let pupitreUniformLarge = (pupitreStyleRaw != "double") && !isReciting && !rabt.isActive
                    ViewStackBreaker {
                        VStack(spacing: 0) {
                            // TOP WING: 100% pure unobstructed Mushaf filling the entire top half!
                            ViewStackBreaker {
                                if pupitreUniformLarge {
                                    ZStack(alignment: .top) {
                                        PupitreUniformScrollPageView(
                                            mushaf: mushaf,
                                            pageNo: mushaf.pageNo,
                                            signature: CurlRenderSignature(
                                                ambiance: ambiance,
                                                tajwidEnabled: tajwid.enabled,
                                                disabledTajwid: tajwid.disabledFamilies,
                                                dressStyle: mushaf.dressStyle,
                                                dressPageFrame: mushaf.dressPageFrame,
                                                dressLineArt: mushaf.dressLineArt,
                                                hideMarks: mushaf.hideMarks,
                                                goldAyahMarks: mushaf.goldAyahMarks,
                                                ghostLevel: ghostMaskLevel,
                                                ghostStyle: ghostMaskStyle,
                                                xRayEnabled: history.xRayHeatmapEnabled,
                                                isDoublePage: false
                                            ),
                                            selection: effectiveVisualSelection,
                                            widthScale: CGFloat(pupitreWidthScale),
                                            onSwipePage: { dir in
                                                mushaf.flip(dir)
                                            },
                                            onWordTap: { w, pg in
                                                handleSingleWordTap(w, onPage: pg)
                                            },
                                            onWordLongPress: { w, pg in
                                                handleWordLongPress(w, onPage: pg)
                                            },
                                            onEmptyTap: {
                                                handleEmptyMushafTap()
                                            }
                                        )
                                        .background(ambiance.paperColor)
                                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                        .padding(.horizontal, 6)

                                        // Subtle Ribbon & Notes overlay on top-right
                                        HStack {
                                            Spacer()
                                            MushafRibbonButton(
                                                isMarked: personal.isRibbonOn(page: mushaf.pageNo),
                                                ambiance: ambiance
                                            ) {
                                                personal.toggleRibbon(
                                                    page: mushaf.pageNo,
                                                    surah: startSurahNumber,
                                                    ayah: startAyahNumber,
                                                    surahName: startSurahName
                                                )
                                            }
                                            .padding(.trailing, 18)
                                        }
                                        .padding(.top, 4)
                                    }
                                } else {
                                    mushafViewport(
                                        showDoubleSpread: pupitreDouble,
                                        isUnfoldedWide: isUnfoldedWide,
                                        intensifySpine: false,
                                        forceLargeReflow: false
                                    )
                                }
                            }
                            .frame(height: max(260, geo.size.height * 0.50 - 12))

                            // Physical hinge crease bar with instant 1 page large / 2 pages + Prev/Next page controls!
                            HStack(spacing: 8) {
                                Label("Pupitre", systemImage: "laptopcomputer")
                                    .font(.system(size: 10.5, weight: .bold))
                                    .foregroundStyle(darkGold.opacity(0.80))

                                HStack(spacing: 3) {
                                    Button {
                                        pupitreStyleRaw = "large"
                                    } label: {
                                        Text("1 page large")
                                            .font(.system(size: 10.5, weight: .bold))
                                            .foregroundStyle(pupitreStyleRaw != "double" ? .white : darkGold)
                                            .padding(.horizontal, 8).padding(.vertical, 3)
                                            .background(pupitreStyleRaw != "double" ? darkGold : darkGold.opacity(0.10), in: Capsule())
                                    }
                                    Button {
                                        pupitreStyleRaw = "double"
                                    } label: {
                                        Text("2 pages")
                                            .font(.system(size: 10.5, weight: .bold))
                                            .foregroundStyle(pupitreStyleRaw == "double" ? .white : darkGold)
                                            .padding(.horizontal, 8).padding(.vertical, 3)
                                            .background(pupitreStyleRaw == "double" ? darkGold : darkGold.opacity(0.10), in: Capsule())
                                    }
                                }

                                if pupitreStyleRaw != "double" {
                                    HStack(spacing: 4) {
                                        Button {
                                            pupitreWidthScale = max(0.75, (pupitreWidthScale - 0.08))
                                        } label: {
                                            Text("A−")
                                                .font(.system(size: 10.5, weight: .heavy))
                                                .foregroundStyle(darkGold)
                                                .padding(.horizontal, 7).padding(.vertical, 3)
                                                .background(darkGold.opacity(0.10), in: Capsule())
                                        }
                                        Button {
                                            pupitreWidthScale = min(1.0, (pupitreWidthScale + 0.08))
                                        } label: {
                                            Text("A+")
                                                .font(.system(size: 10.5, weight: .heavy))
                                                .foregroundStyle(darkGold)
                                                .padding(.horizontal, 7).padding(.vertical, 3)
                                                .background(darkGold.opacity(0.10), in: Capsule())
                                        }
                                    }
                                }

                                Spacer()

                                // Quick RTL Page turn buttons right on the hinge for effortless tabletop reading!
                                HStack(spacing: 5) {
                                    Button { mushaf.flip(1) } label: {
                                        Image(systemName: "chevron.left")
                                            .font(.system(size: 10.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .frame(width: 24, height: 22)
                                            .background(darkGold.opacity(0.10), in: Capsule())
                                    }
                                    .accessibilityLabel("Page suivante")
                                    Button { mushaf.flip(-1) } label: {
                                        Image(systemName: "chevron.right")
                                            .font(.system(size: 10.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .frame(width: 24, height: 22)
                                            .background(darkGold.opacity(0.10), in: Capsule())
                                    }
                                    .accessibilityLabel("Page précédente")
                                }
                            }
                            .padding(.horizontal, 14)
                            .frame(height: 28)

                            // BOTTOM WING: Top utility bar moved cleanly to the flat desk half + Companion / Sheikh / Controls!
                            VStack(spacing: 0) {
                                if !isReciting && !pureReadingMode {
                                    ViewStackBreaker { topUtilityBar(isUnfoldedWide: isUnfoldedWide, posture: posture) }
                                }
                                ViewStackBreaker {
                                    pupitreBottomDeck(maxWidth: min(geo.size.width - 24, 720))
                                }
                            }
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    }
                } else if (isLandscapeWide || posture == .bookHalfOpen) && isReciting {
                    // ── IPHONE DUO SPLIT STUDIO (Paysage déplié OU Livre demi-plié en récitation) ──
                    // Gauche = Sheikh / Fiche de correction / Onde | Droite = Mushaf plein hauteur!
                    ViewStackBreaker {
                        HStack(spacing: posture == .bookHalfOpen ? 16 : 12) {
                            VStack(spacing: 10) {
                                if voice.coachStyle == .sheikh {
                                    SheikhTopStage(
                                        coach: voice.coach,
                                        phase: voice.phase,
                                        mode: voice.mode,
                                        showSubtitle: voice.finding == nil,
                                        darkGold: darkGold,
                                        softGreen: softGreen,
                                        warmAmber: warmAmber,
                                        parchmentBg: parchmentBg,
                                        isDark: ambiance == .nightEmerald
                                    )
                                }
                                if let f = voice.finding {
                                    if voice.coachStyle == .classic {
                                        ViewStackBreaker { classicCorrectionSheet(f) }
                                    } else {
                                        compactCorrectionBanner(f)
                                    }
                                }
                                if rabt.isActive {
                                    rabtProgressBanner
                                }
                                Spacer(minLength: 4)
                                slimRecitationBottomBar
                            }
                            .frame(width: posture == .bookHalfOpen ? max(280, geo.size.width * 0.46) : 325)
                            .padding(.vertical, 8)
                            .padding(.leading, 10)

                            ViewStackBreaker {
                                mushafViewport(showDoubleSpread: false, isUnfoldedWide: isUnfoldedWide, intensifySpine: false)
                            }
                            .padding(.vertical, 8)
                            .padding(.trailing, 10)
                        }
                    }
                } else {
                    ViewStackBreaker {
                        VStack(spacing: 0) {
                            // TOP AREA: Sheikh stage in Virtual Sheikh mode; clean top utility bar when idle (hidden in Mushaf Pur mode)
                            if isReciting && voice.coachStyle == .sheikh {
                                SheikhTopStage(
                                    coach: voice.coach,
                                    phase: voice.phase,
                                    mode: voice.mode,
                                    showSubtitle: voice.finding == nil,
                                    darkGold: darkGold,
                                    softGreen: softGreen,
                                    warmAmber: warmAmber,
                                    parchmentBg: parchmentBg,
                                    isDark: ambiance == .nightEmerald
                                )
                                .transition(.move(edge: .top).combined(with: .opacity))
                            } else if !isReciting && !pureReadingMode {
                                ViewStackBreaker { topUtilityBar(isUnfoldedWide: isUnfoldedWide, posture: posture) }
                                    .transition(.move(edge: .top).combined(with: .opacity))
                            }

                            // MUSHAF VIEWPORT: Single Page OR True RTL Double-Page Open Book on iPhone Duo!
                            mushafViewport(showDoubleSpread: showDoubleSpread, isUnfoldedWide: isUnfoldedWide, intensifySpine: posture == .bookHalfOpen)
                                .padding(.top, (isReciting && voice.coachStyle == .classic) ? 6 : 0)
                                .padding(.bottom, pureReadingMode ? 8 : (isReciting ? 64 : (showIntro ? 8 : 88)))
                        }
                    }

                    // BOTTOM OVERLAY: Floating proportional sheets (capped at 500pt on unfolded iPhone Duo!)
                    if !pureReadingMode {
                        VStack(spacing: 8) {
                            if let toast = voice.recentResultToast, !isReciting {
                                quickResultToastCard(toast)
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            }

                            if isScrubbingPage {
                                scrubPreviewBubble
                                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
                            }

                            if !isReciting, !showIntro, let w = inspectedWord {
                                wordTajwidCard(w)
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            }

                            if isReciting, voice.coachStyle == .classic, let f = voice.finding {
                                ViewStackBreaker { classicCorrectionSheet(f) }
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            } else if isReciting {
                                ViewStackBreaker { slimRecitationBottomBar }
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            } else if loopEngine.isActiveOrSelecting {
                                ViewStackBreaker { passageLoopDock }
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            } else if showIntro {
                                ViewStackBreaker { teacherIntroSheet }
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            } else {
                                ViewStackBreaker { idleBottomBar }
                                    .frame(maxWidth: sheetMaxWidth)
                                    .transition(.move(edge: .bottom).combined(with: .opacity))
                            }
                        }
                        .frame(maxWidth: .infinity)
                    } else {
                        Button {
                            withAnimation(.easeInOut(duration: 0.24)) { pureReadingMode = false }
                        } label: {
                            Text(showDoubleSpread ? "Pages \(mushaf.pageNo)–\(mushaf.pageNo + 1) · Toucher pour les outils" : "Page \(mushaf.pageNo) · Toucher pour les outils")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(darkGold.opacity(0.70))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 5)
                                .background(cardSurface.opacity(0.72), in: Capsule())
                        }
                        .padding(.bottom, 6)
                        .transition(.opacity)
                    }
                }
            }
            .onAppear {
                mushaf.doublePageActive = showDoubleSpread
            }
            .onChange(of: showDoubleSpread) { _, active in
                mushaf.doublePageActive = active
            }
            .onChange(of: posture) { _, _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                    if !isReciting { mushaf.view.zoomToStep(0) }
                    mushaf.view.relayout()
                    mushaf.view.resetView()
                    mushaf.view.setNeedsDisplay()
                    if mushaf.doublePageActive {
                        mushaf.companionView.relayout()
                        mushaf.companionView.resetView()
                        mushaf.companionView.setNeedsDisplay()
                    }
                }
            }
            .onChange(of: voice.recentResultToast) { _, newToast in
                scheduleResultAutoDismiss(for: newToast)
            }
        }
        .confirmationDialog("Correction du mot", isPresented: Binding(get: { disputedMistake != nil }, set: { if !$0 { disputedMistake = nil } }), presenting: disputedMistake) { item in
            Button("Ce mot était correct") {
                voice.dismissLiveMistake(id: item.id)
                if voice.lastReviewableMistake(surah: item.surah, ayah: item.ayah, word: item.word) == nil,
                   let page = mushaf.page,
                   let w = page.words.first(where: { $0.surah == item.surah && $0.ayah == item.ayah && $0.word == item.word }),
                   let marker = persistentErrorHandles.removeValue(forKey: w.index) {
                    page.removeHighlight(marker)
                    mushaf.view.setNeedsDisplay()
                }
            }
            Button("Annuler", role: .cancel) {}
        } message: { item in Text(item.wordText) }
        .onChange(of: voice.comparePhase) { _, _ in updateComparisonLetter() }
        .preferredColorScheme(ambiance.colorScheme)
        .animation(.spring(response: 0.34, dampingFraction: 0.86), value: isReciting)
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: duo.hingeState)
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: duoModeRaw)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: voice.finding != nil)
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: showIntro)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: showAdvancedIntro)
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: voice.recentResultToast != nil)
        .animation(.easeInOut(duration: 0.24), value: pureReadingMode)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: inspectedWord?.index)
        .onAppear {
            configureInitialMushaf()
            if openIkhtibarOnLaunch {
                showIntro = false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { showIkhtibar = true }
            } else if openDashboardOnLaunch {
                showIntro = false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { showDashboard = true }
            }
        }
        .onChange(of: mushaf.pageNo) { _, newPage in
            if !isScrubbingPage { scrubPageValue = Double(newPage) }
            inspectedWord = nil
            selectedVerseHighlight = nil
            if loopEngine.isActiveOrSelecting { loopEngine.clearSelection() }
            revealedGhostWords.removeAll()
            clearRecitationHighlights()
            if let p = mushaf.page {
                // Initial loading and verse links can already select a word
                // on the newly displayed page.
                let selected = selectedStartWord.flatMap { selection in
                    p.words.first { $0.wordKey == selection.wordKey }
                }
                let w = selected ?? defaultStartWord(for: p)
                selectedStartWord = w
                if let w {
                    voice.currentSurah = w.surah
                    voice.currentAyah = w.ayah
                }
            }
            applyTajwidToCurrentPage()
            applyXRayHeatmapIfNeeded()
            if ghostMaskLevel != .off { applyGhostMask(startWordIndex: nil) }
        }
        .onChange(of: ambianceRaw) { _, _ in
            applyAmbianceToMushaf()
            if let winScene = UIApplication.shared.connectedScenes.first as? UIWindowScene {
                for w in winScene.windows {
                    if let presented = w.rootViewController?.presentedViewController as? NativeMushafHostingController {
                        presented.overrideUserInterfaceStyle = (ambiance == .nightEmerald) ? .dark : .light
                    }
                }
            }
        }
        .onChange(of: ghostStyleRaw) { _, _ in
            if ghostMaskLevel != .off { applyGhostMask(startWordIndex: nil) }
        }
        .onChange(of: history.xRayHeatmapEnabled) { _, _ in
            applyXRayHeatmapIfNeeded()
        }
        .onChange(of: ghostMaskLevel) { _, newLevel in
            revealedGhostWords.removeAll()
            if newLevel == .off {
                mushaf.page?.unmask()
                mushaf.view.setNeedsDisplay()
                mushaf.companionPage?.unmask()
                mushaf.companionView.setNeedsDisplay()
            } else {
                applyGhostMask(startWordIndex: nil)
            }
        }
        .onChange(of: tajwid.enabled) { _, _ in
            applyTajwidToCurrentPage()
            applyTajwidToCompanionPage()
        }
        .onChange(of: tajwid.disabledFamilies) { _, _ in
            applyTajwidToCurrentPage()
            applyTajwidToCompanionPage()
        }
        .sheet(isPresented: $showGoTo) { GoToSheet(m: mushaf) }
        .sheet(isPresented: $showAppearance) {
            MushafAppearanceSheet(
                mushaf: mushaf,
                ambianceRaw: $ambianceRaw,
                duoModeRaw: $duoModeRaw,
                isWideDevice: UIScreen.main.bounds.width >= 520 || UIScreen.main.bounds.height >= 850,
                onStyleChanged: { applyAmbianceToMushaf() }
            )
        }
        .sheet(isPresented: $showTajwidSheet) { TajwidRulesSheet(engine: tajwid, pageHasLetters: mushaf.lettersOn) }
        .sheet(isPresented: $showVoiceCompare) {
            VoiceCompareSheet(
                voice: voice,
                coach: voice.coach,
                currentSurah: startSurahNumber,
                currentAyah: startAyahNumber,
                surahNameProvider: { surahDisplayName($0) },
                ambiance: ambiance,
                onStartReciting: { startRecitation() }
            )
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
        .sheet(item: $longPressTarget, onDismiss: {
            if let sel = selectedVerseHighlight {
                selectedVerseHighlight = MushafVisualSelection(surah: sel.surah, ayah: sel.ayah, focusWordInAyah: nil)
            }
        }) { target in
            WordLongPressSheet(
                word: target.word,
                pageWords: mushaf.page?.words ?? [],
                pageNo: target.pageNo,
                surahName: surahDisplayName(target.word.surah),
                voice: voice,
                tajwid: tajwid,
                history: history,
                personal: personal,
                ambiance: ambiance,
                onSelectWord: { newW in
                    selectedStartWord = newW
                    voice.currentSurah = newW.surah
                    voice.currentAyah = newW.ayah
                    selectedVerseHighlight = MushafVisualSelection(surah: newW.surah, ayah: newW.ayah, focusWordInAyah: newW.word)
                    highlightSelectedAyah(surah: newW.surah, ayah: newW.ayah)
                },
                onStartWordLoopSelection: { w in
                    showIntro = false
                    loopEngine.beginSelection(startingAt: w, pageWords: mushaf.page?.words ?? [])
                },
                onReciteFromWord: { w in
                    selectedStartWord = w
                    voice.currentSurah = w.surah
                    voice.currentAyah = w.ayah
                    startRecitation()
                },
                onRepeatVerseRabt: { s, a in
                    startRabtLoop(surah: s, ayahs: [a], repeats: 3)
                },
                onTestVerseMasked: { w in
                    selectedStartWord = mushaf.page?.words.first(where: { $0.surah == w.surah && $0.ayah == w.ayah }) ?? w
                    voice.currentSurah = w.surah
                    voice.currentAyah = w.ayah
                    ghostMaskLevel = .blank
                    startRecitation(historyMode: .hifdh, endAyah: w.ayah, skipGreeting: true)
                },
                onOpenCompare: { w in
                    selectedStartWord = w
                    voice.currentSurah = w.surah
                    voice.currentAyah = w.ayah
                    showVoiceCompare = true
                }
            )
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showDailySession) {
            DailyGuidedSessionSheet(
                history: history,
                personal: personal,
                currentSurah: startSurahNumber,
                currentAyah: startAyahNumber,
                currentPage: mushaf.pageNo,
                surahNameProvider: { surahDisplayName($0) },
                ambiance: ambiance,
                onLaunchVerse: { s, a, masked in
                    jumpToPassage(surah: s, ayah: a, wordInAyah: 1)
                    if masked { ghostMaskLevel = .blank }
                    startRecitation(historyMode: masked ? .hifdh : .teacher, skipGreeting: false)
                }
            )
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showOfflinePacks) {
            OfflinePacksSheet(
                voice: voice,
                currentSurah: startSurahNumber,
                surahNameProvider: { surahDisplayName($0) },
                ambiance: ambiance
            )
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showPageNotes) {
            PageNotesSheet(
                personal: personal,
                currentPage: mushaf.pageNo,
                surahNameProvider: { surahDisplayName($0) },
                onJumpToNote: { item in
                    jumpToPassage(surah: item.surah, ayah: item.ayah, wordInAyah: item.word)
                }
            )
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showDashboard) {
            RecitationDashboardView(
                store: history,
                atlas: mushaf.atlas,
                onListenWord: { s, a, w in voice.playWordAudio(surah: s, ayah: a, wordInAyah: w) },
                onJumpToPassage: { s, a, w in jumpToPassage(surah: s, ayah: a, wordInAyah: w) },
                onOpenHifzStudio: { showHifzStudio = true }
            )
        }
        .sheet(isPresented: $showHifzStudio) {
            HifzStudioHubSheet(
                ghostLevel: $ghostMaskLevel,
                ghostStyle: ghostStyleBinding,
                history: history,
                rabt: rabt,
                currentPage: mushaf.pageNo,
                pageAyahs: mushaf.page?.ayahKeys() ?? [],
                atlas: mushaf.atlas,
                onStartGhostRecitation: { lvl in
                    ghostMaskLevel = lvl
                    startRecitation(historyMode: .hifdh)
                },
                onStartRabt: { surah, ayahs, repeats in
                    startRabtLoop(surah: surah, ayahs: ayahs, repeats: repeats)
                },
                onOpenIkhtibar: { showIkhtibar = true },
                onOpenMutashabihat: { showMutashabihat = true },
                onOpenPageAnchor: { showPageAnchor = true },
                onOpenDashboard: { showDashboard = true }
            )
        }
        .sheet(isPresented: $showIkhtibar) {
            IkhtibarDrillView(
                voice: voice,
                history: history,
                currentPage: mushaf.pageNo,
                atlas: mushaf.atlas,
                onLaunchOnMushaf: { ch in launchIkhtibarOnMushaf(ch) }
            )
        }
        .sheet(isPresented: $showMutashabihat) {
            MutashabihatView(
                voice: voice,
                pageAyahs: mushaf.page?.ayahKeys() ?? [],
                atlas: mushaf.atlas,
                onJumpToVerse: { s, a in jumpToPassage(surah: s, ayah: a, wordInAyah: nil) }
            )
        }
        .sheet(isPresented: $showPageAnchor) {
            PageAnchorDrillView(
                voice: voice,
                history: history,
                currentPage: mushaf.pageNo,
                atlas: mushaf.atlas,
                onJumpToPage: { pg in
                    mushaf.loadPage(pg)
                    showIntro = false
                }
            )
        }
        .sheet(item: $voice.examSummary) { summary in
            ExamSummarySheet(summary: summary, voice: voice)
        }
    }

    // MARK: - Adaptive Mushaf Viewport
    // Idle reading: TRUE interactive finger-tracked Apple Books UIPageViewController (.pageCurl) in 1-page OR 2-page RTL!
    // Active recitation / zoomed: Live QvpPageView with auto-zoom, progressive green/blue highlights & smooth auto-scroll!

    private var curlRenderSignature: CurlRenderSignature {
        CurlRenderSignature(
            ambiance: ambiance,
            tajwidEnabled: tajwid.enabled,
            disabledTajwid: tajwid.disabledFamilies,
            dressStyle: mushaf.dressStyle,
            dressPageFrame: mushaf.dressPageFrame,
            dressLineArt: mushaf.dressLineArt,
            hideMarks: mushaf.hideMarks,
            goldAyahMarks: mushaf.goldAyahMarks,
            ghostLevel: ghostMaskLevel,
            ghostStyle: ghostMaskStyle,
            xRayEnabled: history.xRayHeatmapEnabled,
            isDoublePage: mushaf.doublePageActive
        )
    }

    @ViewBuilder
    private func mushafViewport(showDoubleSpread: Bool, isUnfoldedWide: Bool, intensifySpine: Bool, forceLargeReflow: Bool = false) -> some View {
        let useInteractiveCurl = !isReciting && !rabt.isActive && mushaf.zoomStep == 0 && !forceLargeReflow

        ZStack(alignment: .top) {
            if useInteractiveCurl {
                // REAL APPLE BOOKS INTERACTIVE FINGER-TRACKED CURVED PAGE TURN (1-page OR 2-page RTL!)
                ZStack {
                    MushafPageCurlView(
                        mushaf: mushaf,
                        tajwid: tajwid,
                        pageNo: mushaf.pageNo,
                        isDoublePage: showDoubleSpread,
                        signature: CurlRenderSignature(
                            ambiance: ambiance,
                            tajwidEnabled: tajwid.enabled,
                            disabledTajwid: tajwid.disabledFamilies,
                            dressStyle: mushaf.dressStyle,
                            dressPageFrame: mushaf.dressPageFrame,
                            dressLineArt: mushaf.dressLineArt,
                            hideMarks: mushaf.hideMarks,
                            goldAyahMarks: mushaf.goldAyahMarks,
                            ghostLevel: ghostMaskLevel,
                            ghostStyle: ghostMaskStyle,
                            xRayEnabled: history.xRayHeatmapEnabled,
                            isDoublePage: showDoubleSpread
                        ),
                        selection: effectiveVisualSelection,
                        resetZoomToken: curlResetZoomToken,
                        onPageChanged: { newPage in
                            if mushaf.pageNo != newPage {
                                mushaf.loadPage(newPage)
                            }
                        },
                        onWordTap: { w, tappedPage in
                            handleSingleWordTap(w, onPage: tappedPage)
                        },
                        onWordLongPress: { w, tappedPage in
                            handleWordLongPress(w, onPage: tappedPage)
                        },
                        onZoomStateChanged: { zoomed in
                            curlIsZoomed = zoomed
                        },
                        onEmptyTap: {
                            handleEmptyMushafTap()
                        }
                    )
                    .id(showDoubleSpread ? "curl-double" : "curl-single")

                    if showDoubleSpread {
                        RealisticBookBindingOverlay(
                            isDark: ambiance == .nightEmerald,
                            intensified: intensifySpine
                        )
                    }
                }
                .background(ambiance.paperColor)
                .clipShape(RoundedRectangle(cornerRadius: showDoubleSpread ? 12 : (isUnfoldedWide ? 14 : 0), style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: showDoubleSpread ? 12 : (isUnfoldedWide ? 14 : 0), style: .continuous)
                        .stroke(darkGold.opacity(showDoubleSpread ? (ambiance == .nightEmerald ? 0.26 : 0.18) : 0), lineWidth: 1)
                )
                .shadow(color: .black.opacity(showDoubleSpread ? (ambiance == .nightEmerald ? 0.45 : 0.14) : 0), radius: 14, y: 4)
                .padding(.horizontal, showDoubleSpread ? 4 : (isUnfoldedWide ? 6 : 0))
                .ignoresSafeArea(.keyboard)
            } else {
                // LIVE RECITATION / ZOOMED VIEWPORT (stable identity prevents flicker during 25Hz micLevel updates!)
                PageViewRep(view: mushaf.view)
                    .id("live-qvp-recitation-page")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(isUnfoldedWide ? ambiance.paperColor.opacity(0.6) : .clear)
                    .clipShape(RoundedRectangle(cornerRadius: isUnfoldedWide ? 14 : 0, style: .continuous))
                    .padding(.horizontal, isUnfoldedWide ? 6 : 0)
                    .ignoresSafeArea(.keyboard)
            }

            VStack(spacing: 6) {
                if rabt.isActive {
                    rabtProgressBanner
                        .frame(maxWidth: isUnfoldedWide ? 520 : .infinity)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }

                if isReciting, voice.coachStyle == .sheikh, let f = voice.finding {
                    compactCorrectionBanner(f)
                        .frame(maxWidth: isUnfoldedWide ? 520 : .infinity)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }

                if isReciting && !voice.talqinHintText.isEmpty && voice.finding == nil {
                    HStack(spacing: 6) {
                        Image(systemName: "wind")
                            .font(.system(size: 12, weight: .bold))
                        Text(voice.talqinHintText)
                            .font(.system(size: 13, weight: .bold))
                    }
                    .foregroundStyle(warmAmber)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(cardSurface.opacity(0.96), in: Capsule())
                    .overlay(Capsule().stroke(warmAmber.opacity(0.35), lineWidth: 1))
                    .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
                    .transition(.opacity)
                }

                if !isReciting && !rabt.isActive && !pureReadingMode {
                    let touching = MutashabihatEngine.shared.pairsTouching(ayahKeys: mushaf.page?.ayahKeys() ?? [])
                    let pageNotesCount = personal.notesForPage(mushaf.pageNo).count
                    HStack(alignment: .top, spacing: 8) {
                        if mushaf.zoomStep > 0 || curlIsZoomed {
                            Button {
                                mushaf.zoomStep = 0
                                mushaf.view.zoomToStep(0)
                                mushaf.view.resetView()
                                curlResetZoomToken += 1
                                curlIsZoomed = false
                            } label: {
                                Label("100 % · Page tournée", systemImage: "arrow.down.right.and.arrow.up.left")
                                    .font(.system(size: 11, weight: .bold))
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(darkGold, in: Capsule())
                                    .shadow(color: .black.opacity(0.12), radius: 5, y: 2)
                            }
                            .padding(.leading, isUnfoldedWide ? 18 : 10)
                        }

                        Spacer()

                        if pageNotesCount > 0 {
                            Button { showPageNotes = true } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: "note.text")
                                        .font(.system(size: 11, weight: .bold))
                                    Text("Notes · \(pageNotesCount)")
                                        .font(.system(size: 11.5, weight: .bold))
                                        .lineLimit(1)
                                }
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(softGreen)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 5)
                                .background(cardSurface.opacity(0.94), in: Capsule())
                                .overlay(Capsule().stroke(softGreen.opacity(0.35), lineWidth: 1))
                                .shadow(color: .black.opacity(0.06), radius: 5, y: 2)
                            }
                        }

                        if !touching.isEmpty {
                            Button { showMutashabihat = true } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: "arrow.triangle.branch")
                                        .font(.system(size: 11, weight: .bold))
                                    Text("Mutashabihat · \(touching.count)")
                                        .font(.system(size: 11.5, weight: .bold))
                                        .lineLimit(1)
                                }
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(warmAmber)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(cardSurface.opacity(0.94), in: Capsule())
                                .overlay(Capsule().stroke(warmAmber.opacity(0.32), lineWidth: 1))
                                .shadow(color: .black.opacity(0.06), radius: 5, y: 2)
                            }
                        }

                        MushafRibbonButton(
                            isMarked: personal.isRibbonOn(page: mushaf.pageNo),
                            ambiance: ambiance
                        ) {
                            personal.toggleRibbon(
                                page: mushaf.pageNo,
                                surah: startSurahNumber,
                                ayah: startAyahNumber,
                                surahName: startSurahName
                            )
                        }
                        .padding(.trailing, isUnfoldedWide ? 22 : 12)
                    }
                }
            }
            .padding(.top, 6)
        }
    }

    // MARK: - Initial Setup (Page 598 Al-Qadr + 604-Page Letter-by-Letter Tajwid + Ornaments)

    private func configureInitialMushaf() {
        mushaf.theme = ambiance.qvpThemeKey
        mushaf.zoomModeIdx = 1 // Continuous pinch-to-zoom reflow
        mushaf.fillHeight = true
        mushaf.onPageLoaded = { applyTajwidToCurrentPage() }
        mushaf.onCompanionPageLoaded = { applyTajwidToCompanionPage() }

        let targetPage: Int = {
            if let s = initialSurah, let a = initialAyah, let pg = mushaf.atlas?.pageOf(s, a) {
                return pg
            }
            if let s = initialSurah, let pg = mushaf.atlas?.pageOfSurah(s) {
                return pg
            }
            if let p = initialPage, (1...604).contains(p) {
                return p
            }
            return 598
        }()
        mushaf.loadPage(targetPage)
        scrubPageValue = Double(targetPage)

        if let styles = mushaf.ornaments?.styles() {
            if let preferred = styles.first(where: { $0.style.localizedCaseInsensitiveContains("hafs") || $0.style.localizedCaseInsensitiveContains("deluxe") || $0.style.localizedCaseInsensitiveContains("madinah") }) ?? styles.first {
                mushaf.dressStyle = preferred.style
            }
        }

        if let p = mushaf.page {
            let requestedWord: QvpWord? = {
                if let s = initialSurah {
                    let a = initialAyah ?? 1
                    return p.words.first(where: { $0.surah == s && $0.ayah == a })
                        ?? p.words.first(where: { $0.surah == s })
                }
                return nil
            }()
            if let w = requestedWord ?? defaultStartWord(for: p) {
                selectedStartWord = w
                voice.currentSurah = w.surah
                voice.currentAyah = w.ayah
            }
        }

        applyTajwidToCurrentPage()
        applyTajwidToCompanionPage()

        // Auto-return to Apple Books .pageCurl whenever user pinches back out to step 0!
        mushaf.view.onZoomChanged = { z in
            if z.step <= 0 && mushaf.zoomStep != 0 && !isReciting {
                mushaf.zoomStep = 0
            }
        }

        // Single tap on any word -> cleanly selects the WHOLE VERSE; Long-press -> rich word & verse options sheet!
        mushaf.view.selectionEnabled = false
        mushaf.view.longPressDuration = 0.35
        mushaf.view.onWordTap = { w, _ in
            handleSingleWordTap(w, onPage: mushaf.pageNo)
        }
        mushaf.view.onLongPress = { hit in
            guard let p = mushaf.page, let hit, hit.word >= 0, hit.word < p.words.count else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            handleWordLongPress(p.words[hit.word], onPage: mushaf.pageNo)
        }
        mushaf.view.onEmptyTap = {
            handleEmptyMushafTap()
        }
        mushaf.companionView.selectionEnabled = false
        mushaf.companionView.longPressDuration = 0.35
        mushaf.companionView.onWordTap = { w, _ in
            handleSingleWordTap(w, onPage: min(604, mushaf.pageNo + 1))
        }
        mushaf.companionView.onLongPress = { hit in
            guard let cp = mushaf.companionPage, let hit, hit.word >= 0, hit.word < cp.words.count else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            handleWordLongPress(cp.words[hit.word], onPage: min(604, mushaf.pageNo + 1))
        }
        mushaf.companionView.onEmptyTap = {
            handleEmptyMushafTap()
        }

        // Wire QuranCoachBrain callbacks onto QvpPage (Progressive green trail + active verse + crisp blue current word + auto-scroll + Ghost Reveal!)
        voice.onWordProgress = { wordIdx, surah, ayah in
            applyProgressiveLiveTracking(wordIdx: wordIdx, surah: surah, ayah: ayah)
            smoothScrollToWord(wordIdx)
            if hifdhMaskMode || rabt.stage.needsMask {
                revealedGhostWords.insert(wordIdx)
                mushaf.page?.unmaskWord(wordIdx)
                mushaf.view.setNeedsDisplay()
            }
        }
        voice.onTalqinRevealWord = { wordIdx in
            revealedGhostWords.insert(wordIdx)
            mushaf.page?.unmaskWord(wordIdx)
            mushaf.view.setNeedsDisplay()
        }
        voice.onWordMistake = { f in
            applyPersistentMistakeMarker(wordIdx: f.wordIndex, isTiming: f.isTimingStyle)
            smoothScrollToWord(f.wordIndex)
        }
        voice.onValidatedWord = { wordIdx in
            softenMistakeMarker(wordIdx: wordIdx)
            if hifdhMaskMode || rabt.stage.needsMask {
                revealedGhostWords.insert(wordIdx)
                mushaf.page?.unmaskWord(wordIdx)
                mushaf.view.setNeedsDisplay()
            }
        }
        voice.onRangeCompleted = {
            if rabt.isActive {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let next = rabt.advance()
                if next == .completed {
                    stopRecitation()
                } else {
                    runCurrentRabtStage()
                }
            } else {
                stopRecitation()
            }
        }
        voice.onPageFinished = {
            clearRecitationHighlights()
            revealedGhostWords.removeAll()
            let nextPage = mushaf.pageNo + 1
            if nextPage <= 604 {
                mushaf.loadPage(nextPage)
                applyTajwidToCurrentPage()
                applyComfortableRecitationZoom()
                if let words = mushaf.page?.words, let first = words.first {
                    if hifdhMaskMode { applyGhostMask(startWordIndex: first.index) }
                    smoothScrollToWord(first.index)
                    voice.startSession(words: words, startWordIndex: first.index, mode: voice.mode, hifdhMask: hifdhMaskMode)
                }
            } else {
                stopRecitation()
            }
        }

        Task { _ = await voice.prepareIfNeeded() }
    }

    private func defaultStartWord(for page: QvpPage) -> QvpWord? {
        if let qadr = page.words.first(where: { $0.surah == 97 && $0.ayah == 1 }) {
            return qadr
        }
        return page.words.first(where: { $0.ayah == 1 }) ?? page.words.first
    }

    private func applyTajwidToCurrentPage() {
        guard let p = mushaf.page else { return }
        tajwid.computeMarks(for: p)
        tajwid.paint(on: p, hasLetters: mushaf.lettersOn, view: mushaf.view)
    }

    private func applyTajwidToCompanionPage() {
        guard let cp = mushaf.companionPage else { return }
        // Paint companion page using a lightweight temporary TajwidRuleEngine pass sharing enabled/disabled settings
        let companionEngine = TajwidRuleEngine()
        companionEngine.enabled = tajwid.enabled
        companionEngine.disabledFamilies = tajwid.disabledFamilies
        companionEngine.computeMarks(for: cp)
        companionEngine.paint(on: cp, hasLetters: mushaf.companionLettersOn, view: mushaf.companionView)
        if ghostMaskLevel != .off {
            GhostMaskRenderer.apply(
                level: ghostMaskLevel,
                visualStyle: ghostMaskStyle,
                blockColor: ambiance.maskBlockRGBA,
                on: cp,
                view: mushaf.companionView,
                startWordIndex: nil,
                revealedIndices: []
            )
        }
    }

    private func applyAmbianceToMushaf() {
        mushaf.theme = ambiance.qvpThemeKey
        applyTajwidToCurrentPage()
        applyTajwidToCompanionPage()
        if ghostMaskLevel != .off { applyGhostMask(startWordIndex: nil) }
    }

    // MARK: - Recitation Controls + Auto-Zoom & Smooth Auto-Scroll + Hifz Runners

    private func startRecitation(
        historyMode: CoachHistoryMode? = nil,
        endAyah: Int? = nil,
        skipGreeting: Bool = false
    ) {
        guard let p = mushaf.page, !p.words.isEmpty else { return }
        clearRecitationHighlights()
        clearXRayHeatmap()
        loopEngine.clearSelection()
        revealedGhostWords.removeAll()
        inspectedWord = nil
        showIntro = false

        let startWord = selectedStartWord
            ?? defaultStartWord(for: p)
            ?? p.words[0]

        if hifdhMaskMode {
            applyGhostMask(startWordIndex: startWord.index)
        } else {
            p.unmask()
            mushaf.view.setNeedsDisplay()
        }

        // In Sheikh style: auto-zoom into LARGE reflowed calligraphy + auto-scroll; in Classic style: keep full Mushaf page!
        if voice.coachStyle == .sheikh {
            mushaf.view.zoomEnabled = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.34) {
                guard isReciting else { return }
                applyComfortableRecitationZoom()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                    guard isReciting else { return }
                    if mushaf.view.zoom.step == 0 && !mushaf.view.zoomSteps.isEmpty {
                        applyComfortableRecitationZoom()
                    }
                    applyProgressiveLiveTracking(wordIdx: startWord.index, surah: startWord.surah, ayah: startWord.ayah)
                    smoothScrollToWord(startWord.index, animated: false)
                }
            }
        } else {
            applyProgressiveLiveTracking(wordIdx: startWord.index, surah: startWord.surah, ayah: startWord.ayah)
        }

        voice.startSession(
            words: p.words,
            startWordIndex: startWord.index,
            mode: voice.mode,
            hifdhMask: hifdhMaskMode,
            historyMode: historyMode,
            endAyah: endAyah,
            skipGreeting: skipGreeting
        )
    }

    private func stopRecitation() {
        scrollAnimTask?.cancel()
        rabtTask?.cancel(); rabtTask = nil
        if rabt.isActive { rabt.stop() }
        voice.stop()
        clearRecitationHighlights()
        revealedGhostWords.removeAll()
        if ghostMaskLevel == .off {
            mushaf.page?.unmask()
        } else {
            applyGhostMask(startWordIndex: nil)
        }
        applyXRayHeatmapIfNeeded()
        // Wait until the idle frame height settles, THEN restore printed page & resetView cleanly (zero display glitch!)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.38) {
            mushaf.view.zoomToStep(0)
            mushaf.view.relayout()
            mushaf.view.resetView()
            mushaf.view.setNeedsDisplay()
        }
    }

    private func handleSingleWordTap(_ w: QvpWord, onPage tappedPage: Int) {
        guard !isReciting else { return }
        if pureReadingMode { pureReadingMode = false; return }
        if mushaf.pageNo != tappedPage {
            mushaf.loadPage(tappedPage)
        }
        // If Word-to-Word Loop selection mode is active, single tap sets Start -> End of the word range!
        if loopEngine.isActiveOrSelecting {
            let exact = mushaf.page?.words.first(where: { $0.surah == w.surah && $0.ayah == w.ayah && $0.word == w.word }) ?? w
            loopEngine.handleSelectionTap(exact, pageWords: mushaf.page?.words ?? [])
            UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.75)
            return
        }
        // Normal single tap selects the ENTIRE VERSE cleanly (sets start to the 1st word of that verse + highlights the whole verse!)
        let firstOfAyah = mushaf.page?.words.first(where: { $0.surah == w.surah && $0.ayah == w.ayah }) ?? w
        selectedStartWord = firstOfAyah
        inspectedWord = nil
        voice.currentSurah = w.surah
        voice.currentAyah = w.ayah
        selectedVerseHighlight = MushafVisualSelection(surah: w.surah, ayah: w.ayah, focusWordInAyah: nil)
        highlightSelectedAyah(surah: w.surah, ayah: w.ayah)
        UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.65)
    }

    private func handleWordLongPress(_ w: QvpWord, onPage tappedPage: Int) {
        if isReciting {
            disputedMistake = voice.lastReviewableMistake(surah: w.surah, ayah: w.ayah, word: w.word)
            return
        }
        if pureReadingMode { pureReadingMode = false }
        if mushaf.pageNo != tappedPage {
            mushaf.loadPage(tappedPage)
        }
        applyTajwidToCurrentPage()
        let exactWord = mushaf.page?.words.first(where: { $0.surah == w.surah && $0.ayah == w.ayah && $0.word == w.word }) ?? w
        selectedStartWord = exactWord
        inspectedWord = nil
        voice.currentSurah = exactWord.surah
        voice.currentAyah = exactWord.ayah
        selectedVerseHighlight = MushafVisualSelection(surah: exactWord.surah, ayah: exactWord.ayah, focusWordInAyah: exactWord.word)
        highlightSelectedAyah(surah: exactWord.surah, ayah: exactWord.ayah)
        longPressTarget = LongPressWordTarget(word: exactWord, pageNo: tappedPage)
    }

    private func handleEmptyMushafTap() {
        guard !isReciting else { return }
        if inspectedWord != nil {
            inspectedWord = nil
        } else if showIntro {
            showIntro = false
        } else if selectedVerseHighlight != nil {
            selectedVerseHighlight = nil
            if hlAyahSelectHandle != 0, let p = mushaf.page {
                p.removeHighlight(hlAyahSelectHandle)
                hlAyahSelectHandle = 0
                mushaf.view.setNeedsDisplay()
            }
        } else {
            pureReadingMode.toggle()
        }
    }

    private func jumpToPassage(surah: Int, ayah: Int, wordInAyah: Int?) {
        guard let pg = mushaf.atlas?.pageOf(surah, ayah) else { return }
        if mushaf.pageNo != pg {
            mushaf.loadPage(pg)
        }
        showIntro = false
        if let p = mushaf.page {
            let match = (wordInAyah.flatMap { wNum in p.words.first(where: { $0.surah == surah && $0.ayah == ayah && $0.word == wNum }) })
                ?? p.words.first(where: { $0.surah == surah && $0.ayah == ayah })
            if let target = match {
                selectedStartWord = target
                voice.currentSurah = surah
                voice.currentAyah = ayah
                selectedVerseHighlight = MushafVisualSelection(surah: surah, ayah: ayah, focusWordInAyah: wordInAyah)
                highlightSelectedAyah(surah: surah, ayah: ayah)
            }
        }
    }

    private func startRabtLoop(surah: Int, ayahs: [Int], repeats: Int) {
        rabt.start(surah: surah, ayahs: ayahs, repeats: repeats)
        showIntro = false
        runCurrentRabtStage()
    }

    private func runCurrentRabtStage() {
        rabtTask?.cancel()
        guard rabt.isActive, let range = rabt.currentVerseRange, let p = mushaf.page else { return }
        guard let firstWord = p.words.first(where: { $0.surah == rabt.surah && $0.ayah == range.startAyah }) else {
            rabt.stop()
            return
        }
        selectedStartWord = firstWord
        voice.currentSurah = rabt.surah
        voice.currentAyah = range.startAyah

        switch rabt.stage {
        case .listen:
            p.unmask()
            highlightSelectedAyah(surah: rabt.surah, ayah: range.startAyah)
            let verseWordsCount = p.words.filter { $0.surah == rabt.surah && $0.ayah == range.startAyah }.count
            rabtTask = Task { @MainActor in
                await voice.playWordsSequence(surah: rabt.surah, ayah: range.startAyah, fromWord: 1, count: max(1, min(verseWordsCount, 24)))
                guard !Task.isCancelled && rabt.isActive else { return }
                _ = rabt.advance()
                runCurrentRabtStage()
            }
        case .visibleRepeat:
            ghostMaskLevel = .off
            startRecitation(historyMode: .rabt, endAyah: range.endAyah, skipGreeting: true)
        case .maskedRecall, .weldChain:
            ghostMaskLevel = .blank
            startRecitation(historyMode: .rabt, endAyah: range.endAyah, skipGreeting: true)
        case .completed:
            stopRecitation()
        }
    }

    private func launchIkhtibarOnMushaf(_ ch: IkhtibarChallenge) {
        if mushaf.pageNo != ch.page {
            mushaf.loadPage(ch.page)
        }
        showIntro = false
        ghostMaskLevel = .blank
        if let p = mushaf.page,
           let startW = p.words.first(where: { $0.surah == ch.surah && $0.ayah == ch.startAyah }) {
            selectedStartWord = startW
            voice.currentSurah = ch.surah
            voice.currentAyah = ch.startAyah
            // Pre-reveal the cue words, mask the continuation, play the cue + ding, then open live mic!
            revealedGhostWords = Set(p.words.filter { $0.surah == ch.surah && $0.ayah == ch.startAyah && $0.word <= ch.cueWords.count }.map(\.index))
            applyGhostMask(startWordIndex: startW.index)
            rabtTask = Task { @MainActor in
                await voice.playWordsSequence(surah: ch.surah, ayah: ch.startAyah, fromWord: 1, count: ch.cueWords.count)
                await voice.coach.playDing()
                await voice.coach.releaseAudioSessionForMic()
                guard !Task.isCancelled else { return }
                startRecitation(historyMode: .ikhtibar, endAyah: ch.targetEndAyah, skipGreeting: true)
            }
        }
    }

    private func applyGhostMask(startWordIndex: Int?) {
        GhostMaskRenderer.apply(
            level: ghostMaskLevel,
            visualStyle: ghostMaskStyle,
            blockColor: ambiance.maskBlockRGBA,
            on: mushaf.page,
            view: mushaf.view,
            startWordIndex: startWordIndex,
            revealedIndices: revealedGhostWords
        )
        if let cp = mushaf.companionPage {
            GhostMaskRenderer.apply(
                level: ghostMaskLevel,
                visualStyle: ghostMaskStyle,
                blockColor: ambiance.maskBlockRGBA,
                on: cp,
                view: mushaf.companionView,
                startWordIndex: nil,
                revealedIndices: []
            )
        }
    }

    private func clearXRayHeatmap() {
        guard let p = mushaf.page else { xRayHandles.removeAll(); return }
        for h in xRayHandles where h != 0 { p.removeHighlight(h) }
        xRayHandles.removeAll()
        mushaf.view.setNeedsDisplay()
    }

    private func applyXRayHeatmapIfNeeded() {
        clearXRayHeatmap()
        guard history.xRayHeatmapEnabled && !isReciting else { return }
        xRayHandles = XRayHeatmapRenderer.apply(on: mushaf.page, view: mushaf.view, store: history)
    }

    private func applyComfortableRecitationZoom(retryIfEmpty: Bool = true) {
        mushaf.view.zoomEnabled = true
        let steps = mushaf.view.zoomSteps
        // QvpPage.zoomSteps returns ONLY zoomed steps (step 0 = printed page is NOT included),
        // so valid step indices are 1...steps.count (NOT steps.count - 1!).
        guard !steps.isEmpty else {
            if retryIfEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) {
                    guard isReciting else { return }
                    applyComfortableRecitationZoom(retryIfEmpty: false)
                }
            }
            return
        }
        // Opening pages (Al-Fatiha p.1 & Al-Baqarah p.2) have fewer lines: step 2 gives big, crisp, zero-flicker reading.
        // Standard 15-line pages (p.3..604): step 3 (or max available step) makes calligraphy genuinely large under the Sheikh!
        let desired = mushaf.pageNo <= 2 ? 2 : 3
        let targetStep = min(desired, steps.count)
        mushaf.view.zoomToStep(targetStep)
    }

    private func smoothScrollToWord(_ wordIndex: Int, animated: Bool = true) {
        guard mushaf.view.isZoomed else { return }
        guard let p = mushaf.page, let b = p.wordBoundsView(wordIndex) else { return }
        let viewH = mushaf.view.bounds.height
        guard viewH > 120 else { return }
        // wordBoundsView is in layout viewport px BEFORE viewScale/viewOy!
        // Actual screen Y = viewOy + layoutY * viewScale.
        let layoutCenterY = CGFloat((b.y0 + b.y1) * 0.5) * mushaf.view.viewScale
        let currentScreenY = mushaf.view.viewOy + layoutCenterY
        // Only scroll when the active word drifts outside the comfortable middle band (20%..74%) — zero jitter!
        if animated && currentScreenY >= viewH * 0.20 && currentScreenY <= viewH * 0.74 { return }
        let desiredScreenY = viewH * 0.40
        let totalDelta = desiredScreenY - currentScreenY
        guard abs(totalDelta) > 28 else { return }

        scrollAnimTask?.cancel()
        if !animated {
            mushaf.view.scroll(by: totalDelta)
            return
        }
        scrollAnimTask = Task { @MainActor in
            let frames = 4
            let stepDy = totalDelta / CGFloat(frames)
            for _ in 0..<frames {
                if Task.isCancelled { break }
                mushaf.view.scroll(by: stepDy)
                try? await Task.sleep(nanoseconds: 24_000_000)
            }
        }
    }

    private func maskCurrentPage() {
        guard let p = mushaf.page else { return }
        p.unmask()
        p.maskOptions(blockColor: 0xe6dec9ff, radius: 3)
        p.mask(Target.page(), .block)
        mushaf.view.setNeedsDisplay()
    }

    // MARK: - Native QvpPage Visual Markers (Blue Live + Persistent Amber History)

    private func updateComparisonLetter() {
        if let old = comparisonStyle {
            old.page.removeStyle(old.handle)
            comparisonStyle = nil
            mushaf.view.setNeedsDisplay()
        }
        guard voice.comparePhase.isActive, let f = voice.finding, f.brainFinding.kind != .word,
              let page = mushaf.page, let scalar = f.expectedGlyph.unicodeScalars.first,
              f.expectedGlyph != f.wordText, let word = page.words.first(where: {
                  $0.surah == f.surah && $0.ayah == f.ayah && $0.word == f.wordInAyah
              }) else { return }
        var indices: [Int] = []
        for i in 0..<word.text.unicodeScalars.count {
            guard let letter = page.letter(word.index, i) else { break }
            if letter.codePoint == scalar.value { indices.append(i) }
        }
        guard indices.count == 1, let i = indices.first else { return }
        let handle = page.style(QvpKit.Selector.letter(word.index, i, QvpLetterPart.BODY_AND_DOTS),
                                0x984c10ff, transitionMs: 120, layer: QvpLayer.TOP)
        if handle != 0 { comparisonStyle = (page, handle) }
        mushaf.view.setNeedsDisplay()
    }

    private func clearRecitationHighlights() {
        if let old = comparisonStyle { old.page.removeStyle(old.handle); comparisonStyle = nil }
        guard let p = mushaf.page else { return }
        if hlActiveVerseHandle != 0 { p.removeHighlight(hlActiveVerseHandle); hlActiveVerseHandle = 0 }
        if hlReadWordsHandle != 0 { p.removeHighlight(hlReadWordsHandle); hlReadWordsHandle = 0 }
        if hlWordHandle != 0 { p.removeHighlight(hlWordHandle); hlWordHandle = 0 }
        if hlAyahSelectHandle != 0 { p.removeHighlight(hlAyahSelectHandle); hlAyahSelectHandle = 0 }
        for (_, h) in persistentErrorHandles where h != 0 {
            p.removeHighlight(h)
        }
        persistentErrorHandles.removeAll()
        readWordIndices.removeAll()
        readWordSet.removeAll()
        activeHighlightedAyahKey = ""
        mushaf.view.setNeedsDisplay()
    }

    private func highlightSelectedAyah(surah: Int, ayah: Int) {
        guard let p = mushaf.page else { return }
        if hlAyahSelectHandle != 0 { p.removeHighlight(hlAyahSelectHandle); hlAyahSelectHandle = 0 }
        let style = QvpHighlightStyle(
            mode: .band,
            ink: 0x3b2a14ff,
            band: QvpColor.withAlpha(0xb8860bff, 0.14),
            radius: 3, transitionMs: 140, layer: QvpLayer.HIGHLIGHT
        )
        hlAyahSelectHandle = p.highlight(Target.ayah(surah, ayah), style)
        mushaf.view.setNeedsDisplay()
    }

    /// Highlights:
    /// 1) Soft warm band across the active verse
    /// 2) Progressive emerald-green trail across EVERY word already recited so verses visibly light up as you read!
    /// 3) Crisp royal-blue band on the exact current word
    /// All in `.band` mode so 604-page letter-by-letter Tajwid ink stays 100% intact!
    private func applyProgressiveLiveTracking(wordIdx: Int, surah: Int, ayah: Int) {
        guard let p = mushaf.page else { return }

        // 1. Active verse soft highlight
        let ayahKey = "\(surah):\(ayah)"
        if ayahKey != activeHighlightedAyahKey {
            activeHighlightedAyahKey = ayahKey
            if hlActiveVerseHandle != 0 { p.removeHighlight(hlActiveVerseHandle) }
            let verseStyle = QvpHighlightStyle(
                mode: .band,
                ink: 0x3b2a14ff,
                band: QvpColor.withAlpha(0xc99a2eff, 0.10),
                height: .ink, padY: 3, radius: 4, transitionMs: 0, layer: QvpLayer.HIGHLIGHT - 1
            )
            hlActiveVerseHandle = p.highlight(Target.ayah(surah, ayah), verseStyle)
        }

        // 2. Progressive green trail on all words already recited (fill contiguous range from start to current!)
        let startIdx = selectedStartWord?.index ?? p.words.first?.index ?? wordIdx
        if wordIdx >= startIdx {
            for w in p.words where w.index >= startIdx && w.index < wordIdx {
                if !readWordSet.contains(w.index) && persistentErrorHandles[w.index] == nil {
                    readWordSet.insert(w.index)
                    readWordIndices.append(w.index)
                }
            }
        }
        if !readWordIndices.isEmpty {
            if hlReadWordsHandle != 0 { p.removeHighlight(hlReadWordsHandle) }
            let readStyle = QvpHighlightStyle(
                mode: .band,
                ink: 0x168a3eff,
                band: QvpColor.withAlpha(0x18a34aff, 0.16),
                height: .ink, padY: 3, radius: 3.5, transitionMs: 0, layer: QvpLayer.HIGHLIGHT
            )
            hlReadWordsHandle = p.highlight(Target.words(readWordIndices), readStyle)
        }

        // 3. Crisp bright blue band on the exact active current word (re-added cleanly so QvpPageView refreshes immediately!)
        if hlWordHandle != 0 { p.removeHighlight(hlWordHandle) }
        let currentWordStyle = QvpHighlightStyle(
            mode: .band,
            ink: 0x1a73e8ff,
            band: QvpColor.withAlpha(0x1a73e8ff, 0.28),
            height: .ink, padY: 3.5, radius: 4, transitionMs: 0, layer: QvpLayer.SELECTION
        )
        hlWordHandle = p.highlight(Target.word(wordIdx), currentWordStyle)
        mushaf.view.setNeedsDisplay()
    }

    private func applyPersistentMistakeMarker(wordIdx: Int, isTiming: Bool) {
        guard let p = mushaf.page else { return }
        if let old = persistentErrorHandles[wordIdx], old != 0 {
            p.removeHighlight(old)
        }
        let colorHex: UInt32 = isTiming ? 0xe68a00ff : 0xd63636ff
        let errStyle = QvpHighlightStyle(
            mode: .band,
            ink: colorHex,
            band: QvpColor.withAlpha(colorHex, 0.28),
            height: .ink, padY: 3, radius: 3, transitionMs: 120, layer: QvpLayer.HIGHLIGHT + 2
        )
        persistentErrorHandles[wordIdx] = p.highlight(Target.word(wordIdx), errStyle)
        mushaf.view.setNeedsDisplay()
    }

    private func softenMistakeMarker(wordIdx: Int) {
        guard let p = mushaf.page else { return }
        if let old = persistentErrorHandles[wordIdx], old != 0 {
            p.removeHighlight(old)
        }
        // Subtle warm amber memory trace on the Mushaf (like the reference video!)
        let traceStyle = QvpHighlightStyle(
            mode: .band,
            ink: 0xd98a14ff,
            band: QvpColor.withAlpha(0xe69b1cff, 0.17),
            height: .ink, padY: 2.5, radius: 3, transitionMs: 220, layer: QvpLayer.HIGHLIGHT + 1
        )
        persistentErrorHandles[wordIdx] = p.highlight(Target.word(wordIdx), traceStyle)
        mushaf.view.setNeedsDisplay()
    }

    // MARK: - Mode Pupitre / Tabletop Bottom Wing (Sheikh / Corrections / Options flat on the table!)

    @ViewBuilder
    private func pupitreBottomDeck(maxWidth: CGFloat) -> some View {
        ScrollView {
            VStack(spacing: 10) {
                if let toast = voice.recentResultToast, !isReciting {
                    quickResultToastCard(toast)
                }

                if isReciting {
                    HStack(alignment: .center, spacing: 14) {
                        if voice.coachStyle == .sheikh {
                            SheikhTopStage(
                                coach: voice.coach,
                                phase: voice.phase,
                                mode: voice.mode,
                                showSubtitle: voice.finding == nil,
                                darkGold: darkGold,
                                softGreen: softGreen,
                                warmAmber: warmAmber,
                                parchmentBg: parchmentBg,
                                isDark: ambiance == .nightEmerald
                            )
                            .frame(width: 220)
                        }

                        VStack(spacing: 10) {
                            if let f = voice.finding {
                                if voice.coachStyle == .classic {
                                    classicCorrectionSheet(f)
                                } else {
                                    compactCorrectionBanner(f)
                                }
                            }
                            if rabt.isActive {
                                rabtProgressBanner
                            }
                            slimRecitationBottomBar
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .padding(.horizontal, 12)
                } else {
                    if loopEngine.isActiveOrSelecting {
                        ViewStackBreaker { passageLoopDock }
                    } else if showIntro {
                        ViewStackBreaker { teacherIntroSheet }
                    } else {
                        ViewStackBreaker {
                            DuoCompanionDeckView(
                                surah: startSurahNumber,
                                ayah: startAyahNumber,
                                surahName: startSurahName,
                                pageWords: mushaf.page?.words ?? [],
                                voice: voice,
                                loopEngine: loopEngine,
                                tajwid: tajwid,
                                personal: personal,
                                ambiance: ambiance,
                                onStartReciting: { startRecitation() },
                                onOpenFullCompare: { showVoiceCompare = true }
                            )
                            .frame(minHeight: 195)
                            .padding(.horizontal, 12)
                        }
                    }
                    if isScrubbingPage {
                        scrubPreviewBubble
                    }
                    if !loopEngine.isActiveOrSelecting {
                        ViewStackBreaker { idleBottomBar }
                    }
                }
            }
            .frame(maxWidth: maxWidth)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
        }
    }

    // MARK: - Auto-Dismissing Post-Recitation Results Card (5s countdown -> feeds Tableau de suivi!)

    private func scheduleResultAutoDismiss(for toast: QuickSessionResult?) {
        resultDismissTask?.cancel()
        guard let toast else { return }
        let dismissDelaySec: Double = (voice.lastRecitationTake != nil) ? 7.5 : 5.0
        resultCountdownProgress = 1.0
        withAnimation(.linear(duration: dismissDelaySec)) {
            resultCountdownProgress = 0.0
        }
        resultDismissTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(dismissDelaySec * 1_000_000_000))
            guard !Task.isCancelled else { return }
            if voice.recentResultToast?.id == toast.id {
                withAnimation(.easeOut(duration: 0.30)) {
                    voice.recentResultToast = nil
                }
            }
        }
    }

    private func quickResultToastCard(_ r: QuickSessionResult) -> some View {
        let ringColor: Color = r.accuracyPercent >= 85 ? softGreen : (r.accuracyPercent < 65 ? coralRed : warmAmber)
        return VStack(spacing: 8) {
            HStack(spacing: 10) {
                // Animated Accuracy Ring
                ZStack {
                    Circle()
                        .stroke(ringColor.opacity(0.18), lineWidth: 5)
                    Circle()
                        .trim(from: 0, to: CGFloat(r.accuracyPercent) / 100.0)
                        .stroke(ringColor, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                    Text("\(r.accuracyPercent)%")
                        .font(.system(size: 13.5, weight: .heavy))
                        .foregroundStyle(ringColor)
                        .lineLimit(1)
                }
                .frame(width: 46, height: 46)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text("Séance enregistrée")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(darkGold)
                            .lineLimit(1)
                        Text(r.modeLabel)
                            .font(.system(size: 10, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(ringColor)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(ringColor.opacity(0.13), in: Capsule())
                    }
                    Text("\(surahDisplayName(r.startSurah)) · \(r.wordsRead) mots · \(r.versesCompleted) verset\(r.versesCompleted > 1 ? "s" : "") · \(r.mistakesCount) remarque\(r.mistakesCount > 1 ? "s" : "")")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Text("Ajouté à ton Tableau de suivi & FSRS")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(softGreen)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                Button {
                    resultDismissTask?.cancel()
                    withAnimation { voice.recentResultToast = nil }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 26)
                        .background(darkGold.opacity(0.08), in: Circle())
                }
            }

            HStack(spacing: 8) {
                if voice.lastRecitationTake != nil {
                    Button {
                        resultDismissTask?.cancel()
                        voice.recentResultToast = nil
                        showVoiceCompare = true
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.left.arrow.right")
                                .font(.system(size: 11, weight: .bold))
                            Text("Comparer avec le récitateur")
                                .font(.system(size: 12, weight: .bold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(darkGold, in: Capsule())
                    }
                }

                Button {
                    resultDismissTask?.cancel()
                    voice.recentResultToast = nil
                    showDashboard = true
                } label: {
                    Text("Voir le suivi")
                        .font(.system(size: 12, weight: .bold))
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(softGreen, in: Capsule())
                }
            }

            // Smooth auto-dismiss countdown progress line
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(darkGold.opacity(0.10))
                    Capsule()
                        .fill(ringColor.opacity(0.65))
                        .frame(width: max(0, geo.size.width * resultCountdownProgress))
                }
            }
            .frame(height: 3)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(cardSurface.opacity(0.98), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(ringColor.opacity(0.32), lineWidth: 1.2))
        .shadow(color: .black.opacity(0.14), radius: 14, y: 3)
        .padding(.horizontal, 12)
    }

    // MARK: - Top Utility Bar (Idle — Adaptive for iPhone Duo with Auto-Posture + Double-Page + 3 Ambiances + Hifz + Suivi)

    private func topUtilityBar(isUnfoldedWide: Bool, posture: DuoResolvedPosture) -> some View {
        let iconSize: CGFloat = isUnfoldedWide ? 34 : 31
        let pillHeight: CGFloat = isUnfoldedWide ? 34 : 31
        return HStack(spacing: isUnfoldedWide ? 8 : 4) {
            if let onClose {
                Button {
                    if isReciting { stopRecitation() }
                    onClose(mushaf.pageNo, startSurahNumber, startAyahNumber)
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: isUnfoldedWide ? 14.5 : 13.5, weight: .bold))
                        .frame(width: iconSize, height: iconSize)
                        .background(.ultraThinMaterial, in: Circle())
                }
                .accessibilityLabel("Retour à l'accueil")
            }

            Button { showGoTo = true } label: {
                Image(systemName: "list.bullet")
                    .font(.system(size: isUnfoldedWide ? 14.5 : 13.5, weight: .semibold))
                    .frame(width: iconSize, height: iconSize)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .accessibilityLabel("Aller à une sourate ou page")

            Button { showTajwidSheet = true } label: {
                HStack(spacing: 3.5) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 11.5, weight: .bold))
                    Text("Tajwid")
                        .font(.system(size: 11.5, weight: .bold))
                        .lineLimit(1)
                }
                .fixedSize(horizontal: true, vertical: false)
                .foregroundStyle(tajwid.enabled ? softGreen : darkGold)
                .padding(.horizontal, isUnfoldedWide ? 9 : 8)
                .frame(height: pillHeight)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(tajwid.enabled ? softGreen.opacity(0.35) : .clear, lineWidth: 1))
            }

            Button { showHifzStudio = true } label: {
                HStack(spacing: 3.5) {
                    Image(systemName: "brain.head.profile")
                        .font(.system(size: 11.5, weight: .bold))
                    Text("Hifz")
                        .font(.system(size: 11.5, weight: .bold))
                        .lineLimit(1)
                }
                .fixedSize(horizontal: true, vertical: false)
                .foregroundStyle((hifdhMaskMode || history.xRayHeatmapEnabled) ? softGreen : darkGold)
                .padding(.horizontal, isUnfoldedWide ? 9 : 8)
                .frame(height: pillHeight)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke((hifdhMaskMode || history.xRayHeatmapEnabled) ? softGreen.opacity(0.4) : .clear, lineWidth: 1))
            }

            Spacer(minLength: 2)

            HStack(spacing: 4) {
                Text(mushaf.doublePageActive && mushaf.pageNo < 604 ? "p.\(mushaf.pageNo)–\(mushaf.pageNo + 1)" : "p.\(mushaf.pageNo)")
                    .font(.system(size: 11.5, weight: .bold))
                    .lineLimit(1)
                    .foregroundStyle(darkGold)
            }
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, isUnfoldedWide ? 10 : 8)
            .frame(height: pillHeight)
            .background(.ultraThinMaterial, in: Capsule())

            Spacer(minLength: 2)

            // iPhone Duo Live Posture & Mode Menu (shows live hardware angle & lets user pick Auto / 2 pages / Pupitre / 1 page!)
            if isUnfoldedWide {
                Menu {
                    if let deg = duo.hingeState.angleDegrees {
                        Text("Charnière détectée : \(Int(deg.rounded()))°")
                    }
                    ForEach(DuoLayoutModePreference.allCases) { pref in
                        Button {
                            withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
                                duoModeRaw = pref.rawValue
                            }
                        } label: {
                            Label(pref.label, systemImage: duoModePref == pref ? "checkmark" : pref.icon)
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: posture.pillIcon)
                            .font(.system(size: 12, weight: .semibold))
                        Text(posture.pillLabel)
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                        if duoModePref == .auto, let deg = duo.hingeState.angleDegrees, deg < 172 {
                            Text("\(Int(deg.rounded()))°")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(posture == .tabletopPupitre || posture == .unfoldedDoublePage || posture == .bookHalfOpen ? softGreen : darkGold)
                    .padding(.horizontal, 10)
                    .frame(height: pillHeight)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().stroke((posture == .tabletopPupitre || duoModePref == .auto) ? softGreen.opacity(0.35) : .clear, lineWidth: 1))
                }
            }

            // 1-tap Ambiance cycle (Médine Ivoire -> Parchemin Royal -> Nuit Émeraude OLED)
            Button {
                let all = MushafAmbiance.allCases
                if let idx = all.firstIndex(of: ambiance) {
                    ambianceRaw = all[(idx + 1) % all.count].rawValue
                }
            } label: {
                Image(systemName: ambiance.icon)
                    .font(.system(size: isUnfoldedWide ? 14 : 13, weight: .semibold))
                    .foregroundStyle(ambiance == .nightEmerald ? warmAmber : darkGold)
                    .frame(width: iconSize, height: iconSize)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .accessibilityLabel("Ambiance : \(ambiance.title)")

            Button { showDashboard = true } label: {
                Image(systemName: "chart.bar.fill")
                    .font(.system(size: isUnfoldedWide ? 14 : 13, weight: .semibold))
                    .foregroundStyle(history.sessions.isEmpty ? darkGold : softGreen)
                    .frame(width: iconSize, height: iconSize)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .accessibilityLabel("Tableau de suivi")

            Button {
                let nextRaw = (ghostMaskLevel.rawValue + 1) % GhostMaskLevel.allCases.count
                ghostMaskLevel = GhostMaskLevel(rawValue: nextRaw) ?? .off
            } label: {
                Image(systemName: ghostMaskLevel.icon)
                    .font(.system(size: isUnfoldedWide ? 14 : 13, weight: .semibold))
                    .foregroundStyle(hifdhMaskMode ? softGreen : darkGold)
                    .frame(width: iconSize, height: iconSize)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .accessibilityLabel("Mushaf Fantôme (\(ghostMaskLevel.title))")

            Menu {
                Section("Ambiance papier") {
                    ForEach(MushafAmbiance.allCases) { amb in
                        Button { ambianceRaw = amb.rawValue } label: {
                            Label(amb.title, systemImage: ambiance == amb ? "checkmark" : amb.icon)
                        }
                    }
                }
                Toggle(isOn: $history.xRayHeatmapEnabled) {
                    Label("Vue Rayons X (Heatmap)", systemImage: "waveform.path.ecg")
                }
                Button {
                    withAnimation(.easeInOut(duration: 0.24)) {
                        showIntro = false
                        pureReadingMode = true
                    }
                } label: {
                    Label("Mode Mushaf Pur (plein écran)", systemImage: "rectangle.expand.vertical")
                }
                Divider()
                Button { showDailySession = true } label: { Label("Ma séance du jour (FSRS)", systemImage: "calendar.badge.checkmark") }
                Button {
                    showIntro = false
                    loopEngine.beginSelection(startingAt: selectedStartWord, pageWords: mushaf.page?.words ?? [])
                } label: {
                    Label("Sélection mot-à-mot (Boucle)", systemImage: "text.cursor")
                }
                if let bm = personal.ribbonBookmark {
                    Button {
                        jumpToPassage(surah: bm.surah, ayah: bm.ayah, wordInAyah: 1)
                    } label: {
                        Label("Aller au signet (p.\(bm.page))", systemImage: "bookmark.fill")
                    }
                }
                Button { showPageNotes = true } label: { Label("Mes notes de Hifz", systemImage: "note.text") }
                Button { showOfflinePacks = true } label: { Label("Packs Hors-Ligne (Sourates)", systemImage: "arrow.down.circle") }
                Divider()
                Button { showVoiceCompare = true } label: { Label("Comparer avec le récitateur", systemImage: "waveform.and.magnifyingglass") }
                Button { showIkhtibar = true } label: { Label("Examen du Sheikh (Ikhtibar)", systemImage: "headphones") }
                Button { showMutashabihat = true } label: { Label("Mutashabihat (pièges)", systemImage: "arrow.triangle.branch") }
                Button { showPageAnchor = true } label: { Label("Ancrage de Page", systemImage: "book.pages") }
                Divider()
                Button { showAppearance = true } label: { Label("Apparence & Ornements", systemImage: "paintbrush.pointed") }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.system(size: isUnfoldedWide ? 15 : 14, weight: .semibold))
                    .frame(width: iconSize, height: iconSize)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .accessibilityLabel("Plus d'options")
        }
        .foregroundStyle(darkGold)
        .padding(.horizontal, isUnfoldedWide ? 12 : 8)
        .padding(.vertical, 6)
    }

    // MARK: - Active Rabt Hands-Free Banner

    private var rabtProgressBanner: some View {
        VStack(spacing: 5) {
            HStack(spacing: 8) {
                Image(systemName: "link.circle.fill")
                    .foregroundStyle(softGreen)
                VStack(alignment: .leading, spacing: 1) {
                    Text(rabt.stage.title)
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(darkGold)
                    Text(rabt.statusNote)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button {
                    let next = rabt.advance()
                    if next == .completed { stopRecitation() } else { runCurrentRabtStage() }
                } label: {
                    Text("Suivant")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(softGreen)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(softGreen.opacity(0.12), in: Capsule())
                }
                Button { stopRecitation() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
            }
            ProgressView(value: rabt.progressFraction)
                .tint(softGreen)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(cardSurface.opacity(0.97), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(softGreen.opacity(0.32), lineWidth: 1))
        .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
        .padding(.horizontal, 12)
    }

    // MARK: - Classic Bottom Correction Sheet (Direct Mode — without Virtual Sheikh)

    private func classicCorrectionSheet(_ f: RawTeacherFinding) -> some View {
        let accent = f.isTimingStyle ? warmAmber : coralRed
        return VStack(spacing: 12) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: f.isTimingStyle ? "clock.arrow.circlepath" : "graduationcap.fill")
                        .font(.system(size: 15, weight: .bold))
                    Text(f.displayTitle)
                        .accessibilityIdentifier("coach-diagnosis-\(f.surah)-\(f.ayah)-\(f.wordInAyah)")
                        .font(.system(size: 16, weight: .bold))
                }
                .foregroundStyle(accent)

                Spacer()

                HStack(spacing: 6) {
                    if let clip = f.userClipWav {
                        Button { voice.compareWordAB(for: f) } label: {
                            HStack(spacing: 4) {
                                Image(systemName: voice.comparePhase.isActive ? "stop.fill" : "arrow.left.arrow.right")
                                    .font(.system(size: 11, weight: .bold))
                                Text(voice.comparePhase == .userVoice
                                     ? "Ta voix…"
                                     : (voice.isPlayingReciter ? "Récitateur…" : "Comparer"))
                                    .font(.system(size: 11.5, weight: .bold))
                            }
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background(voice.comparePhase.isActive ? softGreen : darkGold, in: Capsule())
                        }

                        Button { voice.playUserVoiceClip(clip) } label: {
                            Image(systemName: voice.isPlayingUserClip ? "waveform" : "mic.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(accent)
                                .frame(width: 32, height: 32)
                                .background(accent.opacity(0.12), in: Circle())
                        }
                        .accessibilityLabel("Ta voix")
                    }

                    Button { voice.replayFindingReciterAudio() } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "speaker.wave.2.fill")
                                .font(.system(size: 11.5, weight: .semibold))
                            if f.userClipWav == nil {
                                Text("Récitateur")
                                    .font(.system(size: 11.5, weight: .bold))
                            }
                        }
                        .foregroundStyle(darkGold)
                        .padding(.horizontal, f.userClipWav == nil ? 10 : 0)
                        .frame(width: f.userClipWav == nil ? nil : 32, height: 32)
                        .background(darkGold.opacity(0.12), in: Capsule())
                    }
                    .accessibilityLabel("Récitateur")
                }
            }

            VStack(spacing: 10) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Image(systemName: f.isTimingStyle ? "exclamationmark.circle.fill" : "xmark.circle.fill")
                                .foregroundStyle(accent)
                            Text(f.wordText)
                                .font(.system(size: 25, weight: .bold))
                                .foregroundStyle(accent)
                        }
                        Text(f.displayDetail)
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text("Verset \(f.ayah)")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(darkGold.opacity(0.08), in: Capsule())
                }

                if f.isTimingStyle {
                    HStack(spacing: 12) {
                        VStack(spacing: 2) {
                            Text(f.expectedGlyph)
                                .font(.system(size: 22, weight: .bold))
                                .foregroundStyle(warmAmber)
                            Text("Son")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(.secondary)
                        }
                        .frame(width: 64, height: 52)
                        .background(warmAmber.opacity(0.14), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                        if let count = f.timingCountLabel {
                            Text(count)
                                .font(.system(size: 13.5, weight: .bold))
                                .foregroundStyle(warmAmber)
                        }
                        Spacer()
                    }
                } else {
                    HStack(spacing: 14) {
                        VStack(spacing: 2) {
                            Text(f.heardGlyph)
                                .font(.system(size: 22, weight: .bold))
                                .foregroundStyle(coralRed)
                                .lineLimit(1)
                            Text("Tu as lu")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(coralRed)
                        }
                        .frame(minWidth: 82, minHeight: 54)
                        .padding(.horizontal, 8)
                        .background(coralRed.opacity(0.13), in: RoundedRectangle(cornerRadius: 13, style: .continuous))

                        Image(systemName: "arrow.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.secondary)

                        VStack(spacing: 2) {
                            Text(f.expectedGlyph)
                                .font(.system(size: 22, weight: .bold))
                                .foregroundStyle(softGreen)
                                .lineLimit(1)
                            Text("Correct")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(softGreen)
                        }
                        .frame(minWidth: 82, minHeight: 54)
                        .padding(.horizontal, 8)
                        .background(softGreen.opacity(0.13), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(12)
            .background(Color.white.opacity(0.80), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(accent.opacity(0.22), lineWidth: 1))

            if !f.contextWords.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(f.contextWords) { item in
                            Text(item.text)
                                .font(.system(size: 24, weight: item.isTarget ? .bold : .regular))
                                .foregroundStyle(item.isTarget ? accent : Color(red: 0.16, green: 0.14, blue: 0.11))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(
                                    item.isTarget ? accent.opacity(0.14) : Color(red: 0.90, green: 0.87, blue: 0.81).opacity(0.85),
                                    in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(item.isTarget ? accent.opacity(0.45) : .clear, lineWidth: 1.5)
                                )
                        }
                    }
                    .padding(.horizontal, 2)
                }
                .environment(\.layoutDirection, .rightToLeft)
            }

            HStack(spacing: 10) {
                Button { stopRecitation() } label: {
                    Text("Arrêter")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(coralRed)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(coralRed.opacity(0.10), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                }

                Button { voice.skipCurrentFinding() } label: {
                    Text("Passer")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(darkGold.opacity(0.08), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .background(cardSurface.opacity(0.97), in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(accent.opacity(0.28), lineWidth: 1.2))
        .shadow(color: .black.opacity(0.16), radius: 22, y: -4)
        .padding(.horizontal, 10)
        .padding(.bottom, 6)
    }

    // MARK: - Ultra-Slim 1-Line Contextual Correction Banner (NEVER hides the Mushaf!)

    private func compactCorrectionBanner(_ f: RawTeacherFinding) -> some View {
        let accent = f.isTimingStyle ? warmAmber : coralRed
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Circle().fill(accent).frame(width: 7, height: 7)
                    Text(f.displayTitle)
                        .accessibilityIdentifier("coach-diagnosis-\(f.surah)-\(f.ayah)-\(f.wordInAyah)")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(accent)
                        .lineLimit(1)
                    if let count = f.timingCountLabel {
                        Text("· \(count)")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(accent.opacity(0.85))
                    }
                }
                Text(f.displayDetail)
                    .accessibilityIdentifier("coach-specific-instruction")
                    .accessibilityValue(voice.acousticTestEvidence)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color(red: 0.34, green: 0.28, blue: 0.20))
                    .lineLimit(2)
                    .minimumScaleFactor(0.9)
            }

            Spacer(minLength: 4)

            // Compact inline 1-Tap A/B Voice Compare + solo buttons + Passer
            if f.userClipWav != nil {
                Button { voice.compareWordAB(for: f) } label: {
                    HStack(spacing: 3) {
                        Image(systemName: voice.comparePhase.isActive ? "stop.fill" : "arrow.left.arrow.right")
                            .font(.system(size: 10, weight: .bold))
                        Text(voice.comparePhase == .userVoice
                             ? "Toi"
                             : (voice.isPlayingReciter ? "Qari" : "A/B"))
                            .font(.system(size: 11, weight: .bold))
                            .lineLimit(1)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 9)
                    .frame(height: 30)
                    .background(voice.comparePhase.isActive ? softGreen : darkGold, in: Capsule())
                }
                .accessibilityLabel("Comparer ta voix et le récitateur")
            }

            if let clip = f.userClipWav {
                Button { voice.playUserVoiceClip(clip) } label: {
                    Image(systemName: voice.isPlayingUserClip ? "waveform" : "mic.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(accent)
                        .frame(width: 30, height: 30)
                        .background(accent.opacity(0.14), in: Circle())
                }
                .accessibilityLabel("Écouter ta voix")
            }

            Button { voice.replayFindingReciterAudio() } label: {
                Image(systemName: "speaker.wave.2.fill")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(darkGold)
                    .frame(width: 30, height: 30)
                    .background(darkGold.opacity(0.12), in: Circle())
            }
            .accessibilityLabel("Réécouter le récitateur")

            Button { voice.skipCurrentFinding() } label: {
                Text("Passer")
                    .font(.system(size: 11.5, weight: .bold))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(darkGold)
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .background(darkGold.opacity(0.10), in: Capsule())
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(
            cardSurface.opacity(0.97),
            in: RoundedRectangle(cornerRadius: 15, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .fill(accent.opacity(0.08))
                .allowsHitTesting(false)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .stroke(accent.opacity(0.32), lineWidth: 1.1)
        )
        .shadow(color: .black.opacity(0.10), radius: 10, y: 3)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }

    // MARK: - Ultra-Slim Bottom Emerald Recitation Bar (with 60fps Real-Time Mic Waveform!)

    private var slimRecitationBottomBar: some View {
        let statusColor: Color = {
            switch voice.phase {
            case .listening: return softGreen
            case .correctingListening: return trackBlue
            case .greeting, .correctingAudio: return warmAmber
            default: return darkGold
            }
        }()
        let micActive = (voice.phase == .listening || voice.phase == .correctingListening)

        return HStack(spacing: 8) {
            Button { stopRecitation() } label: {
                HStack(spacing: 5) {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 10, weight: .bold))
                    Text("Arrêter")
                        .font(.system(size: 13, weight: .bold))
                        .lineLimit(1)
                }
                .fixedSize(horizontal: true, vertical: false)
                .foregroundStyle(.white)
                .padding(.horizontal, 13)
                .padding(.vertical, 8)
                .background(coralRed, in: Capsule())
            }

            if hifdhMaskMode && voice.phase == .listening {
                Button { voice.whisperNextWords(count: 2) } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "wind")
                            .font(.system(size: 11, weight: .bold))
                        Text("Souffler")
                            .font(.system(size: 12, weight: .bold))
                            .lineLimit(1)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(warmAmber)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(ambiance.subtleSurface, in: Capsule())
                }
            }

            Spacer(minLength: 4)

            // 60fps Real-Time Voice Equalizer reacting to the user's microphone!
            LiveVoiceWaveformView(level: voice.micLevel, tint: statusColor, active: micActive)

            Spacer(minLength: 4)

            // Live Surah (Ayah) + subtle notes counter
            HStack(spacing: 7) {
                VStack(alignment: .trailing, spacing: 1) {
                    Text("\(activeSurahName) (\(voice.currentAyah))")
                        .accessibilityIdentifier("coach-current-verse")
                        #if DEBUG
                        .accessibilityValue(voice.testPhones)
                        #endif
                        .font(.system(size: 13, weight: .bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.82)
                        .foregroundStyle(ambiance == .nightEmerald ? softGreen : Color(red: 0.08, green: 0.34, blue: 0.18))
                    if voice.phase == .correctingListening {
                        Text("Répète et continue…")
                            .accessibilityIdentifier("coach-retry-ready")
                            .font(.system(size: 10.5, weight: .semibold))
                            .lineLimit(1)
                            .foregroundStyle(trackBlue)
                    } else if voice.mode == .exam {
                        Text("Mode Examen")
                            .font(.system(size: 10.5, weight: .semibold))
                            .lineLimit(1)
                            .foregroundStyle(warmAmber)
                    }
                }

                let badgeCount = voice.mode == .exam ? voice.examFindingsCount : voice.notesCount
                Text("\(badgeCount)")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(badgeCount == 0 ? softGreen : warmAmber)
                    .frame(minWidth: 24, minHeight: 24)
                    .background((badgeCount == 0 ? softGreen : warmAmber).opacity(0.16), in: Circle())
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(
            ambiance.bottomReciteBarBg,
            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(softGreen.opacity(0.32), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.10), radius: 10, y: 3)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }

    // MARK: - Word Tajwid Inspector Card (when tapping any word!)

    private func wordTajwidCard(_ w: QvpWord) -> some View {
        let fams = tajwid.familiesForWord(w.index)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(w.text)
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(darkGold)
                Text("\(surahDisplayName(w.surah)) \(w.surah):\(w.ayah)")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Button {
                    voice.playWordAudio(surah: w.surah, ayah: w.ayah, wordInAyah: w.word)
                } label: {
                    Label("Mot", systemImage: "speaker.wave.1.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(darkGold)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(darkGold.opacity(0.10), in: Capsule())
                }
                Button {
                    voice.playSingleReciterAyah(surah: w.surah, ayah: w.ayah)
                } label: {
                    Label("Verset", systemImage: "speaker.wave.2.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(softGreen)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(softGreen.opacity(0.12), in: Capsule())
                }
                Button { inspectedWord = nil } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.secondary)
                }
            }

            if fams.isEmpty {
                Text("Aucune règle de Tajwid spécifique sur ce mot.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
            } else {
                ForEach(fams) { fam in
                    HStack(alignment: .top, spacing: 8) {
                        Circle()
                            .fill(fam.color)
                            .frame(width: 10, height: 10)
                            .padding(.top, 4)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(fam.frenchName)
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(fam.color)
                                Text("· \(fam.arabicName)")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                            Text(fam.shortHelp)
                                .font(.system(size: 12))
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(cardSurface.opacity(0.96), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(darkGold.opacity(0.20), lineWidth: 1))
        .shadow(color: .black.opacity(0.10), radius: 12, y: 4)
        .padding(.horizontal, 14)
    }

    // MARK: - Idle Bottom Bar + RTL Page Scrubber (1 ↔ 604)

    private var scrubPreviewBubble: some View {
        let p = max(1, min(604, Int(scrubPageValue.rounded())))
        let range = mushaf.atlas?.pageRange(p)
        let sName = range.map { surahDisplayName($0.first.0) } ?? "Page \(p)"
        let juz = range.flatMap { mushaf.atlas?.juzOf($0.first.0, $0.first.1) }
        return HStack(spacing: 8) {
            Text(sName)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(darkGold)
            Text("· Page \(p)")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.secondary)
            if let j = juz {
                Text("· Juz \(j)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(softGreen)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(cardSurface.opacity(0.97), in: Capsule())
        .overlay(Capsule().stroke(darkGold.opacity(0.24), lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
    }

    // MARK: - Flagship Word-to-Word Loop Dock (0.5x–1.5x Speed, 1x..∞ Repeats, Listen->Repeat Pause!)

    private var passageLoopDock: some View {
        VStack(spacing: 9) {
            // Top bar: Selection summary + Iteration pill + Close
            HStack(spacing: 8) {
                Image(systemName: loopEngine.isPlaying ? "repeat.circle.fill" : "text.cursor")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(loopEngine.isPlaying ? softGreen : trackBlue)

                VStack(alignment: .leading, spacing: 1) {
                    Text(loopEngine.isSelectingRange && loopEngine.selectedWords.count <= 1
                         ? "Sélection mot-à-mot — touche le mot de fin"
                         : loopEngine.selectedWordRangeSummary)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(darkGold)
                        .lineLimit(1)
                    if let err = loopEngine.errorMessage {
                        Text(err)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(coralRed)
                            .lineLimit(1)
                    } else {
                        Text("\(voice.reciter.shortName) · \(PassageLoopEngine.speedLabel(loopEngine.playbackRate)) · \(PassageLoopEngine.repeatLabel(loopEngine.targetRepetitions))\(loopEngine.listenThenRepeat ? " · Écoute → Répète" : "")")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                if loopEngine.isPlaying && loopEngine.currentIteration > 0 {
                    Text(loopEngine.targetRepetitions > 0
                         ? "\(loopEngine.currentIteration)/\(loopEngine.targetRepetitions)"
                         : "Tour \(loopEngine.currentIteration) · ∞")
                        .font(.system(size: 11, weight: .heavy))
                        .foregroundStyle(softGreen)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(softGreen.opacity(0.14), in: Capsule())
                }

                Button {
                    withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                        showLoopSpeedSlider = false
                        loopEngine.clearSelection()
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(darkGold)
                        .frame(width: 28, height: 28)
                        .background(darkGold.opacity(0.10), in: Circle())
                }
            }

            // Guided "À toi de répéter" countdown bar when listenThenRepeat is active
            if loopEngine.isInRepeatPause {
                HStack(spacing: 10) {
                    Image(systemName: "mic.badge.plus")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(warmAmber)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text("À toi de répéter…")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(warmAmber)
                            Spacer()
                            Text("\(Int(ceil(loopEngine.repeatPauseRemaining))) s")
                                .font(.system(size: 11.5, weight: .heavy))
                                .foregroundStyle(warmAmber)
                        }
                        ProgressView(value: loopEngine.repeatPauseTotal > 0 ? (loopEngine.repeatPauseRemaining / loopEngine.repeatPauseTotal) : 0)
                            .tint(warmAmber)
                    }
                    Button { loopEngine.skipRepeatPause() } label: {
                        Text("Suivant")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(warmAmber)
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(warmAmber.opacity(0.14), in: Capsule())
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(warmAmber.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            // Expandable smooth Speed Slider (0.50x -> 1.50x) + Presets
            if showLoopSpeedSlider {
                VStack(spacing: 6) {
                    HStack {
                        Text("0,5×").font(.caption2.bold()).foregroundStyle(.secondary)
                        Slider(value: $loopEngine.playbackRate, in: 0.5...1.5, step: 0.05)
                            .tint(darkGold)
                        Text("1,5×").font(.caption2.bold()).foregroundStyle(.secondary)
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 5) {
                            ForEach(PassageLoopEngine.speedPresets, id: \.self) { sp in
                                let sel = abs(loopEngine.playbackRate - sp) < 0.03
                                Button { loopEngine.playbackRate = sp } label: {
                                    Text(PassageLoopEngine.speedLabel(sp))
                                        .font(.system(size: 11, weight: .bold))
                                        .foregroundStyle(sel ? .white : darkGold)
                                        .padding(.horizontal, 9).padding(.vertical, 4)
                                        .background(sel ? darkGold : darkGold.opacity(0.10), in: Capsule())
                                }
                            }
                        }
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }

            // Primary Controls Row: Play/Pause + Speed (0.5x–1.5x) + Repeats (1x..∞) + Listen->Repeat + Reciter
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    Button {
                        loopEngine.togglePlayPause(reciter: voice.reciter)
                    } label: {
                        HStack(spacing: 5) {
                            if loopEngine.isLoadingAudio {
                                ProgressView().tint(.white).scaleEffect(0.75)
                            } else {
                                Image(systemName: (loopEngine.isPlaying && !loopEngine.isPaused) ? "pause.fill" : "play.fill")
                                    .font(.system(size: 12.5, weight: .bold))
                            }
                            Text((loopEngine.isPlaying && !loopEngine.isPaused) ? "Pause" : "Écouter")
                                .font(.system(size: 12.5, weight: .bold))
                                .lineLimit(1)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 13)
                        .frame(height: 36)
                        .background(loopEngine.hasSelection ? softGreen : darkGold.opacity(0.35), in: Capsule())
                    }
                    .disabled(!loopEngine.hasSelection)

                    // Speed pill (0.5x - 1.5x) toggles slider
                    Button {
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.85)) {
                            showLoopSpeedSlider.toggle()
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "gauge.with.dots.needle.50percent")
                                .font(.system(size: 11, weight: .bold))
                            Text(PassageLoopEngine.speedLabel(loopEngine.playbackRate))
                                .font(.system(size: 12, weight: .bold))
                                .lineLimit(1)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(showLoopSpeedSlider ? .white : darkGold)
                        .padding(.horizontal, 10)
                        .frame(height: 36)
                        .background(showLoopSpeedSlider ? darkGold : darkGold.opacity(0.11), in: Capsule())
                    }

                    // Repetition count Menu (1x, 3x, 5x, 7x, 10x, 20x, ∞)
                    Menu {
                        Section("Nombre de répétitions") {
                            ForEach(PassageLoopEngine.repeatPresets, id: \.self) { count in
                                Button {
                                    loopEngine.targetRepetitions = count
                                } label: {
                                    Label(
                                        count == 0 ? "Infini (∞)" : "\(count) fois",
                                        systemImage: loopEngine.targetRepetitions == count ? "checkmark" : "repeat"
                                    )
                                }
                            }
                        }
                        Divider()
                        Section("Récitateur") {
                            ForEach(ReciterChoice.allCases) { q in
                                Button {
                                    voice.reciter = q
                                } label: {
                                    Label(q.shortName, systemImage: voice.reciter == q ? "checkmark" : "person.wave.2")
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "repeat")
                                .font(.system(size: 11, weight: .bold))
                            Text(PassageLoopEngine.repeatLabel(loopEngine.targetRepetitions))
                                .font(.system(size: 12, weight: .bold))
                                .lineLimit(1)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(trackBlue)
                        .padding(.horizontal, 10)
                        .frame(height: 36)
                        .background(trackBlue.opacity(0.13), in: Capsule())
                    }

                    // "Écoute -> Répète" guided pause toggle
                    Button {
                        loopEngine.listenThenRepeat.toggle()
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: loopEngine.listenThenRepeat ? "mic.fill" : "mic")
                                .font(.system(size: 11, weight: .bold))
                            Text("Répéter")
                                .font(.system(size: 11.5, weight: .bold))
                                .lineLimit(1)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(loopEngine.listenThenRepeat ? .white : warmAmber)
                        .padding(.horizontal, 10)
                        .frame(height: 36)
                        .background(loopEngine.listenThenRepeat ? warmAmber : warmAmber.opacity(0.13), in: Capsule())
                    }
                    .accessibilityLabel("Mode Écoute puis répète")
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(cardSurface.opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(trackBlue.opacity(0.30), lineWidth: 1.2))
        .shadow(color: .black.opacity(0.14), radius: 16, y: -2)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }

    private var idleBottomBar: some View {
        VStack(spacing: 6) {
            HStack(spacing: 7) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(startSurahName)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                        .lineLimit(1)
                        .minimumScaleFactor(0.82)
                    Text("v.\(startAyahNumber) · p.\(mushaf.pageNo) · Appui long")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                Button {
                    showIntro = false
                    loopEngine.beginSelection(startingAt: selectedStartWord, pageWords: mushaf.page?.words ?? [])
                } label: {
                    Image(systemName: "repeat")
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(trackBlue)
                        .frame(width: 34, height: 34)
                        .background(trackBlue.opacity(0.13), in: Circle())
                }
                .accessibilityLabel("Sélection mot-à-mot en boucle")

                Button { showVoiceCompare = true } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.left.arrow.right")
                            .font(.system(size: 11, weight: .bold))
                        Text("Comparer")
                            .font(.system(size: 12.5, weight: .bold))
                            .lineLimit(1)
                        if voice.lastRecitationTake != nil {
                            Circle()
                                .fill(softGreen)
                                .frame(width: 6, height: 6)
                        }
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(voice.lastRecitationTake != nil ? softGreen : darkGold)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8.5)
                    .background(
                        (voice.lastRecitationTake != nil ? softGreen : darkGold).opacity(0.13),
                        in: Capsule()
                    )
                }
                Button { showIntro = true } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "mic.fill")
                            .font(.system(size: 13, weight: .bold))
                        Text("Réciter")
                            .font(.system(size: 13.5, weight: .bold))
                            .lineLimit(1)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8.5)
                    .background(darkGold, in: Capsule())
                }
            }

            // RTL Book Page Scrubber (604 on left <- -> 1 on right!)
            HStack(spacing: 8) {
                Text("604")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(.secondary)
                Slider(
                    value: $scrubPageValue,
                    in: 1...604,
                    step: 1,
                    onEditingChanged: { editing in
                        isScrubbingPage = editing
                        if !editing {
                            let target = max(1, min(604, Int(scrubPageValue.rounded())))
                            if target != mushaf.pageNo { mushaf.loadPage(target) }
                        }
                    }
                )
                .environment(\.layoutDirection, .rightToLeft)
                .tint(darkGold)
                Text("1")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 9)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))
        .shadow(color: .black.opacity(0.10), radius: 12, y: 4)
        .padding(.horizontal, 14)
        .padding(.bottom, 8)
    }

    // MARK: - Compact Sleek Intro Drawer (70%+ of Mushaf visible immediately! Expandable Options)

    private var teacherIntroSheet: some View {
        VStack(spacing: 10) {
            Capsule()
                .fill(darkGold.opacity(0.25))
                .frame(width: 38, height: 4)
                .padding(.top, 7)

            HStack(spacing: 10) {
                if voice.coachStyle == .sheikh {
                    SheikhAvatarThumbnail()
                        .frame(width: 44, height: 44)
                        .clipShape(Circle())
                        .overlay(Circle().stroke(darkGold.opacity(0.32), lineWidth: 1.5))
                } else {
                    Circle()
                        .fill(softGreen.opacity(0.14))
                        .frame(width: 44, height: 44)
                        .overlay(
                            Image(systemName: "graduationcap.fill")
                                .font(.system(size: 19, weight: .semibold))
                                .foregroundStyle(softGreen)
                        )
                }

                VStack(alignment: .leading, spacing: 1) {
                    Text("\(startSurahName) — verset (\(startAyahNumber))")
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(darkGold)
                        .lineLimit(1)
                    Text("\(voice.coachStyle.rawValue) · \(voice.mode.rawValue) · \(voice.difficulty.rawValue)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)

                if voice.coachStyle == .sheikh {
                    CoachLanguagePill(coach: voice.coach, darkGold: darkGold, softGreen: softGreen)
                }

                Button { showIntro = false } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(darkGold)
                        .frame(width: 30, height: 30)
                        .background(darkGold.opacity(0.10), in: Circle())
                }
            }

            // Compact 1-row Quick Chips (all strictly 1-line with zero wrapping!)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    Button {
                        voice.coachStyle = (voice.coachStyle == .sheikh) ? .classic : .sheikh
                    } label: {
                        Label(voice.coachStyle == .sheikh ? "Sheikh" : "Classique", systemImage: voice.coachStyle == .sheikh ? "person.wave.2.fill" : "rectangle.inset.bottomleading.filled")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(darkGold)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(darkGold.opacity(0.10), in: Capsule())
                    }

                    Button {
                        voice.mode = (voice.mode == .teacher) ? .exam : .teacher
                    } label: {
                        Label(voice.mode == .teacher ? "Maître" : "Examen", systemImage: voice.mode == .teacher ? "graduationcap.fill" : "checklist")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(voice.mode == .exam ? warmAmber : softGreen)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background((voice.mode == .exam ? warmAmber : softGreen).opacity(0.13), in: Capsule())
                    }

                    Button { showDailySession = true } label: {
                        Label("Séance", systemImage: "calendar.badge.checkmark")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(softGreen, in: Capsule())
                    }

                    Button {
                        showIntro = false
                        loopEngine.beginSelection(startingAt: selectedStartWord, pageWords: mushaf.page?.words ?? [])
                    } label: {
                        Label("Boucle", systemImage: "repeat")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(trackBlue)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(trackBlue.opacity(0.13), in: Capsule())
                    }

                    Button { showVoiceCompare = true } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.left.arrow.right")
                                .font(.system(size: 10.5, weight: .bold))
                            Text("Comparer")
                                .font(.system(size: 11.5, weight: .bold))
                                .lineLimit(1)
                            if voice.lastRecitationTake != nil {
                                Circle().fill(softGreen).frame(width: 5.5, height: 5.5)
                            }
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(voice.lastRecitationTake != nil ? softGreen : darkGold)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        .background((voice.lastRecitationTake != nil ? softGreen : darkGold).opacity(0.12), in: Capsule())
                    }

                    Button { showHifzStudio = true } label: {
                        Label("Hifz", systemImage: "brain.head.profile")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(darkGold)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(darkGold.opacity(0.10), in: Capsule())
                    }

                    Button { showDashboard = true } label: {
                        Label("Suivi", systemImage: "chart.bar.fill")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(softGreen)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(softGreen.opacity(0.13), in: Capsule())
                    }

                    Button {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                            showAdvancedIntro.toggle()
                        }
                    } label: {
                        Label("Options", systemImage: showAdvancedIntro ? "chevron.up" : "slider.horizontal.3")
                            .font(.system(size: 11.5, weight: .bold))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(darkGold.opacity(0.08), in: Capsule())
                    }
                }
            }

            if showAdvancedIntro {
                ViewStackBreaker {
                    VStack(spacing: 9) {
                        Picker("Présentation", selection: $voice.coachStyle) {
                            ForEach(CoachStyle.allCases) { s in Text(s.rawValue).tag(s) }
                        }
                        .pickerStyle(.segmented)

                        Picker("Mode", selection: $voice.mode) {
                            ForEach(RecitationMode.allCases) { m in Text(m.rawValue).tag(m) }
                        }
                        .pickerStyle(.segmented)

                        VStack(spacing: 4) {
                            HStack {
                                Text("Niveau d'exigence")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                Spacer()
                                Text(voice.difficulty.shortDescription)
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Picker("Difficulté", selection: $voice.difficulty) {
                                ForEach(CoachDifficulty.allCases) { d in Text(d.rawValue).tag(d) }
                            }
                            .pickerStyle(.segmented)
                        }

                        // Dedicated 1-line Tajwid rules row (never squeezed next to Ambiance picker!)
                        HStack(spacing: 8) {
                            Text("Tajwid vocal")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Spacer()
                            Button { voice.tajwidOptions.madd.toggle() } label: {
                                Label("Madd", systemImage: voice.tajwidOptions.madd ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                                    .foregroundStyle(voice.tajwidOptions.madd ? softGreen : .secondary)
                                    .padding(.horizontal, 11).padding(.vertical, 5)
                                    .background(voice.tajwidOptions.madd ? softGreen.opacity(0.12) : darkGold.opacity(0.07), in: Capsule())
                            }
                            Button { voice.tajwidOptions.qalqalah.toggle() } label: {
                                Label("Qalqala", systemImage: voice.tajwidOptions.qalqalah ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                                    .foregroundStyle(voice.tajwidOptions.qalqalah ? softGreen : .secondary)
                                    .padding(.horizontal, 11).padding(.vertical, 5)
                                    .background(voice.tajwidOptions.qalqalah ? softGreen.opacity(0.12) : darkGold.opacity(0.07), in: Capsule())
                            }
                        }

                        // Dedicated full-width Ambiance segmented picker
                        Picker("Ambiance", selection: $ambianceRaw) {
                            ForEach(MushafAmbiance.allCases) { amb in
                                Text(amb.shortName).tag(amb.rawValue)
                            }
                        }
                        .pickerStyle(.segmented)

                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text("Récitateur de référence")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                Spacer()
                                Text(voice.reciter.styleNote)
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Picker("Récitateur", selection: $voice.reciter) {
                                ForEach(ReciterChoice.allCases) { q in
                                    Text(q.shortName).tag(q)
                                }
                            }
                            .pickerStyle(.segmented)
                        }
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }

            if case let .loading(msg, progress) = voice.phase {
                VStack(spacing: 4) {
                    if let pct = progress { ProgressView(value: pct).tint(darkGold) }
                    else { ProgressView().tint(darkGold) }
                    Text(msg).font(.caption).foregroundStyle(.secondary)
                }
            } else if case let .error(err) = voice.phase {
                Text(err).font(.caption).foregroundStyle(coralRed).multilineTextAlignment(.center)
            }

            Button { startRecitation() } label: {
                HStack(spacing: 8) {
                    Image(systemName: "mic.fill")
                    Text("Commencer la récitation")
                        .font(.system(size: 15.5, weight: .bold))
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(darkGold, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            }
            .padding(.bottom, 5)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 6)
        .background(cardSurface.opacity(0.96), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(darkGold.opacity(0.20), lineWidth: 1))
        .shadow(color: .black.opacity(0.16), radius: 22, y: -4)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }
}

// MARK: - Natural Virtual Sheikh Top Stage (Live Lip-Sync + Breathing + Seamless Parchment Blend)

struct SheikhTopStage: View {
    @ObservedObject var coach: CoachVoiceDirector
    let phase: RawTajweedVoiceController.Phase
    let mode: RecitationMode
    let showSubtitle: Bool
    let darkGold: Color
    let softGreen: Color
    let warmAmber: Color
    let parchmentBg: Color
    var isDark: Bool = false

    @State private var breathe = false
    @State private var gentleTilt: Double = 0.0
    @State private var blinkOpacity: Double = 0.0

    private static let restImage: UIImage? = {
        guard let url = Bundle.main.url(forResource: "sheikh_rest", withExtension: "jpg", subdirectory: "TajwidData/CoachAssets") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }()

    private static let speakImage: UIImage? = {
        guard let url = Bundle.main.url(forResource: "sheikh_speak", withExtension: "jpg", subdirectory: "TajwidData/CoachAssets") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }()

    var body: some View {
        let haloColor = coach.isSpeaking ? warmAmber : softGreen
        let haloScale = coach.isSpeaking ? (1.0 + coach.mouthOpenness * 0.14) : (breathe ? 1.04 : 0.98)

        ZStack(alignment: .topTrailing) {
            VStack(spacing: 3) {
                ZStack {
                    // Pulsing golden / emerald studio aura ring
                    Circle()
                        .stroke(haloColor.opacity(coach.isSpeaking ? 0.45 : 0.22), lineWidth: coach.isSpeaking ? 2.5 : 1.5)
                        .frame(width: 146, height: 146)
                        .scaleEffect(haloScale)
                        .animation(.easeOut(duration: 0.09), value: coach.mouthOpenness)

                    // Warm studio presence glow
                    Ellipse()
                        .fill(
                            RadialGradient(
                                colors: [
                                    haloColor.opacity(coach.isSpeaking ? 0.22 : 0.11),
                                    .clear
                                ],
                                center: .center, startRadius: 14, endRadius: 96
                            )
                        )
                        .frame(width: 210, height: 146)
                        .scaleEffect(haloScale)

                    // Generous chest-up natural portrait (in Night Emerald OLED, cleanly framed inside a luminous medallion!)
                    ZStack {
                        if let rest = Self.restImage {
                            Image(uiImage: rest)
                                .resizable()
                                .aspectRatio(contentMode: .fill)
                        }
                        if let speak = Self.speakImage {
                            Image(uiImage: speak)
                                .resizable()
                                .aspectRatio(contentMode: .fill)
                                .opacity(coach.isSpeaking ? min(1.0, max(0.0, (coach.mouthOpenness - 0.06) * 1.25)) : 0.0)
                        }
                    }
                    .frame(width: isDark ? 132 : 176, height: isDark ? 132 : 146)
                    .scaleEffect(coach.isSpeaking ? (1.0 + coach.mouthOpenness * 0.014) : (breathe ? 1.008 : 0.996))
                    .rotationEffect(.degrees(coach.isSpeaking ? (coach.mouthOpenness - 0.35) * 1.4 : gentleTilt))
                    .offset(y: breathe ? -1.2 : 1.2)
                    .clipShape(Circle())
                    .overlay(
                        Circle()
                            .stroke(haloColor.opacity(isDark ? 0.55 : 0.24), lineWidth: isDark ? 2.2 : 1.0)
                    )
                    .animation(.easeOut(duration: 0.065), value: coach.mouthOpenness)
                }

                if showSubtitle && !coach.subtitleText.isEmpty {
                    Text(coach.subtitleText)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(darkGold.opacity(0.90))
                        .lineLimit(1)
                        .padding(.horizontal, 14)
                        .transition(.opacity)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 0)
            .padding(.bottom, 2)

            CoachLanguagePill(coach: coach, darkGold: darkGold, softGreen: softGreen)
                .padding(.top, 8)
                .padding(.trailing, 14)
        }
        .background(parchmentBg)
        .onAppear {
            withAnimation(.easeInOut(duration: 2.8).repeatForever(autoreverses: true)) {
                breathe = true
            }
            withAnimation(.easeInOut(duration: 4.5).repeatForever(autoreverses: true)) {
                gentleTilt = 1.1
            }
        }
    }
}

struct SheikhAvatarThumbnail: View {
    private static let img: UIImage? = {
        guard let url = Bundle.main.url(forResource: "sheikh_rest", withExtension: "jpg", subdirectory: "TajwidData/CoachAssets") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }()

    var body: some View {
        if let img = Self.img {
            Image(uiImage: img)
                .resizable()
                .aspectRatio(contentMode: .fill)
        } else {
            Image(systemName: "person.crop.circle.fill")
                .resizable()
                .foregroundStyle(.brown)
        }
    }
}

struct CoachLanguagePill: View {
    @ObservedObject var coach: CoachVoiceDirector
    let darkGold: Color
    let softGreen: Color

    var body: some View {
        HStack(spacing: 2) {
            ForEach(CoachLanguage.allCases) { lang in
                let selected = coach.language == lang
                Button {
                    coach.language = lang
                } label: {
                    Text(lang.shortLabel)
                        .font(.system(size: 11.5, weight: .bold))
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .foregroundStyle(selected ? .white : darkGold)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(selected ? darkGold : .clear, in: Capsule())
                }
            }
        }
        .padding(2.5)
        .background(darkGold.opacity(0.10), in: Capsule())
    }
}

// MARK: - French 13-Rule Tajwid Sheet (quran-ws/quran-tajweed v0.4.3)

struct TajwidRulesSheet: View {
    @ObservedObject var engine: TajwidRuleEngine
    let pageHasLetters: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle("Coloration Tajwid sur le Mushaf", isOn: $engine.enabled)
                    HStack {
                        Button("Tout afficher") { engine.showAll() }
                            .buttonStyle(.bordered)
                        Spacer()
                        Button("Tout masquer") { engine.hideAll() }
                            .buttonStyle(.bordered)
                    }
                } footer: {
                    Text(pageHasLetters
                         ? "Coloration exacte lettre par lettre active sur les 604 pages (couches .qvl chargées). Touchez n'importe quel mot pour voir le détail de ses règles."
                         : "Touchez n'importe quel mot sur le Mushaf pour afficher le détail de ses règles de Tajwid.")
                }

                Section("Règles de Tajwid (quran-tajweed v0.4.3)") {
                    ForEach(TajwidRuleEngine.families) { fam in
                        let isOn = engine.enabled && !engine.disabledFamilies.contains(fam.id)
                        Button {
                            if !engine.enabled { engine.enabled = true }
                            engine.toggleFamily(fam.id)
                        } label: {
                            HStack(spacing: 12) {
                                Circle()
                                    .fill(fam.color)
                                    .frame(width: 14, height: 14)
                                    .opacity(isOn ? 1 : 0.25)
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(fam.frenchName)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(isOn ? .primary : .secondary)
                                        Text(fam.arabicName)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Text(fam.shortHelp)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(isOn ? fam.color : .secondary.opacity(0.4))
                            }
                        }
                    }
                }
            }
            .navigationTitle("Règles de Tajwid")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Terminer") { dismiss() }
                }
            }
        }
    }
}

// MARK: - Exam Session Summary Sheet (FR — Mode Examen Bilan)

struct ExamSummarySheet: View {
    let summary: ExamSessionSummary
    @ObservedObject var voice: RawTajweedVoiceController
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 16) {
                        VStack(spacing: 4) {
                            Text("\(summary.accuracyPercent) %")
                                .font(.system(size: 32, weight: .bold))
                                .foregroundStyle(summary.accuracyPercent >= 85 ? Color(red: 0.13, green: 0.56, blue: 0.30) : Color(red: 0.84, green: 0.48, blue: 0.08))
                            Text("Précision")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)

                        Divider()

                        VStack(spacing: 4) {
                            Text("\(summary.versesCompleted)")
                                .font(.system(size: 26, weight: .bold))
                            Text("Versets")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)

                        Divider()

                        VStack(spacing: 4) {
                            Text("\(summary.findings.count)")
                                .font(.system(size: 26, weight: .bold))
                                .foregroundStyle(summary.findings.isEmpty ? Color(red: 0.13, green: 0.56, blue: 0.30) : Color(red: 0.84, green: 0.22, blue: 0.20))
                            Text("Notes")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .padding(.vertical, 8)
                }

                if let take = voice.lastRecitationTake {
                    Section("Comparaison avec le récitateur") {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text("Récitateur : \(voice.reciter.shortName)")
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                Picker("Récitateur", selection: $voice.reciter) {
                                    ForEach(ReciterChoice.allCases) { q in
                                        Text(q.shortName).tag(q)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                            }

                            Button {
                                voice.compareTakeAB(take, reciter: voice.reciter)
                            } label: {
                                HStack {
                                    Image(systemName: voice.comparePhase.isActive ? "stop.fill" : "arrow.left.arrow.right")
                                    Text(voice.comparePhase == .userVoice
                                         ? "Lecture : Ta voix…"
                                         : (voice.isPlayingReciter
                                            ? "Lecture : \(voice.reciter.shortName)…"
                                            : "Comparer toute ta récitation (A/B)"))
                                        .font(.subheadline.weight(.bold))
                                }
                                .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(voice.comparePhase.isActive ? Color(red: 0.84, green: 0.22, blue: 0.20) : Color(red: 0.13, green: 0.56, blue: 0.30))
                        }
                        .padding(.vertical, 4)
                    }
                }

                if summary.findings.isEmpty {
                    Section {
                        Label("Récitation fluide sans erreur détectée — mâ shâ' Allah !", systemImage: "checkmark.seal.fill")
                            .foregroundStyle(Color(red: 0.13, green: 0.56, blue: 0.30))
                    }
                } else {
                    Section("Points à retravailler (\(summary.findings.count))") {
                        ForEach(summary.findings) { item in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(item.wordText)
                                        .font(.system(size: 22, weight: .bold))
                                    Spacer()
                                    Text(item.headerTitle)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(item.isTimingStyle ? .orange : .red)
                                    Text("· v.\(item.ayah)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Text(item.detailText)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                HStack(spacing: 8) {
                                    if item.userClipWav != nil {
                                        Button {
                                            voice.compareWordAB(for: item)
                                        } label: {
                                            Label("Comparer", systemImage: "arrow.left.arrow.right")
                                                .font(.caption.weight(.bold))
                                        }
                                        .buttonStyle(.borderedProminent)
                                        .tint(Color(red: 0.42, green: 0.31, blue: 0.14))
                                    }
                                    if let clip = item.userClipWav {
                                        Button {
                                            voice.playUserVoiceClip(clip)
                                        } label: {
                                            Label("Ta voix", systemImage: "mic.fill")
                                                .font(.caption.weight(.semibold))
                                        }
                                        .buttonStyle(.bordered)
                                    }
                                    Button {
                                        voice.playReciter(for: item)
                                    } label: {
                                        Label("Récitateur", systemImage: "speaker.wave.2.fill")
                                            .font(.caption.weight(.semibold))
                                    }
                                    .buttonStyle(.bordered)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .navigationTitle("Bilan d'examen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { dismiss() }
                }
            }
        }
    }
}
