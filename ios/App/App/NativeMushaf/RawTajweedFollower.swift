// Native Swift Quran Coach Vocal Engine:
// Combines QvpKit + TajweedFormer 4.0.5 + our full Quran Coach vocal brain (QuranCoachBrain.swift):
// - Continuous multi-verse aligner (Isti'adha/Basmala skip, waqf tolerance)
// - Dual-head acoustics corroboration (log_probs + inter1_log_probs)
// - Live internal vowel CTC fusion verification
// - Strict multi-word omission & final-word omission guard
// - Calibrated live Madd & Qalqalah timing coach with 114-surah phonetic annotations
// - Smart repeat-in-context validator (WordPracticeEngine)
// - Native 16kHz PCM VoiceRingBuffer for instant "Ta voix" vs "Récitateur" Voice Compare
// - Maître Coranique (strict stop-and-correct) + Mode Examen (non-stop + Bilan complet)
import AVFoundation
import Foundation
import QvpKit
import TajweedFormer
import UIKit

enum RecitationMode: String, CaseIterable, Identifiable {
    case teacher = "Maître Coranique"
    case exam = "Mode Examen"
    var id: String { rawValue }
}

enum CoachStyle: String, CaseIterable, Identifiable {
    case sheikh = "Sheikh virtuel"
    case classic = "Classique"
    var id: String { rawValue }
}

enum CoachDifficulty: String, CaseIterable, Identifiable {
    case souple = "Souple"
    case normal = "Normal"
    case exigeant = "Exigeant"
    case hafidh = "Hafidh"
    var id: String { rawValue }

    var preset: QuranLabPreset {
        switch self {
        case .souple: return .strict          // Highest LLR threshold -> only catches unmistakable major errors
        case .normal: return .balanced        // Balanced everyday Tajwid & Haraka detection
        case .exigeant: return .sensitive     // Strict teacher sensitivity
        case .hafidh: return .verySensitive   // Maximum Ijaza / Hafidh sensitivity
        }
    }

    var shortDescription: String {
        switch self {
        case .souple: return "Tolérant — signale uniquement les fautes majeures."
        case .normal: return "Équilibré — bon compromis fluidité et précision."
        case .exigeant: return "Strict — corrige harakat, lettres, madd et qalqala."
        case .hafidh: return "Maximum — niveau révision avancée / Ijaza."
        }
    }
}

struct RawWordContextItem: Identifiable, Equatable {
    let id: Int          // QvpWord.index
    let text: String
    let isTarget: Bool
}

struct RawTeacherFinding: Identifiable, Equatable {
    enum Kind: Equatable {
        case wordOmission
        case lahnHaraka
        case lahnLetter
        case qalqalah
        case madd
        case shadda
    }

    let id: UUID
    let kind: Kind
    let brainFinding: BrainFindingSnapshot
    let wordIndex: Int        // QvpWord.index on page
    let surah: Int
    let ayah: Int
    let wordInAyah: Int       // 1-based printed word in ayah
    let refWordInAyah: Int    // 1-based reference word in TajweedFormer units
    let wordText: String
    let headerTitle: String
    let detailText: String
    let expectedGlyph: String
    let heardGlyph: String
    let timingCountLabel: String?
    let contextWords: [RawWordContextItem]
    let userClipWav: Data?

    var isTimingStyle: Bool { kind == .qalqalah || kind == .madd || kind == .shadda }

    static func == (lhs: RawTeacherFinding, rhs: RawTeacherFinding) -> Bool {
        lhs.id == rhs.id && lhs.wordIndex == rhs.wordIndex && lhs.kind == rhs.kind
    }
}

struct BrainFindingSnapshot: Equatable {
    let kind: FindingKind
    let check: String
    let unit: Int
    let word: Int
    let expected: Int?
    let heard: Int?
    let counts: [Int]?
    let fromMs: Int?
    let toMs: Int?
    let incomplete: Bool
}

struct QuickSessionResult: Identifiable, Equatable {
    let id = UUID()
    let modeLabel: String
    let startSurah: Int
    let startAyah: Int
    let endAyah: Int
    let durationSec: Int
    let wordsRead: Int
    let versesCompleted: Int
    let mistakesCount: Int
    let hesitationsCount: Int
    let accuracyPercent: Int
}

struct RecitationTakeVerse: Identifiable, Equatable {
    let surah: Int
    let ayah: Int
    var id: String { "\(surah):\(ayah)" }
}

struct RecitationTakeSnapshot: Identifiable, Equatable {
    let id = UUID()
    let surah: Int
    let startAyah: Int
    let endAyah: Int
    let verses: [RecitationTakeVerse]
    let userAudioWav: Data
    let durationSec: Double
    let recordedAt: Date
}

enum VoiceComparePhase: Equatable {
    case idle
    case userVoice
    case pause
    case reciter(verseIndex: Int, totalVerses: Int)

    var isActive: Bool { self != .idle }
}

struct ExamSessionSummary: Identifiable {
    let id = UUID()
    let mode: RecitationMode
    let startedAt: Date
    let durationSec: Int
    let wordsChecked: Int
    let versesCompleted: Int
    let findings: [RawTeacherFinding]

    var accuracyPercent: Int {
        guard wordsChecked > 0 else { return 100 }
        let uniqueErrorWords = Set(findings.map { "\($0.surah):\($0.ayah):\($0.wordInAyah)" }).count
        let clean = max(0, wordsChecked - uniqueErrorWords)
        return Int(round(Double(clean) * 100.0 / Double(wordsChecked)))
    }
}

// MARK: - 60s 16kHz PCM Ring Buffer for Voice Compare ("Ta voix" vs "Récitateur")

final class VoiceRingBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private let targetRate = 16_000
    private let capacity = 16_000 * 60
    private var buffer: [Int16]
    private var totalWritten: Int64 = 0
    private var phase: Double = 0

    init() {
        buffer = [Int16](repeating: 0, count: 16_000 * 60)
    }

    func append(_ samples: [Float], sampleRate: Double) {
        guard !samples.isEmpty else { return }
        let rate = sampleRate > 1000 ? sampleRate : 48_000
        let step = max(1.0, rate / Double(targetRate))
        lock.lock()
        defer { lock.unlock() }
        var idx = phase
        let count = Double(samples.count)
        while idx < count {
            let s = samples[Int(idx)]
            let clamped = max(-1.0, min(1.0, s))
            buffer[Int(totalWritten % Int64(capacity))] = Int16(clamped * 32767.0)
            totalWritten += 1
            idx += step
        }
        phase = idx - count
    }

    func wavSlice(fromMs: Int, toMs: Int) -> Data? {
        lock.lock()
        let written = totalWritten
        if written < 800 { lock.unlock(); return nil }
        let oldest = max(Int64(0), written - Int64(capacity))
        let reqStart = Int64(max(0, fromMs - 220)) * Int64(targetRate) / 1000
        let reqEnd = Int64(max(fromMs + 450, toMs + 300)) * Int64(targetRate) / 1000
        let start = max(oldest, min(reqStart, written - 800))
        let maxSamples = Int64(targetRate) * 45 / 10
        let end = min(written, max(start + 800, min(reqEnd, start + maxSamples)))
        let n = Int(end - start)
        if n <= 0 { lock.unlock(); return nil }
        var pcm = [Int16](repeating: 0, count: n)
        for i in 0..<n {
            pcm[i] = buffer[Int((start + Int64(i)) % Int64(capacity))]
        }
        lock.unlock()

        return Self.encodeWav(pcm: pcm, sampleRate: targetRate)
    }

    /// Exports the full recorded recitation in the ring buffer (up to 60s), trimming leading/trailing silence cleanly.
    func wavAllTrimmed(maxDurationSec: Double = 60.0) -> (data: Data, durationSec: Double)? {
        lock.lock()
        let written = totalWritten
        if written < Int64(targetRate / 3) { lock.unlock(); return nil } // < 0.33s -> ignore
        let maxCap = min(Int64(capacity), Int64(max(1.0, maxDurationSec) * Double(targetRate)))
        let start = max(Int64(0), written - maxCap)
        let n = Int(written - start)
        var pcm = [Int16](repeating: 0, count: n)
        for i in 0..<n {
            pcm[i] = buffer[Int((start + Int64(i)) % Int64(capacity))]
        }
        lock.unlock()

        // Trim leading & trailing silence (threshold ~420 out of 32767) with 220ms natural padding
        let threshold: Int32 = 420
        let pad = Int(Double(targetRate) * 0.22)
        var firstVoice = 0
        var lastVoice = n - 1
        var foundVoice = false
        for i in 0..<n {
            if abs(Int32(pcm[i])) >= threshold {
                firstVoice = i
                foundVoice = true
                break
            }
        }
        guard foundVoice else { return nil }
        for i in stride(from: n - 1, through: firstVoice, by: -1) {
            if abs(Int32(pcm[i])) >= threshold {
                lastVoice = i
                break
            }
        }
        let lo = max(0, firstVoice - pad)
        let hi = min(n - 1, lastVoice + pad)
        guard hi - lo >= targetRate / 3 else { return nil }
        let trimmed = Array(pcm[lo...hi])
        let dur = Double(trimmed.count) / Double(targetRate)
        return (Self.encodeWav(pcm: trimmed, sampleRate: targetRate), dur)
    }

    private static func encodeWav(pcm: [Int16], sampleRate: Int) -> Data {
        let dataBytes = UInt32(pcm.count * 2)
        var wav = Data(capacity: 44 + Int(dataBytes))
        func u32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) } }
        wav.append(contentsOf: [0x52, 0x49, 0x46, 0x46])
        u32(36 + dataBytes)
        wav.append(contentsOf: [0x57, 0x41, 0x56, 0x45])
        wav.append(contentsOf: [0x66, 0x6D, 0x74, 0x20])
        u32(16); u16(1); u16(1)
        u32(UInt32(sampleRate)); u32(UInt32(sampleRate * 2))
        u16(2); u16(16)
        wav.append(contentsOf: [0x64, 0x61, 0x74, 0x61])
        u32(dataBytes)
        pcm.withUnsafeBytes { wav.append(contentsOf: $0) }
        return wav
    }
}

// MARK: - Main Native Quran Coach Voice Controller

@MainActor
final class RawTajweedVoiceController: ObservableObject {
    enum Phase: Equatable {
        case idle
        case loading(String, Double?)
        case ready
        case greeting
        case listening
        case correctingAudio
        case correctingListening
        case validatedFlash
        case error(String)
    }

    let coach = CoachVoiceDirector()

    @Published var phase: Phase = .idle
    @Published var mode: RecitationMode = .teacher
    @Published var coachStyle: CoachStyle = .sheikh {
        didSet { UserDefaults.standard.set(coachStyle.rawValue, forKey: "quranCoach.style") }
    }
    @Published var reciter: ReciterChoice = .husary {
        didSet {
            if coach.reciter != reciter {
                coach.reciter = reciter
            }
        }
    }
    @Published var difficulty: CoachDifficulty = .normal {
        didSet {
            preset = difficulty.preset
            UserDefaults.standard.set(difficulty.rawValue, forKey: "quranCoach.difficulty")
            if difficulty == .exigeant || difficulty == .hafidh {
                tajwidOptions.madd = true
                tajwidOptions.qalqalah = true
            }
        }
    }
    @Published var tajwidOptions = TajwidCoachOptions(madd: true, qalqalah: true)
    @Published var preset: QuranLabPreset = .balanced
    @Published var finding: RawTeacherFinding?
    @Published var examSummary: ExamSessionSummary?
    @Published var recentResultToast: QuickSessionResult?
    @Published var examFindingsCount: Int = 0
    @Published var notesCount: Int = 0
    @Published var correctedWordIndices: Set<Int> = []
    @Published var liveHint: String = ""
    @Published var liveWordsTail: [String] = []
    @Published var currentSurah: Int = 97
    @Published var currentAyah: Int = 1
    @Published var isPlayingReciter = false
    @Published var isPlayingUserClip = false
    @Published var comparePhase: VoiceComparePhase = .idle
    @Published var compareErrorText: String? = nil
    @Published var lastRecitationTake: RecitationTakeSnapshot? = nil
    @Published var repeatPrompt: String = ""
    @Published var talqinHintText: String = ""
    @Published var hesitationsCount: Int = 0
    @Published var hintsCount: Int = 0
    @Published var micLevel: Double = 0.0

    init() {
        if let saved = UserDefaults.standard.string(forKey: "quranCoach.difficulty"),
           let d = CoachDifficulty(rawValue: saved) {
            self.difficulty = d
            self.preset = d.preset
        }
        if let savedStyle = UserDefaults.standard.string(forKey: "quranCoach.style"),
           let st = CoachStyle(rawValue: savedStyle) {
            self.coachStyle = st
        }
        self.reciter = coach.reciter
    }

    var onWordProgress: ((Int, Int, Int) -> Void)?       // (QvpWord.index, surah, ayah)
    var onWordMistake: ((RawTeacherFinding) -> Void)?
    var onValidatedWord: ((Int) -> Void)?
    var onPageFinished: (() -> Void)?
    var onRangeCompleted: (() -> Void)?
    var onTalqinRevealWord: ((Int) -> Void)?

    // TajweedFormer SDK + Brain state
    private var client: TajweedClient?
    private var model: TajweedModel?
    private var calibration: QuranLabCalibration?
    private let phoneticStore = QuranLabPhoneticStore()
    private var tokenNames: [String] = []
    private var wordBar = 1

    // Live audio / session
    private var activeSession: TajweedSession?
    private var activeMic: Microphone?
    private var activeRingBuffer: VoiceRingBuffer?
    private var lastRingBuffer: VoiceRingBuffer?
    private var streamTask: Task<Void, Never>?
    private var eventsTask: Task<Void, Never>?
    private var micPumpTask: Task<Void, Never>?
    private var workflowTask: Task<Void, Never>?
    private var compareTask: Task<Void, Never>?
    private var audioPlayer: AVPlayer?
    private var clipPlayer: AVAudioPlayer?
    private var audioEndObserver: NSObjectProtocol?

    // Multi-verse page context
    private struct AyahBundle {
        let surah: Int
        let ayah: Int
        let qvpWords: [QvpWord]
        let refUnits: [Int]
        let ref: PronunciationReference
        let sites: [PronunciationSite]
        let annotations: QuranLabAnnotations?
    }

    private var pageWords: [QvpWord] = []
    private var ayahQueue: [AyahBundle] = []
    private var currentAyahIdx: Int = 0
    private var currentFromRefWord: Int = 1
    private var omitUnitOnce: Int? = nil
    private var hifdhMaskMode: Bool = false

    // Per-take brain components
    private var track: ContinuousTrack?
    private var acoustics = PronunciationAcoustics()
    private var frameWindow = PronunciationFrameWindow()
    private var watcher: LivePronunciationWatcher?
    private var timingCoach: TajwidTimingCoach?
    private var pace = TajwidPace()
    private var checkedVowelUnits = Set<Int>()
    private var examLoggedKeys = Set<String>()
    private var examFindings: [RawTeacherFinding] = []
    private var sessionStartTime = Date()
    private var totalWordsRecited = 0
    private var versesCompletedCount = 0
    private var lastHighlightedWordIndex = -1
    private var furthestTrackIndex = 0
    private var isStopping = false
    private var repeatSpec: WordPracticeSpec?

    // Tracking dashboard + FSRS + Hesitation/Talqin state
    private var sessionHistoryMode: CoachHistoryMode = .teacher
    private var sessionMistakes: [StoredCoachMistake] = []
    private var coveredVerses: [String] = []
    private var coveredVersesSet = Set<String>()
    private var coveredSurahs = Set<Int>()
    private var startSurahRecorded = 97
    private var startAyahRecorded = 1
    private var sessionRecorded = false
    private var restrictedEndAyah: Int? = nil
    private var lastWordProgressAt = Date()
    private var hesitationWordLogged = -1
    private var autoWhisperWordLogged = -1

    var readyModel: TajweedModel? { model }

    private var apiKey: String? {
        guard let k = Bundle.main.object(forInfoDictionaryKey: "QuranLabKey") as? String,
              k.hasPrefix("qlk_v1_") else { return nil }
        return k
    }

    // MARK: - Model Warmup & Accelerator (Singleton-Cached, Deduplicated & Offline-First!)

    private static var sharedClient: TajweedClient?
    private static var sharedModel: TajweedModel?
    private static var sharedCalibration: QuranLabCalibration?
    private static var sharedTokenNames: [String] = []
    private static var sharedWordBar: Int = 1
    private static var activePrepareTask: Task<Bool, Never>?

    func prepareIfNeeded() async -> Bool {
        // 1. Instant 0ms reuse if already loaded in this app process!
        if let m = model ?? Self.sharedModel {
            model = m
            client = client ?? Self.sharedClient
            calibration = calibration ?? Self.sharedCalibration
            if tokenNames.isEmpty { tokenNames = Self.sharedTokenNames }
            wordBar = Self.sharedWordBar
            if case .idle = phase { phase = .ready }
            if case .error = phase { phase = .ready }
            return true
        }

        // 2. Deduplicate concurrent calls (e.g. onAppear + immediate tap on "Commencer")!
        if let running = Self.activePrepareTask {
            let ok = await running.value
            if ok, let m = Self.sharedModel {
                model = m
                client = Self.sharedClient
                calibration = Self.sharedCalibration
                tokenNames = Self.sharedTokenNames
                wordBar = Self.sharedWordBar
                phase = .ready
            }
            return ok
        }

        guard let key = apiKey else {
            phase = .error("Clé Quran Lab (QURANLAB_IOS_DEV_KEY) manquante dans l'application.")
            return false
        }

        let task = Task<Bool, Never> { @MainActor [weak self] in
            defer { Self.activePrepareTask = nil }
            guard let self else { return false }
            do {
                let c = try Self.sharedClient ?? self.client ?? TajweedClient(key: key)
                Self.sharedClient = c
                self.client = c

                // 3. OFFLINE-FIRST: Try loading already-cached local model BEFORE touching the network!
                let loadedModel: TajweedModel
                if let cached = try? await c.model() {
                    loadedModel = cached
                } else {
                    self.phase = .loading("Téléchargement du modèle vocal…", nil)
                    var prefetchErr: Error? = nil
                    for attempt in 0..<2 {
                        do {
                            try await c.prefetch { [weak self] done, total in
                                Task { @MainActor in
                                    let pct = total > 0 ? Double(done) / Double(total) : nil
                                    self?.phase = .loading("Téléchargement du modèle vocal…", pct)
                                }
                            }
                            prefetchErr = nil
                            break
                        } catch {
                            prefetchErr = error
                            if attempt == 0 {
                                try? await Task.sleep(nanoseconds: 900_000_000)
                            }
                        }
                    }
                    if let err = prefetchErr {
                        // Even if prefetch had a network blip, check once more if model is usable offline!
                        if let fallback = try? await c.model() {
                            loadedModel = fallback
                        } else {
                            throw err
                        }
                    } else {
                        self.phase = .loading("Préparation du cerveau vocal…", nil)
                        loadedModel = try await c.model()
                    }
                }

                // Fetch reference table quietly (already cached after first launch)
                try? await loadedModel.reference?.fetch()

                let wb = loadedModel.tokens.wordBar ?? 1
                let names = (0..<loadedModel.tokens.count).map { loadedModel.tokens.name($0) }
                let cal = loadedModel.calibration.flatMap { QuranLabCalibration(data: $0.data) }

                Self.sharedModel = loadedModel
                Self.sharedWordBar = wb
                Self.sharedTokenNames = names
                Self.sharedCalibration = cal

                self.model = loadedModel
                self.wordBar = wb
                self.tokenNames = names
                self.calibration = cal
                self.phase = .ready

                // Promote Apple Neural Engine (CoreML) in background while idle
                Task.detached(priority: .utility) {
                    _ = try? await loadedModel.prepareAccelerator(timeout: 90)
                }
                return true
            } catch {
                NSLog("[VOICE_PREPARE_ERR] %@", String(describing: error))
                self.phase = .error("Moteur vocal en attente de connexion — vérifie ta connexion puis réessaie.")
                return false
            }
        }

        Self.activePrepareTask = task
        return await task.value
    }

    // MARK: - Start / Stop Session

    func startSession(
        words: [QvpWord],
        startWordIndex: Int,
        mode: RecitationMode,
        hifdhMask: Bool,
        historyMode: CoachHistoryMode? = nil,
        endAyah: Int? = nil,
        skipGreeting: Bool = false
    ) {
        self.mode = mode
        self.hifdhMaskMode = hifdhMask
        self.sessionHistoryMode = historyMode ?? (mode == .exam ? .exam : (hifdhMask ? .hifdh : .teacher))
        self.restrictedEndAyah = endAyah
        self.pageWords = words
        self.finding = nil
        self.examSummary = nil
        self.recentResultToast = nil
        self.examFindings = []
        self.examFindingsCount = 0
        self.notesCount = 0
        self.hesitationsCount = 0
        self.hintsCount = 0
        self.talqinHintText = ""
        self.correctedWordIndices = []
        self.examLoggedKeys.removeAll()
        self.sessionMistakes = []
        self.coveredVerses = []
        self.coveredVersesSet.removeAll()
        self.coveredSurahs.removeAll()
        self.sessionRecorded = false
        self.liveWordsTail = []
        self.sessionStartTime = Date()
        self.lastWordProgressAt = Date()
        self.hesitationWordLogged = -1
        self.autoWhisperWordLogged = -1
        self.totalWordsRecited = 0
        self.versesCompletedCount = 0
        self.lastHighlightedWordIndex = -1
        self.omitUnitOnce = nil
        self.pace = TajwidPace()
        self.isStopping = false
        stopVoiceCompare()

        Task {
            guard await prepareIfNeeded(), let m = model else { return }
            let granted = await requestMicPermission()
            guard granted else {
                phase = .error("L'accès au microphone est requis pour la récitation.")
                return
            }

            // Build ordered ayah queue from the starting word through the end of the page
            let startPos = words.firstIndex(where: { $0.index == startWordIndex }) ?? 0
            let startWord = words[startPos]
            var grouped: [(surah: Int, ayah: Int, words: [QvpWord])] = []
            for w in words {
                // Skip ayah-number glyphs
                if Self.isAyahNumber(w.text) { continue }
                if let last = grouped.last, last.surah == w.surah && last.ayah == w.ayah {
                    grouped[grouped.count - 1].words.append(w)
                } else {
                    grouped.append((w.surah, w.ayah, [w]))
                }
            }

            guard let startGroupIdx = grouped.firstIndex(where: { $0.surah == startWord.surah && $0.ayah == startWord.ayah }) else {
                phase = .error("Impossible de localiser le verset de départ.")
                return
            }

            var queue: [AyahBundle] = []
            let targetSurah = grouped[startGroupIdx].surah
            for g in grouped[startGroupIdx...] {
                if let endA = endAyah {
                    if g.surah != targetSurah || g.ayah > endA { break }
                }
                guard let refRes = try? m.reference?.units(surah: g.surah, ayah: g.ayah),
                      !refRes.units.isEmpty else { continue }
                let ref = Phoneme.reference(from: refRes.units, wordBar: wordBar)
                let sites = Phoneme.sites(from: refRes.units, wordBar: wordBar)
                let ann = phoneticStore.annotations(surah: g.surah, ayah: g.ayah, expectedUnits: refRes.units)
                queue.append(AyahBundle(
                    surah: g.surah, ayah: g.ayah,
                    qvpWords: g.words,
                    refUnits: refRes.units,
                    ref: ref, sites: sites, annotations: ann
                ))
            }

            guard !queue.isEmpty else {
                phase = .error("Référence phonétique indisponible pour cette page.")
                return
            }

            self.ayahQueue = queue
            self.currentAyahIdx = 0
            // Map start QvpWord to 1-based reference word inside the first ayah
            let printedPos = (queue[0].qvpWords.firstIndex(where: { $0.index == startWord.index }) ?? 0) + 1
            if printedPos <= 1 || queue[0].qvpWords.count <= 1 {
                self.currentFromRefWord = 1
            } else {
                let ratio = Double(printedPos - 1) / Double(queue[0].qvpWords.count)
                self.currentFromRefWord = max(1, min(queue[0].ref.wordCount, Int(round(ratio * Double(queue[0].ref.wordCount))) + 1))
            }
            self.currentSurah = queue[0].surah
            self.currentAyah = queue[0].ayah
            self.startSurahRecorded = queue[0].surah
            self.startAyahRecorded = queue[0].ayah
            self.coveredSurahs.insert(queue[0].surah)

            // Virtual Sheikh greets warmly + ding; Classic mode opens mic immediately!
            if !skipGreeting && mode == .teacher && coachStyle == .sheikh {
                phase = .greeting
                await coach.speakGreeting()
                await coach.releaseAudioSessionForMic()
                guard !isStopping else { return }
            } else if !skipGreeting && coachStyle == .sheikh {
                coach.prepareForNewSequence()
                await coach.playDing()
                await coach.releaseAudioSessionForMic()
                guard !isStopping else { return }
            }

            await beginListeningFromCurrentPosition()
        }
    }

    func stop(showExamSummaryIfExam: Bool = true) {
        let wasExam = (mode == .exam) && (phase == .listening || versesCompletedCount > 0 || !examFindings.isEmpty)
        let shouldSayFarewell = (mode == .teacher) && (coachStyle == .sheikh) && (totalWordsRecited > 0 || notesCount > 0) && restrictedEndAyah == nil
        captureLastRecitationTake()
        let capturedResult = buildQuickResultIfMeaningful()
        persistSessionToHistory()
        isStopping = true
        workflowTask?.cancel(); workflowTask = nil
        compareTask?.cancel(); compareTask = nil
        comparePhase = .idle
        coach.cancelAll()
        stopAudioPlayback()
        Task { await teardownSession() }
        finding = nil
        liveHint = ""
        repeatPrompt = ""
        talqinHintText = ""
        micLevel = 0.0
        phase = model != nil ? .ready : .idle

        if showExamSummaryIfExam && wasExam {
            let elapsed = max(1, Int(Date().timeIntervalSince(sessionStartTime)))
            examSummary = ExamSessionSummary(
                mode: .exam,
                startedAt: sessionStartTime,
                durationSec: elapsed,
                wordsChecked: max(totalWordsRecited, examFindings.count),
                versesCompleted: versesCompletedCount,
                findings: examFindings
            )
            if let res = capturedResult {
                recentResultToast = res
            }
        } else {
            if let res = capturedResult {
                recentResultToast = res
            }
            if shouldSayFarewell {
                Task { await coach.speakFarewell() }
            }
        }
    }

    private func buildQuickResultIfMeaningful() -> QuickSessionResult? {
        guard totalWordsRecited > 0 || !sessionMistakes.isEmpty || versesCompletedCount > 0 else { return nil }
        let elapsed = max(1, Int(Date().timeIntervalSince(sessionStartTime)))
        let active = sessionMistakes.filter { $0.status != .dismissed }
        let total = max(totalWordsRecited, Set(active.map { "\($0.surah):\($0.ayah):\($0.word)" }).count)
        let penalty = active.reduce(0.0) { $0 + ($1.status == .corrected ? 0.55 : 1.0) }
        let ratio = total > 0 ? max(0.0, min(1.0, (Double(total) - penalty) / Double(total))) : 1.0
        let acc = Int((ratio * 100.0).rounded())
        return QuickSessionResult(
            modeLabel: sessionHistoryMode.label,
            startSurah: startSurahRecorded,
            startAyah: startAyahRecorded,
            endAyah: max(startAyahRecorded, currentAyah),
            durationSec: elapsed,
            wordsRead: total,
            versesCompleted: max(versesCompletedCount, coveredVerses.count),
            mistakesCount: active.count,
            hesitationsCount: hesitationsCount,
            accuracyPercent: acc
        )
    }

    private func persistSessionToHistory() {
        guard !sessionRecorded else { return }
        guard totalWordsRecited > 0 || !sessionMistakes.isEmpty || versesCompletedCount > 0 else { return }
        sessionRecorded = true
        CoachHistoryStore.shared.recordSession(
            mode: sessionHistoryMode,
            startedAt: sessionStartTime,
            endedAt: Date(),
            startSurah: startSurahRecorded,
            startAyah: startAyahRecorded,
            endSurah: currentSurah,
            endAyah: currentAyah,
            surahsCovered: Array(coveredSurahs),
            versesCovered: coveredVerses,
            totalRead: totalWordsRecited,
            hesitationsCount: hesitationsCount,
            hintsCount: hintsCount,
            mistakes: sessionMistakes
        )
    }

    /// Plays any word's reciter audio (for Dashboard, Mutashabihat, Rabt listen, etc.)
    func playWordAudio(surah: Int, ayah: Int, wordInAyah: Int) {
        Task {
            coach.prepareForNewSequence()
            isPlayingReciter = true
            await coach.playReciterWord(surah: surah, ayah: ayah, wordInAyah: wordInAyah)
            isPlayingReciter = false
        }
    }

    /// Plays the first `maxWords` words of a verse sequentially (used by Ikhtibar cues and Rabt Listen stage!)
    func playWordsSequence(surah: Int, ayah: Int, fromWord: Int = 1, count: Int) async {
        coach.prepareForNewSequence()
        isPlayingReciter = true
        for w in fromWord..<(fromWord + max(1, count)) {
            if isStopping || Task.isCancelled { break }
            await coach.playReciterWord(surah: surah, ayah: ayah, wordInAyah: w)
        }
        isPlayingReciter = false
    }

    /// Talqin (Souffle intelligent): softly whispers the next 1-2 words & reveals the next word, then resumes live mic!
    func whisperNextWords(count: Int = 2) {
        guard !ayahQueue.isEmpty, currentAyahIdx < ayahQueue.count else { return }
        let bundle = ayahQueue[currentAyahIdx]
        let nextWordIdx: QvpWord?
        if lastHighlightedWordIndex >= 0,
           let curPos = bundle.qvpWords.firstIndex(where: { $0.index == lastHighlightedWordIndex }) {
            if curPos + 1 < bundle.qvpWords.count {
                nextWordIdx = bundle.qvpWords[curPos + 1]
            } else if currentAyahIdx + 1 < ayahQueue.count {
                nextWordIdx = ayahQueue[currentAyahIdx + 1].qvpWords.first
            } else {
                nextWordIdx = bundle.qvpWords.last
            }
        } else {
            nextWordIdx = bundle.qvpWords.first
        }

        guard let target = nextWordIdx else { return }
        hintsCount += 1
        CoachHistoryStore.shared.recordWordHint(surah: target.surah, ayah: target.ayah, word: target.word)
        talqinHintText = "Souffle : \(target.text)"
        onTalqinRevealWord?(target.index)

        // Gather up to `count` words starting at target
        let targetBundle = ayahQueue.first(where: { $0.surah == target.surah && $0.ayah == target.ayah }) ?? bundle
        let startPrinted = (targetBundle.qvpWords.firstIndex(where: { $0.index == target.index }) ?? 0) + 1
        let playCount = min(count, max(1, targetBundle.qvpWords.count - startPrinted + 1))

        let wasListening = (phase == .listening)
        dispatchWorkflow { [weak self] in
            guard let self else { return }
            if wasListening {
                await self.teardownSession()
            }
            await self.playWordsSequence(surah: target.surah, ayah: target.ayah, fromWord: startPrinted, count: playCount)
            await self.coach.releaseAudioSessionForMic()
            guard !self.isStopping && !Task.isCancelled else { return }
            self.lastWordProgressAt = Date()
            if wasListening {
                await self.beginListeningFromCurrentPosition()
            }
        }
    }

    func skipCurrentFinding() {
        guard let f = finding else { return }
        if let mIdx = sessionMistakes.lastIndex(where: { $0.id == f.id.uuidString }) {
            sessionMistakes[mIdx].status = .skipped
        }
        workflowTask?.cancel(); workflowTask = nil
        coach.cancelAll()
        stopAudioPlayback()
        let nextRefWord = f.refWordInAyah + 1
        finding = nil
        repeatPrompt = ""
        workflowTask = Task { [weak self] in
            guard let self else { return }
            await self.teardownSession()
            if self.currentAyahIdx < self.ayahQueue.count {
                let bundle = self.ayahQueue[self.currentAyahIdx]
                if nextRefWord <= bundle.ref.wordCount {
                    self.currentFromRefWord = nextRefWord
                    self.omitUnitOnce = nil
                } else {
                    self.versesCompletedCount += 1
                    self.currentAyahIdx += 1
                    self.currentFromRefWord = 1
                    self.omitUnitOnce = nil
                }
            }
            if self.currentAyahIdx < self.ayahQueue.count {
                self.coach.prepareForNewSequence()
                await self.coach.playDing()
                await self.coach.releaseAudioSessionForMic()
                guard !self.isStopping && !Task.isCancelled else { return }
                await self.beginListeningFromCurrentPosition()
            } else {
                self.finishQueueOrRange()
            }
        }
    }

    // MARK: - Voice Compare Playback ("Ta voix" vs "Récitateur" — Word & Full-Passage A/B)

    private func captureLastRecitationTake() {
        guard let ring = activeRingBuffer ?? lastRingBuffer,
              let exported = ring.wavAllTrimmed(maxDurationSec: 60.0) else { return }

        var verseList: [RecitationTakeVerse] = []
        var seen = Set<String>()
        for key in coveredVerses {
            let parts = key.split(separator: ":")
            if parts.count == 2, let s = Int(parts[0]), let a = Int(parts[1]), seen.insert(key).inserted {
                verseList.append(RecitationTakeVerse(surah: s, ayah: a))
            }
        }
        if verseList.isEmpty {
            let lo = max(1, startAyahRecorded)
            let hi = max(lo, currentAyah)
            for a in lo...min(lo + 6, hi) {
                verseList.append(RecitationTakeVerse(surah: startSurahRecorded, ayah: a))
            }
        }
        let s = verseList.first?.surah ?? startSurahRecorded
        let firstA = verseList.first?.ayah ?? startAyahRecorded
        let lastA = verseList.last?.ayah ?? max(firstA, currentAyah)
        lastRecitationTake = RecitationTakeSnapshot(
            surah: s,
            startAyah: firstA,
            endAyah: lastA,
            verses: verseList,
            userAudioWav: exported.data,
            durationSec: exported.durationSec,
            recordedAt: Date()
        )
    }

    func stopVoiceCompare() {
        compareTask?.cancel()
        compareTask = nil
        coach.cancelAll()
        stopAudioPlayback()
        comparePhase = .idle
        compareErrorText = nil
    }

    func replayFindingReciterAudio() {
        guard let f = finding else { return }
        playReciter(for: f)
    }

    func playReciter(for item: RawTeacherFinding) {
        stopVoiceCompare()
        compareTask = Task { [weak self] in
            guard let self else { return }
            self.coach.prepareForNewSequence()
            self.isPlayingReciter = true
            self.comparePhase = .reciter(verseIndex: 1, totalVerses: 1)
            await self.coach.playReciterWord(surah: item.surah, ayah: item.ayah, wordInAyah: item.wordInAyah)
            self.isPlayingReciter = false
            self.comparePhase = .idle
        }
    }

    func playUserVoiceClip(_ wavData: Data?) {
        guard let wavData, !wavData.isEmpty else { return }
        stopVoiceCompare()
        compareTask = Task { [weak self] in
            guard let self else { return }
            self.isPlayingUserClip = true
            self.comparePhase = .userVoice
            await self.coach.playUserClip(wavData)
            self.isPlayingUserClip = false
            self.comparePhase = .idle
        }
    }

    /// 1-tap A/B word comparison: plays "Ta voix" -> 0.35s pause -> "Récitateur" automatically!
    func compareWordAB(for item: RawTeacherFinding) {
        if comparePhase.isActive {
            stopVoiceCompare()
            return
        }
        stopVoiceCompare()
        compareTask = Task { [weak self] in
            guard let self else { return }
            if let clip = item.userClipWav, !clip.isEmpty {
                self.isPlayingUserClip = true
                self.comparePhase = .userVoice
                await self.coach.playUserClip(clip)
                self.isPlayingUserClip = false
                if Task.isCancelled { self.comparePhase = .idle; return }
                self.comparePhase = .pause
                try? await Task.sleep(nanoseconds: 350_000_000)
                if Task.isCancelled { self.comparePhase = .idle; return }
            }
            self.coach.prepareForNewSequence()
            self.isPlayingReciter = true
            self.comparePhase = .reciter(verseIndex: 1, totalVerses: 1)
            await self.coach.playReciterWord(surah: item.surah, ayah: item.ayah, wordInAyah: item.wordInAyah)
            self.isPlayingReciter = false
            self.comparePhase = .idle
        }
    }

    /// 1-tap full-passage A/B comparison: plays your complete recorded recitation -> 0.45s pause -> chosen Reciter verse-by-verse!
    /// `repeatCount`: 1..N or 0 for infinite (∞) loop!
    func compareTakeAB(_ take: RecitationTakeSnapshot, reciter: ReciterChoice? = nil, rate: Float = 1.0, repeatCount: Int = 1) {
        if comparePhase.isActive {
            stopVoiceCompare()
            return
        }
        stopVoiceCompare()
        compareErrorText = nil
        compareTask = Task { [weak self] in
            guard let self else { return }
            let total = max(1, take.verses.count)
            var anyPlayed = false
            var iter = 0
            while !Task.isCancelled {
                if repeatCount > 0 && iter >= repeatCount { break }
                iter += 1

                self.isPlayingUserClip = true
                self.comparePhase = .userVoice
                await self.coach.playUserClip(take.userAudioWav, rate: rate)
                self.isPlayingUserClip = false
                if Task.isCancelled { self.comparePhase = .idle; return }

                self.comparePhase = .pause
                try? await Task.sleep(nanoseconds: 450_000_000)
                if Task.isCancelled { self.comparePhase = .idle; return }

                self.coach.prepareForNewSequence()
                self.isPlayingReciter = true
                for (idx, v) in take.verses.enumerated() {
                    if Task.isCancelled { break }
                    self.comparePhase = .reciter(verseIndex: idx + 1, totalVerses: total)
                    let ok = await self.coach.playReciterAyah(surah: v.surah, ayah: v.ayah, reciter: reciter, rate: rate)
                    if ok { anyPlayed = true }
                }
                self.isPlayingReciter = false
                if !anyPlayed { break }
                if repeatCount == 0 || iter < repeatCount {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                }
            }
            self.isPlayingReciter = false
            self.isPlayingUserClip = false
            self.comparePhase = .idle
            if !anyPlayed && !Task.isCancelled {
                self.compareErrorText = "Audio du récitateur indisponible (vérifie ta connexion)."
            }
        }
    }

    func playTakeUserOnly(_ take: RecitationTakeSnapshot, rate: Float = 1.0) {
        stopVoiceCompare()
        compareTask = Task { [weak self] in
            guard let self else { return }
            self.isPlayingUserClip = true
            self.comparePhase = .userVoice
            await self.coach.playUserClip(take.userAudioWav, rate: rate)
            self.isPlayingUserClip = false
            self.comparePhase = .idle
        }
    }

    func playTakeReciterOnly(_ take: RecitationTakeSnapshot, reciter: ReciterChoice? = nil, rate: Float = 1.0) {
        stopVoiceCompare()
        compareErrorText = nil
        compareTask = Task { [weak self] in
            guard let self else { return }
            self.coach.prepareForNewSequence()
            self.isPlayingReciter = true
            let total = max(1, take.verses.count)
            var anyPlayed = false
            for (idx, v) in take.verses.enumerated() {
                if Task.isCancelled { break }
                self.comparePhase = .reciter(verseIndex: idx + 1, totalVerses: total)
                let ok = await self.coach.playReciterAyah(surah: v.surah, ayah: v.ayah, reciter: reciter, rate: rate)
                if ok { anyPlayed = true }
            }
            self.isPlayingReciter = false
            self.comparePhase = .idle
            if !anyPlayed && !Task.isCancelled {
                self.compareErrorText = "Audio du récitateur indisponible (vérifie ta connexion)."
            }
        }
    }

    func playSingleReciterAyah(surah: Int, ayah: Int, reciter: ReciterChoice? = nil, rate: Float = 1.0) {
        stopVoiceCompare()
        compareErrorText = nil
        compareTask = Task { [weak self] in
            guard let self else { return }
            self.coach.prepareForNewSequence()
            self.isPlayingReciter = true
            self.comparePhase = .reciter(verseIndex: 1, totalVerses: 1)
            let ok = await self.coach.playReciterAyah(surah: surah, ayah: ayah, reciter: reciter, rate: rate)
            self.isPlayingReciter = false
            self.comparePhase = .idle
            if !ok && !Task.isCancelled {
                self.compareErrorText = "Audio du récitateur indisponible (vérifie ta connexion)."
            }
        }
    }

    // MARK: - Core Listening Loop (Continuous Aligner + Live Brain + Timing Coach)

    private func dispatchWorkflow(_ work: @escaping @MainActor () async -> Void) {
        workflowTask?.cancel()
        workflowTask = Task { @MainActor [weak self] in
            guard let self, !self.isStopping else { return }
            await work()
        }
    }

    private func beginListeningFromCurrentPosition() async {
        await teardownSession()
        guard !isStopping, let m = model, currentAyahIdx < ayahQueue.count else {
            if !isStopping && currentAyahIdx >= ayahQueue.count {
                finishQueueOrRange()
            }
            return
        }

        let startBundle = ayahQueue[currentAyahIdx]
        currentSurah = startBundle.surah
        currentAyah = startBundle.ayah

        // Build ONE continuous multi-verse track across ALL remaining verses of this surah on the page (ZERO mic restarts between verses!)
        var trackInputs: [VerseTrackInput] = []
        for idx in currentAyahIdx..<ayahQueue.count {
            let b = ayahQueue[idx]
            if b.surah != startBundle.surah { break }
            trackInputs.append(VerseTrackInput(
                verse: b.ayah,
                units: b.refUnits,
                printedWordCount: b.qvpWords.count,
                fromWord: (idx == currentAyahIdx) ? currentFromRefWord : 1
            ))
        }
        let continuousTrack = ContinuousStreamAligner.buildTrack(trackInputs, wordBar: wordBar)
        self.track = continuousTrack
        self.furthestTrackIndex = 0

        acoustics.reset()
        frameWindow.reset()
        checkedVowelUnits.removeAll()
        timingCoach = TajwidTimingCoach(
            calibration: calibration,
            context: m.defaultContext,
            preset: preset,
            settings: tajwidOptions,
            pace: pace
        )

        do {
            // Let TajweedFormer's Microphone() configure .record + .measurement cleanly without session conflicts
            let mic = Microphone()
            let sampleStream = try await mic.samples()
            let rate = mic.sampleRate > 0 ? mic.sampleRate : 48_000
            let ring = VoiceRingBuffer()
            activeMic = mic
            activeRingBuffer = ring
            lastRingBuffer = ring

            var options = TajweedSessionOptions(context: m.defaultContext, endOnSilenceMs: mode == .exam ? 7500 : 4500)
            options.sampleRate = rate
            let session = try await m.session(options: options)
            activeSession = session

            phase = .listening
            liveHint = mode == .exam ? "Mode Examen — récite librement…" : "Récite — suivi mot à mot actif…"

            micPumpTask = Task.detached(priority: .userInitiated) { [weak self] in
                var lastMeterNs: UInt64 = 0
                for await samples in sampleStream {
                    if Task.isCancelled { break }
                    ring.append(samples, sampleRate: rate)
                    try? session.push(samples)
                    let nowNs = DispatchTime.now().uptimeNanoseconds
                    if nowNs &- lastMeterNs >= 40_000_000 && !samples.isEmpty {
                        lastMeterNs = nowNs
                        var sumSq: Double = 0
                        let step = max(1, samples.count / 128)
                        var n = 0
                        var idx = 0
                        while idx < samples.count {
                            let s = Double(samples[idx])
                            sumSq += s * s
                            n += 1
                            idx += step
                        }
                        let rms = sqrt(sumSq / Double(max(1, n)))
                        let norm = max(0.0, min(1.0, (rms - 0.008) * 6.5))
                        await MainActor.run { [weak self] in
                            guard let self else { return }
                            self.micLevel = self.micLevel * 0.42 + norm * 0.58
                        }
                    }
                }
            }

            let initialIdx = currentAyahIdx
            let initialFromWord = currentFromRefWord
            let allowFreeStart = (initialFromWord == 1)

            streamTask = Task { [weak self] in
                guard let self else { return }
                var activeIdx = initialIdx
                var activeFromWord = initialFromWord
                var verseSoundStart = 0
                var auditedAyahIndices = Set<Int>()

                @MainActor func makeVerseState(_ idx: Int, fromWord: Int) -> (bundle: AyahBundle, ref: PronunciationReference, sites: [PronunciationSite], watcher: LivePronunciationWatcher) {
                    let b = self.ayahQueue[idx]
                    let slicedU = Phoneme.remainingUnits(b.refUnits, wordBar: self.wordBar, fromWord: fromWord)
                    let r = Phoneme.reference(from: slicedU, wordBar: self.wordBar)
                    let s = Phoneme.sites(from: b.refUnits, wordBar: self.wordBar).filter { $0.word >= fromWord }
                    let w = LivePronunciationWatcher(sites: s, omitUnit: self.omitUnitOnce, acoustics: self.acoustics)
                    return (b, r, s, w)
                }

                var vState = makeVerseState(activeIdx, fromWord: activeFromWord)
                self.watcher = vState.watcher
                var latestChunk: PronunciationChunk?

                for await rawChunk in session.chunks {
                    if Task.isCancelled || self.isStopping { break }
                    let chunk = Self.convertChunk(rawChunk)
                    latestChunk = chunk
                    self.frameWindow.update(chunk)
                    self.timingCoach?.update(chunk)

                    let lastSoundMs = chunk.sounds.last?.lastMs ?? 0
                    let pauseMs = max(0, chunk.endMs - lastSoundMs)

                    // 1. CONTINUOUS WORD-BY-WORD TRACKING ACROSS ALL VERSES ON PAGE (NEVER restarts mic!)
                    let align = ContinuousStreamAligner.align(
                        track: continuousTrack,
                        sounds: chunk.sounds,
                        allowFreeStart: allowFreeStart,
                        minConfidence: 0.36,
                        pauseMs: pauseMs,
                        minTrackIndex: self.furthestTrackIndex
                    )

                    if let align {
                        self.furthestTrackIndex = max(self.furthestTrackIndex, align.trackIndex)
                        if let bIdx = self.ayahQueue.firstIndex(where: { $0.surah == vState.bundle.surah && $0.ayah == align.verse }) {
                            let b = self.ayahQueue[bIdx]
                            let qIdx = max(0, min(b.qvpWords.count - 1, align.printedWord - 1))
                            let qWord = b.qvpWords[qIdx]
                            self.currentSurah = b.surah
                            self.currentAyah = b.ayah
                            if qWord.index != self.lastHighlightedWordIndex {
                                self.lastHighlightedWordIndex = qWord.index
                                self.totalWordsRecited += 1
                                self.lastWordProgressAt = Date()
                                self.talqinHintText = ""
                                self.coveredSurahs.insert(b.surah)
                                let vKey = "\(b.surah):\(b.ayah)"
                                if self.coveredVersesSet.insert(vKey).inserted {
                                    self.coveredVerses.append(vKey)
                                }
                                CoachHistoryStore.shared.recordWordClean(surah: b.surah, ayah: b.ayah, word: qWord.word)
                                self.onWordProgress?(qWord.index, b.surah, b.ayah)
                                self.updateLiveWordsTail(for: b, upToPrintedIdx: qIdx)
                            }

                            // Smooth IN-PLACE verse transition when reciter moves from verse N -> verse N+1!
                            if bIdx > activeIdx {
                                let prevStart = (activeIdx == initialIdx)
                                    ? max(verseSoundStart, LivePronunciationDetectors.pronunciationOnset(
                                        reference: vState.ref, sounds: chunk.sounds, settled: chunk.settled, allowOpeningFormula: allowFreeStart
                                    ))
                                    : verseSoundStart
                                let prevSliceAll = prevStart < chunk.sounds.count ? Array(chunk.sounds[prevStart...]) : []

                                // Final-word omission guard BEFORE leaving previous verse!
                                if activeIdx + 1 < self.ayahQueue.count,
                                   self.ayahQueue[activeIdx + 1].surah == vState.bundle.surah,
                                   LivePronunciationDetectors.omittedBeforeNextVerse(
                                       current: vState.ref,
                                       next: self.ayahQueue[activeIdx + 1].ref,
                                       sounds: prevSliceAll,
                                       nextStartsWithWasl: self.ayahQueue[activeIdx + 1].qvpWords.first.map { $0.text.hasPrefix("ٱل") || $0.text.hasPrefix("ال") } ?? false
                                   ) {
                                    let omitFinding = BrainFinding(
                                        kind: .word, check: "word_del", unit: 0,
                                        word: vState.bundle.ref.wordCount,
                                        experimental: false,
                                        fromMs: prevSliceAll.last.map { max(0, $0.firstMs - 600) },
                                        toMs: prevSliceAll.last?.lastMs
                                    )
                                    if await self.handleFinding(omitFinding, in: vState.bundle) { return }
                                }

                                // Audit the completed verse ONLY if not already audited right at its end!
                                if !auditedAyahIndices.contains(activeIdx) {
                                    auditedAyahIndices.insert(activeIdx)
                                    let cutEnd = max(prevStart, min(chunk.sounds.count, align.verseSoundOffset))
                                    let completedSlice = cutEnd > prevStart ? Array(chunk.sounds[prevStart..<cutEnd]) : []
                                    if !completedSlice.isEmpty,
                                       let endErr = self.runEndOfAyahAudit(
                                           sounds: completedSlice, chunk: chunk, sites: vState.sites,
                                           ref: vState.ref, bundle: vState.bundle, minWord: activeFromWord
                                       ) {
                                        if await self.handleFinding(endErr, in: vState.bundle) { return }
                                    }
                                }

                                // Advance IN PLACE — mic stays 100% open and uninterrupted!
                                self.versesCompletedCount += (bIdx - activeIdx)
                                activeIdx = bIdx
                                self.currentAyahIdx = bIdx
                                activeFromWord = 1
                                self.currentFromRefWord = 1
                                self.omitUnitOnce = nil
                                verseSoundStart = min(chunk.sounds.count, align.verseSoundOffset)
                                self.checkedVowelUnits.removeAll()
                                vState = makeVerseState(activeIdx, fromWord: 1)
                                self.watcher = vState.watcher
                            }
                        }
                    }

                    // 2. Slice sounds for the CURRENT active verse only and run full live vocal brain!
                    let baseOffset: Int
                    if activeIdx == initialIdx && verseSoundStart == 0 {
                        baseOffset = LivePronunciationDetectors.pronunciationOnset(
                            reference: vState.ref,
                            sounds: chunk.sounds,
                            settled: chunk.settled,
                            allowOpeningFormula: allowFreeStart
                        )
                    } else {
                        baseOffset = min(chunk.sounds.count, verseSoundStart)
                    }
                    let trimmedSounds = baseOffset > 0 ? Array(chunk.sounds.dropFirst(baseOffset)) : chunk.sounds
                    let trimmedSettled = max(0, chunk.settled - baseOffset)
                    // Fast-stable prefix: includes settled tokens PLUS high-confidence locked tokens just ahead of settled
                    // (cuts 500-800ms of decoder lookahead lag while keeping precision high!)
                    var fastSettled = trimmedSettled
                    while fastSettled + 1 < trimmedSounds.count && (trimmedSounds[fastSettled].confidence ?? 0) >= 0.82 {
                        fastSettled += 1
                    }
                    let trimmedChunk = PronunciationChunk(
                        sounds: trimmedSounds,
                        settled: fastSettled,
                        firstFrame: chunk.firstFrame,
                        endMs: chunk.endMs,
                        early: chunk.early,
                        final: chunk.final,
                        timing: chunk.timing,
                        qalqalah: chunk.qalqalah
                    )
                    let stableSounds = Array(trimmedSounds.prefix(fastSettled))

                    // 2a. Dual-head acoustic-corroborated live Lahn FIRST (so mispronunciations are reported as letter/vowel mistakes, NEVER misclassified as "Mot oublié"!)
                    if let liveErr = vState.watcher.feed(trimmedChunk, minimumWord: activeFromWord, endOfVerse: false) {
                        if await self.handleFinding(liveErr, in: vState.bundle) { return }
                    }

                    // 2b. Live internal vowel CTC fusion + Calibrated Madd / Qalqalah timing coach
                    if let f = self.runQuickTimingAndVowelAudit(chunk: trimmedChunk, stable: stableSounds, sites: vState.sites, bundle: vState.bundle, minWord: activeFromWord, final: false) {
                        if await self.handleFinding(f, in: vState.bundle) { return }
                    }

                    // 2c. Strict multi-word omission detector (ONLY fires for genuine skipped words after Lahn check!)
                    if stableSounds.count >= 5,
                       let omit = LivePronunciationDetectors.strictMultiWordOmission(reference: vState.ref, stable: stableSounds) {
                        let refWord = activeFromWord + omit.word - 1
                        let f = BrainFinding(
                            kind: .word, check: "word_del", unit: 0, word: refWord,
                            experimental: false,
                            fromMs: stableSounds.last.map { max(0, $0.firstMs - 700) },
                            toMs: stableSounds.last?.lastMs,
                            incomplete: omit.incomplete
                        )
                        if await self.handleFinding(f, in: vState.bundle) { return }
                    }

                    // 2d. INSTANT end-of-ayah audit RIGHT WHEN the current verse finishes (never wait until user is mid-next-verse!)
                    if let align, align.verseComplete,
                       align.verse == vState.bundle.ayah,
                       !auditedAyahIndices.contains(activeIdx),
                       fastSettled >= max(1, trimmedSounds.count - 1),
                       pauseMs >= 160 {
                        auditedAyahIndices.insert(activeIdx)
                        if let endErr = self.runEndOfAyahAudit(
                            sounds: trimmedSounds, chunk: trimmedChunk, sites: vState.sites,
                            ref: vState.ref, bundle: vState.bundle, minWord: activeFromWord
                        ) {
                            if await self.handleFinding(endErr, in: vState.bundle) { return }
                        }
                    }

                    // 2e. GHOST MASK HESITATION & AUTOMATIC TALQIN WATCHER:
                    // If masked and stalled > 2.6s -> record hesitation + show 1st-letter peek;
                    // If stalled > 4.6s -> softly whisper the next word (Talqin) automatically!
                    if self.hifdhMaskMode && self.mode == .teacher && pauseMs >= 2100 {
                        let stallSec = Date().timeIntervalSince(self.lastWordProgressAt)
                        let nextW: QvpWord? = {
                            if self.lastHighlightedWordIndex >= 0,
                               let pos = vState.bundle.qvpWords.firstIndex(where: { $0.index == self.lastHighlightedWordIndex }) {
                                if pos + 1 < vState.bundle.qvpWords.count { return vState.bundle.qvpWords[pos + 1] }
                                if activeIdx + 1 < self.ayahQueue.count { return self.ayahQueue[activeIdx + 1].qvpWords.first }
                            }
                            return vState.bundle.qvpWords.first
                        }()
                        if let nw = nextW {
                            if stallSec >= 2.6 && self.hesitationWordLogged != nw.index {
                                self.hesitationWordLogged = nw.index
                                self.hesitationsCount += 1
                                CoachHistoryStore.shared.recordWordHesitation(surah: nw.surah, ayah: nw.ayah, word: nw.word)
                                let firstChar = nw.text.prefix(2)
                                self.talqinHintText = "Indice : « \(firstChar)… »"
                            }
                            if stallSec >= 4.6 && self.autoWhisperWordLogged != nw.index {
                                self.autoWhisperWordLogged = nw.index
                                self.whisperNextWords(count: 1)
                                return
                            }
                        }
                    }

                    // 3. Only finish the page (or Rabt/Ikhtibar verse slice) when the VERY LAST verse is completed & paused!
                    if let align, align.verseComplete,
                       activeIdx == self.ayahQueue.count - 1,
                       fastSettled >= max(1, trimmedSounds.count - 1),
                       pauseMs >= 420 {
                        if !auditedAyahIndices.contains(activeIdx) {
                            auditedAyahIndices.insert(activeIdx)
                            if let endErr = self.runEndOfAyahAudit(
                                sounds: trimmedSounds, chunk: trimmedChunk, sites: vState.sites,
                                ref: vState.ref, bundle: vState.bundle, minWord: activeFromWord
                            ) {
                                if await self.handleFinding(endErr, in: vState.bundle) { return }
                            }
                        }
                        self.versesCompletedCount += 1
                        self.captureLastRecitationTake()
                        self.persistSessionToHistory()
                        let isRange = self.restrictedEndAyah != nil
                        self.dispatchWorkflow {
                            await self.teardownSession()
                            if isRange {
                                self.onRangeCompleted?()
                            } else {
                                self.onPageFinished?()
                            }
                        }
                        return
                    }
                }

                // Stream ended (silence > 4.5s or session limit)
                if !self.isStopping && !Task.isCancelled && self.finding == nil {
                    if self.mode == .exam {
                        self.stop(showExamSummaryIfExam: true)
                    } else if let lastChunk = latestChunk, !lastChunk.sounds.isEmpty {
                        let baseOff = (activeIdx == initialIdx && verseSoundStart == 0)
                            ? LivePronunciationDetectors.pronunciationOnset(reference: vState.ref, sounds: lastChunk.sounds, settled: lastChunk.settled, allowOpeningFormula: allowFreeStart)
                            : min(lastChunk.sounds.count, verseSoundStart)
                        let trimmed = baseOff > 0 ? Array(lastChunk.sounds.dropFirst(baseOff)) : lastChunk.sounds
                        if let f = self.runEndOfAyahAudit(
                            sounds: trimmed, chunk: lastChunk, sites: vState.sites,
                            ref: vState.ref, bundle: vState.bundle, minWord: activeFromWord
                        ) {
                            if await self.handleFinding(f, in: vState.bundle) { return }
                        }
                        self.dispatchWorkflow { await self.beginListeningFromCurrentPosition() }
                    } else {
                        self.dispatchWorkflow { await self.beginListeningFromCurrentPosition() }
                    }
                }
            }

            eventsTask = Task { [weak self] in
                for await ev in session.events {
                    if Task.isCancelled { break }
                    if case .ended(.error(let err)) = ev {
                        await MainActor.run {
                            self?.phase = .error("Session interrompue : \(err.localizedDescription)")
                        }
                    }
                }
            }
        } catch {
            phase = .error("Micro indisponible : \(error.localizedDescription)")
        }
    }

    private func runEndOfAyahAudit(
        sounds: [HeardSound],
        chunk: PronunciationChunk,
        sites: [PronunciationSite],
        ref: PronunciationReference,
        bundle: AyahBundle,
        minWord: Int
    ) -> BrainFinding? {
        guard !sounds.isEmpty else { return nil }
        // 1. Strict omission check over the complete verse
        if sounds.count >= 4,
           let omit = LivePronunciationDetectors.strictMultiWordOmission(reference: ref, stable: sounds) {
            let refWord = minWord + omit.word - 1
            return BrainFinding(
                kind: .word, check: "word_del", unit: 0, word: refWord,
                experimental: false,
                fromMs: sounds.last.map { max(0, $0.firstMs - 700) },
                toMs: sounds.last?.lastMs,
                incomplete: omit.incomplete
            )
        }
        // 2. End-of-verse substitution check (catches wrong final word like As-Samad instead of Ahad!)
        let endChunk = PronunciationChunk(
            sounds: sounds, settled: sounds.count,
            firstFrame: chunk.firstFrame, endMs: chunk.endMs,
            early: chunk.early, final: chunk.final,
            timing: chunk.timing, qalqalah: chunk.qalqalah
        )
        if let f = watcher?.feed(endChunk, minimumWord: minWord, endOfVerse: true) {
            return f
        }
        // 3. Final Madd / Qalqalah / live-vowel audit
        if let f = runQuickTimingAndVowelAudit(chunk: endChunk, stable: sounds, sites: sites, bundle: bundle, minWord: minWord, final: true) {
            return f
        }
        // 4. Full calibrated CTC dual-head audit (catches subtle Haraka vowel_sub / vowel_del / short_to_long / long_to_short!)
        if let m = model, let calibration,
           let firstMs = sounds.first?.firstMs, let lastMs = sounds.last?.lastMs, lastMs > firstMs,
           let win = frameWindow.range(fromMs: firstMs, toMs: lastMs, padding: 6) {
            let slicedUnits = Phoneme.remainingUnits(bundle.refUnits, wordBar: wordBar, fromWord: minWord)
            if !slicedUnits.isEmpty {
                let scored = QuranLabScorer.scoreTake(
                    units: slicedUnits,
                    finalHead: win.final,
                    earlyHead: win.early,
                    timingHead: nil,
                    gemHead: nil,
                    qalqalahHead: nil,
                    calibration: calibration,
                    context: m.defaultContext,
                    preset: preset,
                    allowExperimental: false,
                    timingRules: tajwidOptions,
                    annotations: bundle.annotations
                )
                if let hit = scored.first {
                    let mappedWord = minWord + hit.word - 1
                    return BrainFinding(
                        kind: hit.kind, check: hit.check,
                        unit: hit.unit, word: mappedWord,
                        experimental: hit.experimental,
                        expected: hit.expected, heard: hit.heard,
                        counts: hit.counts,
                        fromMs: firstMs + (hit.fromMs ?? 0),
                        toMs: firstMs + (hit.toMs ?? (lastMs - firstMs))
                    )
                }
            }
        }
        return nil
    }

    private func runQuickTimingAndVowelAudit(
        chunk: PronunciationChunk,
        stable: [HeardSound],
        sites: [PronunciationSite],
        bundle: AyahBundle,
        minWord: Int,
        final: Bool
    ) -> BrainFinding? {
        // A) Live internal vowel CTC fusion check (pronunciationLive.ts -> liveVowelWindows + scoreTake(liveVowel:))
        if let m = model, let calibration {
            let candidates = LivePronunciationDetectors.liveVowelWindows(sites: sites, stable: stable, alreadyChecked: checkedVowelUnits)
            for cand in candidates where cand.target.word >= minWord && cand.target.unit != omitUnitOnce {
                guard let win = frameWindow.range(fromMs: cand.startMs, toMs: cand.endMs) else { continue }
                checkedVowelUnits.insert(cand.target.unit)
                let hits = QuranLabScorer.scoreTake(
                    units: cand.units,
                    finalHead: win.final,
                    earlyHead: win.early,
                    timingHead: nil,
                    gemHead: nil,
                    qalqalahHead: nil,
                    calibration: calibration,
                    context: m.defaultContext,
                    preset: preset,
                    allowExperimental: false,
                    timingRules: tajwidOptions,
                    annotations: nil,
                    liveVowel: 1
                )
                if var first = hits.first {
                    first = BrainFinding(
                        kind: first.kind, check: first.check,
                        unit: cand.target.unit, word: cand.target.word,
                        experimental: first.experimental,
                        expected: cand.target.id, heard: first.heard,
                        fromMs: cand.startMs, toMs: cand.endMs
                    )
                    return first
                }
            }
        }

        // B) Calibrated live Madd & Qalqalah timing coach
        if let timingHit = timingCoach?.follow(
            sites: sites,
            sounds: stable,
            minWord: minWord,
            annotations: bundle.annotations,
            final: final
        ) {
            return timingHit
        }
        return nil
    }

    /// Returns true if the current listening stream was interrupted to enter Correction mode.
    private func handleFinding(_ rawFinding: BrainFinding, in bundle: AyahBundle) async -> Bool {
        let described = FrenchFindingDescriber.describe(rawFinding, units: bundle.refUnits) { id in
            (id >= 0 && id < self.tokenNames.count) ? self.tokenNames[id] : nil
        }

        let printedWordIdx = Phoneme.mapRefWordToPrinted(
            word: described.word,
            refWordCount: bundle.ref.wordCount,
            printedWordCount: bundle.qvpWords.count
        )
        let qIdx = max(0, min(bundle.qvpWords.count - 1, printedWordIdx - 1))
        let qWord = bundle.qvpWords[qIdx]

        // Extract instant WAV clip of the user's voice around the mistake (for Voice Compare!)
        let clipWav: Data? = {
            guard let ring = activeRingBuffer ?? lastRingBuffer else { return nil }
            let from = described.fromMs ?? 0
            let to = described.toMs ?? (from + 1200)
            return ring.wavSlice(fromMs: from, toMs: to)
        }()

        // Build 5-word RTL context strip around target word
        var ctx: [RawWordContextItem] = []
        if let pagePos = pageWords.firstIndex(where: { $0.index == qWord.index }) {
            let lo = max(0, pagePos - 2)
            let hi = min(pageWords.count - 1, pagePos + 2)
            for idx in lo...hi {
                let w = pageWords[idx]
                if Self.isAyahNumber(w.text) { continue }
                ctx.append(RawWordContextItem(id: w.index, text: w.text, isTarget: w.index == qWord.index))
            }
        }

        let kind: RawTeacherFinding.Kind
        let header: String
        let detail: String
        var timingCount: String? = nil

        switch described.kind {
        case .word:
            kind = .wordOmission
            header = described.incomplete ? "Mot incomplet" : "Mot oublié"
            detail = "Le mot « \(qWord.text) » a été sauté. Écoute le récitateur puis répète-le."
        case .haraka:
            kind = .lahnHaraka
            header = "Corrige la voyelle (Haraka)"
            detail = "Attendu : \(described.targetLabel) · Entendu : \(described.observedLabel)."
        case .letter:
            kind = .lahnLetter
            header = "Corrige le mot (Lahn)"
            detail = "Lettre attendue : \(described.targetGlyph ?? qWord.text) · Entendue : \(described.observedGlyph ?? "—")."
        case .qalqalah:
            kind = .qalqalah
            header = "Prononce la qalqala"
            detail = "Fais bien rebondir la lettre \(described.targetGlyph ?? "") dans « \(qWord.text) »."
        case .madd:
            kind = .madd
            header = "Allonge le madd"
            if let counts = described.counts, !counts.isEmpty {
                let cStr = counts.map(String.init).joined(separator: "–")
                timingCount = "\(cStr) temps"
                detail = "Durée attendue : \(described.targetLabel) (estimée : \(described.observedLabel))."
            } else {
                detail = "Respecte la prolongation sur « \(qWord.text) »."
            }
        case .shadda:
            kind = .shadda
            header = "Marque la shadda"
            detail = "Appuie sur la consonne redoublée \(described.targetGlyph ?? "") dans « \(qWord.text) »."
        }

        let snapshot = BrainFindingSnapshot(
            kind: described.kind, check: described.check,
            unit: described.unit, word: described.word,
            expected: described.expected, heard: described.heard,
            counts: described.counts, fromMs: described.fromMs, toMs: described.toMs,
            incomplete: described.incomplete
        )

        let uiFinding = RawTeacherFinding(
            id: UUID(),
            kind: kind,
            brainFinding: snapshot,
            wordIndex: qWord.index,
            surah: bundle.surah,
            ayah: bundle.ayah,
            wordInAyah: printedWordIdx,
            refWordInAyah: described.word,
            wordText: qWord.text,
            headerTitle: header,
            detailText: detail,
            expectedGlyph: described.targetGlyph ?? qWord.text,
            heardGlyph: described.observedGlyph ?? described.observedLabel,
            timingCountLabel: timingCount,
            contextWords: ctx,
            userClipWav: clipWav
        )

        let storedCategory: StoredFindingCategory = {
            switch described.kind {
            case .word: return .word
            case .haraka: return .haraka
            case .letter: return .letter
            case .qalqalah: return .qalqalah
            case .madd: return .madd
            case .shadda: return .shadda
            }
        }()
        let storedEntry = StoredCoachMistake(
            id: uiFinding.id.uuidString,
            surah: bundle.surah,
            ayah: bundle.ayah,
            word: printedWordIdx,
            wordCount: bundle.qvpWords.count,
            wordText: qWord.text,
            category: storedCategory,
            check: described.check,
            expectedGlyph: uiFinding.expectedGlyph,
            heardGlyph: uiFinding.heardGlyph,
            headerTitle: header,
            detailText: detail,
            counts: described.counts,
            heardCount: described.heard,
            status: .open,
            timestamp: Date().timeIntervalSince1970
        )

        // MODE EXAMEN: never interrupt! Log finding silently and keep reciting non-stop!
        if mode == .exam {
            let dedupKey = "\(bundle.surah):\(bundle.ayah):\(printedWordIdx):\(described.kind.rawValue)"
            if examLoggedKeys.insert(dedupKey).inserted {
                examFindings.append(uiFinding)
                examFindingsCount = examFindings.count
                sessionMistakes.append(storedEntry)
            }
            return false
        }

        // MAÎTRE CORANIQUE: launch correction in a FRESH non-cancelled Task (NEVER inside streamTask which teardown cancels!)
        notesCount += 1
        sessionMistakes.append(storedEntry)
        correctedWordIndices.insert(qWord.index)
        finding = uiFinding
        repeatPrompt = coach.language == .fr ? "Écoute bien…" : "استمع جيداً…"
        phase = .correctingAudio
        onWordMistake?(uiFinding)
        UINotificationFeedbackGenerator().notificationOccurred(.warning)

        // Build smart WordPracticeSpec (isolated OR in-context repeat)
        let sites = Phoneme.sites(from: bundle.refUnits, wordBar: wordBar)
        let nextText = (qIdx + 1 < bundle.qvpWords.count) ? bundle.qvpWords[qIdx + 1].text : ""
        self.repeatSpec = WordPracticeEngine.buildPractice(
            sites: sites,
            finding: described,
            wordText: qWord.text,
            nextWordText: nextText,
            precedingText: { refW in
                let p = Phoneme.mapRefWordToPrinted(word: refW, refWordCount: bundle.ref.wordCount, printedWordCount: bundle.qvpWords.count)
                return bundle.qvpWords[max(0, min(bundle.qvpWords.count - 1, p - 1))].text
            }
        )

        // Spawn fresh workflowTask OUTSIDE streamTask so teardownSession() does NOT cancel speakCorrection / URLSession!
        workflowTask?.cancel()
        workflowTask = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.teardownSession()
            try? await Task.sleep(nanoseconds: 45_000_000) // Snappy 45ms mic release before loud speaker playback
            guard !self.isStopping && !Task.isCancelled && self.finding?.id == uiFinding.id else { return }
            await self.startRepeatValidationLoop(for: uiFinding, in: bundle, attempt: 0)
        }
        return true
    }

    // MARK: - Intelligent Repeat Validation Loop + Seamless In-Breath Continuation

    private func startRepeatValidationLoop(for uiFinding: RawTeacherFinding, in bundle: AyahBundle, attempt: Int) async {
        await teardownSession()
        guard !isStopping, !Task.isCancelled, let m = model, finding?.id == uiFinding.id else { return }

        // 1. Virtual Sheikh speaks naturally + reciter word + ding; Classic plays reciter word directly!
        phase = .correctingAudio
        if coachStyle == .sheikh {
            await coach.speakCorrection(for: uiFinding, attempt: attempt)
        } else {
            coach.prepareForNewSequence()
            await coach.playReciterWord(surah: uiFinding.surah, ayah: uiFinding.ayah, wordInAyah: uiFinding.wordInAyah)
        }
        await coach.releaseAudioSessionForMic()
        guard !isStopping, !Task.isCancelled, finding?.id == uiFinding.id else { return }

        // 2. Open microphone for repetition — AND allow seamless uninterrupted continuation into next words!
        phase = .correctingListening
        repeatPrompt = coach.language == .fr
            ? "À toi — répète « \(uiFinding.wordText) » et continue…"
            : "جرّب الآن — أعد « \(uiFinding.wordText) » وواصل…"

        do {
            let mic = Microphone()
            let sampleStream = try await mic.samples()
            let rate = mic.sampleRate > 0 ? mic.sampleRate : 48_000
            let ring = VoiceRingBuffer()
            activeMic = mic
            activeRingBuffer = ring
            lastRingBuffer = ring

            var options = TajweedSessionOptions(context: m.defaultContext, endOnSilenceMs: 2600)
            options.sampleRate = rate
            let session = try await m.session(options: options)
            activeSession = session

            micPumpTask = Task.detached(priority: .userInitiated) { [weak self] in
                var lastMeterNs: UInt64 = 0
                for await samples in sampleStream {
                    if Task.isCancelled { break }
                    ring.append(samples, sampleRate: rate)
                    try? session.push(samples)
                    let nowNs = DispatchTime.now().uptimeNanoseconds
                    if nowNs &- lastMeterNs >= 40_000_000 && !samples.isEmpty {
                        lastMeterNs = nowNs
                        var sumSq: Double = 0
                        let step = max(1, samples.count / 128)
                        var n = 0
                        var idx = 0
                        while idx < samples.count {
                            let s = Double(samples[idx])
                            sumSq += s * s
                            n += 1
                            idx += step
                        }
                        let rms = sqrt(sumSq / Double(max(1, n)))
                        let norm = max(0.0, min(1.0, (rms - 0.008) * 6.5))
                        await MainActor.run { [weak self] in
                            guard let self else { return }
                            self.micLevel = self.micLevel * 0.42 + norm * 0.58
                        }
                    }
                }
            }

            streamTask = Task { [weak self] in
                guard let self else { return }
                var lastSounds: [HeardSound] = []
                var seamlessOffset: Int? = nil
                var seamlessTrack: ContinuousTrack? = nil
                var seamlessBundleIdx: Int = self.currentAyahIdx
                var seamlessRef: PronunciationReference? = nil
                var seamlessSites: [PronunciationSite] = []
                var seamlessMinWord: Int = 1

                for await rawChunk in session.chunks {
                    if Task.isCancelled || self.isStopping { break }
                    let chunk = Self.convertChunk(rawChunk)
                    lastSounds = chunk.sounds

                    // PHASE A: Waiting for corrected word match (instant validation on short pause OR continuation!)
                    if seamlessOffset == nil {
                        guard self.finding?.id == uiFinding.id else { break }
                        if let spec = self.repeatSpec {
                            let repLastMs = chunk.sounds.last?.lastMs ?? 0
                            let repPauseMs = max(0, chunk.endMs - repLastMs)
                            let res = WordPracticeEngine.matchRepeatedWord(
                                practice: spec,
                                sounds: chunk.sounds,
                                wordBar: self.wordBar,
                                final: repPauseMs >= 420 && chunk.sounds.count >= 2,
                                pauseMs: repPauseMs
                            )
                            if case .matched(_, let consumed) = res {
                                // Word succeeded! Clear banner & keep amber history marker on the word
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                                if let mIdx = self.sessionMistakes.lastIndex(where: { $0.id == uiFinding.id.uuidString }) {
                                    self.sessionMistakes[mIdx].status = .corrected
                                }
                                self.finding = nil
                                self.repeatPrompt = ""
                                self.phase = .listening
                                self.lastWordProgressAt = Date()
                                self.onValidatedWord?(uiFinding.wordIndex)

                                // Advance target pointer to the word immediately following the corrected word
                                let nextRefWord = uiFinding.refWordInAyah + 1
                                if nextRefWord <= bundle.ref.wordCount {
                                    self.currentFromRefWord = nextRefWord
                                } else {
                                    self.versesCompletedCount += 1
                                    self.currentAyahIdx += 1
                                    self.currentFromRefWord = 1
                                }
                                self.omitUnitOnce = nil

                                if self.currentAyahIdx >= self.ayahQueue.count {
                                    await self.teardownSession()
                                    self.onPageFinished?()
                                    return
                                }

                                // Switch THIS EXACT LIVE MIC STREAM seamlessly into continuous tracking from `consumed`!
                                seamlessOffset = consumed
                                seamlessBundleIdx = self.currentAyahIdx
                                seamlessMinWord = self.currentFromRefWord
                                let nextB = self.ayahQueue[seamlessBundleIdx]
                                self.currentSurah = nextB.surah
                                self.currentAyah = nextB.ayah
                                var inputs: [VerseTrackInput] = []
                                for idx in seamlessBundleIdx..<min(self.ayahQueue.count, seamlessBundleIdx + 4) {
                                    let b = self.ayahQueue[idx]
                                    if b.surah != nextB.surah { break }
                                    inputs.append(VerseTrackInput(
                                        verse: b.ayah,
                                        units: b.refUnits,
                                        printedWordCount: b.qvpWords.count,
                                        fromWord: (idx == seamlessBundleIdx) ? seamlessMinWord : 1
                                    ))
                                }
                                seamlessTrack = ContinuousStreamAligner.buildTrack(inputs, wordBar: self.wordBar)
                                let slicedU = Phoneme.remainingUnits(nextB.refUnits, wordBar: self.wordBar, fromWord: seamlessMinWord)
                                seamlessRef = Phoneme.reference(from: slicedU, wordBar: self.wordBar)
                                seamlessSites = Phoneme.sites(from: nextB.refUnits, wordBar: self.wordBar).filter { $0.word >= seamlessMinWord }
                                self.furthestTrackIndex = 0
                                self.acoustics.reset()
                                self.frameWindow.reset()
                                self.checkedVowelUnits.removeAll()
                                self.watcher = LivePronunciationWatcher(sites: seamlessSites, omitUnit: nil, acoustics: self.acoustics)
                                self.timingCoach = TajwidTimingCoach(
                                    calibration: self.calibration,
                                    context: m.defaultContext,
                                    preset: self.preset,
                                    settings: self.tajwidOptions,
                                    pace: self.pace
                                )
                            }
                        }
                        if seamlessOffset == nil { continue }
                    }

                    // PHASE B: Seamless uninterrupted continuation in the same breath!
                    guard let dropN = seamlessOffset, let sTrack = seamlessTrack,
                          seamlessBundleIdx < self.ayahQueue.count else { break }
                    let contSounds = chunk.sounds.count > dropN ? Array(chunk.sounds.dropFirst(dropN)) : []
                    let contSettled = max(0, chunk.settled - dropN)
                    if contSounds.isEmpty { continue }

                    self.frameWindow.update(chunk)
                    self.timingCoach?.update(chunk)
                    let contChunk = PronunciationChunk(
                        sounds: contSounds, settled: contSettled,
                        firstFrame: chunk.firstFrame, endMs: chunk.endMs,
                        early: chunk.early, final: chunk.final,
                        timing: chunk.timing, qalqalah: chunk.qalqalah
                    )
                    let contStable = Array(contSounds.prefix(contSettled))
                    let activeB = self.ayahQueue[seamlessBundleIdx]

                    // Keep full vocal brain active FIRST during seamless continuation (Lahn before omission!)
                    if let liveErr = self.watcher?.feed(contChunk, minimumWord: seamlessMinWord, endOfVerse: false) {
                        if await self.handleFinding(liveErr, in: activeB) { return }
                    }
                    if let f = self.runQuickTimingAndVowelAudit(chunk: contChunk, stable: contStable, sites: seamlessSites, bundle: activeB, minWord: seamlessMinWord, final: false) {
                        if await self.handleFinding(f, in: activeB) { return }
                    }
                    if let sRef = seamlessRef, contStable.count >= 5,
                       let omit = LivePronunciationDetectors.strictMultiWordOmission(reference: sRef, stable: contStable) {
                        let refW = seamlessMinWord + omit.word - 1
                        let f = BrainFinding(kind: .word, check: "word_del", unit: 0, word: refW, experimental: false, fromMs: contStable.last.map { max(0, $0.firstMs - 700) }, toMs: contStable.last?.lastMs, incomplete: omit.incomplete)
                        if await self.handleFinding(f, in: activeB) { return }
                    }

                    let lastMs = contSounds.last?.lastMs ?? 0
                    let contPauseMs = max(0, chunk.endMs - lastMs)
                    if let align = ContinuousStreamAligner.align(
                        track: sTrack,
                        sounds: contSounds,
                        allowFreeStart: false,
                        minConfidence: 0.40,
                        pauseMs: contPauseMs,
                        minTrackIndex: self.furthestTrackIndex
                    ) {
                        self.furthestTrackIndex = max(self.furthestTrackIndex, align.trackIndex)
                        if let bIdx = self.ayahQueue.firstIndex(where: { $0.surah == activeB.surah && $0.ayah == align.verse }) {
                            let b = self.ayahQueue[bIdx]
                            let qIdx = max(0, min(b.qvpWords.count - 1, align.printedWord - 1))
                            let qWord = b.qvpWords[qIdx]
                            self.currentSurah = b.surah
                            self.currentAyah = b.ayah
                            if qWord.index != self.lastHighlightedWordIndex {
                                self.lastHighlightedWordIndex = qWord.index
                                self.totalWordsRecited += 1
                                self.lastWordProgressAt = Date()
                                self.talqinHintText = ""
                                self.coveredSurahs.insert(b.surah)
                                let vKey = "\(b.surah):\(b.ayah)"
                                if self.coveredVersesSet.insert(vKey).inserted {
                                    self.coveredVerses.append(vKey)
                                }
                                CoachHistoryStore.shared.recordWordClean(surah: b.surah, ayah: b.ayah, word: qWord.word)
                                self.onWordProgress?(qWord.index, b.surah, b.ayah)
                                self.updateLiveWordsTail(for: b, upToPrintedIdx: qIdx)
                            }
                            if bIdx > seamlessBundleIdx {
                                self.versesCompletedCount += 1
                                self.currentAyahIdx = bIdx
                                self.currentFromRefWord = 1
                                self.dispatchWorkflow { await self.beginListeningFromCurrentPosition() }
                                return
                            } else if align.verseComplete && bIdx == seamlessBundleIdx && contSettled >= max(1, contSounds.count - 1) && contPauseMs >= 260 {
                                if let sRef = seamlessRef, let endErr = self.runEndOfAyahAudit(
                                    sounds: contSounds, chunk: contChunk, sites: seamlessSites,
                                    ref: sRef, bundle: activeB, minWord: seamlessMinWord
                                ) {
                                    if await self.handleFinding(endErr, in: activeB) { return }
                                }
                                self.versesCompletedCount += 1
                                self.currentAyahIdx += 1
                                self.currentFromRefWord = 1
                                self.dispatchWorkflow { await self.beginListeningFromCurrentPosition() }
                                return
                            }
                        }
                    }
                }

                // Silence reached:
                guard !self.isStopping && !Task.isCancelled else { return }
                if seamlessOffset != nil {
                    self.dispatchWorkflow { await self.beginListeningFromCurrentPosition() }
                    return
                }
                guard self.finding?.id == uiFinding.id else { return }
                if let spec = self.repeatSpec {
                    let res = WordPracticeEngine.matchRepeatedWord(practice: spec, sounds: lastSounds, wordBar: self.wordBar, final: true)
                    if case .matched = res {
                        self.dispatchWorkflow { await self.validateCorrectedWord(uiFinding, in: bundle) }
                        return
                    }
                }
                // Retry failed -> concise escalating Sheikh correction on a fresh workflowTask!
                self.dispatchWorkflow { await self.startRepeatValidationLoop(for: uiFinding, in: bundle, attempt: attempt + 1) }
            }
        } catch {
            phase = .error("Micro indisponible pendant la répétition : \(error.localizedDescription)")
        }
    }

    private func validateCorrectedWord(_ uiFinding: RawTeacherFinding, in bundle: AyahBundle) async {
        await teardownSession()
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        phase = .validatedFlash
        finding = nil
        repeatPrompt = ""
        onValidatedWord?(uiFinding.wordIndex)

        try? await Task.sleep(nanoseconds: 550_000_000)
        guard !isStopping else { return }

        // Resume cleanly right after the validated word (or next ayah if it was the last word)
        let nextRefWord = uiFinding.refWordInAyah + 1
        if nextRefWord <= bundle.ref.wordCount {
            currentFromRefWord = nextRefWord
            omitUnitOnce = nil
        } else {
            versesCompletedCount += 1
            currentAyahIdx += 1
            currentFromRefWord = 1
            omitUnitOnce = nil
        }

        if currentAyahIdx < ayahQueue.count {
            await beginListeningFromCurrentPosition()
        } else {
            finishQueueOrRange()
        }
    }

    private func finishQueueOrRange() {
        captureLastRecitationTake()
        persistSessionToHistory()
        if restrictedEndAyah != nil {
            onRangeCompleted?()
        } else {
            onPageFinished?()
        }
    }

    // MARK: - Helpers

    private func updateLiveWordsTail(for bundle: AyahBundle, upToPrintedIdx: Int) {
        let lo = max(0, upToPrintedIdx - 3)
        liveWordsTail = bundle.qvpWords[lo...upToPrintedIdx].map(\.text)
    }

    private func teardownSession() async {
        streamTask?.cancel(); streamTask = nil
        eventsTask?.cancel(); eventsTask = nil
        micPumpTask?.cancel(); micPumpTask = nil
        activeMic?.stop(); activeMic = nil
        if let s = activeSession {
            activeSession = nil
            await s.cancel()
        }
        activeRingBuffer = nil
    }

    private func playReciterWordAudio(surah: Int, ayah: Int, wordInAyah: Int, completion: @escaping () -> Void) {
        stopAudioPlayback()
        let urlStr = String(format: "https://audio.qurancdn.com/wbw/%03d_%03d_%03d.mp3", surah, ayah, wordInAyah)
        guard let url = URL(string: urlStr) else {
            completion()
            return
        }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {}

        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        audioPlayer = player
        isPlayingReciter = true

        var completed = false
        let finishOnce = { [weak self] in
            guard !completed else { return }
            completed = true
            Task { @MainActor [weak self] in
                self?.isPlayingReciter = false
                if let obs = self?.audioEndObserver {
                    NotificationCenter.default.removeObserver(obs)
                    self?.audioEndObserver = nil
                }
                completion()
            }
        }

        audioEndObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { _ in finishOnce() }

        player.play()
        // Fallback timeout in case network is slow/offline
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4) { finishOnce() }
    }

    private func stopAudioPlayback() {
        audioPlayer?.pause()
        audioPlayer = nil
        clipPlayer?.stop()
        clipPlayer = nil
        isPlayingReciter = false
        isPlayingUserClip = false
        if let obs = audioEndObserver {
            NotificationCenter.default.removeObserver(obs)
            audioEndObserver = nil
        }
    }

    private func requestMicPermission() async -> Bool {
        await withCheckedContinuation { cont in
            AVAudioApplication.requestRecordPermission { granted in
                cont.resume(returning: granted)
            }
        }
    }

    private static func convertChunk(_ raw: TajweedChunk) -> PronunciationChunk {
        let sounds = raw.decoded.tokens.map { tok in
            HeardSound(id: tok.id, firstMs: tok.firstMs, lastMs: tok.lastMs, confidence: tok.confidence.map { Double($0) })
        }
        func head(_ name: String) -> QuranLabHead? {
            guard let h = raw.heads[name] else { return nil }
            return QuranLabHead(frames: h.frames, classes: h.classes, values: h.values)
        }
        return PronunciationChunk(
            sounds: sounds,
            settled: raw.decoded.settled,
            firstFrame: raw.firstFrame,
            endMs: raw.endMs,
            early: head("inter1_log_probs"),
            final: head("log_probs"),
            timing: head("timing_log_probs"),
            qalqalah: head("attr_qalqalah")
        )
    }

    private static func isAyahNumber(_ s: String) -> Bool {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return false }
        return t.unicodeScalars.allSatisfy { u in
            (u.value >= 0x0660 && u.value <= 0x0669) || (u.value >= 0x06F0 && u.value <= 0x06F9) || u.value == 0x06DD
        }
    }
}
