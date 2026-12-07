// 6 Native Hifz Game-Changers over QvpKit + 604 Offline Pages + TajweedFormer:
// 1. Mushaf Fantôme (4-level progressive Ghost Mask + word-by-word reveal + Talqin whisper)
// 2. Boucle de Chaînage Rabt / Tikrar 100% mains libres
// 3. Mode Examen du Sheikh (Ikhtibar — sondage aléatoire yeux fermés / AirPods)
// 4. Détecteur de Mutashabihat (versets jumeaux avec diff exact + quiz)
// 5. Vue Rayons X (Heatmap Mémoire directe sur QvpPage)
// 6. Entraînement Ancrage de Page (Fin de page P -> Début page P+1)
import Foundation
import QvpKit
import SwiftUI

// MARK: - Offline 604-Page Corpus Loader (Zero Network!)

struct OfflineWordEntry: Identifiable, Equatable {
    let surah: Int
    let ayah: Int
    let word: Int
    let uthmani: String
    let search: String
    let globalOrder: Int
    var id: String { "\(surah):\(ayah):\(word)" }
}

struct OfflineVerseText: Identifiable, Equatable {
    let surah: Int
    let ayah: Int
    let page: Int
    let words: [OfflineWordEntry]
    var id: String { "\(surah):\(ayah)" }
    var fullText: String { words.map(\.uthmani).joined(separator: " ") }
}

@MainActor
final class OfflineQuranCorpus {
    static let shared = OfflineQuranCorpus()

    private struct RawWord: Decodable {
        let rasm_uthmani: String?
        let qpc: String?
        let search: String?
        let w: Int?
    }

    private var pageCache: [Int: [OfflineWordEntry]] = [:]

    func words(onPage page: Int) -> [OfflineWordEntry] {
        if let cached = pageCache[page] { return cached }
        let name = String(format: "%03d.words", page)
        guard let url = Bundle.main.url(forResource: name, withExtension: "json", subdirectory: "pages"),
              let data = try? Data(contentsOf: url),
              let dict = try? JSONDecoder().decode([String: RawWord].self, from: data) else {
            return []
        }

        var entries: [OfflineWordEntry] = []
        entries.reserveCapacity(dict.count)
        for (key, val) in dict {
            let parts = key.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 3 else { continue }
            let text = val.rasm_uthmani ?? val.qpc ?? ""
            guard !text.isEmpty else { continue }
            entries.append(OfflineWordEntry(
                surah: parts[0],
                ayah: parts[1],
                word: parts[2],
                uthmani: text,
                search: val.search ?? text,
                globalOrder: val.w ?? (parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2])
            ))
        }
        entries.sort { $0.globalOrder < $1.globalOrder }
        if pageCache.count > 48, let firstKey = pageCache.keys.first {
            pageCache.removeValue(forKey: firstKey)
        }
        pageCache[page] = entries
        return entries
    }

    func verses(onPage page: Int) -> [OfflineVerseText] {
        let ws = words(onPage: page)
        var out: [OfflineVerseText] = []
        for w in ws {
            if let last = out.last, last.surah == w.surah && last.ayah == w.ayah {
                var updated = last.words
                updated.append(w)
                out[out.count - 1] = OfflineVerseText(surah: last.surah, ayah: last.ayah, page: page, words: updated)
            } else {
                out.append(OfflineVerseText(surah: w.surah, ayah: w.ayah, page: page, words: [w]))
            }
        }
        return out
    }

    func verse(surah: Int, ayah: Int, atlas: QvpAtlas?) -> OfflineVerseText? {
        guard let pg = atlas?.pageOf(surah, ayah) else { return nil }
        var collected = words(onPage: pg).filter { $0.surah == surah && $0.ayah == ayah }
        // Handle verses that span across two pages
        if pg + 1 <= 604 {
            let nextPart = words(onPage: pg + 1).filter { $0.surah == surah && $0.ayah == ayah }
            if !nextPart.isEmpty { collected.append(contentsOf: nextPart) }
        }
        collected.sort { $0.word < $1.word }
        guard !collected.isEmpty else { return nil }
        return OfflineVerseText(surah: surah, ayah: ayah, page: pg, words: collected)
    }
}

// MARK: - #1 Mushaf Fantôme (4-Level Progressive Ghost Mask + Reveal)

enum GhostMaskLevel: Int, CaseIterable, Identifiable {
    case off = 0
    case verseHeads = 1
    case lineHeads = 2
    case blank = 3

    var id: Int { rawValue }

    var title: String {
        switch self {
        case .off: return "Visible"
        case .verseHeads: return "Débuts de versets"
        case .lineHeads: return "1er mot / ligne"
        case .blank: return "Page vierge"
        }
    }

    var shortBadge: String {
        switch self {
        case .off: return "Visible"
        case .verseHeads: return "Niv. 2"
        case .lineHeads: return "Niv. 3"
        case .blank: return "Niv. 4"
        }
    }

    var icon: String {
        switch self {
        case .off: return "eye"
        case .verseHeads: return "text.badge.checkmark"
        case .lineHeads: return "list.dash"
        case .blank: return "eye.slash.fill"
        }
    }

    var description: String {
        switch self {
        case .off: return "Texte complet visible."
        case .verseHeads: return "Seul le 1er mot de chaque verset reste visible — idéal pour verrouiller les transitions."
        case .lineHeads: return "Seul le 1er mot de chaque ligne reste visible — ancrage photographique de la page."
        case .blank: return "Page vierge (seuls les numéros de versets restent) — chaque mot apparaît à ta voix."
        }
    }
}

enum GhostMaskRenderer {
    /// Applies the chosen Ghost Mask level & visual style (Brume / Cartouche / Invisible pur) natively onto QvpPage
    /// while keeping already-recited words visible with a smooth 280ms fade transition.
    static func apply(
        level: GhostMaskLevel,
        visualStyle: GhostMaskVisualStyle = .blur,
        blockColor: UInt32 = 0xe6dec9ff,
        on page: QvpPage?,
        view: QvpPageView,
        startWordIndex: Int? = nil,
        revealedIndices: Set<Int> = [],
        restrictedAyahs: Set<String>? = nil
    ) {
        guard let p = page else { return }
        p.unmask()
        guard level != .off else {
            view.setNeedsDisplay()
            return
        }

        p.maskOptions(blockColor: blockColor, padX: 0.7, padY: 0.7, radius: 3.2)
        p.maskTransition(280)

        var seenAyahs = Set<String>()
        var seenLines = Set<Int>()
        var toMask: [Int] = []

        for w in p.words {
            if isAyahGlyph(w.text) { continue }
            let ayahKey = "\(w.surah):\(w.ayah)"
            if let restricted = restrictedAyahs, !restricted.contains(ayahKey) {
                continue
            }
            if let start = startWordIndex, w.index < start {
                continue
            }
            if revealedIndices.contains(w.index) {
                continue
            }

            let keepVisible: Bool
            switch level {
            case .off:
                keepVisible = true
            case .verseHeads:
                keepVisible = seenAyahs.insert(ayahKey).inserted
            case .lineHeads:
                keepVisible = seenLines.insert(w.line).inserted
            case .blank:
                keepVisible = false
            }

            if !keepVisible {
                toMask.append(w.index)
            }
        }

        if !toMask.isEmpty {
            p.mask(Target.words(toMask), visualStyle.qvpMode)
        }
        view.setNeedsDisplay()
    }

    private static func isAyahGlyph(_ text: String) -> Bool {
        let stripped = text.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }
        guard !stripped.isEmpty else { return true }
        return stripped.allSatisfy { s in
            (s.value >= 0x0660 && s.value <= 0x0669)
                || (s.value >= 0x06F0 && s.value <= 0x06F9)
                || s.value == 0x06DD
        }
    }
}

// MARK: - #2 Boucle de Chaînage Rabt / Tikrar 100% Mains Libres

enum RabtStage: Equatable {
    case listen(verseOffset: Int)
    case visibleRepeat(verseOffset: Int, pass: Int, total: Int)
    case maskedRecall(verseOffset: Int)
    case weldChain(throughOffset: Int)
    case completed

    var title: String {
        switch self {
        case .listen: return "Écoute attentive"
        case .visibleRepeat(_, let pass, let total): return "Répète avec texte (\(pass)/\(total))"
        case .maskedRecall: return "Récite masqué (1/1)"
        case .weldChain: return "Soudure (Rabt) enchaînée"
        case .completed: return "Boucle Rabt terminée !"
        }
    }

    var needsMask: Bool {
        switch self {
        case .maskedRecall, .weldChain: return true
        default: return false
        }
    }
}

@MainActor
final class RabtSessionController: ObservableObject {
    @Published var isActive: Bool = false
    @Published var surah: Int = 97
    @Published var ayahs: [Int] = []
    @Published var stage: RabtStage = .completed
    @Published var repeatsPerVerse: Int = 3
    @Published var statusNote: String = ""

    var currentVerseRange: (startAyah: Int, endAyah: Int)? {
        guard !ayahs.isEmpty else { return nil }
        switch stage {
        case .listen(let i), .visibleRepeat(let i, _, _), .maskedRecall(let i):
            guard i < ayahs.count else { return nil }
            return (ayahs[i], ayahs[i])
        case .weldChain(let i):
            guard i < ayahs.count else { return nil }
            return (ayahs[0], ayahs[i])
        case .completed:
            return nil
        }
    }

    var progressFraction: Double {
        guard !ayahs.isEmpty else { return 0 }
        let totalSteps = ayahs.count * (2 + repeatsPerVerse) + max(0, ayahs.count - 1)
        let currentStep: Int
        switch stage {
        case .listen(let i):
            currentStep = i * (2 + repeatsPerVerse) + max(0, i - 1)
        case .visibleRepeat(let i, let pass, _):
            currentStep = i * (2 + repeatsPerVerse) + max(0, i - 1) + pass
        case .maskedRecall(let i):
            currentStep = i * (2 + repeatsPerVerse) + max(0, i - 1) + repeatsPerVerse + 1
        case .weldChain(let i):
            currentStep = (i + 1) * (2 + repeatsPerVerse) + max(0, i - 1)
        case .completed:
            currentStep = totalSteps
        }
        return min(1.0, Double(currentStep) / Double(max(1, totalSteps)))
    }

    func start(surah: Int, ayahs: [Int], repeats: Int = 3) {
        guard !ayahs.isEmpty else { return }
        self.surah = surah
        self.ayahs = ayahs
        self.repeatsPerVerse = max(1, min(5, repeats))
        self.isActive = true
        self.stage = .listen(verseOffset: 0)
        self.statusNote = "Verset \(ayahs[0]) · écoute le modèle"
    }

    func stop() {
        isActive = false
        stage = .completed
        statusNote = ""
    }

    /// Advances hands-free to the exact next Rabt stage after a clean completion!
    func advance() -> RabtStage {
        guard isActive, !ayahs.isEmpty else { return .completed }
        switch stage {
        case .listen(let i):
            stage = .visibleRepeat(verseOffset: i, pass: 1, total: repeatsPerVerse)
            statusNote = "Verset \(ayahs[i]) · récite avec le texte (1/\(repeatsPerVerse))"
        case .visibleRepeat(let i, let pass, let total):
            if pass < total {
                stage = .visibleRepeat(verseOffset: i, pass: pass + 1, total: total)
                statusNote = "Verset \(ayahs[i]) · encore (\(pass + 1)/\(total))"
            } else {
                stage = .maskedRecall(verseOffset: i)
                statusNote = "Verset \(ayahs[i]) · de mémoire, texte masqué !"
            }
        case .maskedRecall(let i):
            if i == 0 {
                if ayahs.count > 1 {
                    stage = .listen(verseOffset: 1)
                    statusNote = "Verset \(ayahs[1]) · écoute le modèle"
                } else {
                    stage = .completed
                    isActive = false
                    statusNote = "Bravo ! Passage ancré."
                }
            } else {
                stage = .weldChain(throughOffset: i)
                statusNote = "Soudure : enchaîne versets \(ayahs[0]) à \(ayahs[i]) masqués !"
            }
        case .weldChain(let i):
            if i + 1 < ayahs.count {
                stage = .listen(verseOffset: i + 1)
                statusNote = "Verset \(ayahs[i + 1]) · écoute le modèle"
            } else {
                stage = .completed
                isActive = false
                statusNote = "Mâ shâ'Allâh ! Chaînage complet validé."
            }
        case .completed:
            isActive = false
        }
        return stage
    }
}

// MARK: - #3 Mode Examen du Sheikh (Ikhtibar — Sondage Aléatoire)

enum IkhtibarScope: String, CaseIterable, Identifiable {
    case currentPage = "Page actuelle"
    case juzAmma = "Juz Amma"
    case studied = "Mes sourates"
    case fullQuran = "Tout le Coran"
    var id: String { rawValue }
}

struct IkhtibarChallenge: Identifiable, Equatable {
    let id = UUID()
    let page: Int
    let surah: Int
    let startAyah: Int
    let targetEndAyah: Int
    let cueWords: [OfflineWordEntry]
    let continuationVerses: [OfflineVerseText]
}

enum IkhtibarGenerator {
    @MainActor
    static func randomChallenge(
        scope: IkhtibarScope,
        currentPage: Int,
        atlas: QvpAtlas?,
        history: CoachHistoryStore
    ) -> IkhtibarChallenge? {
        let pagePool: [Int]
        switch scope {
        case .currentPage:
            pagePool = [currentPage]
        case .juzAmma:
            pagePool = Array(582...604)
        case .studied:
            let surahs = history.computeSurahProgress().map(\.surah)
            let pages = surahs.compactMap { atlas?.pageOfSurah($0) }
            pagePool = pages.isEmpty ? [currentPage] : pages
        case .fullQuran:
            pagePool = Array(1...604)
        }

        for _ in 0..<12 {
            guard let pg = pagePool.randomElement() else { continue }
            let vs = OfflineQuranCorpus.shared.verses(onPage: pg)
            guard !vs.isEmpty else { continue }
            let startIdx = Int.random(in: 0..<vs.count)
            let first = vs[startIdx]
            let sameSurah = vs[startIdx...].prefix(while: { $0.surah == first.surah }).prefix(4)
            guard !sameSurah.isEmpty else { continue }
            let cueCount = min(max(2, first.words.count / 2), 3)
            let cue = Array(first.words.prefix(cueCount))
            guard !cue.isEmpty else { continue }
            return IkhtibarChallenge(
                page: pg,
                surah: first.surah,
                startAyah: first.ayah,
                targetEndAyah: sameSurah.last?.ayah ?? first.ayah,
                cueWords: cue,
                continuationVerses: Array(sameSurah)
            )
        }
        return nil
    }
}

// MARK: - #4 Détecteur de Mutashabihat (Versets Jumeaux & Pièges)

struct MutashabihatPair: Identifiable, Equatable {
    let id: String
    let refA: (surah: Int, ayah: Int)
    let refB: (surah: Int, ayah: Int)
    let title: String
    let tip: String

    static func == (lhs: MutashabihatPair, rhs: MutashabihatPair) -> Bool {
        lhs.id == rhs.id
    }
}

struct MutashabihatStat: Codable, Equatable {
    var right: Int = 0
    var wrong: Int = 0
    var nextReviewAt: TimeInterval = 0
}

@MainActor
final class MutashabihatEngine: ObservableObject {
    static let shared = MutashabihatEngine()

    @Published private(set) var stats: [String: MutashabihatStat] = [:]

    private let defaultsKey = "quranCoach.mutashabihatStats.v1"

    /// Curated high-frequency Mutashabihat across the Quran & Juz Amma (100% offline!)
    let catalog: [MutashabihatPair] = [
        MutashabihatPair(id: "2:58-7:161", refA: (2, 58), refB: (7, 161), title: "L'entrée dans la cité", tip: "Al-Baqara commence par « وَإِذْ قُلْنَا ادْخُلُوا… رَغَدًا », Al-A'raf par « وَإِذْ قِيلَ لَهُمُ اسْكُنُوا… »."),
        MutashabihatPair(id: "2:136-3:84", refA: (2, 136), refB: (3, 84), title: "La profession de foi", tip: "Al-Baqara dit « قُولُوا آمَنَّا… وَمَا أُوتِيَ النَّبِيُّونَ », Al-Imran dit « قُلْ آمَنَّا… وَمَا أُوتِيَ مُوسَىٰ »."),
        MutashabihatPair(id: "23:1-87:14", refA: (23, 1), refB: (87, 14), title: "Deux ouvertures « A réussi… »", tip: "Al-Mu'minun : « قَدْ أَفْلَحَ الْمُؤْمِنُونَ » · Al-A'la : « قَدْ أَفْلَحَ مَن تَزَكَّىٰ »."),
        MutashabihatPair(id: "2:35-7:19", refA: (2, 35), refB: (7, 19), title: "Adam au Paradis", tip: "Al-Baqara ajoute « رَغَدًا » après « وَكُلَا مِنْهَا » ; Al-A'raf dit « فَكُلَا مِنْ حَيْثُ شِئْتُمَا »."),
        MutashabihatPair(id: "2:48-2:123", refA: (2, 48), refB: (2, 123), title: "Le Jour où nulle âme…", tip: "2:48 : « شَفَاعَةٌ وَلَا يُؤْخَذُ مِنْهَا عَدْلٌ » · 2:123 inverse : « عَدْلٌ وَلَا تَنفَعُهَا شَفَاعَةٌ »."),
        MutashabihatPair(id: "2:126-14:35", refA: (2, 126), refB: (14, 35), title: "L'invocation d'Ibrahim", tip: "Al-Baqara : « بَلَدًا آمِنًا » (indéfini) · Ibrahim : « هَٰذَا الْبَلَدَ آمِنًا » (défini)."),
        MutashabihatPair(id: "2:173-16:115", refA: (2, 173), refB: (16, 115), title: "Ce qui est interdit", tip: "2:173 conclut par « إِنَّ اللَّهَ غَفُورٌ رَّحِيمٌ » · 16:115 par « فَإِنَّ اللَّهَ غَفُورٌ رَّحِيمٌ »."),
        MutashabihatPair(id: "3:185-21:35", refA: (3, 185), refB: (21, 35), title: "Toute âme goûtera la mort", tip: "3:185 : « وَإِنَّمَا تُوَفَّوْنَ أُجُورَكُمْ » · 21:35 : « وَنَبْلُوكُم بِالشَّرِّ وَالْخَيْرِ فِتْنَةً »."),
        MutashabihatPair(id: "6:151-17:31", refA: (6, 151), refB: (17, 31), title: "Ne tuez pas vos enfants", tip: "6:151 : « مِّنْ إِمْلَاقٍ نَّحْنُ نَرْزُقُكُمْ وَإِيَّاهُمْ » · 17:31 : « خَشْيَةَ إِمْلَاقٍ نَّحْنُ نَرْزُقُهُمْ وَإِيَّاكُمْ »."),
        MutashabihatPair(id: "36:48-67:25", refA: (36, 48), refB: (67, 25), title: "« Quand cette promesse ? »", tip: "Identiques au mot près : Yasin poursuit avec « مَا يَنظُرُونَ إِلَّا صَيْحَةً », Al-Mulk avec « قُلْ إِنَّمَا الْعِلْمُ عِندَ اللَّهِ »."),
        MutashabihatPair(id: "78:39-79:45", refA: (78, 39), refB: (79, 45), title: "Clôtures An-Naba / An-Nazi'at", tip: "An-Naba finit par l'avertissement du châtiment proche, An-Nazi'at par le rappel de l'Heure."),
        MutashabihatPair(id: "81:27-82:19", refA: (81, 27), refB: (68, 52), title: "« Ce n'est qu'un rappel »", tip: "At-Takwir : « إِنْ هُوَ إِلَّا ذِكْرٌ لِّلْعَالَمِينَ » · Al-Qalam : « وَمَا هُوَ إِلَّا ذِكْرٌ لِّلْعَالَمِينَ »."),
        MutashabihatPair(id: "83:22-82:13", refA: (82, 13), refB: (83, 22), title: "« Les pieux seront dans un délice »", tip: "Al-Infitar (82:13) enchaîne sur « وَإِنَّ الْفُجَّارَ لَفِي جَحِيمٍ », Al-Mutaffifin (83:22) sur « عَلَى الْأَرَائِكِ يَنظُرُونَ »."),
        MutashabihatPair(id: "88:21-87:9", refA: (87, 9), refB: (88, 21), title: "« Rappelle donc ! »", tip: "Al-A'la : « فَذَكِّرْ إِن نَّفَعَتِ الذِّكْرَىٰ » · Al-Ghashiya : « فَذَكِّرْ إِنَّمَا أَنتَ مُذَكِّرٌ »."),
        MutashabihatPair(id: "95:6-84:25", refA: (84, 25), refB: (95, 6), title: "« Une récompense jamais interrompue »", tip: "84:25 : « لَهُمْ أَجْرٌ غَيْرُ مَمْنُونٍ » · 95:6 : « فَلَهُمْ أَجْرٌ غَيْرُ مَمْنُونٍ » (avec « فَ »)."),
        MutashabihatPair(id: "109:3-109:5", refA: (109, 3), refB: (109, 5), title: "Al-Kafirun : répétition exacte", tip: "Verset 3 suit « لَا أَعْبُدُ » (présent), verset 5 suit « وَلَا أَنَا عَابِدٌ » (participe) puis conclut « لَكُمْ دِينُكُمْ »."),
        MutashabihatPair(id: "113:1-114:1", refA: (113, 1), refB: (114, 1), title: "Al-Falaq vs An-Nas", tip: "Al-Falaq invoque 1 attribut (« بِرَبِّ الْفَلَقِ ») contre 4 maux ; An-Nas invoque 3 attributs contre 1 mal (le waswas)."),
        MutashabihatPair(id: "97:1-44:3", refA: (97, 1), refB: (44, 3), title: "La Nuit de la Révélation", tip: "Al-Qadr : « فِي لَيْلَةِ الْقَدْرِ » · Ad-Dukhan : « فِي لَيْلَةٍ مُّبَارَكَةٍ »."),
        MutashabihatPair(id: "2:5-31:5", refA: (2, 5), refB: (31, 5), title: "« Ceux-là sont sur une guidée »", tip: "Al-Baqara 2:5 et Luqman 31:5 sont identiques : vérifie bien le verset suivant (2:6 « إِنَّ الَّذِينَ كَفَرُوا » vs 31:6 « وَمِنَ النَّاسِ »).")
    ]

    private init() {
        if let data = UserDefaults.standard.data(forKey: defaultsKey),
           let decoded = try? JSONDecoder().decode([String: MutashabihatStat].self, from: data) {
            stats = decoded
        }
    }

    func pairsTouching(ayahKeys: [(Int, Int)]) -> [MutashabihatPair] {
        let set = Set(ayahKeys.map { "\($0.0):\($0.1)" })
        return catalog.filter {
            set.contains("\($0.refA.surah):\($0.refA.ayah)") || set.contains("\($0.refB.surah):\($0.refB.ayah)")
        }
    }

    func recordQuizAnswer(pairId: String, correct: Bool) {
        var st = stats[pairId] ?? MutashabihatStat()
        if correct { st.right += 1 } else { st.wrong += 1 }
        st.nextReviewAt = Date().timeIntervalSince1970 + (correct ? 3.0 : 1.0) * 86_400.0
        stats[pairId] = st
        if let data = try? JSONEncoder().encode(stats) {
            UserDefaults.standard.set(data, forKey: defaultsKey)
        }
    }

    /// Computes indices of words in `wordsA` that differ from `wordsB` (using normalized `search` tokens).
    static func differingIndices(_ wordsA: [OfflineWordEntry], against wordsB: [OfflineWordEntry]) -> Set<Int> {
        let setB = Set(wordsB.map(\.search))
        var diff = Set<Int>()
        for (idx, w) in wordsA.enumerated() {
            let samePos = idx < wordsB.count && wordsB[idx].search == w.search
            if !samePos && !setB.contains(w.search) {
                diff.insert(idx)
            } else if !samePos {
                diff.insert(idx)
            }
        }
        return diff
    }
}

// MARK: - #5 Vue Rayons X (Memory Heatmap directly on QvpPage)

enum XRayHeatmapRenderer {
    /// Paints a subtle translucent memory heatmap onto QvpPage (emerald = solid, amber = hesitant, coral = fragile)
    /// without altering the letter-by-letter Tajwid ink! Returns highlight handles so they can be cleanly removed.
    @MainActor
    static func apply(on page: QvpPage?, view: QvpPageView, store: CoachHistoryStore) -> [Int] {
        guard let p = page else { return [] }
        var solidWords: [Int] = []
        var amberWords: [Int] = []
        var coralWords: [Int] = []

        for w in p.words {
            guard let heat = store.heatForWord(surah: w.surah, ayah: w.ayah, wordInAyah: w.word) else { continue }
            if heat.fragility >= 0.50 {
                coralWords.append(w.index)
            } else if heat.fragility >= 0.20 {
                amberWords.append(w.index)
            } else if heat.isSolid {
                solidWords.append(w.index)
            }
        }

        var handles: [Int] = []
        if !solidWords.isEmpty {
            let st = QvpHighlightStyle(mode: .band, ink: 0x168a3eff, band: QvpColor.withAlpha(0x18a34aff, 0.14), height: .ink, padY: 2.5, radius: 3, transitionMs: 140, layer: QvpLayer.HIGHLIGHT - 2)
            handles.append(p.highlight(Target.words(solidWords), st))
        }
        if !amberWords.isEmpty {
            let st = QvpHighlightStyle(mode: .band, ink: 0xd98a14ff, band: QvpColor.withAlpha(0xe69b1cff, 0.24), height: .ink, padY: 2.5, radius: 3, transitionMs: 140, layer: QvpLayer.HIGHLIGHT - 1)
            handles.append(p.highlight(Target.words(amberWords), st))
        }
        if !coralWords.isEmpty {
            let st = QvpHighlightStyle(mode: .band, ink: 0xd63636ff, band: QvpColor.withAlpha(0xd63636ff, 0.30), height: .ink, padY: 2.5, radius: 3, transitionMs: 140, layer: QvpLayer.HIGHLIGHT)
            handles.append(p.highlight(Target.words(coralWords), st))
        }
        view.setNeedsDisplay()
        return handles
    }
}

// MARK: - #6 Entraînement Ancrage de Page (Fin de page P -> Début page P+1)

struct PageAnchorCard: Identifiable, Equatable {
    let page: Int
    let nextPage: Int
    let lastVerse: OfflineVerseText
    let nextPageStartWords: [OfflineWordEntry]
    let nextPageVerseRef: (surah: Int, ayah: Int)
    var id: Int { page }

    static func == (lhs: PageAnchorCard, rhs: PageAnchorCard) -> Bool {
        lhs.page == rhs.page
    }
}

enum PageAnchorDeckBuilder {
    @MainActor
    static func buildDeck(around currentPage: Int, juzAmmaOnly: Bool = false) -> [PageAnchorCard] {
        let range: ClosedRange<Int>
        if juzAmmaOnly {
            range = 582...603
        } else {
            let lo = max(1, currentPage - 4)
            let hi = min(603, currentPage + 6)
            range = lo...hi
        }

        var cards: [PageAnchorCard] = []
        for p in range {
            let vCur = OfflineQuranCorpus.shared.verses(onPage: p)
            let wNext = OfflineQuranCorpus.shared.words(onPage: p + 1)
            guard let lastV = vCur.last, !wNext.isEmpty else { continue }
            let preview = Array(wNext.prefix(4))
            cards.append(PageAnchorCard(
                page: p,
                nextPage: p + 1,
                lastVerse: lastV,
                nextPageStartWords: preview,
                nextPageVerseRef: (preview[0].surah, preview[0].ayah)
            ))
        }
        return cards
    }
}
