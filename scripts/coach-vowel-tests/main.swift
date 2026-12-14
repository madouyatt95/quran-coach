import Foundation

// swiftc ios/App/App/NativeMushaf/QuranCoachBrain.swift scripts/coach-vowel-tests/*.swift -o /tmp/qc-vowels && /tmp/qc-vowels
runOmissionTests()
runMaddRepeatTests()
if CommandLine.arguments.contains("--corpus") {
    try runMaddCorpusTests()
    try runOmissionCorpusTests()
}
func heard(_ ids: [Int]) -> [HeardSound] {
    ids.enumerated().map {
        HeardSound(id: $0.element, firstMs: $0.offset * 80, lastMs: $0.offset * 80 + 45, confidence: 0.99)
    }
}

let laylati = Phoneme.sites(from: [24, 31, 29, 24, 31, 4, 32], wordBar: 1)
let target = laylati.last!
let previous = BrainFindingSnapshot(kind: .haraka, check: "vowel_sub", unit: target.unit, word: 1,
                                    expected: 32, heard: 33, counts: nil, fromMs: nil, toMs: nil, incomplete: false)
let stem = [24, 31, 29, 24, 31, 4]
for vowel in [33, 31] {
    let observed = WordPracticeEngine.changedVowel(sites: laylati, sounds: heard(stem + [vowel, 24, 22]),
                                                   previous: previous, corroborates: { $0 == 32 && $1.id == vowel })
    precondition(observed?.check == "vowel_sub" && observed?.expected == 32 && observed?.heard == vowel)
}
let withPreviousVowel = heard([31] + stem + [31])
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: withPreviousVowel, previous: previous,
                                            corroborates: { $0 == 32 && $1.id == 31 })?.heard == 31)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: withPreviousVowel, previous: previous,
                                            corroborates: { _, _ in false }, settledVowel: { $0.id == 31 })?.heard == 31)
let releasedVowel = heard(Array(stem.dropLast())) + [
    HeardSound(id: 31, firstMs: 515, lastMs: 560, confidence: 0.99)
]
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: releasedVowel, previous: previous,
                                            corroborates: { _, _ in true })?.heard == 31)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: releasedVowel, previous: previous,
                                            corroborates: { _, _ in false }, settledVowel: { _ in true }) == nil)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: heard(stem), previous: previous) == nil)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: heard(stem + [32, 24, 22]), previous: previous) == nil)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: heard(stem + [33]), previous: previous,
                                            corroborates: { _, _ in false }) == nil)
precondition(WordPracticeEngine.changedVowel(sites: laylati, sounds: heard([27] + stem.dropFirst() + [33]), previous: previous,
                                            corroborates: { _, _ in true }) == nil)

func head(vowel: Int, frame: Int, probability: Float = -0.3) -> QuranLabHead {
    let values = (0..<10).flatMap { time in
        (0..<38).map { unit -> Float in
            if time == frame && unit == vowel { return probability }
            return unit == 0 ? -0.1 : -8
        }
    }
    return QuranLabHead(frames: 10, classes: 38, values: values)
}

func verify(_ final: QuranLabHead, _ early: QuranLabHead) -> Int? {
    let frames = PronunciationFrameWindow()
    frames.update(PronunciationChunk(sounds: [], settled: 0, firstFrame: 0, endMs: 400,
                                     early: early, final: final, timing: nil, qalqalah: nil))
    return frames.shortVowel(fromMs: 80, toMs: 240)?.id
}
precondition(verify(head(vowel: 32, frame: 3), head(vowel: 32, frame: 4)) == 32)
precondition(verify(head(vowel: 33, frame: 3), head(vowel: 31, frame: 4)) == nil)
precondition(verify(head(vowel: 32, frame: 3), head(vowel: 32, frame: 4, probability: -3)) == nil)
precondition(verify(head(vowel: 32, frame: 1), head(vowel: 32, frame: 1)) == nil)

let ahad = Phoneme.sites(from: [2, 31, 7, 31, 9], wordBar: 1)
precondition(LivePronunciationDetectors.alignPrefix(sites: ahad, sounds: []) == nil)
precondition(LivePronunciationDetectors.vowelEvidenceWindow(sites: ahad, sounds: [], unit: 1) == nil)
let onset = LivePronunciationDetectors.vowelEvidenceWindow(sites: ahad, sounds: [
    HeardSound(id: 7, firstMs: 190, lastMs: 255, confidence: 0.96),
    HeardSound(id: 9, firstMs: 340, lastMs: 410, confidence: 0.98)
], unit: 1)
precondition(onset != nil)
print("Voyelles finales audibles, désaccord des modèles et début de mot tronqué vérifiés.")

func consonantVerdict(early: Int, final: Int) -> Int? {
    let frames = PronunciationFrameWindow()
    frames.update(PronunciationChunk(sounds: [], settled: 0, firstFrame: 0, endMs: 400,
                                     early: head(vowel: early, frame: 3), final: head(vowel: final, frame: 4),
                                     timing: nil, qalqalah: nil))
    return frames.consonant(expected: 24, observed: 22, fromMs: 80, toMs: 240)
}
precondition(consonantVerdict(early: 24, final: 24) == 24)
precondition(consonantVerdict(early: 22, final: 22) == 22)
precondition(consonantVerdict(early: 24, final: 22) == nil)

let liyabluwakum = Phoneme.sites(from: [24, 32, 29, 31, 3, 24, 33, 28, 31, 23, 33, 25], wordBar: 1)
let qalqala = BrainFinding(kind: .qalqalah, check: "qalqalah", unit: 4, word: 1, experimental: false, expected: 3)
let practice = WordPracticeEngine.buildPractice(sites: liyabluwakum, finding: qalqala, wordText: "لِيَبْلُوَكُمْ")!
let blurredOnset = heard([22] + liyabluwakum.dropFirst().map(\.id))
if case .matched = WordPracticeEngine.matchRepeatedWord(practice: practice, sounds: blurredOnset, wordBar: 1, final: true) {
    fatalError("A decoded consonant substitution requires independent evidence")
}
guard case .matched(0, 12) = WordPracticeEngine.matchRepeatedWord(
    practice: practice, sounds: blurredOnset, wordBar: 1, final: true,
    confirmsBoundary: { consonantVerdict(early: 24, final: 24) == $0 && $1.id == 22 }
) else {
    fatalError("The matched word should be passed to the fresh qalqalah check")
}

let stopUnits = [19, 31, 25, 31, 24, 31, 1, 28, 31, 27, 33, 28, 31]
let stopSites = Phoneme.sites(from: stopUnits, wordBar: 1)
let markedWord = stopSites.filter { $0.word == 1 }
let stop = WaqfEnding.atWord(markedWord, text: "عَمَلࣰاۚ", verseEnd: false)!
let shortToLong = BrainFinding(kind: .madd, check: "short_to_long", unit: 5, word: 1, experimental: false, expected: 31, heard: 34)
let linked = heard([19, 31, 25, 31, 24, 34, 28, 31, 27, 33, 28, 31])
let paused = linked.enumerated().map { index, sound in
    HeardSound(id: sound.id, firstMs: sound.firstMs + (index >= 6 ? 500 : 0),
               lastMs: sound.lastMs + (index >= 6 ? 500 : 0), confidence: sound.confidence)
}
precondition(stop.permits(shortToLong, alignedTo: stopSites, sounds: paused, throughMs: 1500))
precondition(!stop.permits(shortToLong, alignedTo: stopSites, sounds: linked, throughMs: 1500))
precondition(WaqfEnding.atWord(markedWord, text: "عَمَلࣰاۙ", verseEnd: false) == nil)
precondition(WaqfEnding.atWord(markedWord, text: "عَمَلࣰا", verseEnd: false) == nil)
print("Consonnes ancrées, identité de la répétition et arrêt autorisé vérifiés.")

let alMulkOpening = Phoneme.sites(from: [
    2, 31, 24, 31, 10, 35, 1, 8, 31, 24, 31, 22, 31, 1, 24, 25, 31, 28, 4, 31
], wordBar: 1)
let linkedSubstitution = [24, 31, 10, 35, 8, 31, 24, 31, 21, 31, 24, 25, 31, 28, 4, 31]
let windows = LivePronunciationDetectors.liveLetterWindows(sites: alMulkOpening, stable: heard(linkedSubstitution), alreadyChecked: [])
guard let letter = windows.first, letter.target.word == 2, letter.target.id == 22, letter.observed?.id == 21 else {
    fatalError("The anchored f instead of q should survive a linked opening without the initial hamza")
}
func ctc(_ units: [Int]) -> QuranLabHead {
    let path = units.flatMap { [0, $0, $0] } + [0]
    return QuranLabHead(frames: path.count, classes: 38, values: path.flatMap { id in
        (0..<38).map { $0 == id ? 0 : -14 }
    })
}
var changedLetter = letter.units
changedLetter[letter.index] = letter.observed?.id ?? 0
precondition(QuranLabScorer.supportsConsonantEdit(units: letter.units, at: letter.index, observed: letter.observed?.id,
    final: ctc(changedLetter), early: ctc(changedLetter), calibration: nil, context: "", preset: .balanced))
precondition(!QuranLabScorer.supportsConsonantEdit(units: letter.units, at: letter.index, observed: letter.observed?.id,
    final: ctc(changedLetter), early: ctc(letter.units), calibration: nil, context: "", preset: .balanced))
print("Substitution de ف pour ق sur un début de verset lié vérifiée.")

let deletedQaf = linkedSubstitution.filter { $0 != 21 }
let letterOmission = LivePronunciationDetectors.liveLetterWindows(sites: alMulkOpening, stable: heard(deletedQaf), alreadyChecked: [])
    .first { $0.target.word == 2 && $0.target.id == 22 && $0.observed == nil }
precondition(letterOmission != nil)
if let omission = letterOmission {
    var shortened = omission.units
    shortened.remove(at: omission.index)
    precondition(QuranLabScorer.supportsConsonantEdit(units: omission.units, at: omission.index, observed: nil,
        final: ctc(shortened), early: ctc(shortened), calibration: nil, context: "", preset: .balanced))
    precondition(!QuranLabScorer.supportsConsonantEdit(units: omission.units, at: omission.index, observed: nil,
        final: ctc(omission.units), early: ctc(omission.units), calibration: nil, context: "", preset: .balanced))
}

var qalqalaRelease = heard(liyabluwakum.map(\.id))
let ba = qalqalaRelease[4]
qalqalaRelease.insert(HeardSound(id: 32, firstMs: ba.lastMs + 4, lastMs: ba.lastMs + 23, confidence: 0.99), at: 5)
guard case .matched(0, 13) = WordPracticeEngine.matchRepeatedWord(
    practice: practice, sounds: qalqalaRelease, wordBar: 1, final: true
) else { fatalError("A brief release must preserve the matched word and the continuation offset") }
precondition(!Phoneme.isQalqalahRelease(
    HeardSound(id: 32, firstMs: 200, lastMs: 325, confidence: 0.99),
    before: HeardSound(id: 24, firstMs: 360, lastMs: 390, confidence: 0.99),
    after: HeardSound(id: 3, firstMs: 150, lastMs: 200, confidence: 0.99)))
precondition(!WaqfEnding.hasReplacementAlif("رَحْمَةً ۚ"))
print("Lettre omise, bref relâchement de la qalqala et vraie voyelle ajoutée distingués.")

let timingConfig = QuranLabCalibration(data: Data(
    #"{"contexts":{"test":{"qalqalah":{"status":"validated","tau":0.4}}}}"#.utf8
))!
let timingCoach = TajwidTimingCoach(calibration: timingConfig, context: "test", preset: .balanced,
    settings: TajwidCoachOptions(madd: false, qalqalah: true), pace: TajwidPace())
func timeWord(_ spoken: [HeardSound], burst: Float) -> PronunciationChunk {
    let count = (spoken.last!.lastMs + 500) / 20
    let path = (0..<count).map { frame in
        spoken.first(where: { $0.firstMs <= frame * 20 && $0.lastMs > frame * 20 })?.id ?? 0
    }
    let timing = QuranLabHead(frames: count, classes: 38, values: path.flatMap { id in
        (0..<38).map { $0 == id ? 0 : -14 }
    })
    let release = QuranLabHead(frames: count, classes: 3, values: Array(repeating: [1 - burst, burst, 0], count: count).flatMap { $0 })
    return PronunciationChunk(sounds: spoken, settled: spoken.count, firstFrame: 0, endMs: count * 20,
                              early: nil, final: nil, timing: timing, qalqalah: release)
}
let clippedWord = heard(Array(liyabluwakum.dropFirst(2).map(\.id)))
timingCoach.update(timeWord(clippedWord, burst: 0.1))
precondition(timingCoach.follow(sites: liyabluwakum, sounds: clippedWord, minWord: 1, annotations: nil, final: true)?.unit == 4)

let repetition = TajwidTimingCoach(calibration: timingConfig, context: "test", preset: .balanced,
    settings: TajwidCoachOptions(madd: false, qalqalah: true), pace: TajwidPace())
func checkQalqala(_ burst: Float) -> (verified: Bool, issue: BrainFinding?) {
    repetition.update(timeWord(qalqalaRelease, burst: burst))
    let snapshot = BrainFindingSnapshot(kind: .qalqalah, check: "qalqalah", unit: 4, word: 1,
        expected: 3, heard: nil, counts: nil, fromMs: nil, toMs: nil, incomplete: false)
    return repetition.verifyRepeat(sites: liyabluwakum, sounds: qalqalaRelease, after: nil,
        target: snapshot, annotations: nil, final: true)
}
precondition(checkQalqala(0.9).verified)
precondition(checkQalqala(0.1).issue?.kind == .qalqalah)
print("Rebond vérifié au site mesuré, même après un début de mot tronqué par le décodeur.")

let tibaqa = Phoneme.sites(from: [17, 32, 3, 34, 22, 31], wordBar: 1)
let alifStop = WaqfEnding.atWord(tibaqa, text: "طِبَاقࣰاۖ", verseEnd: false)!
let clippedTibaqa = heard(Array(tibaqa.dropLast().map(\.id)))
timingCoach.beginVerse()
timingCoach.update(timeWord(clippedTibaqa, burst: 0.1))
precondition(timingCoach.follow(sites: tibaqa, sounds: clippedTibaqa, minWord: 1, annotations: nil,
    stopEndings: [alifStop.vowel.unit: alifStop], final: true) == nil)
print("Arrêt sur l’alif de طِبَاقًا sans fausse qalqala.")

let clippedRetry = heard([31] + clippedWord.map(\.id))
guard case .matched(1, 11) = WordPracticeEngine.matchRepeatedWord(
    practice: practice, sounds: clippedRetry, wordBar: 1, final: true
) else { fatalError("The correctly identified suffix should be checked for its qalqalah") }
let incorrectOnset = heard([22, 32] + clippedWord.map(\.id))
if case .matched = WordPracticeEngine.matchRepeatedWord(
    practice: practice, sounds: incorrectOnset, wordBar: 1, final: true
) { fatalError("A decoded wrong consonant must not be skipped as a clipped opening") }

let clipSnapshot = BrainFindingSnapshot(kind: .qalqalah, check: "qalqalah", unit: 4, word: 1,
    expected: 3, heard: nil, counts: nil, fromMs: nil, toMs: nil, incomplete: false)
repetition.update(timeWord(Array(clippedRetry.dropFirst()), burst: 0.9))
precondition(repetition.verifyRepeat(sites: liyabluwakum, sounds: Array(clippedRetry.dropFirst()), after: nil,
    target: clipSnapshot, annotations: nil, final: true).verified)
repetition.update(timeWord(Array(clippedRetry.dropFirst()), burst: 0.1))
precondition(repetition.verifyRepeat(sites: liyabluwakum, sounds: Array(clippedRetry.dropFirst()), after: nil,
    target: clipSnapshot, annotations: nil, final: true).issue?.kind == .qalqalah)
print("Reprise avec attaque tronquée seulement si le rebond du mot répété est mesuré.")

let doubleConsonant = Phoneme.sites(from: [24, 31, 25, 31, 24, 32, 1, 23, 31], wordBar: 1)
let targetLetter = BrainFinding(kind: .letter, check: "cons_sub", unit: 4, word: 1, experimental: false, expected: 24, heard: 22)
let letterPractice = WordPracticeEngine.buildPractice(sites: doubleConsonant, finding: targetLetter, wordText: "", nextWordText: "")!
if case .matched = WordPracticeEngine.matchRepeatedWord(
    practice: letterPractice, sounds: heard([24, 31, 25, 31, 22, 32]), wordBar: 1, final: true
) { fatalError("The first lam cannot validate a substitution of the second lam") }
guard case .matched(0, 6) = WordPracticeEngine.matchRepeatedWord(
    practice: letterPractice, sounds: heard([24, 31, 25, 31, 24, 32, 23, 31]), wordBar: 1, final: false
) else { fatalError("An exact repetition must preserve the beginning of the next word") }
print("Consonne contrôlée à son emplacement avant la reprise.")

// The very first sound can be the left anchor immediately after a restart.
let freshSites = Phoneme.sites(from: [8,31,24,31,22,31,1,24,25,31,28,4,31], wordBar: 1)
let fresh = LivePronunciationDetectors.liveLetterWindows(sites: freshSites,
    stable: heard([8,31,25,31,22,31,24,25,31]), alreadyChecked: [])
precondition(fresh.first?.startMs == 0 && fresh.first?.target.unit == 2)
precondition(letter.startMs == max(0, heard(linkedSubstitution)[6].firstMs - 45))

let created = freshSites.filter { $0.word == 1 }
let originalLetter = BrainFindingSnapshot(kind: .letter, check: "cons_sub", unit: 4, word: 1,
    expected: 22, heard: 21, counts: nil, fromMs: nil, toMs: nil, incomplete: false)
func retryConsonant(_ ids: [Int], supported: Bool = true) -> BrainFinding? {
    WordPracticeEngine.repeatedLetterError(sites: created, sounds: heard(ids), previous: originalLetter,
        corroborates: { $0 == 22 && $1.id != 22 && supported })
}
precondition(retryConsonant([8,31,24,31,21,31])?.heard == 21)
precondition(retryConsonant([8,31,24,31,23,31])?.heard == 23)
precondition(retryConsonant([8,31,24,31,22,31]) == nil)
precondition(retryConsonant([8,31,24,31,21,31], supported: false) == nil)
precondition(retryConsonant([8,31,23,31,21,31]) == nil)
precondition(retryConsonant([8,31,24,31]) == nil)
precondition(FrenchFindingDescriber.articulation("ق") != FrenchFindingDescriber.articulation("ف"))
precondition(FrenchFindingDescriber.release("ب").contains("lèvres"))
print("Nouvelle tentative contrôlée au bon emplacement, lettre différente et capture incomplète vérifiées.")

// Captured shape of a retry on the Duo: an extra leading vowel, then
// the initial kasra does not survive in the token stream.
let droppedKasra = heard([31,24,29,31,3,24,33,28,31,23,33,25])
guard case .matched(let start, let consumed) = WordPracticeEngine.matchRepeatedWord(
    practice: practice, sounds: droppedKasra, wordBar: 1, final: true
) else { fatalError("Retry should reach the release measurement") }
let newSounds = Array(droppedKasra[start..<consumed])
func checkAlignedRetry(_ sounds: [HeardSound], burst: Float) -> (verified: Bool, issue: BrainFinding?) {
    repetition.update(timeWord(sounds, burst: burst))
    return repetition.verifyRepeat(sites: liyabluwakum, sounds: sounds, after: nil, target: clipSnapshot,
        annotations: nil, final: true)
}
precondition(checkAlignedRetry(newSounds, burst: 0.9).verified)
precondition(checkAlignedRetry(newSounds, burst: 0.1).issue?.unit == 4)
precondition(!checkAlignedRetry(heard([24,32,29,3,24,33,28,31,23,33,25]), burst: 0.9).verified)
precondition(!checkAlignedRetry(heard([24,29,31,9,24,33,28,31,23,33,25]), burst: 0.9).verified)
let clippedQaf = heard([8,31,24,31,22])
timingCoach.beginVerse()
timingCoach.update(timeWord(clippedQaf, burst: 0.1))
precondition(timingCoach.follow(sites: created, sounds: clippedQaf, minWord: 1, annotations: nil, final: true) == nil)
let stoppedQaf = WaqfEnding.atWord(created, text: "خَلَقَ", verseEnd: true)!
timingCoach.beginVerse()
precondition(timingCoach.follow(sites: created, sounds: clippedQaf, minWord: 1, annotations: nil,
    stopEndings: [stoppedQaf.vowel.unit:stoppedQaf], final: true)?.kind == .qalqalah)
print("Rebond réévalué en cas de perte d’un jeton distant. Distinction arrêt, liaison et fin tronquée vérifiée.")

func weakCandidate(_ confidence: Double, count: Int) -> [LivePronunciationDetectors.LetterWindowCandidate] {
    var audio = Array(heard(linkedSubstitution).prefix(count))
    let previous = audio[8]
    audio[8] = HeardSound(id: 21, firstMs: previous.firstMs, lastMs: previous.lastMs, confidence: confidence)
    return LivePronunciationDetectors.liveLetterWindows(sites: alMulkOpening, stable: audio, alreadyChecked: [])
}
precondition(weakCandidate(0.71, count: 11).isEmpty)
precondition(weakCandidate(0.71, count: 12).first?.target.id == 22)
precondition(weakCandidate(0.71, count: 12).first?.exactContext == true)
var alteredContext = linkedSubstitution
alteredContext[9] = 32
precondition(LivePronunciationDetectors.liveLetterWindows(sites: alMulkOpening,
    stable: heard(alteredContext), alreadyChecked: []).first?.exactContext == false)
let editProfile = QuranLabCalibration(data: Data(
    #"{"contexts":{"test":{"fusion":{"heads":["log_probs","inter1_log_probs"],"clip":[-10,10],"a":{"cons_sub":0.5}},"sites":{"cons_sub":{"thresholds":{"balanced":0.94}}}}}}"#.utf8
))!
func checkAnchoredEdit(_ strength: Float, exact: Bool) -> Bool {
    let path = changedLetter
    var values = [Float](repeating: -15, count: path.count * 38)
    for (i,u) in path.enumerated() { values[38*i+u] = 0 }
    let early = QuranLabHead(frames: path.count, classes: 38, values: values)
    values[38*letter.index+22] = -strength
    let head = QuranLabHead(frames: path.count, classes: 38, values: values)
    return QuranLabScorer.supportsConsonantEdit(units: letter.units, at: letter.index, observed: 21,
        final: head, early: early, calibration: editProfile,
        context: "test", preset: .balanced, exactContext: exact)
}
precondition(checkAnchoredEdit(1.2, exact: true))
precondition(!checkAnchoredEdit(1.2, exact: false))
precondition(!checkAnchoredEdit(-2, exact: true))
precondition(weakCandidate(0.32, count: 12).isEmpty)
let voices = heard(liyabluwakum.map(\.id))
let incomplete = timeWord(voices, burst: 0.95)
let edge = QuranLabScorer.alignTiming(head: incomplete.timing!, path: liyabluwakum.map(\.id),
    words: liyabluwakum.map(\.word))![4].to
let cutoff = edge + 15 // one frame short of covering the final measurement
let insufficient = PronunciationChunk(sounds: voices, settled: voices.count, firstFrame: 0, endMs: incomplete.endMs,
    early: nil, final: nil, timing: incomplete.timing,
    qalqalah: QuranLabHead(frames: cutoff, classes: 3, values: Array(incomplete.qalqalah!.values.prefix(cutoff * 3))))
let pending = TajwidTimingCoach(calibration: timingConfig, context: "test", preset: .balanced,
    settings: TajwidCoachOptions(madd: false, qalqalah: true), pace: TajwidPace())
pending.update(insufficient)
let unverified = pending.verifyRepeat(sites: liyabluwakum, sounds: voices, after: nil, target: clipSnapshot, annotations: nil, final: true)
precondition(!unverified.verified && unverified.issue == nil)
print("Consonne incertaine sans double ancrage et rebond tronqué non validés.")

// A single strong peak cannot corroborate itself if the other head disagrees.
func compactSubstitution(_ other: Int) -> BrainFinding? {
    let ids = [8,31,24,31,21,31,24,25,31]
    let audio = ids.enumerated().map { HeardSound(id: $0.element, firstMs: $0.offset*40,
        lastMs: $0.offset*40, confidence: 0.97) }
    let stream = PronunciationChunk(sounds: audio, settled: audio.count, firstFrame: 0, endMs: 400,
        early: head(vowel: 21, frame: 4), final: head(vowel: other, frame: 4), timing: nil, qalqalah: nil)
    let frames = PronunciationFrameWindow()
    frames.update(stream)
    let watcher = LivePronunciationWatcher(sites: freshSites, acoustics: PronunciationAcoustics(), frames: frames)
    return watcher.feed(stream)
}
precondition(compactSubstitution(21)?.unit == 4)
precondition(compactSubstitution(22) == nil)
print("Pic consonantique de 40 ms accepté uniquement si les deux mesures concordent.")

// The final consonant of a repeated word can be decoded after its peak.
// Each head must favour the very same change over the whole word.
func lateConsonantRetry(_ other: Int, extraChange: Bool = false) -> Bool {
    let ids = [8,31,24,31,21,31]
    let starts = [40,160,280,400,640,680]
    let audio = ids.indices.map { i in
        HeardSound(id: extraChange && i == 3 ? 32 : ids[i], firstMs: starts[i],
                   lastMs: starts[i], confidence: 0.99)
    }
    let frames = PronunciationFrameWindow()
    frames.update(PronunciationChunk(sounds: audio, settled: audio.count, firstFrame: 0, endMs: 760,
        early: ctc(ids), final: ctc([8,31,24,31,other,31]), timing: nil, qalqalah: nil))
    precondition(frames.consonant(expected: 22, observed: 21, fromMs: 620, toMs: 685) == nil)
    return WordPracticeEngine.confirmRepeatedEdit(sites: created, sounds: audio, unit: 4, observed: audio[4],
        frames: frames, calibration: nil, context: "", preset: .balanced)
}
precondition(lateConsonantRetry(21))
precondition(!lateConsonantRetry(22))
precondition(!lateConsonantRetry(21, extraChange: true))
print("Répétition isolée recalée sur le mot entier avec deux mesures concordantes.")
