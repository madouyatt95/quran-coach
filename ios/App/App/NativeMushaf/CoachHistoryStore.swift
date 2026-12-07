// Native Swift port of Quran Coach Tracking Dashboard store (coachHistoryStore.ts)
// + FSRS Spaced Repetition Engine driven by real hesitations, hints & errors
// + Per-Word X-Ray Memory Heatmap across all 604 pages
import Foundation
import SwiftUI

enum CoachHistoryMode: String, Codable, CaseIterable, Identifiable {
    case teacher
    case exam
    case hifdh
    case rabt
    case ikhtibar
    case pageAnchor

    var id: String { rawValue }

    var label: String {
        switch self {
        case .teacher: return "Maître"
        case .exam: return "Examen"
        case .hifdh: return "Fantôme"
        case .rabt: return "Rabt"
        case .ikhtibar: return "Ikhtibar"
        case .pageAnchor: return "Ancrage"
        }
    }

    var isMemoryMode: Bool {
        self == .hifdh || self == .rabt || self == .ikhtibar || self == .pageAnchor
    }
}

enum StoredMistakeStatus: String, Codable {
    case open
    case corrected
    case skipped
    case dismissed
}

enum StoredFindingCategory: String, Codable, CaseIterable {
    case letter
    case haraka
    case word
    case madd
    case shadda
    case qalqalah

    var frenchRuleName: String {
        switch self {
        case .letter: return "Lettres (Makharij)"
        case .haraka: return "Voyelles (Harakat)"
        case .word: return "Fluidité (0 oubli)"
        case .madd: return "Prolongations (Madd)"
        case .shadda: return "Shadda (Gémination)"
        case .qalqalah: return "Qalqala"
        }
    }
}

struct StoredCoachMistake: Identifiable, Codable, Equatable {
    let id: String
    let surah: Int
    let ayah: Int
    let word: Int            // 1-based printed word in ayah
    let wordCount: Int?
    let wordText: String
    let category: StoredFindingCategory
    let check: String
    let expectedGlyph: String
    let heardGlyph: String
    let headerTitle: String
    let detailText: String
    let counts: [Int]?
    let heardCount: Int?
    var status: StoredMistakeStatus
    let timestamp: TimeInterval
}

struct RecordedCoachSession: Identifiable, Codable, Equatable {
    let id: String
    let mode: CoachHistoryMode
    let startedAt: TimeInterval
    let endedAt: TimeInterval
    let durationSec: Int
    let startSurah: Int
    let startAyah: Int
    let endSurah: Int
    let endAyah: Int
    let surahsCovered: [Int]
    let versesCovered: [String]
    var totalRead: Int
    var correctCount: Int
    var correctedCount: Int
    var skippedCount: Int
    var accuracyPercent: Int
    var hesitationsCount: Int
    var hintsCount: Int
    var mistakes: [StoredCoachMistake]
}

// MARK: - FSRS Spaced Repetition Card (driven by hesitations, hints & mistakes)

enum FSRSBlock: String, Codable {
    case sabaq      // Nouveau (< 24h ou 0 rappel solide)
    case sabqi      // Récent (7 derniers jours)
    case murajaah   // Ancien acquis à maintenir
}

struct FSRSVerseCard: Identifiable, Codable, Equatable {
    var id: String { "\(surah):\(ayah)" }
    let surah: Int
    let ayah: Int
    var stability: Double       // days
    var difficulty: Double      // 1.0 ... 10.0
    var reps: Int
    var lapses: Int
    var hesitationsTotal: Int
    var hintsTotal: Int
    var addedAt: TimeInterval
    var lastReviewAt: TimeInterval
    var nextReviewAt: TimeInterval
    var lastRating: Int         // 1 = Oublié, 2 = Hésitant, 3 = Solide, 4 = Parfait

    func isDue(now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        nextReviewAt <= now
    }

    func block(now: TimeInterval = Date().timeIntervalSince1970) -> FSRSBlock {
        let ageDays = (now - addedAt) / 86_400.0
        if reps == 0 || ageDays < 1.0 { return .sabaq }
        if ageDays <= 7.0 && stability < 8.0 { return .sabqi }
        return .murajaah
    }

    /// Estimated retrievability R(t) = (1 + t / (9 * S))^(-1) from FSRS power forgetting curve
    func retrievability(now: TimeInterval = Date().timeIntervalSince1970) -> Double {
        let elapsedDays = max(0, (now - lastReviewAt) / 86_400.0)
        let s = max(0.4, stability)
        return pow(1.0 + elapsedDays / (9.0 * s), -1.0)
    }
}

struct WordMemoryHeat: Codable, Equatable {
    var mistakes: Int = 0
    var hesitations: Int = 0
    var hints: Int = 0
    var cleanPasses: Int = 0
    var lastAt: TimeInterval = 0

    /// 0.0 = solid / green, 0.25..0.55 = hesitant / amber, >0.55 = fragile / coral
    var fragility: Double {
        let raw = Double(mistakes) * 0.42 + Double(hesitations) * 0.24 + Double(hints) * 0.30 - Double(cleanPasses) * 0.09
        return max(0.0, min(1.0, raw))
    }

    var isSolid: Bool {
        cleanPasses >= 2 && fragility < 0.12
    }
}

// MARK: - Computed Dashboard Models (1-to-1 with RecitationDashboardSheet.tsx)

struct ConfusionPair: Identifiable, Equatable {
    let key: String
    let isVowel: Bool
    let expected: String
    let heard: String
    let count: Int
    var id: String { key }
}

struct MaddBalance: Equatable {
    var shortCount: Int = 0
    var longCount: Int = 0
    var otherMaddCount: Int = 0
    var totalIssues: Int = 0
    /// 0 = trop court, 50 = équilibré, 100 = trop long
    var tendencyScore: Int = 50
}

struct OmissionMap: Equatable {
    var total: Int = 0
    var fromMemory: Int = 0
    var whileReading: Int = 0
    var atStart: Int = 0
    var inMiddle: Int = 0
    var atEnd: Int = 0
}

struct RecitationStrength: Identifiable, Equatable {
    let category: StoredFindingCategory
    let wordsChecked: Int
    var id: String { category.rawValue }
}

struct RecitationProfile: Equatable {
    let totalSessions: Int
    let totalWords: Int
    let totalDurationSec: Int
    let avgAccuracy: Int
    let recentTrend: Int
    let letterConfusions: [ConfusionPair]
    let vowelConfusions: [ConfusionPair]
    let categoryCounts: [StoredFindingCategory: Int]
    let strengths: [RecitationStrength]
    let maddBalance: MaddBalance
    let omissionMap: OmissionMap
    let totalHesitations: Int
    let totalHints: Int
}

struct RecurringWordEntry: Identifiable, Equatable {
    let key: String
    let surah: Int
    let ayah: Int
    let word: Int
    let wordText: String
    let count: Int
    let lastAt: TimeInterval
    let lastLabel: String
    var id: String { key }
}

enum SurahMasteryStatus: String, Equatable {
    case review
    case learning
    case solid

    var label: String {
        switch self {
        case .review: return "À revoir"
        case .learning: return "En cours"
        case .solid: return "Solide"
        }
    }
}

struct SurahProgressEntry: Identifiable, Equatable {
    let surah: Int
    let status: SurahMasteryStatus
    let sessionsCount: Int
    let lastPracticedAt: TimeInterval?
    let daysSinceLast: Int?
    let lastAccuracy: Int?
    let bestAccuracy: Int?
    let fragileWordsCount: Int
    let dueCardsCount: Int
    let nextAyahToReview: Int
    var id: Int { surah }
}

struct DailyFSRSPlan: Equatable {
    let sabaq: [FSRSVerseCard]
    let sabqi: [FSRSVerseCard]
    let murajaah: [FSRSVerseCard]
    var totalDue: Int { sabaq.count + sabqi.count + murajaah.count }
}

// MARK: - Persisted Store

@MainActor
final class CoachHistoryStore: ObservableObject {
    static let shared = CoachHistoryStore()

    @Published private(set) var sessions: [RecordedCoachSession] = []
    @Published private(set) var fsrsCards: [String: FSRSVerseCard] = [:]
    @Published private(set) var wordHeat: [String: WordMemoryHeat] = [:]
    @Published var xRayHeatmapEnabled: Bool = false

    private static let maxSessions = 150
    private static let daySec: TimeInterval = 86_400

    private struct DiskPayload: Codable {
        var sessions: [RecordedCoachSession]
        var fsrsCards: [String: FSRSVerseCard]
        var wordHeat: [String: WordMemoryHeat]
    }

    private var fileURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("quran_coach_history_v1.json")
    }

    private init() {
        loadFromDisk()
    }

    // MARK: - Recording Sessions & Live Memory Signals

    func recordSession(
        mode: CoachHistoryMode,
        startedAt: Date,
        endedAt: Date = Date(),
        startSurah: Int,
        startAyah: Int,
        endSurah: Int,
        endAyah: Int,
        surahsCovered: [Int],
        versesCovered: [String],
        totalRead: Int,
        hesitationsCount: Int,
        hintsCount: Int,
        mistakes: [StoredCoachMistake]
    ) {
        guard totalRead > 0 || !mistakes.isEmpty || !versesCovered.isEmpty else { return }
        let elapsed = max(1, Int(endedAt.timeIntervalSince(startedAt)))
        let raw = RecordedCoachSession(
            id: UUID().uuidString,
            mode: mode,
            startedAt: startedAt.timeIntervalSince1970,
            endedAt: endedAt.timeIntervalSince1970,
            durationSec: elapsed,
            startSurah: startSurah,
            startAyah: startAyah,
            endSurah: endSurah,
            endAyah: endAyah,
            surahsCovered: Array(Set(surahsCovered)).sorted(),
            versesCovered: versesCovered,
            totalRead: totalRead,
            correctCount: totalRead,
            correctedCount: 0,
            skippedCount: 0,
            accuracyPercent: 100,
            hesitationsCount: hesitationsCount,
            hintsCount: hintsCount,
            mistakes: mistakes
        )
        let computed = recomputeSessionMetrics(raw)
        sessions.insert(computed, at: 0)
        if sessions.count > Self.maxSessions {
            sessions = Array(sessions.prefix(Self.maxSessions))
        }

        // Update wordHeat for mistakes
        let now = endedAt.timeIntervalSince1970
        for m in mistakes where m.status != .dismissed {
            let key = "\(m.surah):\(m.ayah):\(m.word)"
            var h = wordHeat[key] ?? WordMemoryHeat()
            h.mistakes += 1
            h.lastAt = now
            wordHeat[key] = h
        }

        // Update FSRS cards for every verse covered in this session
        let mistakesByVerse = Dictionary(grouping: mistakes.filter { $0.status != .dismissed }) { "\($0.surah):\($0.ayah)" }
        let uniqueVerses = Set(versesCovered + mistakes.map { "\($0.surah):\($0.ayah)" })
        for vKey in uniqueVerses {
            let parts = vKey.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 2 else { continue }
            let vMistakes = mistakesByVerse[vKey]?.count ?? 0
            let vHes = (uniqueVerses.count == 1) ? hesitationsCount : 0
            let vHints = (uniqueVerses.count == 1) ? hintsCount : 0
            recordVerseRecall(
                surah: parts[0],
                ayah: parts[1],
                mistakes: vMistakes,
                hesitations: vHes,
                hints: vHints,
                now: now
            )
        }

        saveToDisk()
    }

    func recordWordHesitation(surah: Int, ayah: Int, word: Int) {
        let key = "\(surah):\(ayah):\(word)"
        var h = wordHeat[key] ?? WordMemoryHeat()
        h.hesitations += 1
        h.lastAt = Date().timeIntervalSince1970
        wordHeat[key] = h
        saveToDisk()
    }

    func recordWordHint(surah: Int, ayah: Int, word: Int) {
        let key = "\(surah):\(ayah):\(word)"
        var h = wordHeat[key] ?? WordMemoryHeat()
        h.hints += 1
        h.lastAt = Date().timeIntervalSince1970
        wordHeat[key] = h
        saveToDisk()
    }

    func recordWordClean(surah: Int, ayah: Int, word: Int) {
        let key = "\(surah):\(ayah):\(word)"
        var h = wordHeat[key] ?? WordMemoryHeat()
        h.cleanPasses += 1
        h.lastAt = Date().timeIntervalSince1970
        wordHeat[key] = h
    }

    /// Manually flags a word & its verse as "À revoir" from long-press options (surfaces in FSRS & X-Ray immediately).
    func markWordForReview(surah: Int, ayah: Int, word: Int) {
        let now = Date().timeIntervalSince1970
        let key = "\(surah):\(ayah):\(word)"
        var h = wordHeat[key] ?? WordMemoryHeat()
        h.hesitations += 1
        h.lastAt = now
        wordHeat[key] = h

        let vKey = "\(surah):\(ayah)"
        if var card = fsrsCards[vKey] {
            card.nextReviewAt = now
            card.lapses += 1
            card.lastRating = 2
            fsrsCards[vKey] = card
        } else {
            fsrsCards[vKey] = FSRSVerseCard(
                surah: surah,
                ayah: ayah,
                stability: 1.0,
                difficulty: 5.5,
                reps: 0,
                lapses: 1,
                hesitationsTotal: 1,
                hintsTotal: 0,
                addedAt: now,
                lastReviewAt: now,
                nextReviewAt: now,
                lastRating: 2
            )
        }
        saveToDisk()
    }

    func isWordMarkedForReview(surah: Int, ayah: Int, word: Int) -> Bool {
        let key = "\(surah):\(ayah):\(word)"
        if let h = wordHeat[key], h.fragility >= 0.22 { return true }
        let vKey = "\(surah):\(ayah)"
        if let c = fsrsCards[vKey], c.isDue(now: Date().timeIntervalSince1970 + 3600) { return true }
        return false
    }

    /// FSRS update driven automatically by errors, hesitations (>2.5s pauses), and Talqin hints!
    func recordVerseRecall(
        surah: Int,
        ayah: Int,
        mistakes: Int,
        hesitations: Int,
        hints: Int,
        now: TimeInterval = Date().timeIntervalSince1970
    ) {
        let key = "\(surah):\(ayah)"
        let rating: Int
        if mistakes >= 2 || hints >= 2 {
            rating = 1 // Oublié / À reprendre demain
        } else if mistakes == 1 || hints == 1 || hesitations >= 2 {
            rating = 2 // Hésitant / Fragile
        } else if hesitations == 1 {
            rating = 3 // Solide
        } else {
            rating = 4 // Parfait (fluide, sans aide)
        }

        var card = fsrsCards[key] ?? FSRSVerseCard(
            surah: surah,
            ayah: ayah,
            stability: 1.0,
            difficulty: 5.0,
            reps: 0,
            lapses: 0,
            hesitationsTotal: 0,
            hintsTotal: 0,
            addedAt: now,
            lastReviewAt: now,
            nextReviewAt: now,
            lastRating: rating
        )

        card.hesitationsTotal += hesitations
        card.hintsTotal += hints
        card.lastReviewAt = now
        card.lastRating = rating

        let intervalDays: Double
        switch rating {
        case 1:
            card.lapses += 1
            card.stability = max(0.5, card.stability * 0.38)
            card.difficulty = min(10.0, card.difficulty + 1.15)
            intervalDays = 1.0
        case 2:
            card.reps = max(1, card.reps)
            card.stability = max(1.0, card.stability * 1.22)
            card.difficulty = min(10.0, card.difficulty + 0.45)
            intervalDays = max(1.0, card.stability.rounded())
        case 3:
            card.reps += 1
            if card.reps == 1 {
                card.stability = 1.8
            } else if card.reps == 2 {
                card.stability = 4.2
            } else {
                card.stability = card.stability * max(1.3, 2.25 - card.difficulty * 0.08)
            }
            card.difficulty = max(1.0, card.difficulty - 0.18)
            intervalDays = max(1.0, card.stability.rounded())
        default: // 4
            card.reps += 1
            if card.reps == 1 {
                card.stability = 3.2
            } else if card.reps == 2 {
                card.stability = 7.0
            } else {
                card.stability = card.stability * max(1.5, 2.70 - card.difficulty * 0.08)
            }
            card.difficulty = max(1.0, card.difficulty - 0.35)
            intervalDays = max(2.0, card.stability.rounded())
        }

        card.nextReviewAt = now + intervalDays * Self.daySec
        fsrsCards[key] = card
        saveToDisk()
    }

    func dismissMistake(sessionId: String, mistakeId: String) {
        guard let idx = sessions.firstIndex(where: { $0.id == sessionId }) else { return }
        var s = sessions[idx]
        if let mIdx = s.mistakes.firstIndex(where: { $0.id == mistakeId }) {
            s.mistakes[mIdx].status = .dismissed
        }
        sessions[idx] = recomputeSessionMetrics(s)
        saveToDisk()
    }

    func deleteSession(_ sessionId: String) {
        sessions.removeAll { $0.id == sessionId }
        saveToDisk()
    }

    func clearHistory() {
        sessions = []
        fsrsCards = [:]
        wordHeat = [:]
        saveToDisk()
    }

    // MARK: - Analytics & FSRS Queries

    func computeProfile() -> RecitationProfile {
        var categoryCounts: [StoredFindingCategory: Int] = [:]
        for c in StoredFindingCategory.allCases { categoryCounts[c] = 0 }

        var letterPairs: [String: ConfusionPair] = [:]
        var vowelPairs: [String: ConfusionPair] = [:]
        var madd = MaddBalance()
        var omissions = OmissionMap()

        var totalWords = 0
        var totalDuration = 0
        var weightedAccSum = 0
        var weightedWords = 0
        var totalHesitations = 0
        var totalHints = 0

        for s in sessions {
            totalWords += s.totalRead
            totalDuration += s.durationSec
            totalHesitations += s.hesitationsCount
            totalHints += s.hintsCount
            if s.totalRead > 0 {
                weightedAccSum += s.accuracyPercent * s.totalRead
                weightedWords += s.totalRead
            }

            for m in s.mistakes where m.status != .dismissed {
                categoryCounts[m.category, default: 0] += 1

                switch m.category {
                case .letter:
                    if !m.expectedGlyph.isEmpty && !m.heardGlyph.isEmpty && m.expectedGlyph != m.heardGlyph {
                        let k = "\(m.expectedGlyph)->\(m.heardGlyph)"
                        let prev = letterPairs[k]
                        letterPairs[k] = ConfusionPair(key: k, isVowel: false, expected: m.expectedGlyph, heard: m.heardGlyph, count: (prev?.count ?? 0) + 1)
                    }
                case .haraka:
                    if !m.expectedGlyph.isEmpty && !m.heardGlyph.isEmpty && m.expectedGlyph != m.heardGlyph {
                        let k = "\(m.expectedGlyph)->\(m.heardGlyph)"
                        let prev = vowelPairs[k]
                        vowelPairs[k] = ConfusionPair(key: k, isVowel: true, expected: m.expectedGlyph, heard: m.heardGlyph, count: (prev?.count ?? 0) + 1)
                    }
                case .word:
                    omissions.total += 1
                    if s.mode.isMemoryMode { omissions.fromMemory += 1 } else { omissions.whileReading += 1 }
                    if m.word <= 1 { omissions.atStart += 1 }
                    else if let wc = m.wordCount, m.word >= wc { omissions.atEnd += 1 }
                    else { omissions.inMiddle += 1 }
                default:
                    break
                }

                if m.category == .madd || m.check == "long_to_short" || m.check == "short_to_long" || m.check == "madd" {
                    madd.totalIssues += 1
                    if m.check == "long_to_short" {
                        madd.shortCount += 1
                    } else if m.check == "short_to_long" {
                        madd.longCount += 1
                    } else if let counts = m.counts, !counts.isEmpty, let heard = m.heardCount {
                        let minT = counts.min() ?? 2
                        let maxT = counts.max() ?? 6
                        if heard < minT { madd.shortCount += 1 }
                        else if heard > maxT { madd.longCount += 1 }
                        else { madd.otherMaddCount += 1 }
                    } else {
                        madd.otherMaddCount += 1
                    }
                }
            }
        }

        if madd.shortCount + madd.longCount > 0 {
            let diff = Double(madd.longCount - madd.shortCount)
            let denom = Double(madd.shortCount + madd.longCount)
            madd.tendencyScore = Int((50.0 + (diff / denom) * 42.0).rounded())
        }

        let avgAcc = weightedWords > 0 ? Int((Double(weightedAccSum) / Double(weightedWords)).rounded()) : 0

        var recentTrend = 0
        let scored = sessions.filter { $0.totalRead > 0 }
        if scored.count >= 2 {
            let n = min(3, scored.count / 2)
            let recent = scored.prefix(n)
            let older = scored.dropFirst(n).prefix(n)
            if !older.isEmpty {
                let rAvg = Double(recent.reduce(0) { $0 + $1.accuracyPercent }) / Double(recent.count)
                let oAvg = Double(older.reduce(0) { $0 + $1.accuracyPercent }) / Double(older.count)
                recentTrend = Int((rAvg - oAvg).rounded())
            }
        }

        var strengths: [RecitationStrength] = []
        if totalWords >= 12 {
            let order: [StoredFindingCategory] = [.qalqalah, .shadda, .madd, .word, .haraka, .letter]
            for cat in order where (categoryCounts[cat] ?? 0) == 0 {
                strengths.append(RecitationStrength(category: cat, wordsChecked: totalWords))
            }
        }

        return RecitationProfile(
            totalSessions: sessions.count,
            totalWords: totalWords,
            totalDurationSec: totalDuration,
            avgAccuracy: avgAcc,
            recentTrend: recentTrend,
            letterConfusions: letterPairs.values.sorted { $0.count > $1.count }.prefix(8).map { $0 },
            vowelConfusions: vowelPairs.values.sorted { $0.count > $1.count }.prefix(6).map { $0 },
            categoryCounts: categoryCounts,
            strengths: Array(strengths.prefix(4)),
            maddBalance: madd,
            omissionMap: omissions,
            totalHesitations: totalHesitations,
            totalHints: totalHints
        )
    }

    func computeRecurringWords() -> [RecurringWordEntry] {
        var map: [String: RecurringWordEntry] = [:]
        for s in sessions {
            for m in s.mistakes where m.status != .dismissed {
                let key = "\(m.surah):\(m.ayah):\(m.word)"
                if let prev = map[key] {
                    let newer = m.timestamp > prev.lastAt
                    map[key] = RecurringWordEntry(
                        key: key,
                        surah: m.surah,
                        ayah: m.ayah,
                        word: m.word,
                        wordText: (newer && !m.wordText.isEmpty) ? m.wordText : prev.wordText,
                        count: prev.count + 1,
                        lastAt: max(prev.lastAt, m.timestamp),
                        lastLabel: newer ? m.headerTitle : prev.lastLabel
                    )
                } else {
                    map[key] = RecurringWordEntry(
                        key: key,
                        surah: m.surah,
                        ayah: m.ayah,
                        word: m.word,
                        wordText: m.wordText,
                        count: 1,
                        lastAt: m.timestamp,
                        lastLabel: m.headerTitle
                    )
                }
            }
        }
        return map.values.sorted { ($0.count != $1.count) ? ($0.count > $1.count) : ($0.lastAt > $1.lastAt) }
    }

    func computeSurahProgress(now: TimeInterval = Date().timeIntervalSince1970) -> [SurahProgressEntry] {
        var surahIds = Set<Int>()
        for s in sessions {
            surahIds.formUnion(s.surahsCovered)
            surahIds.insert(s.startSurah)
            surahIds.insert(s.endSurah)
        }
        for c in fsrsCards.values {
            surahIds.insert(c.surah)
        }

        var entries: [SurahProgressEntry] = []
        for surah in surahIds.sorted() {
            let sSessions = sessions.filter { $0.surahsCovered.contains(surah) || $0.startSurah == surah || $0.endSurah == surah }
            let latest = sSessions.first
            let lastAt = latest?.endedAt
            let daysSince = lastAt.map { max(0, Int((now - $0) / Self.daySec)) }
            let lastAcc = latest?.accuracyPercent
            let bestAcc = sSessions.map(\.accuracyPercent).max()

            var fragile = Set<String>()
            var firstFragileAyah: Int? = nil
            for s in sSessions.prefix(3) {
                for m in s.mistakes where m.surah == surah && m.status != .dismissed {
                    fragile.insert("\(m.ayah):\(m.word)")
                    if firstFragileAyah == nil || m.ayah < firstFragileAyah! {
                        firstFragileAyah = m.ayah
                    }
                }
            }

            let dueCards = fsrsCards.values.filter { $0.surah == surah && $0.isDue(now: now) }
            let earliestDue = dueCards.map(\.ayah).min()

            let status: SurahMasteryStatus
            if !dueCards.isEmpty
                || (lastAcc != nil && lastAcc! < 75)
                || fragile.count >= 3
                || (daysSince != nil && daysSince! >= 5 && (lastAcc ?? 0) < 92) {
                status = .review
            } else if let acc = lastAcc, acc >= 90 && fragile.isEmpty && dueCards.isEmpty {
                status = .solid
            } else {
                status = .learning
            }

            entries.append(SurahProgressEntry(
                surah: surah,
                status: status,
                sessionsCount: sSessions.count,
                lastPracticedAt: lastAt,
                daysSinceLast: daysSince,
                lastAccuracy: lastAcc,
                bestAccuracy: bestAcc,
                fragileWordsCount: fragile.count,
                dueCardsCount: dueCards.count,
                nextAyahToReview: firstFragileAyah ?? earliestDue ?? latest?.startAyah ?? 1
            ))
        }

        let order: [SurahMasteryStatus: Int] = [.review: 0, .learning: 1, .solid: 2]
        return entries.sorted {
            let a = order[$0.status] ?? 1
            let b = order[$1.status] ?? 1
            if a != b { return a < b }
            return ($0.lastPracticedAt ?? 0) > ($1.lastPracticedAt ?? 0)
        }
    }

    func dailyFSRSPlan(now: TimeInterval = Date().timeIntervalSince1970) -> DailyFSRSPlan {
        let all = Array(fsrsCards.values)
        let sabaq = all.filter { $0.block(now: now) == .sabaq }
            .sorted { $0.retrievability(now: now) < $1.retrievability(now: now) }
        let sabqi = all.filter { $0.block(now: now) == .sabqi && ($0.isDue(now: now) || $0.hesitationsTotal > 0) }
            .sorted { $0.retrievability(now: now) < $1.retrievability(now: now) }
        let murajaah = all.filter { $0.block(now: now) == .murajaah && ($0.isDue(now: now) || $0.retrievability(now: now) < 0.85) }
            .sorted { $0.retrievability(now: now) < $1.retrievability(now: now) }
        return DailyFSRSPlan(
            sabaq: Array(sabaq.prefix(8)),
            sabqi: Array(sabqi.prefix(8)),
            murajaah: Array(murajaah.prefix(10))
        )
    }

    func heatForWord(surah: Int, ayah: Int, wordInAyah: Int) -> WordMemoryHeat? {
        wordHeat["\(surah):\(ayah):\(wordInAyah)"]
    }

    // MARK: - Helpers & Persistence

    private func recomputeSessionMetrics(_ s: RecordedCoachSession) -> RecordedCoachSession {
        var out = s
        let active = s.mistakes.filter { $0.status != .dismissed }
        let mistakeKeys = Set(active.map { "\($0.surah):\($0.ayah):\($0.word)" })
        let totalRead = max(s.totalRead, mistakeKeys.count)
        let corrected = Set(active.filter { $0.status == .corrected }.map { "\($0.surah):\($0.ayah):\($0.word)" }).count
        let skipped = Set(active.filter { $0.status == .skipped }.map { "\($0.surah):\($0.ayah):\($0.word)" }).count
        let correct = max(0, totalRead - mistakeKeys.count)

        var accuracy = 100
        if totalRead == 0 {
            accuracy = 0
        } else if !active.isEmpty {
            let penalty = active.reduce(0.0) { $0 + ($1.status == .corrected ? 0.55 : 1.0) }
            let ratio = max(0.0, min(1.0, (Double(totalRead) - penalty) / Double(totalRead)))
            accuracy = Int((ratio * 100.0).rounded())
        }

        out.totalRead = totalRead
        out.correctCount = correct
        out.correctedCount = corrected
        out.skippedCount = skipped
        out.accuracyPercent = accuracy
        return out
    }

    private func saveToDisk() {
        let payload = DiskPayload(sessions: sessions, fsrsCards: fsrsCards, wordHeat: wordHeat)
        if let data = try? JSONEncoder().encode(payload) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: fileURL),
              let payload = try? JSONDecoder().decode(DiskPayload.self, from: data) else { return }
        sessions = payload.sessions
        fsrsCards = payload.fsrsCards
        wordHeat = payload.wordHeat
    }
}
