// WordLongPressSheet — Complete Native Word & Verse Long-Press Options Sheet
// Single tap on Mushaf selects the whole verse cleanly; long-press on any word opens this rich options sheet:
// Listen word / Listen verse / Recite from this word / Repeat verse (Rabt 3x) / Ghost test /
// Compare with reciter / Tajwid rules breakdown / Mark "À revoir" (FSRS) / French translation / Copy & Share!
import QvpKit
import SwiftUI
import UIKit

/// Lightweight cache for French Hamidullah verse translations (avoids refetching on repeat long-press).
@MainActor
private final class VerseTranslationCache {
    static let shared = VerseTranslationCache()
    private var cache: [String: String] = [:]

    func fetchFrench(surah: Int, ayah: Int) async -> String? {
        let key = "\(surah):\(ayah)"
        if let hit = cache[key] { return hit }
        if let offline = OfflineAudioPackManager.shared.cachedFrenchTranslation(surah: surah, ayah: ayah) {
            cache[key] = offline
            return offline
        }
        guard let url = URL(string: "https://api.alquran.cloud/v1/ayah/\(surah):\(ayah)/fr.hamidullah") else { return nil }
        let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 5.0)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let payload = json["data"] as? [String: Any],
              let text = payload["text"] as? String, !text.isEmpty else {
            return nil
        }
        cache[key] = text
        OfflineAudioPackManager.shared.saveSingleFrenchTranslation(surah: surah, ayah: ayah, text: text)
        return text
    }
}

struct WordLongPressSheet: View {
    let initialWord: QvpWord
    let pageWords: [QvpWord]
    let pageNo: Int
    let surahName: String
    @ObservedObject var voice: RawTajweedVoiceController
    @ObservedObject var tajwid: TajwidRuleEngine
    @ObservedObject var history: CoachHistoryStore
    @ObservedObject var personal: MushafPersonalStore
    let ambiance: MushafAmbiance

    let onSelectWord: (QvpWord) -> Void
    let onStartWordLoopSelection: (QvpWord) -> Void
    let onReciteFromWord: (QvpWord) -> Void
    let onRepeatVerseRabt: (Int, Int) -> Void
    let onTestVerseMasked: (QvpWord) -> Void
    let onOpenCompare: (QvpWord) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var activeWord: QvpWord
    @State private var frenchTranslation: String? = nil
    @State private var loadingTranslation = false
    @State private var translationUnavailable = false
    @State private var copiedFeedback = false
    @State private var reviewMarkedFeedback = false
    @State private var noteDraft: String = ""
    @State private var noteSavedFeedback = false
    @State private var renderedShareImage: UIImage? = nil

    init(
        word: QvpWord,
        pageWords: [QvpWord],
        pageNo: Int,
        surahName: String,
        voice: RawTajweedVoiceController,
        tajwid: TajwidRuleEngine,
        history: CoachHistoryStore,
        personal: MushafPersonalStore,
        ambiance: MushafAmbiance,
        onSelectWord: @escaping (QvpWord) -> Void,
        onStartWordLoopSelection: @escaping (QvpWord) -> Void,
        onReciteFromWord: @escaping (QvpWord) -> Void,
        onRepeatVerseRabt: @escaping (Int, Int) -> Void,
        onTestVerseMasked: @escaping (QvpWord) -> Void,
        onOpenCompare: @escaping (QvpWord) -> Void
    ) {
        self.initialWord = word
        self.pageWords = pageWords
        self.pageNo = pageNo
        self.surahName = surahName
        self.voice = voice
        self.tajwid = tajwid
        self.history = history
        self.personal = personal
        self.ambiance = ambiance
        self.onSelectWord = onSelectWord
        self.onStartWordLoopSelection = onStartWordLoopSelection
        self.onReciteFromWord = onReciteFromWord
        self.onRepeatVerseRabt = onRepeatVerseRabt
        self.onTestVerseMasked = onTestVerseMasked
        self.onOpenCompare = onOpenCompare
        _activeWord = State(initialValue: word)
        _noteDraft = State(initialValue: personal.noteFor(surah: word.surah, ayah: word.ayah, word: word.word)?.note ?? "")
    }

    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var warmAmber: Color { ambiance.amber }
    private var trackBlue: Color { ambiance.trackBlue }

    private var currentWordPos: Int? {
        pageWords.firstIndex(where: { $0.index == activeWord.index })
    }
    private var previousWord: QvpWord? {
        guard let idx = currentWordPos, idx > 0 else { return nil }
        return pageWords[idx - 1]
    }
    private var nextWord: QvpWord? {
        guard let idx = currentWordPos, idx + 1 < pageWords.count else { return nil }
        return pageWords[idx + 1]
    }

    private var verseArabicText: String {
        let words = pageWords.filter { $0.surah == activeWord.surah && $0.ayah == activeWord.ayah }
        if !words.isEmpty {
            return words.map(\.text).joined(separator: " ")
        }
        return activeWord.text
    }

    private var sharePayloadText: String {
        var out = "\(verseArabicText)\n"
        if let tr = frenchTranslation, !tr.isEmpty {
            out += "\n« \(tr) »\n"
        }
        out += "\n[\(surahName) · \(activeWord.surah):\(activeWord.ayah)]"
        return out
    }

    private var tajwidFamilies: [TajwidFamily] {
        tajwid.familiesForWord(activeWord.index)
    }

    private var isMarkedReview: Bool {
        reviewMarkedFeedback || history.isWordMarkedForReview(surah: activeWord.surah, ayah: activeWord.ayah, word: activeWord.word)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    wordHeroCard

                    quickAudioRow

                    primaryActionsGrid

                    personalNoteSection

                    tajwidRulesSection

                    verseAndTranslationSection

                    utilityActionsRow
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(ambiance.bgColor.ignoresSafeArea())
            .navigationTitle("Options du mot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") {
                        voice.stopVoiceCompare()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .task(id: "\(activeWord.surah):\(activeWord.ayah)") {
                await loadTranslation()
            }
        }
    }

    // MARK: - Word Hero Card with Prev/Next Navigation

    private var wordHeroCard: some View {
        VStack(spacing: 10) {
            HStack {
                Text("\(surahName) · Verset \(activeWord.ayah) · Mot \(activeWord.word)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.secondary)
                Spacer()
                if isMarkedReview {
                    Label("À revoir", systemImage: "bookmark.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(warmAmber)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(warmAmber.opacity(0.14), in: Capsule())
                }
            }

            HStack(spacing: 12) {
                Button {
                    if let next = nextWord { switchWord(to: next) }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(nextWord != nil ? darkGold : .secondary.opacity(0.3))
                        .frame(width: 36, height: 36)
                        .background(darkGold.opacity(0.09), in: Circle())
                }
                .disabled(nextWord == nil)
                .accessibilityLabel("Mot suivant")

                Spacer()

                Text(activeWord.text)
                    .font(.system(size: 38, weight: .bold))
                    .foregroundStyle(darkGold)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.65)
                    .lineLimit(1)

                Spacer()

                Button {
                    if let prev = previousWord { switchWord(to: prev) }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(previousWord != nil ? darkGold : .secondary.opacity(0.3))
                        .frame(width: 36, height: 36)
                        .background(darkGold.opacity(0.09), in: Circle())
                }
                .disabled(previousWord == nil)
                .accessibilityLabel("Mot précédent")
            }
        }
        .padding(14)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))
    }

    // MARK: - Instant Audio Controls (Word + Verse)

    private var quickAudioRow: some View {
        HStack(spacing: 10) {
            Button {
                voice.playWordAudio(surah: activeWord.surah, ayah: activeWord.ayah, wordInAyah: activeWord.word)
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "speaker.wave.1.fill")
                        .font(.system(size: 13.5, weight: .bold))
                    Text("Prononcer le mot")
                        .font(.system(size: 13, weight: .bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.80)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 8)
                .padding(.vertical, 12)
                .background(darkGold, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }

            Button {
                voice.playSingleReciterAyah(surah: activeWord.surah, ayah: activeWord.ayah, reciter: voice.reciter)
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.system(size: 13.5, weight: .bold))
                    Text("Écouter (\(voice.reciter.shortName))")
                        .font(.system(size: 13, weight: .bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.78)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 8)
                .padding(.vertical, 12)
                .background(softGreen, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    // MARK: - Core Hifz & Recitation Actions

    private var primaryActionsGrid: some View {
        VStack(spacing: 8) {
            actionRow(
                icon: "text.cursor",
                tint: trackBlue,
                title: "Boucle mot-à-mot (0,5×–1,5×)",
                subtitle: "Choisis le mot de fin · vitesse et répétitions"
            ) {
                let target = activeWord
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.20) {
                    onStartWordLoopSelection(target)
                }
            }

            actionRow(
                icon: "mic.fill",
                tint: softGreen,
                title: "Réciter à partir de ce mot",
                subtitle: "Lance le coach vocal exactement ici"
            ) {
                let target = activeWord
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.20) {
                    onReciteFromWord(target)
                }
            }

            actionRow(
                icon: "repeat",
                tint: trackBlue,
                title: "Répéter ce verset (Rabt 3×)",
                subtitle: "Écoute → lecture → récitation masquée mains libres"
            ) {
                let s = activeWord.surah, a = activeWord.ayah
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.20) {
                    onRepeatVerseRabt(s, a)
                }
            }

            actionRow(
                icon: "eye.slash.fill",
                tint: warmAmber,
                title: "Tester ce verset (Mushaf Fantôme)",
                subtitle: "Masque la page et vérifie ta mémorisation"
            ) {
                let target = activeWord
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.20) {
                    onTestVerseMasked(target)
                }
            }

            actionRow(
                icon: "arrow.left.arrow.right",
                tint: darkGold,
                title: "Comparer avec le récitateur",
                subtitle: "Ta voix vs \(voice.reciter.shortName) (4 récitateurs)"
            ) {
                let target = activeWord
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) {
                    onOpenCompare(target)
                }
            }

            actionRow(
                icon: isMarkedReview ? "bookmark.fill" : "bookmark.circle",
                tint: warmAmber,
                title: isMarkedReview ? "Marqué « À revoir » (FSRS) ✓" : "Marquer « À revoir » (FSRS)",
                subtitle: "Ajoute ce mot et son verset à ton programme FSRS"
            ) {
                history.markWordForReview(surah: activeWord.surah, ayah: activeWord.ayah, word: activeWord.word)
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                withAnimation { reviewMarkedFeedback = true }
            }
        }
    }

    private func actionRow(
        icon: String,
        tint: Color,
        title: String,
        subtitle: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(tint.opacity(0.14))
                        .frame(width: 38, height: 38)
                    Image(systemName: icon)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(tint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                        .lineLimit(1)
                        .minimumScaleFactor(0.84)
                    Text(subtitle)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary.opacity(0.6))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Personal Hifz Memorization Note Section

    private var personalNoteSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label("Ma note de mémorisation", systemImage: "note.text.badge.plus")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
                if noteSavedFeedback {
                    Text("Enregistré ✓")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(softGreen)
                }
            }

            HStack(spacing: 8) {
                TextField("Ex. attention à la liaison ou au piège ici…", text: $noteDraft, axis: .vertical)
                    .font(.system(size: 13))
                    .lineLimit(1...3)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(ambiance.bgColor.opacity(0.85), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                Button {
                    personal.setNote(
                        surah: activeWord.surah,
                        ayah: activeWord.ayah,
                        word: activeWord.word,
                        wordText: activeWord.text,
                        page: pageNo,
                        text: noteDraft
                    )
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    withAnimation { noteSavedFeedback = true }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
                        withAnimation { noteSavedFeedback = false }
                    }
                } label: {
                    Text(noteDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Effacer" : "Sauver")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(softGreen, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
            }
        }
        .padding(14)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
    }

    // MARK: - Exact Letter-by-Letter Tajwid Rules on This Word

    private var tajwidRulesSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label("Règles de Tajwid sur ce mot", systemImage: "sparkles")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
                Text("\(tajwidFamilies.count)")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(softGreen)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(softGreen.opacity(0.13), in: Capsule())
            }

            if tajwidFamilies.isEmpty {
                Text("Aucune règle de Tajwid particulière balisée sur ce mot.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
            } else {
                ForEach(tajwidFamilies) { fam in
                    HStack(alignment: .top, spacing: 10) {
                        Circle()
                            .fill(fam.color)
                            .frame(width: 11, height: 11)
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
                    .padding(.vertical, 2)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
    }

    // MARK: - Full Verse + French Translation

    private var verseAndTranslationSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Verset \(activeWord.surah):\(activeWord.ayah) & Sens", systemImage: "book.closed.fill")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
            }

            Text(verseArabicText)
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(ambiance.primaryText)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .environment(\.layoutDirection, .rightToLeft)

            Divider()

            if loadingTranslation {
                HStack(spacing: 8) {
                    ProgressView().scaleEffect(0.8)
                    Text("Chargement de la traduction…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else if let tr = frenchTranslation {
                Text(tr)
                    .font(.system(size: 13.5, weight: .regular))
                    .foregroundStyle(ambiance.primaryText.opacity(0.90))
                    .fixedSize(horizontal: false, vertical: true)
                Text("Traduction française · Muhammad Hamidullah")
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
            } else if translationUnavailable {
                Text("Traduction indisponible hors ligne.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
    }

    // MARK: - Copy & Share Row (Text + Calligraphic HD Image Card!)

    private var utilityActionsRow: some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                Button {
                    UIPasteboard.general.string = sharePayloadText
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    withAnimation { copiedFeedback = true }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
                        withAnimation { copiedFeedback = false }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: copiedFeedback ? "checkmark.circle.fill" : "doc.on.doc")
                            .font(.system(size: 13.5, weight: .bold))
                        Text(copiedFeedback ? "Copié ✓" : "Copier")
                            .font(.system(size: 13.5, weight: .bold))
                    }
                    .foregroundStyle(copiedFeedback ? softGreen : darkGold)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))
                }

                ShareLink(item: sharePayloadText) {
                    HStack(spacing: 6) {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 13.5, weight: .bold))
                        Text("Texte")
                            .font(.system(size: 13.5, weight: .bold))
                    }
                    .foregroundStyle(darkGold)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(darkGold.opacity(0.18), lineWidth: 1))
                }
            }

            if let cardImage = renderedShareImage {
                let swiftUIImage = Image(uiImage: cardImage)
                ShareLink(
                    item: swiftUIImage,
                    preview: SharePreview("\(surahName) · Verset \(activeWord.ayah)", image: swiftUIImage)
                ) {
                    HStack(spacing: 8) {
                        Image(systemName: "photo.artframe")
                            .font(.system(size: 14, weight: .bold))
                        Text("Partager en image calligraphiée")
                            .font(.system(size: 13.5, weight: .bold))
                    }
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(darkGold, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
        }
    }

    // MARK: - Helpers

    private func switchWord(to w: QvpWord) {
        activeWord = w
        reviewMarkedFeedback = false
        copiedFeedback = false
        noteSavedFeedback = false
        noteDraft = personal.noteFor(surah: w.surah, ayah: w.ayah, word: w.word)?.note ?? ""
        onSelectWord(w)
    }

    private func loadTranslation() async {
        loadingTranslation = true
        translationUnavailable = false
        let res = await VerseTranslationCache.shared.fetchFrench(surah: activeWord.surah, ayah: activeWord.ayah)
        loadingTranslation = false
        if let res {
            frenchTranslation = res
        } else {
            frenchTranslation = nil
            translationUnavailable = true
        }
        renderedShareImage = VerseCardImageRenderer.renderImage(
            arabicText: verseArabicText,
            frenchTranslation: frenchTranslation,
            surahName: surahName,
            surah: activeWord.surah,
            ayah: activeWord.ayah,
            ambiance: ambiance
        )
    }
}
