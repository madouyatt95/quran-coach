// DuoCompanionDeckView (Real-Time iPhone Duo Companion Study Deck: Sens & Notes / Tajwid / Boucle / Comparer)
// + MushafRibbonButton (Physical Book Ribbon Bookmark on top of page)
// + VerseCardImageRenderer (HD Calligraphic Share Image matching active Ambiance)
import QvpKit
import SwiftUI
import UIKit

// MARK: - Physical Book Ribbon Bookmark (Signet Ruban)

struct MushafRibbonButton: View {
    let isMarked: Bool
    let ambiance: MushafAmbiance
    let action: () -> Void

    var body: some View {
        Button(action: {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            action()
        }) {
            ZStack(alignment: .top) {
                RibbonShape()
                    .fill(
                        isMarked
                            ? LinearGradient(
                                colors: [
                                    Color(red: 0.72, green: 0.16, blue: 0.18),
                                    Color(red: 0.54, green: 0.09, blue: 0.12)
                                ],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            : LinearGradient(
                                colors: [
                                    ambiance.accentGold.opacity(0.24),
                                    ambiance.accentGold.opacity(0.14)
                                ],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                    )
                    .frame(width: 24, height: isMarked ? 42 : 24)
                    .overlay(
                        RibbonShape()
                            .stroke(
                                isMarked ? Color(red: 0.94, green: 0.78, blue: 0.42).opacity(0.75) : ambiance.accentGold.opacity(0.35),
                                lineWidth: 1
                            )
                    )
                    .shadow(color: .black.opacity(isMarked ? 0.24 : 0.06), radius: 4, y: 2)

                Image(systemName: isMarked ? "bookmark.fill" : "bookmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(isMarked ? Color(red: 0.98, green: 0.88, blue: 0.64) : ambiance.accentGold)
                    .padding(.top, isMarked ? 10 : 5)
            }
            .animation(.spring(response: 0.30, dampingFraction: 0.72), value: isMarked)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isMarked ? "Retirer le signet ruban" : "Poser le signet ruban sur cette page")
    }
}

private struct RibbonShape: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - 8))
        p.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        p.closeSubpath()
        return p
    }
}

// MARK: - HD Calligraphic Verse Share Image Renderer

struct VerseShareCardView: View {
    let arabicText: String
    let frenchTranslation: String?
    let surahName: String
    let surah: Int
    let ayah: Int
    let ambiance: MushafAmbiance

    var body: some View {
        ZStack {
            ambiance.paperColor

            // Outer ornate double golden border
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .stroke(ambiance.accentGold.opacity(0.55), lineWidth: 3)
                .padding(22)

            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(ambiance.emerald.opacity(0.35), lineWidth: 1.5)
                .padding(32)

            VStack(spacing: 28) {
                HStack(spacing: 8) {
                    Image(systemName: "sparkles")
                    Text("\(surahName.uppercased()) · VERSET \(ayah)")
                        .tracking(2.0)
                    Image(systemName: "sparkles")
                }
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(ambiance.accentGold)

                Text(arabicText)
                    .font(.system(size: 36, weight: .bold))
                    .foregroundStyle(ambiance.primaryText)
                    .multilineTextAlignment(.center)
                    .lineSpacing(14)
                    .environment(\.layoutDirection, .rightToLeft)
                    .padding(.horizontal, 16)

                if let tr = frenchTranslation, !tr.isEmpty {
                    Rectangle()
                        .fill(ambiance.accentGold.opacity(0.32))
                        .frame(width: 90, height: 1.5)

                    Text("« \(tr) »")
                        .font(.system(size: 19, weight: .medium))
                        .foregroundStyle(ambiance.primaryText.opacity(0.86))
                        .multilineTextAlignment(.center)
                        .lineSpacing(6)
                        .padding(.horizontal, 22)
                }

                Spacer(minLength: 10)

                HStack {
                    Text("Sourate \(surah) · Verset \(ayah)")
                    Spacer()
                    Text("Quran Coach")
                        .foregroundStyle(ambiance.emerald)
                }
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ambiance.accentGold.opacity(0.80))
                .padding(.horizontal, 12)
            }
            .padding(54)
        }
        .frame(width: 720, height: 900)
    }
}

@MainActor
enum VerseCardImageRenderer {
    static func renderImage(
        arabicText: String,
        frenchTranslation: String?,
        surahName: String,
        surah: Int,
        ayah: Int,
        ambiance: MushafAmbiance
    ) -> UIImage? {
        let card = VerseShareCardView(
            arabicText: arabicText,
            frenchTranslation: frenchTranslation,
            surahName: surahName,
            surah: surah,
            ayah: ayah,
            ambiance: ambiance
        )
        let renderer = ImageRenderer(content: card)
        renderer.scale = 2.0
        return renderer.uiImage
    }
}

// MARK: - Live Real-Time iPhone Duo Companion Panel (Sens & Notes / Tajwid / Boucle / Comparer)

enum DuoCompanionTab: String, CaseIterable, Identifiable {
    case meaning = "Sens"
    case tajwid = "Tajwid"
    case loop = "Boucle"
    case compare = "Comparer"
    var id: String { rawValue }

    var icon: String {
        switch self {
        case .meaning: return "book.closed.fill"
        case .tajwid: return "sparkles"
        case .loop: return "repeat"
        case .compare: return "arrow.left.arrow.right"
        }
    }
}

struct DuoCompanionDeckView: View {
    let surah: Int
    let ayah: Int
    let surahName: String
    let pageWords: [QvpWord]
    @ObservedObject var voice: RawTajweedVoiceController
    @ObservedObject var loopEngine: PassageLoopEngine
    @ObservedObject var tajwid: TajwidRuleEngine
    @ObservedObject var personal: MushafPersonalStore
    let ambiance: MushafAmbiance
    let onStartReciting: () -> Void
    let onOpenFullCompare: () -> Void

    @State private var tab: DuoCompanionTab = .meaning
    @State private var frenchText: String? = nil
    @State private var loadingMeaning = false

    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var warmAmber: Color { ambiance.amber }

    private var ayahWords: [QvpWord] {
        pageWords.filter { $0.surah == surah && $0.ayah == ayah }
    }

    private var ayahTajwidFamilies: [TajwidFamily] {
        var seen = Set<Int>()
        var out: [TajwidFamily] = []
        for w in ayahWords {
            for f in tajwid.familiesForWord(w.index) where seen.insert(f.id).inserted {
                out.append(f)
            }
        }
        return out
    }

    private var ayahNotes: [MushafWordNote] {
        personal.notesForAyah(surah: surah, ayah: ayah)
    }

    var body: some View {
        VStack(spacing: 8) {
            // Compact Tab Selector + Quick Recite
            HStack(spacing: 6) {
                ForEach(DuoCompanionTab.allCases) { item in
                    let sel = tab == item
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) { tab = item }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: item.icon)
                                .font(.system(size: 10.5, weight: .bold))
                            Text(item.rawValue)
                                .font(.system(size: 11.5, weight: .bold))
                        }
                        .foregroundStyle(sel ? .white : darkGold)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(sel ? darkGold : darkGold.opacity(0.10), in: Capsule())
                    }
                }
                Spacer()
                Button { onStartReciting() } label: {
                    Label("Réciter", systemImage: "mic.fill")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(softGreen, in: Capsule())
                }
            }

            // Tab Content (Live synced to selected verse — NEVER covers the Mushaf!)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    switch tab {
                    case .meaning:
                        meaningTabBody
                    case .tajwid:
                        tajwidTabBody
                    case .loop:
                        loopTabBody
                    case .compare:
                        compareTabBody
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
            }
            .background(ambiance.cardSurface.opacity(0.95), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.16), lineWidth: 1))
        }
        .task(id: "\(surah):\(ayah)") {
            await loadVerseTranslation()
        }
    }

    @ViewBuilder
    private var meaningTabBody: some View {
        HStack {
            Text("\(surahName) · Verset \(ayah)")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(darkGold)
            Spacer()
            Button {
                voice.playSingleReciterAyah(surah: surah, ayah: ayah, reciter: voice.reciter, rate: loopEngine.playbackRate)
            } label: {
                Label("Écouter", systemImage: "speaker.wave.2.fill")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(softGreen)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(softGreen.opacity(0.13), in: Capsule())
            }
        }
        if loadingMeaning {
            ProgressView().scaleEffect(0.75)
        } else if let tr = frenchText {
            Text(tr)
                .font(.system(size: 13))
                .foregroundStyle(ambiance.primaryText.opacity(0.90))
        } else {
            Text("Traduction disponible dès connexion ou via Packs Hors-Ligne.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }

        if !ayahNotes.isEmpty {
            Divider()
            ForEach(ayahNotes) { n in
                HStack(alignment: .top, spacing: 6) {
                    Image(systemName: "note.text")
                        .font(.caption)
                        .foregroundStyle(warmAmber)
                    Text("\(n.wordText) : \(n.note)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(ambiance.primaryText)
                }
            }
        }
    }

    @ViewBuilder
    private var tajwidTabBody: some View {
        Text("Règles de Tajwid · Verset \(ayah) (\(ayahTajwidFamilies.count))")
            .font(.system(size: 12.5, weight: .bold))
            .foregroundStyle(darkGold)
        if ayahTajwidFamilies.isEmpty {
            Text("Aucune règle spécifique sur ce verset.")
                .font(.caption)
                .foregroundStyle(.secondary)
        } else {
            ForEach(ayahTajwidFamilies) { fam in
                HStack(alignment: .top, spacing: 8) {
                    Circle().fill(fam.color).frame(width: 9, height: 9).padding(.top, 4)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("\(fam.frenchName) · \(fam.arabicName)")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(fam.color)
                        Text(fam.shortHelp)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var loopTabBody: some View {
        HStack {
            Text(loopEngine.hasSelection ? loopEngine.selectedWordRangeSummary : "Boucle mot-à-mot ou verset \(ayah)")
                .font(.system(size: 12.5, weight: .bold))
                .foregroundStyle(darkGold)
                .lineLimit(1)
            Spacer()
            Button {
                if loopEngine.hasSelection {
                    loopEngine.togglePlayPause(reciter: voice.reciter)
                } else {
                    loopEngine.selectWholeVerse(surah: surah, ayah: ayah, pageWords: pageWords)
                    loopEngine.startLoop(reciter: voice.reciter)
                }
            } label: {
                Label(loopEngine.isPlaying && !loopEngine.isPaused ? "Pause" : "Lancer", systemImage: loopEngine.isPlaying && !loopEngine.isPaused ? "pause.fill" : "play.fill")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 5)
                    .background(softGreen, in: Capsule())
            }
        }

        // Speed 0.5x -> 1.5x + Repeats
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 5) {
                Text("Vitesse :").font(.caption2.bold()).foregroundStyle(.secondary)
                ForEach(PassageLoopEngine.speedPresets, id: \.self) { sp in
                    let sel = abs(loopEngine.playbackRate - sp) < 0.03
                    Button { loopEngine.playbackRate = sp } label: {
                        Text(PassageLoopEngine.speedLabel(sp))
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(sel ? .white : darkGold)
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(sel ? darkGold : darkGold.opacity(0.10), in: Capsule())
                    }
                }
            }
        }

        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 5) {
                Text("Répétitions :").font(.caption2.bold()).foregroundStyle(.secondary)
                ForEach(PassageLoopEngine.repeatPresets, id: \.self) { r in
                    let sel = loopEngine.targetRepetitions == r
                    Button { loopEngine.targetRepetitions = r } label: {
                        Text(PassageLoopEngine.repeatLabel(r))
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(sel ? .white : softGreen)
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(sel ? softGreen : softGreen.opacity(0.12), in: Capsule())
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var compareTabBody: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("Comparateur · \(voice.reciter.shortName)")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Text(voice.lastRecitationTake != nil ? "Dernière récitation prête pour A/B" : "Récite d'abord ou écoute le récitateur")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            if let take = voice.lastRecitationTake {
                Button {
                    voice.compareTakeAB(take, reciter: voice.reciter, rate: loopEngine.playbackRate)
                } label: {
                    Label(voice.comparePhase.isActive ? "Stop" : "A/B", systemImage: voice.comparePhase.isActive ? "stop.fill" : "arrow.left.arrow.right")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 5)
                        .background(softGreen, in: Capsule())
                }
            }
            Button { onOpenFullCompare() } label: {
                Text("Ouvrir")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(darkGold)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(darkGold.opacity(0.12), in: Capsule())
            }
        }
    }

    private func loadVerseTranslation() async {
        if let offline = OfflineAudioPackManager.shared.cachedFrenchTranslation(surah: surah, ayah: ayah) {
            frenchText = offline
            return
        }
        loadingMeaning = true
        guard let url = URL(string: "https://api.alquran.cloud/v1/ayah/\(surah):\(ayah)/fr.hamidullah") else {
            loadingMeaning = false
            return
        }
        let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 5.0)
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let payload = json["data"] as? [String: Any],
           let text = payload["text"] as? String, !text.isEmpty {
            OfflineAudioPackManager.shared.saveSingleFrenchTranslation(surah: surah, ayah: ayah, text: text)
            frenchText = text
        }
        loadingMeaning = false
    }
}
