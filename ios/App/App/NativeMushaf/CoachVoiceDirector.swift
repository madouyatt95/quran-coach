// Natural Virtual Sheikh Voice Director (FR default + AR selector):
// Plays studio-rendered neural coach voice lines + cached reciter word MP3s + soft mic-open chime,
// with real-time 30Hz audio amplitude metering to drive smooth, natural Sheikh portrait lip-sync!
import AVFoundation
import Foundation

enum CoachLanguage: String, CaseIterable, Identifiable {
    case fr = "fr"
    case ar = "ar"
    var id: String { rawValue }
    var shortLabel: String { self == .fr ? "FR" : "AR" }
    var displayName: String { self == .fr ? "Français" : "العربية" }
}

enum ReciterChoice: String, CaseIterable, Identifiable {
    case husary = "husary"
    case alafasy = "alafasy"
    case minshawi = "minshawi"
    case abdulbasit = "abdulbasit"

    var id: String { rawValue }

    var shortName: String {
        switch self {
        case .husary: return "Al-Husary"
        case .alafasy: return "Al-Afasy"
        case .minshawi: return "Al-Minshawi"
        case .abdulbasit: return "Abdul Basit"
        }
    }

    var fullName: String {
        switch self {
        case .husary: return "Mahmoud Khalil Al-Husary"
        case .alafasy: return "Mishary Rashid Al-Afasy"
        case .minshawi: return "Mohamed Siddiq Al-Minshawi"
        case .abdulbasit: return "Abdul Basit Abdul Samad"
        }
    }

    var styleNote: String {
        switch self {
        case .husary: return "Référence Tajwid · très clair"
        case .alafasy: return "Fluide & moderne"
        case .minshawi: return "Posé & très articulé"
        case .abdulbasit: return "Murattal classique"
        }
    }

    var everyAyahFolder: String {
        switch self {
        case .husary: return "Husary_128kbps"
        case .alafasy: return "Alafasy_128kbps"
        case .minshawi: return "Minshawy_Murattal_128kbps"
        case .abdulbasit: return "Abdul_Basit_Murattal_192kbps"
        }
    }

    var quranComReciterId: Int {
        switch self {
        case .husary: return 6
        case .alafasy: return 7
        case .minshawi: return 9
        case .abdulbasit: return 2
        }
    }

    func ayahAudioURL(surah: Int, ayah: Int) -> URL? {
        let code = String(format: "%03d%03d", surah, ayah)
        return URL(string: "https://everyayah.com/data/\(everyAyahFolder)/\(code).mp3")
    }
}

@MainActor
final class CoachVoiceDirector: NSObject, ObservableObject, AVAudioPlayerDelegate {
    @Published var language: CoachLanguage {
        didSet { UserDefaults.standard.set(language.rawValue, forKey: "quranCoach.voiceLang") }
    }
    @Published var reciter: ReciterChoice {
        didSet { UserDefaults.standard.set(reciter.rawValue, forKey: "quranCoach.reciter") }
    }
    @Published var isSpeaking: Bool = false
    @Published var mouthOpenness: Double = 0.0   // 0.0 (closed/rest) ... 1.0 (open/speaking)
    @Published var playbackLevel: Double = 0.0   // 0.0 ... 1.0 live playback meter (for Voice Compare UI)
    @Published var subtitleText: String = ""

    private var player: AVAudioPlayer?
    private var meterTimer: Timer?
    private var playContinuation: CheckedContinuation<Void, Never>?
    private var wordAudioCache: [String: Data] = [:]
    private var ayahAudioCache: [String: Data] = [:]
    private var variantCounter: Int = 0
    private var isCancelled: Bool = false

    override init() {
        let saved = UserDefaults.standard.string(forKey: "quranCoach.voiceLang") ?? "fr"
        self.language = CoachLanguage(rawValue: saved) ?? .fr
        let savedReciter = UserDefaults.standard.string(forKey: "quranCoach.reciter") ?? "husary"
        self.reciter = ReciterChoice(rawValue: savedReciter) ?? .husary
        super.init()
    }

    func cancelAll() {
        isCancelled = true
        stopCurrentPlayer()
        subtitleText = ""
    }

    func prepareForNewSequence() {
        isCancelled = false
    }

    // MARK: - High-Level Natural Coach Choreography

    func speakGreeting() async {
        prepareForNewSequence()
        let key = pick(["greet_1", "greet_2"])
        subtitleText = language == .fr
            ? "As-salâmu 'alaykum… tu peux commencer ta récitation."
            : "السلام عليكم ورحمة الله… تفضّل بالتلاوة."
        await playCue(named: key)
        guard !isCancelled else { return }
        subtitleText = ""
        await playDing()
    }

    private static let frenchGuidance: [String: [String]] = {
        guard let url = Bundle.main.url(forResource: "guidance-fr", withExtension: "json", subdirectory: "TajwidData/CoachAudio"),
              let data = try? Data(contentsOf: url),
              let entries = try? JSONDecoder().decode([String: [String]].self, from: data) else { return [:] }
        return entries
    }()

    /// Maps a consonant glyph (stripping any attached haraka/shadda) to its specific Makhraj articulatory cue key.
    static func makhrajGuidanceKey(for glyph: String) -> String {
        let base = glyph.unicodeScalars.first { u in
            (u.value >= 0x0621 && u.value <= 0x064A) || u.value == 0x0671
        }.map { String(Character($0)) } ?? glyph
        switch base {
        case "ء", "أ", "إ", "ؤ", "ئ", "ٱ": return "hamza"
        case "ث": return "tha"
        case "ح": return "ha_throat"
        case "ه": return "ha_soft"
        case "ع": return "ayn_throat"
        case "خ", "غ": return "kha_ghayn"
        case "ق": return "qaf_kaf"
        case "ص": return "sad_sin"
        case "ط": return "ta_emph"
        case "ض": return "dad_dal"
        case "ذ": return "dhal_zay"
        case "ظ": return "zha_emph"
        case "ر": return "ra_trill"
        default: return "letter"
        }
    }

    private func guidanceKey(_ finding: RawTeacherFinding) -> String {
        let value = finding.brainFinding
        if ["ghunnah", "tafkhim", "tarqiq"].contains(value.check) { return value.check }
        switch value.kind {
        case .word: return value.incomplete ? "incomplete" : "omitted"
        case .letter:
            let key = Self.makhrajGuidanceKey(for: finding.expectedGlyph)
            return value.check == "cons_del" && key == "letter" ? "letter_missing" : key
        case .qalqalah: return "qalqala"
        case .shadda: return "shadda"
        case .haraka:
            if value.check == "vowel_ins" { return "extra_vowel" }
            let names = [31:"a",32:"i",33:"ou"]
            if let target = names[value.expected ?? -1] {
                if value.check == "vowel_del" { return "missing_" + target }
                if value.check == "vowel_sub", let heard = names[value.heard ?? -1], heard != target {
                    return heard + "_" + target
                }
            }
            if finding.correctedLetter { return "letter_fixed" }
            return [31:"fatha",32:"kasra",33:"damma"][value.expected ?? -1] ?? "vowel"
        case .madd:
            if finding.correctedVowel { return "vowel_now_long" }
            if value.check == "short_to_long" { return "madd_long" }
            if let heard = value.heard, let maximum = value.counts?.max(), heard > maximum { return "madd_long" }
            return value.counts == [2] ? "madd_two" : "madd_short"
        }
    }

    func speakCorrection(for finding: RawTeacherFinding, attempt: Int, unclear: Bool = false) async {
        prepareForNewSequence()
        let referenceCue = finding.referenceVowelForRetry.flatMap { [31:"fatha",32:"kasra",33:"damma"][$0] }
        let isUnclear = unclear || finding.uncertainTake
        let key = isUnclear ? (finding.brainFinding.incomplete ? "unclear_onset" : (referenceCue ?? "unclear")) : guidanceKey(finding)
        if language == .fr, let lines = Self.frenchGuidance[key], lines.count == 2 {
            let index = unclear ? max(0, attempt - 1) % lines.count : (attempt > 0 ? 1 : 0)
            subtitleText = lines[index]
            await playCue(named: "guide_\(key)_\(index + 1)")
            guard !isCancelled && !Task.isCancelled else { return }
            await playReciterWord(surah: finding.surah, ayah: finding.ayah, wordInAyah: finding.wordInAyah)
            guard !isCancelled && !Task.isCancelled else { return }
            await playDing()
            return
        }

        if attempt == 0 {
            let cueKey: String
            switch finding.kind {
            case .madd:
                let tooLong = (finding.brainFinding.check == "short_to_long")
                    || ((finding.brainFinding.heard ?? 2) > (finding.brainFinding.counts?.max() ?? 6))
                cueKey = tooLong ? "madd_long_1" : pick(["madd_short_1", "madd_short_2"])
            case .qalqalah:
                cueKey = pick(["qalqala_1", "qalqala_2"])
            case .lahnHaraka:
                cueKey = pick(["haraka_1", "haraka_2"])
            case .lahnLetter:
                cueKey = pick(["letter_1", "letter_2"])
            case .wordOmission:
                cueKey = pick(["word_omit_1", "word_omit_2"])
            case .shadda:
                cueKey = "shadda_1"
            }

            subtitleText = finding.headerTitle
            await playCue(named: cueKey)
            guard !isCancelled else { return }

            await playReciterWord(surah: finding.surah, ayah: finding.ayah, wordInAyah: finding.wordInAyah)
            guard !isCancelled else { return }

            let promptKey = pick(["prompt_try_1", "prompt_try_2", "prompt_try_3"])
            await playCue(named: promptKey)
            guard !isCancelled else { return }
            await playDing()
        } else {
            // Concise, calm, natural retry escalation — never repeats a long speech!
            let retryKey = attempt == 1 ? "retry_1" : (attempt == 2 ? "retry_2" : "retry_3")
            subtitleText = language == .fr
                ? (attempt == 1 ? "Plutôt comme ceci…" : "Écoute encore…")
                : (attempt == 1 ? "بل هكذا…" : "لا، هكذا…")
            await playCue(named: retryKey)
            guard !isCancelled else { return }

            await playReciterWord(surah: finding.surah, ayah: finding.ayah, wordInAyah: finding.wordInAyah)
            guard !isCancelled else { return }
            await playDing()
        }
    }

    func speakFarewell() async {
        prepareForNewSequence()
        subtitleText = language == .fr
            ? "Très belle séance, à bientôt bi-idhnillâh."
            : "نلتقي في تلاوة قادمة بإذن الله."
        await playCue(named: "farewell_1")
        subtitleText = ""
    }

    func playReciterWord(surah: Int, ayah: Int, wordInAyah: Int, rate: Float = 1.0) async {
        guard !isCancelled else { return }
        let key = String(format: "%03d_%03d_%03d", surah, ayah, wordInAyah)
        let data: Data?
        if let cached = wordAudioCache[key] {
            data = cached
        } else if let url = URL(string: "https://audio.qurancdn.com/wbw/\(key).mp3") {
            let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 3.0)
            if let (d, resp) = try? await URLSession.shared.data(for: req),
               (resp as? HTTPURLResponse)?.statusCode == 200, !d.isEmpty {
                if wordAudioCache.count > 64, let first = wordAudioCache.keys.first {
                    wordAudioCache.removeValue(forKey: first)
                }
                wordAudioCache[key] = d
                data = d
            } else {
                data = nil
            }
        } else {
            data = nil
        }
        guard !isCancelled, let data else { return }
        await playAudioData(data, driveMouth: true, rate: rate)
    }

    @discardableResult
    func playReciterAyah(surah: Int, ayah: Int, reciter chosen: ReciterChoice? = nil, rate: Float = 1.0) async -> Bool {
        guard !isCancelled else { return false }
        let qari = chosen ?? self.reciter
        let key = "\(qari.rawValue)_\(surah)_\(ayah)"
        let data: Data?
        if let cached = ayahAudioCache[key] {
            data = cached
        } else if let offline = OfflineAudioPackManager.shared.cachedAudioData(reciter: qari, surah: surah, ayah: ayah) {
            data = offline
        } else if let url = qari.ayahAudioURL(surah: surah, ayah: ayah) {
            let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 6.0)
            if let (d, resp) = try? await URLSession.shared.data(for: req),
               (resp as? HTTPURLResponse)?.statusCode == 200, !d.isEmpty {
                if ayahAudioCache.count > 48, let first = ayahAudioCache.keys.first {
                    ayahAudioCache.removeValue(forKey: first)
                }
                ayahAudioCache[key] = d
                data = d
            } else {
                data = nil
            }
        } else {
            data = nil
        }
        guard !isCancelled, let data else { return false }
        await playAudioData(data, driveMouth: true, rate: rate)
        return true
    }

    func playDing() async {
        guard !isCancelled,
              let url = Bundle.main.url(forResource: "mic_ding", withExtension: "m4a", subdirectory: "TajwidData/CoachAudio"),
              let data = try? Data(contentsOf: url) else { return }
        await playAudioData(data, driveMouth: false, rate: 1.0)
    }

    func playUserClip(_ wavData: Data, rate: Float = 1.0) async {
        prepareForNewSequence()
        await playAudioData(wavData, driveMouth: false, rate: rate, meterOnly: true)
    }

    // MARK: - Low-Level Metered Audio Player

    private func pick(_ keys: [String]) -> String {
        variantCounter += 1
        return keys[variantCounter % keys.count]
    }

    private func playCue(named name: String) async {
        guard !isCancelled else { return }
        let subdir = "TajwidData/CoachAudio/\(language.rawValue)"
        guard let url = Bundle.main.url(forResource: name, withExtension: "m4a", subdirectory: subdir),
              let data = try? Data(contentsOf: url) else { return }
        await playAudioData(data, driveMouth: true, rate: 1.0)
    }

    private func playAudioData(_ data: Data, driveMouth: Bool, rate: Float = 1.0, meterOnly: Bool = false) async {
        guard !isCancelled else { return }
        stopCurrentPlayer()
        do {
            // Use pure .playback so Sheikh voice & reciter audio ALWAYS play loudly on the main speaker (never earpiece!)
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try session.setActive(true)
            let p = try AVAudioPlayer(data: data)
            p.volume = 1.0
            p.delegate = self
            let needsMeter = driveMouth || meterOnly
            p.isMeteringEnabled = needsMeter
            if abs(rate - 1.0) > 0.01 {
                p.enableRate = true
                p.rate = max(0.50, min(1.50, rate))
            }
            p.prepareToPlay()
            player = p
            if driveMouth {
                isSpeaking = true
            }
            if needsMeter {
                startMetering(driveMouth: driveMouth)
            }
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                self.playContinuation = cont
                if !p.play() {
                    self.finishPlayback()
                }
            }
        } catch {
            NSLog("[COACH_AUDIO] Playback error: %@", error.localizedDescription)
            finishPlayback()
        }
    }

    func releaseAudioSessionForMic() async {
        stopCurrentPlayer()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        try? await Task.sleep(nanoseconds: 80_000_000) // 80ms clean CoreAudio settle before opening Microphone()
    }

    private func startMetering(driveMouth: Bool) {
        meterTimer?.invalidate()
        meterTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let p = self.player, p.isPlaying else { return }
                p.updateMeters()
                let db = Double(p.averagePower(forChannel: 0)) // typically -50..0 dB
                let normalized = max(0.0, min(1.0, (db + 42.0) / 30.0))
                self.playbackLevel = self.playbackLevel * 0.40 + normalized * 0.60
                if driveMouth {
                    // Smooth exponential filter for natural organic lip movement
                    self.mouthOpenness = self.mouthOpenness * 0.45 + normalized * 0.55
                }
            }
        }
    }

    private func stopCurrentPlayer() {
        meterTimer?.invalidate()
        meterTimer = nil
        player?.stop()
        player = nil
        isSpeaking = false
        mouthOpenness = 0.0
        playbackLevel = 0.0
        if let cont = playContinuation {
            playContinuation = nil
            cont.resume()
        }
    }

    private func finishPlayback() {
        meterTimer?.invalidate()
        meterTimer = nil
        player = nil
        isSpeaking = false
        mouthOpenness = 0.0
        playbackLevel = 0.0
        if let cont = playContinuation {
            playContinuation = nil
            cont.resume()
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            self?.finishPlayback()
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in
            self?.finishPlayback()
        }
    }
}
