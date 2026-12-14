import Foundation

// Inject known frame durations into real word layouts. This checks scoring
// and indexing independently of the microphone and the recognition model.
func runMaddCorpusTests() throws {
    let profile = QuranLabCalibration(data: Data(
        #"{"contexts":{"test":{"madd":{"status":"validated","min_short_vowels":2,"cuts":{"fixed2":{"2|4":3,"4|6":5}}}}}}"#.utf8
    ))!
    let root = URL(fileURLWithPath: "ios/App/App/TajwidData/phonetics", isDirectory: true)
    let frames: [[Float]] = (0..<38).map { phone in (0..<38).map { $0 == phone ? 0 : -14 } }
    var tested = 0
    for surah in 1...114 {
        let before = tested
        let contents = try Data(contentsOf: root.appendingPathComponent("\(surah).json"))
        for (verse, raw) in (try JSONSerialization.jsonObject(with: contents) as! [[Any]]).enumerated() {
            let sites = Phoneme.sites(from: Data(base64Encoded: raw[0] as! String)!.map(Int.init), wordBar: 1)
            for entry in raw[1] as! [[Any]] where entry[1] as? String == "fixed2" && entry[2] as? [Int] == [2] {
                let i = entry[0] as! Int
                let site = sites[i]
                precondition(Phoneme.isLongVowel(site.id))
                let word = sites.filter { $0.word == site.word }
                let ann = QuranLabAnnotations(lengthening: [LengtheningSite(unit: i, kind: .fixed2, scoring: [2])], geminate: [])
                let target = BrainFindingSnapshot(kind: .madd, check: "madd", unit: i, word: site.word, expected: site.id,
                    heard: 4, counts: [2], fromMs: nil, toMs: nil, incomplete: false)
                for held in [12, 24] {
                    var values = [Float]()
                    var now = 0
                    let sounds = word.map { token -> HeardSound in
                        let start = now
                        let n = token.unit == i ? held : 6
                        for _ in 0..<n { values.append(contentsOf: frames[token.id]) }
                        now += n * 20
                        return HeardSound(id: token.id, firstMs: start, lastMs: now-1, confidence: 0.99)
                    }
                    let next = HeardSound(id: 3, firstMs: now, lastMs: now + 60, confidence: 0.99)
                    let pace = TajwidPace()
                    pace.shortVowels = [6, 6, 6]
                    let coach = TajwidTimingCoach(calibration: profile, context: "test", preset: .balanced,
                        settings: TajwidCoachOptions(madd: true, qalqalah: false), pace: pace)
                    coach.update(PronunciationChunk(sounds: sounds, settled: sounds.count, firstFrame: 0, endMs: now,
                        early: nil, final: nil, timing: QuranLabHead(frames: now/20, classes: 38, values: values), qalqalah: nil))
                    let live = coach.follow(sites: word, sounds: sounds + [next], minWord: site.word, annotations: ann)
                    let retry = coach.verifyRepeat(sites: word, sounds: sounds, after: next, target: target, annotations: ann, final: false)
                    let expected: Int? = held == 12 ? nil : 4
                    precondition(live?.heard == expected && retry.issue?.heard == expected && retry.verified == (held == 12),
                                 "Désaccord sur \(surah), verset \(verse+1), unité \(i), durée \(held)")
                }
                tested += 1
            }
        }
        precondition(tested > before)
    }
    print("\(tested) madd de deux temps sur 114 sourates, durées simulées de 2 et 4 temps en liaison, en direct et en reprise.")
}

func runMaddRepeatTests() {
    let profile = QuranLabCalibration(data: Data(
        #"{"contexts":{"test":{"madd":{"status":"validated","min_short_vowels":2,"cuts":{"fixed2":{"2|4":3,"4|6":5},"free":{"2|4":3,"4|6":5}}}}}}"#.utf8
    ))!
    func coach(_ pace: TajwidPace) -> TajwidTimingCoach {
        TajwidTimingCoach(calibration: profile, context: "test", preset: .balanced,
                          settings: TajwidCoachOptions(madd: true, qalqalah: false), pace: pace)
    }
    func spoken(_ ids: [Int], held: Int) -> [HeardSound] {
        var ms = 100
        return ids.enumerated().map { index, id in
            let start = ms
            ms += (index == 3 ? held : 6) * 20
            return HeardSound(id: id, firstMs: start, lastMs: ms-1, confidence: 0.99)
        }
    }
    let reference = Phoneme.sites(from: [17,32,3,34,22,31], wordBar: 1)
    let ending = WaqfEnding.atWord(reference, text: "طِبَاقࣰاۖ", verseEnd: false)!
    let ann = QuranLabAnnotations(lengthening: [LengtheningSite(unit: 3, kind: .fixed2, scoring: [2])], geminate: [])
    let target = BrainFindingSnapshot(kind: .madd, check: "madd", unit: 3, word: 1, expected: 34,
        heard: 4, counts: [2], fromMs: nil, toMs: nil, incomplete: false)
    func trial(_ length: Int, _ endingID: Int?, linked: Bool = false, history: [Int] = [14,16]) -> (Bool, Int?, Int?) {
        let pace = TajwidPace()
        pace.shortVowels = [6, 6, 6]
        pace.twoCountVowels = history
        let take = spoken([17,32,3,34,22] + (endingID.map { [$0] } ?? []), held: length)
        let next = take.last!.lastMs + 20
        let after = linked ? HeardSound(id: 3, firstMs: next, lastMs: next+40, confidence: 0.99) : nil
        let live = coach(pace)
        let chunk = timeWord(take, burst: 0.9)
        live.update(chunk)
        let result = live.follow(sites: reference, sounds: take, minWord: 1, annotations: ann,
            stopEndings: [5: ending], final: true)
        precondition(pace.shortVowels == [6,6,6,6])
        let retry = coach(pace)
        retry.update(chunk)
        let repeatResult = retry.verifyRepeat(sites: reference, sounds: take, after: after, target: target,
                                             annotations: ann, final: true, ending: ending)
        return (repeatResult.verified, repeatResult.issue?.heard, result?.heard)
    }
    precondition(trial(20, 34) == (true, nil, nil))
    precondition(trial(20, 31) == (true, nil, nil))
    precondition(trial(20, 34, linked: true) == (false, nil, nil))
    precondition(trial(26, 34) == (false, 4, 4))
    precondition(trial(26, nil) == (false, 4, 4))
    precondition(trial(42, 34) == (false, 6, 6))
    precondition(trial(24, 34, history: [18,18]) == (false, 4, 4))
    print("Madd interne contrôlé en direct et à la reprise, finale de pause exclue du tempo.")

    let aoudhou = Phoneme.sites(from: [2,31,19,36,10,33], wordBar: 1)
    let repeatFocus = BrainFindingSnapshot(kind: .madd, check: "madd", unit: 3, word: 1, expected: 36,
        heard: 4, counts: [2], fromMs: nil, toMs: nil, incomplete: false)
    let pulse = TajwidPace()
    pulse.shortVowels = [6, 6, 6]
    for (id, length) in [(36, 58), (36, 58), (0, 58), (35, 58), (36, 12)] {
        let retry = coach(pulse)
        let full = spoken([2,31,19,id,10,33], held: length)
        var discrete = full
        discrete.remove(at: 3)
        precondition(retry.missingMadd(sites: aoudhou, sounds: discrete, unit: 3) == nil)
        retry.update(timeWord(full, burst: 0.9))
        let found = retry.missingMadd(sites: aoudhou, sounds: discrete, unit: 3)
        if id != 36 { precondition(found == nil); continue }
        guard let found, found.index == 3 else { fatalError("Voyelle tenue ignorée malgré une preuve de durée") }
        let live = coach(pulse)
        live.update(timeWord(full, burst: 0.9))
        let initial = live.follow(sites: aoudhou, sounds: discrete, minWord: 1, annotations: ann, final: true)
        precondition(initial?.heard == (length == 12 ? nil : 6))
        discrete.insert(found.sound, at: found.index)
        let result = retry.verifyRepeat(sites: aoudhou, sounds: discrete, after: nil, target: repeatFocus,
                                        annotations: ann, final: true)
        precondition(result.verified == (length == 12))
        precondition(result.issue?.heard == (length == 12 ? nil : 6))
    }
    let joined = Phoneme.sites(from: [24,20,31,21,36,11], wordBar: 1)
    let missing = BrainFinding(kind: .word, check: "word_del", unit: 0, word: 1, experimental: false)
    let practice = WordPracticeEngine.buildPractice(sites: joined, finding: missing, wordText: "ٱلْغَفُورُ")!
    func validated(_ ids: [Int], proof: Bool) -> Bool {
        let match = WordPracticeEngine.matchRepeatedWord(practice: practice, sounds: heard(ids), wordBar: 1, final: true,
            confirmsOnset: { expected, first in proof && expected == 24 && first.id == 20 })
        if case .matched(_,let end) = match { return end == ids.count }
        return false
    }
    precondition(!validated([20,31,21,36,11], proof: false))
    precondition(validated([20,31,21,36,11], proof: true))
    precondition(!validated([20,31,21,36], proof: true))
    let intact = spoken([2,31,19,36,10,33], held: 13)
    let conflicting = spoken([2,31,19,36,35,10,33], held: 12)
    let mixed = coach(pulse)
    mixed.update(timeWord(conflicting, burst: 0.9))
    let partial = [0,1,2,5,6].map { conflicting[$0] }
    precondition(mixed.missingMadd(sites: aoudhou, sounds: partial, unit: 3, retry: true) == nil)
    let opening = coach(pulse)
    opening.update(timeWord(intact, burst: 0.9))
    precondition(opening.confirmsShortVowel(31, fromMs: 200, toMs: 360))
    precondition(!opening.confirmsShortVowel(32, fromMs: 200, toMs: 360))
    precondition(!opening.confirmsShortVowel(31, fromMs: 360, toMs: 490))
    let duration = BrainFinding(kind: .madd, check: "madd", unit: 3, word: 1, experimental: false,
                                expected: 36, heard: 4, counts: [2])
    let word = WordPracticeEngine.buildPractice(sites: aoudhou, finding: duration, wordText: "أَعُوذُ")!
    for held in [12, 48] {
        let take = spoken([2,31,19,36,10,33], held: held)
        let onsetClipped = Array(take.dropFirst())
        let match = WordPracticeEngine.matchRepeatedWord(practice: word, sounds: onsetClipped, wordBar: 1, final: true)
        guard case .matched(0,5) = match else { fatalError("Madd mesurable bloqué avant vérification") }
        let timing = coach(pulse)
        timing.update(timeWord(take, burst: 0.9))
        let verdict = timing.verifyRepeat(sites: aoudhou, sounds: onsetClipped, after: nil,
                                          target: repeatFocus, annotations: ann, final: true)
        precondition(verdict.verified == (held == 12))
        precondition(verdict.issue?.heard == (held == 12 ? nil : 6))
        var noVowel = onsetClipped
        noVowel.remove(at: 2)
        precondition(timing.missingMadd(sites: aoudhou, sounds: noVowel, unit: 3, retry: true)?.index == 2)
    }
    for ids in [[31,19,36], [7,31,19,36,10,33], [31,19,35,10,33]] {
        if case .matched = WordPracticeEngine.matchRepeatedWord(practice: word, sounds: heard(ids), wordBar: 1, final: true) {
            fatalError("Reprise tronquée ou contradictoire acceptée")
        }
    }
    print("Madd remesuré malgré une hamza initiale absente du décodage, consonne contradictoire refusée.")
    let sparse = [intact[1], intact[4], intact[5]]
    for (ids, accepted) in [([2,31,19,36,10,33], true), ([2,31,0,36,10,33], false),
                            ([2,31,18,36,10,33], false), ([2,31,19,35,10,33], false),
                            ([2,31,19,36,0,0], false)] {
        let fresh = coach(pulse)
        fresh.update(timeWord(spoken(ids, held: 13), burst: 0.9))
        precondition(fresh.completeRetry(sites: aoudhou, sounds: sparse) == accepted)
    }
    print("Deux reprises trop longues, silence, autre voyelle, reprise correcte et lām initial vérifiés.")
}
