// Native SwiftUI Memorization Studio (All 6 Hifz Game-Changers):
// - Hub Sheet (Ghost Mask 4 levels, Rabt Launcher, X-Ray Heatmap toggle, links to Ikhtibar / Mutashabihat / Page Anchor)
// - IkhtibarDrillView (Hands-free blind Sheikh quiz with voice prompt + FSRS grading)
// - MutashabihatView (Side-by-side twin verses with exact differing-word highlight + audio + distinction quiz)
// - PageAnchorDrillView (Page-End P -> Page-Start P+1 drill with streak, audio & FSRS)
import QvpKit
import SwiftUI

// MARK: - Studio Hifz Hub Sheet

struct HifzStudioHubSheet: View {
    @Binding var ghostLevel: GhostMaskLevel
    @Binding var ghostStyle: GhostMaskVisualStyle
    @ObservedObject var history: CoachHistoryStore
    @ObservedObject var rabt: RabtSessionController
    let currentPage: Int
    let pageAyahs: [(surah: Int, ayah: Int)]
    let atlas: QvpAtlas?
    let onStartGhostRecitation: (GhostMaskLevel) -> Void
    let onStartRabt: (Int, [Int], Int) -> Void
    let onOpenIkhtibar: () -> Void
    let onOpenMutashabihat: () -> Void
    let onOpenPageAnchor: () -> Void
    let onOpenDashboard: () -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var rabtVerseCount: Int = 3
    @State private var rabtRepeats: Int = 3

    private let parchmentBg = Color(red: 0.965, green: 0.945, blue: 0.902)
    private let cardSurface = Color(red: 0.985, green: 0.974, blue: 0.948)
    private let darkGold = Color(red: 0.42, green: 0.31, blue: 0.14)
    private let softGreen = Color(red: 0.13, green: 0.56, blue: 0.30)
    private let warmAmber = Color(red: 0.82, green: 0.47, blue: 0.08)

    private var primarySurahOnPage: Int {
        if pageAyahs.contains(where: { $0.surah == 97 }) { return 97 }
        return pageAyahs.first?.surah ?? 97
    }

    private var availableAyahsForRabt: [Int] {
        let s = primarySurahOnPage
        var seen = Set<Int>()
        return pageAyahs.filter { $0.surah == s && seen.insert($0.ayah).inserted }.map(\.ayah)
    }

    private func surahName(_ s: Int) -> String {
        if let info = atlas?.surah(s) { return info.latin.isEmpty ? info.arabic : info.latin }
        return "Sourate \(s)"
    }

    var body: some View {
        let touchingPairs = MutashabihatEngine.shared.pairsTouching(ayahKeys: pageAyahs)
        let dailyPlan = history.dailyFSRSPlan()

        NavigationStack {
            ZStack {
                parchmentBg.ignoresSafeArea()
                ScrollView {
                    VStack(spacing: 14) {
                        // #1 MUSHAF FANTÔME (4 niveaux)
                        studioCard(
                            badge: "1",
                            title: "Mushaf Fantôme",
                            subtitle: "Révélation mot à mot à ta voix + souffle Talqin automatique"
                        ) {
                            Picker("Masquage", selection: $ghostLevel) {
                                ForEach(GhostMaskLevel.allCases) { lvl in
                                    Text(lvl.shortBadge).tag(lvl)
                                }
                            }
                            .pickerStyle(.segmented)

                            Picker("Effet visuel", selection: $ghostStyle) {
                                ForEach(GhostMaskVisualStyle.allCases) { st in
                                    Text(st.title).tag(st)
                                }
                            }
                            .pickerStyle(.segmented)

                            Text(ghostLevel.description)
                                .font(.system(size: 12))
                                .foregroundStyle(.secondary)

                            Button {
                                let target: GhostMaskLevel = (ghostLevel == .off) ? .blank : ghostLevel
                                ghostLevel = target
                                dismiss()
                                onStartGhostRecitation(target)
                            } label: {
                                Label("Réciter en Mushaf Fantôme", systemImage: "mic.fill")
                                    .font(.system(size: 13.5, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 10)
                                    .background(softGreen, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }

                        // #2 BOUCLE RABT / TIKRAR 100% MAINS LIBRES
                        studioCard(
                            badge: "2",
                            title: "Boucle Rabt / Tikrar mains libres",
                            subtitle: "Écoute → \(rabtRepeats)× visible → 1× masqué → soudure enchaînée"
                        ) {
                            let ayahs = availableAyahsForRabt
                            let sliceCount = min(max(1, rabtVerseCount), max(1, ayahs.count))
                            let selectedSlice = Array(ayahs.prefix(sliceCount))

                            HStack {
                                Text("\(surahName(primarySurahOnPage)) · v.\(selectedSlice.first ?? 1)–\(selectedSlice.last ?? 1)")
                                    .font(.system(size: 12.5, weight: .bold))
                                    .foregroundStyle(darkGold)
                                Spacer()
                                Stepper("\(sliceCount) v.", value: $rabtVerseCount, in: 1...max(1, min(7, ayahs.count)))
                                    .labelsHidden()
                            }

                            HStack(spacing: 8) {
                                Text("Répétitions visibles :")
                                    .font(.system(size: 12))
                                    .foregroundStyle(.secondary)
                                Spacer()
                                ForEach([2, 3, 5], id: \.self) { n in
                                    Button {
                                        rabtRepeats = n
                                    } label: {
                                        Text("\(n)×")
                                            .font(.system(size: 12, weight: .bold))
                                            .foregroundStyle(rabtRepeats == n ? .white : darkGold)
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 5)
                                            .background(rabtRepeats == n ? darkGold : darkGold.opacity(0.10), in: Capsule())
                                    }
                                }
                            }

                            Button {
                                guard !selectedSlice.isEmpty else { return }
                                dismiss()
                                onStartRabt(primarySurahOnPage, selectedSlice, rabtRepeats)
                            } label: {
                                Label("Démarrer la boucle Rabt", systemImage: "link.circle.fill")
                                    .font(.system(size: 13.5, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 10)
                                    .background(darkGold, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            .disabled(selectedSlice.isEmpty)
                        }

                        // #3 IKHTIBAR + #4 MUTASHABIHAT + #6 ANCRAGE DE PAGE
                        VStack(spacing: 10) {
                            drillRowButton(
                                badge: "3",
                                icon: "headphones.circle.fill",
                                tint: Color(red: 0.14, green: 0.42, blue: 0.78),
                                title: "Examen du Sheikh (Ikhtibar)",
                                subtitle: "Sondage aléatoire : le Sheikh lit une amorce, tu enchaînes sans regarder",
                                trailing: nil
                            ) {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onOpenIkhtibar() }
                            }

                            drillRowButton(
                                badge: "4",
                                icon: "arrow.triangle.branch",
                                tint: warmAmber,
                                title: "Détecteur de Mutashabihat",
                                subtitle: "Comparer côte à côte les versets jumeaux avec mots divergents + quiz",
                                trailing: touchingPairs.isEmpty ? nil : "\(touchingPairs.count) sur cette page"
                            ) {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onOpenMutashabihat() }
                            }

                            drillRowButton(
                                badge: "6",
                                icon: "book.pages.fill",
                                tint: softGreen,
                                title: "Ancrage de Page (Fin → Début)",
                                subtitle: "Fin de page \(currentPage) → récite les premiers mots de la page \(min(604, currentPage + 1))",
                                trailing: "2 min"
                            ) {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onOpenPageAnchor() }
                            }
                        }

                        // #5 RAYONS X & PLAN FSRS
                        studioCard(
                            badge: "5",
                            title: "Rayons X & Révision FSRS",
                            subtitle: "Heatmap mémoire sur le Mushaf + blocs Sabaq / Sabqi / Muraja'ah"
                        ) {
                            Toggle(isOn: $history.xRayHeatmapEnabled) {
                                Text("Activer la vue Rayons X sur la page")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(darkGold)
                            }
                            .tint(softGreen)

                            Button {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onOpenDashboard() }
                            } label: {
                                HStack {
                                    Label("Ouvrir le Tableau de suivi", systemImage: "chart.bar.fill")
                                        .font(.system(size: 13, weight: .bold))
                                    Spacer()
                                    if dailyPlan.totalDue > 0 {
                                        Text("\(dailyPlan.totalDue) FSRS")
                                            .font(.system(size: 11, weight: .heavy))
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 3)
                                            .background(softGreen.opacity(0.16), in: Capsule())
                                    }
                                    Image(systemName: "chevron.right")
                                        .font(.system(size: 12, weight: .bold))
                                }
                                .foregroundStyle(darkGold)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 10)
                                .background(darkGold.opacity(0.09), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }
                    }
                    .padding(14)
                }
            }
            .navigationTitle("Studio Mémorisation (Hifz)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") { dismiss() }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                }
            }
        }
        .preferredColorScheme(.light)
    }

    private func studioCard<Content: View>(badge: String, title: String, subtitle: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Text(badge)
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: 24, height: 24)
                    .background(darkGold, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(darkGold)
                    Text(subtitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
            }
            content()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.16), lineWidth: 1))
    }

    private func drillRowButton(badge: String, icon: String, tint: Color, title: String, subtitle: String, trailing: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                ZStack(alignment: .topLeading) {
                    Image(systemName: icon)
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundStyle(tint)
                        .frame(width: 42, height: 42)
                        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    Text(badge)
                        .font(.system(size: 9.5, weight: .heavy))
                        .foregroundStyle(.white)
                        .frame(width: 16, height: 16)
                        .background(darkGold, in: Circle())
                        .offset(x: -4, y: -4)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(darkGold)
                        if let trailing {
                            Text(trailing)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(tint)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(tint.opacity(0.12), in: Capsule())
                        }
                    }
                    Text(subtitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.leading)
                }
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.secondary)
            }
            .padding(12)
            .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(tint.opacity(0.20), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - #3 Ikhtibar Drill View (Examen du Sheikh — Sondage Aléatoire Mains Libres)

struct IkhtibarDrillView: View {
    @ObservedObject var voice: RawTajweedVoiceController
    @ObservedObject var history: CoachHistoryStore
    let currentPage: Int
    let atlas: QvpAtlas?
    let onLaunchOnMushaf: (IkhtibarChallenge) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var scope: IkhtibarScope = .juzAmma
    @State private var challenge: IkhtibarChallenge? = nil
    @State private var revealed = false
    @State private var isPlayingCue = false
    @State private var completedCount = 0
    @State private var solidCount = 0
    @State private var blindAudioMode = true

    private let parchmentBg = Color(red: 0.965, green: 0.945, blue: 0.902)
    private let cardSurface = Color(red: 0.985, green: 0.974, blue: 0.948)
    private let darkGold = Color(red: 0.42, green: 0.31, blue: 0.14)
    private let softGreen = Color(red: 0.13, green: 0.56, blue: 0.30)
    private let coralRed = Color(red: 0.84, green: 0.22, blue: 0.20)
    private let warmAmber = Color(red: 0.82, green: 0.47, blue: 0.08)

    private func surahLabel(_ s: Int) -> String {
        if let info = atlas?.surah(s) { return info.latin.isEmpty ? info.arabic : info.latin }
        return "Sourate \(s)"
    }

    var body: some View {
        NavigationStack {
            ZStack {
                parchmentBg.ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 14) {
                        Picker("Périmètre", selection: $scope) {
                            ForEach(IkhtibarScope.allCases) { sc in
                                Text(sc.rawValue).tag(sc)
                            }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: scope) { _, _ in drawNext(autoPlay: true) }

                        HStack {
                            Toggle("Mode yeux fermés (audio seul)", isOn: $blindAudioMode)
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(darkGold)
                                .tint(softGreen)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(cardSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                        if let ch = challenge {
                            VStack(spacing: 14) {
                                HStack {
                                    Text(blindAudioMode && !revealed ? "Amorce mystère · Page \(ch.page)" : "\(surahLabel(ch.surah)) · v.\(ch.startAyah)–\(ch.targetEndAyah)")
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(darkGold)
                                    Spacer()
                                    Text("\(solidCount)/\(completedCount) solides")
                                        .font(.system(size: 11.5, weight: .bold))
                                        .foregroundStyle(softGreen)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 3)
                                        .background(softGreen.opacity(0.12), in: Capsule())
                                }

                                // Sheikh Avatar + Cue Playback
                                VStack(spacing: 10) {
                                    SheikhAvatarThumbnail()
                                        .frame(width: 78, height: 78)
                                        .clipShape(Circle())
                                        .overlay(Circle().stroke(isPlayingCue ? softGreen : darkGold.opacity(0.35), lineWidth: isPlayingCue ? 3 : 1.5))

                                    if !blindAudioMode || revealed {
                                        Text(ch.cueWords.map(\.uthmani).joined(separator: " ") + " …")
                                            .font(.system(size: 27, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .multilineTextAlignment(.center)
                                            .environment(\.layoutDirection, .rightToLeft)
                                    } else {
                                        Text("Écoute l'amorce puis continue de mémoire les \(ch.continuationVerses.count) versets suivants…")
                                            .font(.system(size: 13.5, weight: .semibold))
                                            .foregroundStyle(.secondary)
                                            .multilineTextAlignment(.center)
                                    }

                                    HStack(spacing: 10) {
                                        Button { playCueAudio(ch) } label: {
                                            Label(isPlayingCue ? "Lecture…" : "Réécouter l'amorce", systemImage: "speaker.wave.2.fill")
                                                .font(.system(size: 13, weight: .bold))
                                                .foregroundStyle(.white)
                                                .padding(.horizontal, 14)
                                                .padding(.vertical, 9)
                                                .background(darkGold, in: Capsule())
                                        }
                                        .disabled(isPlayingCue)

                                        Button {
                                            dismiss()
                                            onLaunchOnMushaf(ch)
                                        } label: {
                                            Label("Vérifier au micro", systemImage: "mic.fill")
                                                .font(.system(size: 13, weight: .bold))
                                                .foregroundStyle(.white)
                                                .padding(.horizontal, 14)
                                                .padding(.vertical, 9)
                                                .background(softGreen, in: Capsule())
                                        }
                                    }
                                }
                                .padding(.vertical, 8)

                                if revealed {
                                    Divider()
                                    VStack(alignment: .trailing, spacing: 8) {
                                        ForEach(ch.continuationVerses) { v in
                                            HStack(alignment: .top, spacing: 6) {
                                                Text("(\(v.ayah))")
                                                    .font(.system(size: 12, weight: .bold))
                                                    .foregroundStyle(darkGold.opacity(0.65))
                                                Text(v.fullText)
                                                    .font(.system(size: 21, weight: .medium))
                                                    .foregroundStyle(Color(red: 0.16, green: 0.13, blue: 0.10))
                                                    .multilineTextAlignment(.trailing)
                                            }
                                            .frame(maxWidth: .infinity, alignment: .trailing)
                                        }
                                    }
                                    .environment(\.layoutDirection, .rightToLeft)
                                    .padding(12)
                                    .background(Color.white.opacity(0.75), in: RoundedRectangle(cornerRadius: 14, style: .continuous))

                                    // FSRS Self/Voice Grading Buttons -> auto-loads next challenge!
                                    HStack(spacing: 8) {
                                        gradeBtn("À revoir", color: coralRed) {
                                            grade(ch, mistakes: 2, hesitations: 1)
                                        }
                                        gradeBtn("Hésitant", color: warmAmber) {
                                            grade(ch, mistakes: 0, hesitations: 2)
                                        }
                                        gradeBtn("Solide !", color: softGreen) {
                                            grade(ch, mistakes: 0, hesitations: 0)
                                        }
                                    }
                                } else {
                                    Button {
                                        withAnimation { revealed = true }
                                    } label: {
                                        Label("Révéler la suite pour vérifier", systemImage: "eye.fill")
                                            .font(.system(size: 14, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 11)
                                            .background(darkGold.opacity(0.10), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                                    }
                                }
                            }
                            .padding(16)
                            .background(cardSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))
                        }

                        Button {
                            drawNext(autoPlay: true)
                        } label: {
                            Label("Autre amorce aléatoire", systemImage: "shuffle")
                                .font(.system(size: 13.5, weight: .bold))
                                .foregroundStyle(darkGold)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 9)
                                .background(cardSurface, in: Capsule())
                                .overlay(Capsule().stroke(darkGold.opacity(0.20), lineWidth: 1))
                        }
                    }
                    .padding(14)
                }
            }
            .navigationTitle("Examen du Sheikh (Ikhtibar)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") {
                        voice.coach.cancelAll()
                        dismiss()
                    }
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(darkGold)
                }
            }
            .onAppear {
                if challenge == nil { drawNext(autoPlay: true) }
            }
            .onDisappear {
                voice.coach.cancelAll()
            }
        }
        .preferredColorScheme(.light)
    }

    private func gradeBtn(_ title: String, color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .background(color, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private func grade(_ ch: IkhtibarChallenge, mistakes: Int, hesitations: Int) {
        completedCount += 1
        if mistakes == 0 && hesitations == 0 { solidCount += 1 }
        for v in ch.continuationVerses {
            history.recordVerseRecall(surah: v.surah, ayah: v.ayah, mistakes: mistakes, hesitations: hesitations, hints: 0)
        }
        drawNext(autoPlay: true)
    }

    private func drawNext(autoPlay: Bool) {
        voice.coach.cancelAll()
        revealed = false
        let next = IkhtibarGenerator.randomChallenge(scope: scope, currentPage: currentPage, atlas: atlas, history: history)
        challenge = next
        if autoPlay, let ch = next {
            playCueAudio(ch)
        }
    }

    private func playCueAudio(_ ch: IkhtibarChallenge) {
        Task {
            isPlayingCue = true
            await voice.playWordsSequence(surah: ch.surah, ayah: ch.startAyah, fromWord: 1, count: ch.cueWords.count)
            await voice.coach.playDing()
            isPlayingCue = false
        }
    }
}

// MARK: - #4 Mutashabihat Comparator & Distinction Quiz View

struct MutashabihatView: View {
    @ObservedObject var engine = MutashabihatEngine.shared
    @ObservedObject var voice: RawTajweedVoiceController
    let pageAyahs: [(surah: Int, ayah: Int)]
    let atlas: QvpAtlas?
    let onJumpToVerse: (Int, Int) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var selectedPairId: String = ""
    @State private var quizMode = false
    @State private var quizTargetIsA = true
    @State private var quizAnswerCorrect: Bool? = nil

    private let parchmentBg = Color(red: 0.965, green: 0.945, blue: 0.902)
    private let cardSurface = Color(red: 0.985, green: 0.974, blue: 0.948)
    private let darkGold = Color(red: 0.42, green: 0.31, blue: 0.14)
    private let softGreen = Color(red: 0.13, green: 0.56, blue: 0.30)
    private let coralRed = Color(red: 0.84, green: 0.22, blue: 0.20)
    private let warmAmber = Color(red: 0.82, green: 0.47, blue: 0.08)

    private var orderedPairs: [MutashabihatPair] {
        let touching = Set(engine.pairsTouching(ayahKeys: pageAyahs).map(\.id))
        return engine.catalog.sorted { a, b in
            let ta = touching.contains(a.id) ? 0 : 1
            let tb = touching.contains(b.id) ? 0 : 1
            if ta != tb { return ta < tb }
            let wa = (engine.stats[a.id]?.wrong ?? 0) - (engine.stats[a.id]?.right ?? 0)
            let wb = (engine.stats[b.id]?.wrong ?? 0) - (engine.stats[b.id]?.right ?? 0)
            return wa > wb
        }
    }

    private var activePair: MutashabihatPair {
        orderedPairs.first(where: { $0.id == selectedPairId }) ?? orderedPairs[0]
    }

    private func surahLabel(_ s: Int) -> String {
        if let info = atlas?.surah(s) { return info.latin.isEmpty ? info.arabic : info.latin }
        return "Sourate \(s)"
    }

    var body: some View {
        let pair = activePair
        let verseA = OfflineQuranCorpus.shared.verse(surah: pair.refA.surah, ayah: pair.refA.ayah, atlas: atlas)
        let verseB = OfflineQuranCorpus.shared.verse(surah: pair.refB.surah, ayah: pair.refB.ayah, atlas: atlas)
        let diffA = (verseA != nil && verseB != nil) ? MutashabihatEngine.differingIndices(verseA!.words, against: verseB!.words) : []
        let diffB = (verseA != nil && verseB != nil) ? MutashabihatEngine.differingIndices(verseB!.words, against: verseA!.words) : []
        let touchingIds = Set(engine.pairsTouching(ayahKeys: pageAyahs).map(\.id))

        NavigationStack {
            ZStack {
                parchmentBg.ignoresSafeArea()
                ScrollView {
                    VStack(spacing: 14) {
                        // Pair selector carousel
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(orderedPairs) { p in
                                    let active = (p.id == pair.id)
                                    let onPage = touchingIds.contains(p.id)
                                    Button {
                                        selectedPairId = p.id
                                        quizMode = false
                                        quizAnswerCorrect = nil
                                    } label: {
                                        HStack(spacing: 5) {
                                            if onPage {
                                                Circle().fill(warmAmber).frame(width: 7, height: 7)
                                            }
                                            Text("\(p.refA.surah):\(p.refA.ayah) ↔ \(p.refB.surah):\(p.refB.ayah)")
                                                .font(.system(size: 12, weight: .bold))
                                        }
                                        .foregroundStyle(active ? .white : darkGold)
                                        .padding(.horizontal, 11)
                                        .padding(.vertical, 7)
                                        .background(active ? darkGold : cardSurface, in: Capsule())
                                        .overlay(Capsule().stroke(darkGold.opacity(active ? 0 : 0.18), lineWidth: 1))
                                    }
                                }
                            }
                            .padding(.horizontal, 2)
                        }

                        // Title & Mnemonic Tip Card
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(pair.title)
                                    .font(.system(size: 16, weight: .bold))
                                    .foregroundStyle(darkGold)
                                Spacer()
                                if let st = engine.stats[pair.id] {
                                    Text("\(st.right)✓ · \(st.wrong)✗")
                                        .font(.system(size: 11.5, weight: .bold))
                                        .foregroundStyle(.secondary)
                                }
                            }
                            Text(pair.tip)
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(Color(red: 0.30, green: 0.24, blue: 0.16))
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(warmAmber.opacity(0.10), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(warmAmber.opacity(0.28), lineWidth: 1))

                        if quizMode, let vA = verseA, let vB = verseB {
                            let targetRef = quizTargetIsA ? pair.refA : pair.refB
                            VStack(spacing: 12) {
                                Text("Quelle formulation appartient à \(surahLabel(targetRef.surah)) (\(targetRef.surah):\(targetRef.ayah)) ?")
                                    .font(.system(size: 14.5, weight: .bold))
                                    .foregroundStyle(darkGold)
                                    .multilineTextAlignment(.center)

                                quizChoiceButton(text: vA.fullText, isCorrectChoice: quizTargetIsA, pairId: pair.id)
                                quizChoiceButton(text: vB.fullText, isCorrectChoice: !quizTargetIsA, pairId: pair.id)

                                if let ok = quizAnswerCorrect {
                                    Text(ok ? "Excellente distinction ! Prochaine vérif dans 3 jours." : "À retravailler : compare bien les mots surlignés en ambre.")
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(ok ? softGreen : coralRed)
                                        .multilineTextAlignment(.center)
                                    HStack(spacing: 10) {
                                        Button("Comparer") { quizMode = false; quizAnswerCorrect = nil }
                                            .font(.system(size: 13, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .padding(.horizontal, 14).padding(.vertical, 8)
                                            .background(darkGold.opacity(0.10), in: Capsule())
                                        Button("Tester l'autre") {
                                            quizTargetIsA.toggle()
                                            quizAnswerCorrect = nil
                                        }
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 14).padding(.vertical, 8)
                                        .background(softGreen, in: Capsule())
                                    }
                                }
                            }
                            .padding(14)
                            .background(cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        } else {
                            if let vA = verseA {
                                verseCompareCard(verse: vA, diffs: diffA, tint: softGreen)
                            }
                            if let vB = verseB {
                                verseCompareCard(verse: vB, diffs: diffB, tint: warmAmber)
                            }

                            Button {
                                quizTargetIsA = Bool.random()
                                quizAnswerCorrect = nil
                                quizMode = true
                            } label: {
                                Label("Quiz rapide : distinguer les 2 versets", systemImage: "checkmark.seal.fill")
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 12)
                                    .background(darkGold, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            }
                        }
                    }
                    .padding(14)
                }
            }
            .navigationTitle("Mutashabihat · Versets jumeaux")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") { dismiss() }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                }
            }
            .onAppear {
                if selectedPairId.isEmpty, let first = orderedPairs.first {
                    selectedPairId = first.id
                }
            }
        }
        .preferredColorScheme(.light)
    }

    private func verseCompareCard(verse: OfflineVerseText, diffs: Set<Int>, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("\(surahLabel(verse.surah)) · \(verse.surah):\(verse.ayah)")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(tint)
                Spacer()
                Button {
                    Task {
                        await voice.playWordsSequence(surah: verse.surah, ayah: verse.ayah, fromWord: 1, count: min(verse.words.count, 8))
                    }
                } label: {
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(darkGold)
                        .frame(width: 32, height: 32)
                        .background(darkGold.opacity(0.10), in: Circle())
                }
                Button {
                    dismiss()
                    onJumpToVerse(verse.surah, verse.ayah)
                } label: {
                    Text("Ouvrir")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(tint, in: Capsule())
                }
            }

            // Highlighted AttributedString showing exact differing words in bold accent!
            Text(attributedVerse(verse.words, diffs: diffs, highlight: tint))
                .font(.system(size: 22, weight: .medium))
                .lineSpacing(8)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .environment(\.layoutDirection, .rightToLeft)
        }
        .padding(14)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(tint.opacity(0.25), lineWidth: 1.2))
    }

    private func attributedVerse(_ words: [OfflineWordEntry], diffs: Set<Int>, highlight: Color) -> AttributedString {
        var result = AttributedString()
        for (idx, w) in words.enumerated() {
            var part = AttributedString(w.uthmani + (idx + 1 < words.count ? " " : ""))
            if diffs.contains(idx) {
                part.foregroundColor = highlight
                part.backgroundColor = highlight.opacity(0.15)
            } else {
                part.foregroundColor = Color(red: 0.18, green: 0.15, blue: 0.12)
            }
            result.append(part)
        }
        return result
    }

    private func quizChoiceButton(text: String, isCorrectChoice: Bool, pairId: String) -> some View {
        let border: Color = {
            guard quizAnswerCorrect != nil else { return darkGold.opacity(0.18) }
            return isCorrectChoice ? softGreen : coralRed.opacity(0.4)
        }()
        return Button {
            guard quizAnswerCorrect == nil else { return }
            quizAnswerCorrect = isCorrectChoice
            engine.recordQuizAnswer(pairId: pairId, correct: isCorrectChoice)
        } label: {
            Text(text)
                .font(.system(size: 21, weight: .medium))
                .foregroundStyle(Color(red: 0.16, green: 0.13, blue: 0.10))
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .environment(\.layoutDirection, .rightToLeft)
                .padding(12)
                .background(Color.white.opacity(0.85), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(border, lineWidth: 1.6))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - #6 Page Anchor Drill View (Fin de page P -> Début page P+1)

struct PageAnchorDrillView: View {
    @ObservedObject var voice: RawTajweedVoiceController
    @ObservedObject var history: CoachHistoryStore
    let currentPage: Int
    let atlas: QvpAtlas?
    let onJumpToPage: (Int) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var juzAmmaOnly = false
    @State private var deck: [PageAnchorCard] = []
    @State private var cursor: Int = 0
    @State private var revealed = false
    @State private var streak = 0
    @State private var score = 0
    @State private var answered = 0

    private let parchmentBg = Color(red: 0.965, green: 0.945, blue: 0.902)
    private let cardSurface = Color(red: 0.985, green: 0.974, blue: 0.948)
    private let darkGold = Color(red: 0.42, green: 0.31, blue: 0.14)
    private let softGreen = Color(red: 0.13, green: 0.56, blue: 0.30)
    private let coralRed = Color(red: 0.84, green: 0.22, blue: 0.20)
    private let warmAmber = Color(red: 0.82, green: 0.47, blue: 0.08)

    private func surahLabel(_ s: Int) -> String {
        if let info = atlas?.surah(s) { return info.latin.isEmpty ? info.arabic : info.latin }
        return "Sourate \(s)"
    }

    var body: some View {
        NavigationStack {
            ZStack {
                parchmentBg.ignoresSafeArea()
                ScrollView {
                    VStack(spacing: 14) {
                        Picker("Zone", selection: $juzAmmaOnly) {
                            Text("Autour de ma page").tag(false)
                            Text("Juz Amma (582–604)").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: juzAmmaOnly) { _, _ in rebuildDeck() }

                        HStack(spacing: 10) {
                            statPill(icon: "flame.fill", tint: warmAmber, text: "Série \(streak)")
                            statPill(icon: "checkmark.circle.fill", tint: softGreen, text: "\(score)/\(answered) réussis")
                            Spacer()
                            if !deck.isEmpty {
                                Text("\(min(cursor + 1, deck.count)) / \(deck.count)")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(.secondary)
                            }
                        }

                        if let card = deck.indices.contains(cursor) ? deck[cursor] : nil {
                            // Top Card: End of Page P
                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Text("FIN DE LA PAGE \(card.page)")
                                        .font(.system(size: 11, weight: .heavy))
                                        .foregroundStyle(darkGold)
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 4)
                                        .background(darkGold.opacity(0.10), in: Capsule())
                                    Spacer()
                                    Text("\(surahLabel(card.lastVerse.surah)) · v.\(card.lastVerse.ayah)")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                }

                                Text(card.lastVerse.fullText)
                                    .font(.system(size: 24, weight: .semibold))
                                    .foregroundStyle(Color(red: 0.16, green: 0.13, blue: 0.10))
                                    .lineSpacing(8)
                                    .multilineTextAlignment(.trailing)
                                    .frame(maxWidth: .infinity, alignment: .trailing)
                                    .environment(\.layoutDirection, .rightToLeft)
                            }
                            .padding(16)
                            .background(cardSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))

                            Image(systemName: "arrow.down.circle.fill")
                                .font(.system(size: 24))
                                .foregroundStyle(darkGold.opacity(0.55))

                            // Bottom Card: Start of Page P+1 (Hidden until revealed!)
                            VStack(spacing: 12) {
                                HStack {
                                    Text("DÉBUT DE LA PAGE \(card.nextPage)")
                                        .font(.system(size: 11, weight: .heavy))
                                        .foregroundStyle(softGreen)
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 4)
                                        .background(softGreen.opacity(0.12), in: Capsule())
                                    Spacer()
                                    Button {
                                        dismiss()
                                        onJumpToPage(card.nextPage)
                                    } label: {
                                        Text("Ouvrir p.\(card.nextPage)")
                                            .font(.system(size: 11.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                    }
                                }

                                if revealed {
                                    Text(card.nextPageStartWords.map(\.uthmani).joined(separator: " ") + " …")
                                        .font(.system(size: 26, weight: .bold))
                                        .foregroundStyle(softGreen)
                                        .multilineTextAlignment(.center)
                                        .environment(\.layoutDirection, .rightToLeft)
                                        .padding(.vertical, 6)

                                    Button {
                                        Task {
                                            await voice.playWordsSequence(
                                                surah: card.nextPageVerseRef.surah,
                                                ayah: card.nextPageVerseRef.ayah,
                                                fromWord: card.nextPageStartWords.first?.word ?? 1,
                                                count: min(3, card.nextPageStartWords.count)
                                            )
                                        }
                                    } label: {
                                        Label("Écouter le début", systemImage: "speaker.wave.2.fill")
                                            .font(.system(size: 12.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 7)
                                            .background(darkGold.opacity(0.10), in: Capsule())
                                    }

                                    HStack(spacing: 10) {
                                        Button {
                                            markResult(card: card, ok: false)
                                        } label: {
                                            Label("À revoir", systemImage: "xmark")
                                                .font(.system(size: 14, weight: .bold))
                                                .foregroundStyle(.white)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 11)
                                                .background(coralRed, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                                        }

                                        Button {
                                            markResult(card: card, ok: true)
                                        } label: {
                                            Label("Je l'avais !", systemImage: "checkmark")
                                                .font(.system(size: 14, weight: .bold))
                                                .foregroundStyle(.white)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 11)
                                                .background(softGreen, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                                        }
                                    }
                                } else {
                                    Text("Récite à voix haute les 2–3 premiers mots de la page \(card.nextPage)…")
                                        .font(.system(size: 13.5, weight: .medium))
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.center)
                                        .padding(.vertical, 10)

                                    Button {
                                        withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                                            revealed = true
                                        }
                                    } label: {
                                        Label("Révéler la page \(card.nextPage)", systemImage: "eye.fill")
                                            .font(.system(size: 14.5, weight: .bold))
                                            .foregroundStyle(.white)
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 12)
                                            .background(darkGold, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    }
                                }
                            }
                            .padding(16)
                            .background(cardSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(softGreen.opacity(0.24), lineWidth: 1.2))
                        }
                    }
                    .padding(14)
                }
            }
            .navigationTitle("Ancrage de Page")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") { dismiss() }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                }
            }
            .onAppear {
                if deck.isEmpty { rebuildDeck() }
            }
        }
        .preferredColorScheme(.light)
    }

    private func statPill(icon: String, tint: Color, text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon).foregroundStyle(tint)
            Text(text).foregroundStyle(darkGold)
        }
        .font(.system(size: 12, weight: .bold))
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(cardSurface, in: Capsule())
        .overlay(Capsule().stroke(tint.opacity(0.25), lineWidth: 1))
    }

    private func rebuildDeck() {
        deck = PageAnchorDeckBuilder.buildDeck(around: currentPage, juzAmmaOnly: juzAmmaOnly).shuffled()
        cursor = 0
        revealed = false
    }

    private func markResult(card: PageAnchorCard, ok: Bool) {
        answered += 1
        if ok {
            score += 1
            streak += 1
        } else {
            streak = 0
        }
        history.recordVerseRecall(
            surah: card.nextPageVerseRef.surah,
            ayah: card.nextPageVerseRef.ayah,
            mistakes: ok ? 0 : 2,
            hesitations: 0,
            hints: 0
        )
        revealed = false
        if cursor + 1 < deck.count {
            cursor += 1
        } else {
            rebuildDeck()
        }
    }
}
