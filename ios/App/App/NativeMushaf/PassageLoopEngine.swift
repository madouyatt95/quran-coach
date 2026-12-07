// PassageLoopEngine — Flagship Word-to-Word & Verse Loop Audio Engine
// Supports:
// - Exact word-to-word range selection across 1 or multiple verses on the Mushaf!
// - Precision segment slicing from Quran.com recitations API (continuous natural voice with liaisons!)
//   with automatic word-by-word MP3 fallback when timings are unavailable or offline!
// - Full playback speed control from 0.50x to 1.50x (AVAudioPlayer enableRate + real-time rate updates!)
// - Custom repetition counts: 1x, 3x, 5x, 7x, 10x, 20x, or Infinity (0 = ∞)
// - "Écoute, puis répète" guided pause countdown after each loop iteration
// - Real-time active word highlighting on the Mushaf during playback!
import AVFoundation
import Foundation
import QvpKit

struct LoopWordAnchor: Equatable, Hashable {
    let surah: Int
    let ayah: Int
    let wordInAyah: Int
    let wordIndex: Int   // QvpWord.index on current page
    let text: String
}

struct LoopSegmentTiming: Equatable {
    let wordInAyah: Int
    let startSec: Double
    let endSec: Double
}

struct VerseTimingBundle {
    let audioURL: URL
    let segments: [LoopSegmentTiming]
}

@MainActor
final class PassageLoopEngine: NSObject, ObservableObject, AVAudioPlayerDelegate {
    static let speedPresets: [Float] = [0.5, 0.75, 0.85, 1.0, 1.15, 1.25, 1.5]
    /// 0 means infinite (∞)
    static let repeatPresets: [Int] = [1, 3, 5, 7, 10, 20, 0]

    @Published var isSelectingRange: Bool = false
    @Published var startAnchor: LoopWordAnchor? = nil
    @Published var endAnchor: LoopWordAnchor? = nil
    @Published var selectedWords: [LoopWordAnchor] = []

    @Published var isPlaying: Bool = false
    @Published var isPaused: Bool = false
    @Published var isLoadingAudio: Bool = false
    @Published var errorMessage: String? = nil

    @Published var playbackRate: Float = 1.0 {
        didSet {
            let clamped = max(0.5, min(1.5, playbackRate))
            if abs(clamped - playbackRate) > 0.001 { playbackRate = clamped; return }
            UserDefaults.standard.set(Double(clamped), forKey: "quranCoach.loopRate")
            if let p = player, p.isPlaying {
                p.enableRate = true
                p.rate = clamped
            }
        }
    }
    /// 0 = ∞ (infinite loop)
    @Published var targetRepetitions: Int = 3 {
        didSet { UserDefaults.standard.set(targetRepetitions, forKey: "quranCoach.loopReps") }
    }
    @Published var currentIteration: Int = 0
    @Published var listenThenRepeat: Bool = false {
        didSet { UserDefaults.standard.set(listenThenRepeat, forKey: "quranCoach.listenThenRepeat") }
    }
    @Published var wholeVersesMode: Bool = false

    /// Live pause countdown when "Écoute, puis répète" is active
    @Published var repeatPauseRemaining: Double = 0.0
    @Published var repeatPauseTotal: Double = 0.0
    @Published var isInRepeatPause: Bool = false

    /// Currently spoken word highlighted live on the Mushaf!
    @Published var activePlayingWord: LoopWordAnchor? = nil

    private var loopTask: Task<Void, Never>?
    private var player: AVAudioPlayer?
    private var playbackEndContinuation: CheckedContinuation<Void, Never>?
    private var timingCache: [String: VerseTimingBundle] = [:]
    private var mp3Cache: [String: Data] = [:]
    private var isStopping = false

    override init() {
        super.init()
        let savedRate = UserDefaults.standard.double(forKey: "quranCoach.loopRate")
        if savedRate >= 0.5 && savedRate <= 1.5 {
            self.playbackRate = Float(savedRate)
        }
        if UserDefaults.standard.object(forKey: "quranCoach.loopReps") != nil {
            self.targetRepetitions = UserDefaults.standard.integer(forKey: "quranCoach.loopReps")
        }
        self.listenThenRepeat = UserDefaults.standard.bool(forKey: "quranCoach.listenThenRepeat")
    }

    var hasSelection: Bool { !selectedWords.isEmpty }

    var isActiveOrSelecting: Bool {
        isSelectingRange || hasSelection || isPlaying
    }

    var selectedWordRangeSummary: String {
        guard let first = selectedWords.first, let last = selectedWords.last else {
            return "Touche le 1er mot puis le dernier mot"
        }
        if first == last {
            return "v.\(first.ayah) · mot \(first.wordInAyah) (« \(first.text) »)"
        }
        if first.surah == last.surah && first.ayah == last.ayah {
            return "v.\(first.ayah) · mots \(first.wordInAyah)–\(last.wordInAyah) (\(selectedWords.count) mots)"
        }
        return "v.\(first.ayah):\(first.wordInAyah) → v.\(last.ayah):\(last.wordInAyah) (\(selectedWords.count) mots)"
    }

    static func repeatLabel(_ reps: Int) -> String {
        reps <= 0 ? "∞" : "\(reps)×"
    }

    static func speedLabel(_ rate: Float) -> String {
        let rounded = (rate * 100).rounded() / 100
        if abs(rounded - 1.0) < 0.01 { return "1×" }
        if abs(rounded - 0.5) < 0.01 { return "0,5×" }
        if abs(rounded - 1.5) < 0.01 { return "1,5×" }
        return String(format: "%.2g×", rounded).replacingOccurrences(of: ".", with: ",")
    }

    // MARK: - Word-to-Word Selection Controls

    func beginSelection(startingAt word: QvpWord? = nil, pageWords: [QvpWord] = []) {
        stopPlayback()
        errorMessage = nil
        isSelectingRange = true
        if let w = word {
            let anchor = LoopWordAnchor(surah: w.surah, ayah: w.ayah, wordInAyah: w.word, wordIndex: w.index, text: w.text)
            startAnchor = anchor
            endAnchor = anchor
            selectedWords = [anchor]
        } else {
            startAnchor = nil
            endAnchor = nil
            selectedWords = []
        }
    }

    /// Selects an entire verse immediately for looping (e.g. from Long-Press or Duo Companion!)
    func selectWholeVerse(surah: Int, ayah: Int, pageWords: [QvpWord]) {
        stopPlayback()
        errorMessage = nil
        let words = pageWords.filter { $0.surah == surah && $0.ayah == ayah }
        guard !words.isEmpty else { return }
        let anchors = words.map { LoopWordAnchor(surah: $0.surah, ayah: $0.ayah, wordInAyah: $0.word, wordIndex: $0.index, text: $0.text) }
        isSelectingRange = false
        startAnchor = anchors.first
        endAnchor = anchors.last
        selectedWords = anchors
    }

    /// Handles a tap on any word while in selection mode (1st tap = start, 2nd tap = end, 3rd tap = start fresh!)
    func handleSelectionTap(_ word: QvpWord, pageWords: [QvpWord]) {
        let tapped = LoopWordAnchor(surah: word.surah, ayah: word.ayah, wordInAyah: word.word, wordIndex: word.index, text: word.text)
        errorMessage = nil

        guard let start = startAnchor else {
            startAnchor = tapped
            endAnchor = tapped
            selectedWords = [tapped]
            return
        }

        // If user already finalized a multi-word range, tapping starts a fresh range cleanly
        if let end = endAnchor, end != start && !isSelectingRange {
            startAnchor = tapped
            endAnchor = tapped
            selectedWords = [tapped]
            isSelectingRange = true
            return
        }

        // Compute ordered range from pageWords between start and tapped!
        let ordered = pageWords.filter { w in
            let lo = min(start.wordIndex, tapped.wordIndex)
            let hi = max(start.wordIndex, tapped.wordIndex)
            return w.index >= lo && w.index <= hi
        }
        guard !ordered.isEmpty else {
            startAnchor = tapped
            endAnchor = tapped
            selectedWords = [tapped]
            return
        }

        let anchors = ordered.map { LoopWordAnchor(surah: $0.surah, ayah: $0.ayah, wordInAyah: $0.word, wordIndex: $0.index, text: $0.text) }
        startAnchor = anchors.first
        endAnchor = anchors.last
        selectedWords = anchors
        isSelectingRange = false
    }

    func clearSelection() {
        stopPlayback()
        isSelectingRange = false
        startAnchor = nil
        endAnchor = nil
        selectedWords = []
        errorMessage = nil
    }

    // MARK: - Loop Playback Engine (0.5x–1.5x, N/∞ repeats, Listen->Repeat Pause, Live Word Tracking!)

    func togglePlayPause(reciter: ReciterChoice) {
        if isPlaying && !isPaused {
            pausePlayback()
        } else if isPlaying && isPaused {
            resumePlayback()
        } else {
            startLoop(reciter: reciter)
        }
    }

    func pausePlayback() {
        isPaused = true
        player?.pause()
    }

    func resumePlayback() {
        isPaused = false
        if let p = player {
            p.enableRate = true
            p.rate = playbackRate
            p.play()
        }
    }

    func stopPlayback() {
        isStopping = true
        loopTask?.cancel()
        loopTask = nil
        stopCurrentPlayer()
        isPlaying = false
        isPaused = false
        isLoadingAudio = false
        isInRepeatPause = false
        repeatPauseRemaining = 0
        repeatPauseTotal = 0
        activePlayingWord = nil
        currentIteration = 0
    }

    func skipRepeatPause() {
        repeatPauseRemaining = 0
    }

    func startLoop(reciter: ReciterChoice) {
        guard !selectedWords.isEmpty else { return }
        stopPlayback()
        isStopping = false
        errorMessage = nil
        isPlaying = true
        isPaused = false
        currentIteration = 0

        let snapshotWords = selectedWords
        // Group consecutive selected words by (surah, ayah)
        var verseSlices: [(surah: Int, ayah: Int, words: [LoopWordAnchor])] = []
        for w in snapshotWords {
            if let last = verseSlices.last, last.surah == w.surah && last.ayah == w.ayah {
                verseSlices[verseSlices.count - 1].words.append(w)
            } else {
                verseSlices.append((w.surah, w.ayah, [w]))
            }
        }

        loopTask = Task { [weak self] in
            guard let self else { return }
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
                try session.setActive(true)
            } catch {}

            var iter = 0
            while !Task.isCancelled && !self.isStopping {
                let target = self.targetRepetitions
                if target > 0 && iter >= target { break }
                iter += 1
                self.currentIteration = iter

                var passDurationSec: Double = 0

                for slice in verseSlices {
                    if Task.isCancelled || self.isStopping { break }
                    let playedSec = await self.playVerseSlice(
                        surah: slice.surah,
                        ayah: slice.ayah,
                        words: slice.words,
                        reciter: reciter,
                        forceWholeVerse: self.wholeVersesMode
                    )
                    passDurationSec += playedSec
                }

                if Task.isCancelled || self.isStopping { break }

                // "Écoute, puis répète": guided pause proportional to what was just played!
                if self.listenThenRepeat && passDurationSec > 0.2 {
                    let waitSec = max(2.0, min(18.0, passDurationSec * 1.15 + 0.8))
                    await self.runRepeatCountdown(seconds: waitSec)
                } else {
                    // Clean natural breath between loops
                    try? await Task.sleep(nanoseconds: 320_000_000)
                }
            }

            if !self.isStopping {
                self.isPlaying = false
                self.isPaused = false
                self.activePlayingWord = nil
                self.isInRepeatPause = false
            }
        }
    }

    // MARK: - Precision Word-Sliced Verse Playback (with Automatic Offline & WBW Fallback)

    private func playVerseSlice(
        surah: Int,
        ayah: Int,
        words: [LoopWordAnchor],
        reciter: ReciterChoice,
        forceWholeVerse: Bool
    ) async -> Double {
        guard let firstW = words.first, let lastW = words.last else { return 0 }

        // 1. If whole-verse mode or offline pack is available and entire verse is selected, play continuous verse MP3 directly!
        let isSingleWord = (words.count == 1)
        if !forceWholeVerse {
            // Try Quran.com exact word-segment timings for seamless natural recitation with Tajwid liaisons!
            self.isLoadingAudio = true
            let timingBundle = await fetchVerseTimings(surah: surah, ayah: ayah, reciter: reciter)
            self.isLoadingAudio = false
            if Task.isCancelled || isStopping { return 0 }

            if let bundle = timingBundle,
               let startSeg = bundle.segments.first(where: { $0.wordInAyah == firstW.wordInAyah }),
               let endSeg = bundle.segments.first(where: { $0.wordInAyah == lastW.wordInAyah }),
               endSeg.endSec > startSeg.startSec + 0.06 {
                let sliceStart = max(0, startSeg.startSec - 0.04)
                let sliceEnd = endSeg.endSec + 0.06
                if let audioData = await fetchMP3Data(url: bundle.audioURL, cacheKey: "qcom_\(reciter.rawValue)_\(surah)_\(ayah)") {
                    let played = await playDataSlice(
                        data: audioData,
                        fromSec: sliceStart,
                        toSec: sliceEnd,
                        words: words,
                        segments: bundle.segments
                    )
                    if played > 0 { return played }
                }
            }
        }

        // 2. If single word or multi-word without segment timings -> crisp word-by-word playback with live highlight!
        if !forceWholeVerse && (isSingleWord || words.count <= 6) {
            var totalSec: Double = 0
            for w in words {
                if Task.isCancelled || isStopping { break }
                while isPaused && !Task.isCancelled && !isStopping {
                    try? await Task.sleep(nanoseconds: 80_000_000)
                }
                activePlayingWord = w
                let code = String(format: "%03d_%03d_%03d", w.surah, w.ayah, w.wordInAyah)
                if let url = URL(string: "https://audio.qurancdn.com/wbw/\(code).mp3"),
                   let data = await fetchMP3Data(url: url, cacheKey: "wbw_\(code)") {
                    totalSec += await playFullData(data)
                }
            }
            if totalSec > 0 { return totalSec }
        }

        // 3. Whole-verse fallback (checks OfflineAudioPackManager disk cache first, then EveryAyah!)
        activePlayingWord = firstW
        let verseData: Data?
        if let local = OfflineAudioPackManager.shared.cachedAudioData(reciter: reciter, surah: surah, ayah: ayah) {
            verseData = local
        } else if let url = reciter.ayahAudioURL(surah: surah, ayah: ayah) {
            self.isLoadingAudio = true
            verseData = await fetchMP3Data(url: url, cacheKey: "ea_\(reciter.rawValue)_\(surah)_\(ayah)")
            self.isLoadingAudio = false
        } else {
            verseData = nil
        }

        guard let verseData else {
            self.errorMessage = "Audio indisponible hors ligne — télécharge la sourate dans Packs hors-ligne."
            return 0
        }
        return await playFullDataWithProportionalTracking(verseData, words: words)
    }

    private func playDataSlice(
        data: Data,
        fromSec: Double,
        toSec: Double,
        words: [LoopWordAnchor],
        segments: [LoopSegmentTiming]
    ) async -> Double {
        stopCurrentPlayer()
        do {
            let p = try AVAudioPlayer(data: data)
            p.volume = 1.0
            p.enableRate = true
            p.rate = playbackRate
            p.prepareToPlay()
            let clampedStart = max(0, min(p.duration - 0.05, fromSec))
            let clampedEnd = max(clampedStart + 0.08, min(p.duration, toSec))
            p.currentTime = clampedStart
            self.player = p
            guard p.play() else { return 0 }

            while !Task.isCancelled && !isStopping {
                if isPaused {
                    if p.isPlaying { p.pause() }
                    try? await Task.sleep(nanoseconds: 60_000_000)
                    continue
                } else if !p.isPlaying && p.currentTime < clampedEnd - 0.03 {
                    p.rate = playbackRate
                    p.play()
                }

                let t = p.currentTime
                // Live word-by-word highlight synced to exact audio position!
                if let seg = segments.first(where: { t >= $0.startSec - 0.04 && t <= $0.endSec + 0.04 }),
                   let matched = words.first(where: { $0.wordInAyah == seg.wordInAyah }) {
                    if activePlayingWord?.wordIndex != matched.wordIndex {
                        activePlayingWord = matched
                    }
                }
                if t >= clampedEnd || !p.isPlaying {
                    break
                }
                try? await Task.sleep(nanoseconds: 35_000_000)
            }
            p.stop()
            self.player = nil
            return max(0.2, (clampedEnd - clampedStart) / Double(max(0.5, playbackRate)))
        } catch {
            return 0
        }
    }

    private func playFullData(_ data: Data) async -> Double {
        stopCurrentPlayer()
        do {
            let p = try AVAudioPlayer(data: data)
            p.volume = 1.0
            p.enableRate = true
            p.rate = playbackRate
            p.delegate = self
            p.prepareToPlay()
            self.player = p
            let dur = p.duration / Double(max(0.5, playbackRate))
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                self.playbackEndContinuation = cont
                if !p.play() {
                    self.finishPlayerContinuation()
                }
            }
            return dur
        } catch {
            return 0
        }
    }

    private func playFullDataWithProportionalTracking(_ data: Data, words: [LoopWordAnchor]) async -> Double {
        stopCurrentPlayer()
        do {
            let p = try AVAudioPlayer(data: data)
            p.volume = 1.0
            p.enableRate = true
            p.rate = playbackRate
            p.prepareToPlay()
            self.player = p
            guard p.play() else { return 0 }
            let totalDur = max(0.2, p.duration)
            while !Task.isCancelled && !isStopping {
                if isPaused {
                    if p.isPlaying { p.pause() }
                    try? await Task.sleep(nanoseconds: 60_000_000)
                    continue
                }
                if !p.isPlaying { break }
                if !words.isEmpty {
                    let frac = max(0.0, min(0.999, p.currentTime / totalDur))
                    let idx = Int(frac * Double(words.count))
                    if activePlayingWord?.wordIndex != words[idx].wordIndex {
                        activePlayingWord = words[idx]
                    }
                }
                try? await Task.sleep(nanoseconds: 55_000_000)
            }
            p.stop()
            self.player = nil
            return totalDur / Double(max(0.5, playbackRate))
        } catch {
            return 0
        }
    }

    private func runRepeatCountdown(seconds: Double) async {
        activePlayingWord = nil
        isInRepeatPause = true
        repeatPauseTotal = seconds
        repeatPauseRemaining = seconds
        let step: Double = 0.1
        while repeatPauseRemaining > 0 && !Task.isCancelled && !isStopping {
            if !isPaused {
                repeatPauseRemaining = max(0, repeatPauseRemaining - step)
            }
            try? await Task.sleep(nanoseconds: UInt64(step * 1_000_000_000))
        }
        isInRepeatPause = false
        repeatPauseRemaining = 0
    }

    // MARK: - Quran.com Word Timing & Audio Fetchers (Cached)

    private func fetchVerseTimings(surah: Int, ayah: Int, reciter: ReciterChoice) async -> VerseTimingBundle? {
        let key = "\(reciter.quranComReciterId)_\(surah)_\(ayah)"
        if let hit = timingCache[key] { return hit }
        guard let url = URL(string: "https://api.qurancdn.com/api/v4/recitations/\(reciter.quranComReciterId)/by_ayah/\(surah):\(ayah)?fields=segments") else { return nil }
        let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 4.5)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let files = json["audio_files"] as? [[String: Any]],
              let first = files.first,
              let rawPath = first["url"] as? String else { return nil }

        let fullUrlStr: String
        if rawPath.hasPrefix("http") {
            fullUrlStr = rawPath
        } else if rawPath.hasPrefix("//") {
            fullUrlStr = "https:\(rawPath)"
        } else {
            fullUrlStr = "https://verses.quran.com/\(rawPath)"
        }
        guard let audioURL = URL(string: fullUrlStr) else { return nil }

        var parsed: [LoopSegmentTiming] = []
        if let segs = first["segments"] as? [[Any]] {
            for row in segs {
                // Quran.com segments: [wordPos, fromMs, toMs] or [index, wordPos, fromMs, toMs]
                let nums = row.compactMap { v -> Double? in
                    if let d = v as? Double { return d }
                    if let i = v as? Int { return Double(i) }
                    return nil
                }
                if nums.count == 3 {
                    let w = Int(nums[0])
                    if w > 0 { parsed.append(LoopSegmentTiming(wordInAyah: w, startSec: nums[1] / 1000.0, endSec: nums[2] / 1000.0)) }
                } else if nums.count >= 4 {
                    let w = Int(nums[1])
                    if w > 0 { parsed.append(LoopSegmentTiming(wordInAyah: w, startSec: nums[2] / 1000.0, endSec: nums[3] / 1000.0)) }
                }
            }
        }
        guard !parsed.isEmpty else { return nil }
        let bundle = VerseTimingBundle(audioURL: audioURL, segments: parsed)
        timingCache[key] = bundle
        return bundle
    }

    private func fetchMP3Data(url: URL, cacheKey: String) async -> Data? {
        if let hit = mp3Cache[cacheKey] { return hit }
        let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 6.0)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200, !data.isEmpty else { return nil }
        if mp3Cache.count > 40, let oldest = mp3Cache.keys.first {
            mp3Cache.removeValue(forKey: oldest)
        }
        mp3Cache[cacheKey] = data
        return data
    }

    private func stopCurrentPlayer() {
        player?.stop()
        player = nil
        finishPlayerContinuation()
    }

    private func finishPlayerContinuation() {
        if let cont = playbackEndContinuation {
            playbackEndContinuation = nil
            cont.resume()
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            self?.finishPlayerContinuation()
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in
            self?.finishPlayerContinuation()
        }
    }
}
