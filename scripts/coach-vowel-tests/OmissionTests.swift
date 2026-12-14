// Same phoneme traces as src/components/Hifdh/pronunciationLive.test.ts.
// The detector receives only the settled part of each microphone take.
func runOmissionTests() {
    func sounds(_ ids: [Int], scores: [Int: Double] = [:]) -> [HeardSound] {
        ids.enumerated().map { index, id in
            HeardSound(id: id, firstMs: index * 80, lastMs: index * 80 + 40,
                       confidence: scores[index] ?? 0.98)
        }
    }

    func check(_ reason: String, _ reference: PronunciationReference, _ stable: [HeardSound],
               word: Int? = nil, incomplete: Bool = false, allowClippedJoin: Bool = false) {
        let result = LivePronunciationDetectors.liveWordOmission(
            reference: reference, stable: stable, allowClippedJoin: allowClippedJoin
        )
        precondition(result?.word == word && (result?.incomplete ?? false) == incomplete,
                     "\(reason) — attendu \(String(describing: word)), incomplet=\(incomplete), obtenu \(String(describing: result))")
    }

    let ikhlas = Phoneme.reference(from: [
        22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9
    ], wordBar: 1)
    let gap = [22,24,27,28,2,7,9]
    check("Al-Ikhlâs : mot entier oublié", ikhlas, sounds(gap), word: 3, allowClippedJoin: true)
    check("Al-Ikhlâs : mot commencé", ikhlas, sounds([22,24,27,28,24,7,9]),
          word: 3, incomplete: true, allowClippedJoin: true)
    check("Al-Ikhlâs : récitation intacte", ikhlas, sounds(ikhlas.phonemes), allowClippedJoin: true)
    check("Al-Ikhlâs : suite trop courte", ikhlas, sounds(Array(gap.dropLast())), allowClippedJoin: true)
    check("Al-Ikhlâs : signal incertain", ikhlas,
          sounds(gap, scores: Dictionary(uniqueKeysWithValues: gap.indices.map { ($0, 0.89) })),
          allowClippedJoin: true)

    // The decoder lost the final qāf of خَلَقَ immediately before skipped سَبْعَ.
    let mulk3 = Phoneme.reference(from: [
        24,10,1,8,24,22,1,13,3,19,1,13,25,28,4,1,17,3,22
    ], wordBar: 1)
    let droppedQaf = [24,10,8,24,13,25,28,4,17]
    check("Al-Mulk 3 : trop tôt après perte du qāf", mulk3, sounds(Array(droppedQaf.prefix(7))))
    check("Al-Mulk 3 : oubli après perte du qāf", mulk3, sounds(Array(droppedQaf.prefix(8))), word: 3)
    check("Al-Mulk 3 : qāf encore perceptible", mulk3,
          sounds([24,10,8,24,22,13,25,28,4], scores: [4: 0.78]), word: 3)
    check("Al-Mulk 3 : consonne suivante incertaine", mulk3, sounds(droppedQaf, scores: [6: 0.72]))
    var intact = mulk3.phonemes
    intact.remove(at: 4)
    check("Al-Mulk 3 : perte du qāf seule", mulk3, sounds(intact))

    let mulk1 = Phoneme.reference(from: [
        4,3,11,23,1,24,10,1,3,29,9,27,1,24,25,24,23,1,28,27,28
    ], wordBar: 1)
    let doubled = [4,3,11,23,24,10,24,24,25,24,23,28]
    check("Al-Mulk 1 : liaison doublée encore ambiguë", mulk1, sounds(Array(doubled.dropLast())))
    check("Al-Mulk 1 : liaison doublée confirmée", mulk1, sounds(doubled), word: 3)
    check("Al-Mulk 1 : récitation intacte", mulk1, sounds(mulk1.phonemes))

    let restart = Phoneme.reference(from: [
        4,31,3,34,11,31,23,31,1,24,31,10,35,1,3,32,29,31,9,32,27,32,1,
        24,25,33,24,23,33,1,28,31,27,33,28,31,1,19,31,24,34
    ], wordBar: 1)
    let earlierChange = [4,31,25,34,11,31,23,31,24,31,10,35]
    let continuation = [25,33,24,23,33,28,31,27,33,28,31,19,31]
    check("Al-Mulk 1 : faute puis oubli", restart, sounds(earlierChange + [24] + continuation), word: 3)
    check("Al-Mulk 1 : faute puis oubli et attaque tronquée", restart,
          sounds(earlierChange + continuation), word: 3)
    check("Al-Mulk 1 : attaque tronquée sans confirmation", restart,
          sounds(Array((earlierChange + continuation).prefix(21))))
    check("Al-Mulk 1 : faute seule, mot bien récité", restart,
          sounds(earlierChange + [3,32,29,31,9,32,27,32] + continuation))

    // On resumption only the kasra distinguishes the surviving lām of كُلِّ from عَلَى.
    let resumed = Phoneme.reference(from: [
        24,25,33,24,23,33,1,28,31,27,33,28,31,1,19,31,24,34,1,23,33,24,32,1,
        14,31,29,2,32,30,1,22,31,9,35,11
    ], wordBar: 1)
    var kasra = [24,25,33,24,23,33,28,31,27,33,28,31,24,32,14,31,29,2,32,22,31,9,35,11]
    check("Reprise : la kasra identifie le mot suivant", resumed, sounds(kasra), word: 3)
    kasra.remove(at: 13)
    check("Reprise : mots ambigus sans la kasra", resumed, sounds(kasra))
    let resumedPhones = [24,25,24,23,28,27,28,23,24,14,29,2,22,9]
    check("Reprise : attendre la cinquième consonne", resumed,
          sounds(Array(resumedPhones.prefix(11)), scores: [7: 0.88]))
    check("Reprise : deuxième oubli confirmé", resumed,
          sounds(Array(resumedPhones.prefix(12)), scores: [7: 0.88]), word: 3)
    check("Reprise : attaque trop faible", resumed, sounds(resumedPhones, scores: [7: 0.82]))
    check("Reprise : aucune omission après correction", resumed, sounds(resumed.phonemes, scores: [9: 0.88]))

    let baqara = Phoneme.reference(from: [
        10,24,23,1,24,23,4,3,1,24,1,11,29,3,1,21,27,1,27,9,1,24,24,25,4,22,26
    ], wordBar: 1)
    let clipped = [10,24,23,24,23,4,3,24,11,27,27,9,24,24,25]
    check("Al-Baqara : attendre la suite", baqara, sounds(Array(clipped.prefix(12))), allowClippedJoin: true)
    check("Al-Baqara : mot entamé et liaison tronquée", baqara, sounds(clipped),
          word: 4, incomplete: true, allowClippedJoin: true)
    var baqaraIntact = baqara.phonemes
    baqaraIntact.remove(at: 11)
    check("Al-Baqara : attaque perdue sans oubli", baqara, sounds(baqaraIntact), allowClippedJoin: true)

    let repeated = Phoneme.reference(from: [
        2,26,1,2,7,13,4,25,1,2,7,13,4,25,1,24,2,21,13,23,25
    ], wordBar: 1)
    check("Deux mots identiques : ne pas deviner lequel manque", repeated,
          sounds([2,26,2,7,13,4,25,24,2,21,13,23,25]), allowClippedJoin: true)

    let fatir = Phoneme.reference(from: [
        28,2,1,29,23,10,3,23,1,21,22,9,1,23,10,3,4,1,11,13,24,1,25,1,22,3,24,23
    ], wordBar: 1)
    let partial = [28,2,29,23,10,3,23,21,22,9,23,13,11,25,22,3]
    check("Fatir : mot incomplet encore incertain", fatir, sounds(Array(partial.dropLast())))
    check("Fatir : mot incomplet confirmé", fatir, sounds(partial), word: 4, incomplete: true)
    let fatirShift = Phoneme.reference(from: [
        19,9,28,26,1,2,26,25,1,29,9,19,1,7,12,3,27,1,24,29,23,26
    ], wordBar: 1)
    let shifted = [19,9,28,26,2,26,25,19,12,3,27,24,29,23,26]
    check("Fatir : attaque modifiée non confirmée", fatirShift, sounds(Array(shifted.prefix(12))))
    check("Fatir : oubli avec attaque modifiée", fatirShift, sounds(shifted), word: 3)
    // On-device failure: the decoder reported qu instead of wa after a
    // corrected word. The rest of the two following words is well anchored.
    let afterRepair = Phoneme.reference(from: [
        24,25,31,28,4,31,1,28,31,24,7,31,29,34,4,31,1,24,32,29,31,3,24,33,28,31,23,33,25
    ], wordBar: 1)
    func repaired(_ ids: [Int], scores: [Int: Double] = [:]) -> Int? {
        LivePronunciationDetectors.wordOmission(reference: afterRepair, stable: sounds(ids, scores: scores),
                                              afterRepair: true)?.word
    }
    let changed = [22,33,24,7,31,29,34,4,31,24,32,29,31,3]
    precondition(repaired(changed) == 1)
    precondition(repaired(Array(changed.dropFirst(2))) == 1)
    precondition(repaired(Array(changed.prefix(9))) == nil)
    precondition(repaired(changed, scores: [9: 0.79]) == nil)
    precondition(repaired([22] + afterRepair.phonemes.dropFirst()) == nil)
    precondition(repaired(afterRepair.phonemes) == nil)
    precondition(repaired(Array(afterRepair.phonemes.dropFirst(4))) == 1)
    let before = Phoneme.reference(from: [2,24,10,8,24,22,1,24,25,28,4,1,28,24,7,29,4], wordBar: 1)
    let after = Phoneme.reference(from: [2,24,10,1,8,24,22,1,13,3,19], wordBar: 1)
    let prior = Array(before.phonemes.dropLast(5))
    func ending(_ ids: [Int], min: Int? = nil) -> Bool {
        LivePronunciationDetectors.omittedBeforeNextVerse(current: before, next: after,
            sounds: sounds(ids), nextStartsWithWasl: true, afterRepeat: true, minimumOpeningSounds: min)
    }
    precondition(ending(prior + after.phonemes))
    precondition(ending(Array(prior.dropFirst()) + Array(after.phonemes.dropFirst())))
    precondition(!ending(before.phonemes + after.phonemes))
    precondition(!ending(prior))
    precondition(ending(prior + after.phonemes.prefix(3), min: 2))
    precondition(!ending(prior + after.phonemes.prefix(3)))
    precondition(Phoneme.beginsWithArticle("ٱلَّذِي"))
    precondition(Phoneme.beginsWithArticle("ٱلْمَوْتَ"))
    precondition(Phoneme.beginsWithArticle("الْغَفُورُ"))
    precondition(!Phoneme.beginsWithArticle("أَلَمْ"))
    let openingSites = Phoneme.sites(from: [2,31,24,31,10,35], wordBar: 1)
    let lost = BrainFinding(kind: .haraka, check: "vowel_del", unit: 1, word: 1, experimental: false, expected: 31)
    let wrong = BrainFinding(kind: .haraka, check: "vowel_sub", unit: 1, word: 1, experimental: false, expected: 31, heard: 32)
    let withVowel = sounds([2,32,24,31,10,35]), withoutVowel = sounds([2,24,31,10,35])
    precondition(LivePronunciationDetectors.disputedOpeningVowel(lost, sites: openingSites, sounds: withVowel))
    precondition(!LivePronunciationDetectors.disputedOpeningVowel(lost, sites: openingSites, sounds: withoutVowel))
    precondition(LivePronunciationDetectors.disputedOpeningVowel(wrong, sites: openingSites, sounds: withoutVowel))
    precondition(!LivePronunciationDetectors.disputedOpeningVowel(wrong, sites: openingSites, sounds: withVowel))

    // Both initial hamzas were absent from the settled Duo trace.
    let mulk2 = Phoneme.reference(from: [
        2,24,10,1,8,24,22,1,24,25,28,4,1,28,24,7,29,4,1,24,29,3,24,28,23,25,1,
        2,29,23,25,1,2,7,13,26,1,19,25,24,1,28,27,28,1,24,19,12,12,1,24,20,21,11
    ], wordBar: 1)
    func mulkTransition(_ ids: [Int]) -> Bool {
        LivePronunciationDetectors.omittedBeforeNextVerse(current: mulk2, next: after, sounds: sounds(ids),
            nextStartsWithWasl: Phoneme.beginsWithArticle("ٱلَّذِي"))
    }
    let leading = Array(mulk2.phonemes.dropFirst())
    let opening = Array(after.phonemes.dropFirst().prefix(5))
    precondition(mulkTransition(leading.dropLast(4) + opening))
    precondition(!mulkTransition(leading + opening))
    precondition(!mulkTransition(leading.dropLast(4) + opening.prefix(2)))
    let intactPrefix = Array(mulk2.phonemes.dropLast(4))
    let weakOpening = intactPrefix + [2] + opening
    func weakWasl(_ ids: [Int], scores: [Int: Double]) -> Bool {
        LivePronunciationDetectors.omittedBeforeNextVerse(current: mulk2, next: after,
            sounds: sounds(ids, scores: scores), nextStartsWithWasl: true)
    }
    let weak = intactPrefix.count
    precondition(weakWasl(weakOpening, scores: [weak: 0.47]))
    precondition(weakWasl(weakOpening, scores: [weak-1: 0.82, weak: 0.83]))
    precondition(!weakWasl(weakOpening, scores: [weak-1: 0.72, weak: 0.83]))
    precondition(!weakWasl(weakOpening, scores: [weak-2: 0.8, weak-1: 0.82, weak: 0.83]))
    precondition(!weakWasl(Array(weakOpening.dropLast()), scores: [weak-1: 0.82, weak: 0.83]))
    precondition(!weakWasl(mulk2.phonemes + [2] + opening, scores: [weak-1: 0.82]))
    precondition(!weakWasl(Array(weakOpening.dropLast()), scores: [weak: 0.47]))
    precondition(!weakWasl(weakOpening, scores: [weak: 0.47, weak+4: 0.71]))
    precondition(!weakWasl(mulk2.phonemes + [2] + opening, scores: [weak+4: 0.47]))
    // Two distant fā sounds straddled pauses on the physical microphone.
    // The later pause must not reopen an already recited word.
    let tail3 = Phoneme.reference(from: [
        13,25,28,4,1,17,3,22,1,25,1,4,11,1,21,1,8,24,22,1,11,7,25,26,1,25,1,
        4,21,28,4,1,21,11,6,19,1,24,3,15,11,1,27,24,1,4,11,1,25,1,21,17,11
    ], wordBar: 1)
    let captured = [13,25,28,4,17,3,22,24,4,11,21,8,24,22,11,7,25,26,25,4,21,21,11,6,19,24,3,15,11]
    let times = [4360,4560,4960,5360,6480,6720,7200,8400,8760,8960,9440,9800,10040,10240,
                 10680,10880,11120,11480,11720,12720,13040,14400,14600,14800,14920,15800,16000,16100,16200]
    let trace = zip(captured, times).map { HeardSound(id: $0, firstMs: $1, lastMs: $1+40, confidence: 0.99) }
    for n in 1...trace.count {
        let alert = LivePronunciationDetectors.wordOmission(reference: tail3, stable: Array(trace.prefix(n)), afterRepair: true)
        precondition(alert == nil, "Une pause tardive a déclenché une alerte sur un mot déjà lu à l’étape \(n)")
    }
    let fatiha = Phoneme.reference(from: [2,11,7,25,26,1,11,7,25], wordBar: 1)
    precondition(LivePronunciationDetectors.wordOmission(reference: fatiha, stable: sounds([11,7,25,26,11,7,25])) == nil)
    precondition(LivePronunciationDetectors.wordOmission(reference: baqara,
        stable: sounds([10,24,23,24,23,4,3,11,29,3,21,27]))?.word == 3)
    let omitted = BrainFinding(kind: .word, check: "word_del", unit: 0, word: 1, experimental: false)
    let word = Phoneme.sites(from: [24,25,31,28,4,31,1,28,31,24], wordBar: 1)
    let practice = WordPracticeEngine.buildPractice(sites: word, finding: omitted, wordText: "ٱلْمَوْتَ")!
    if case .matched = WordPracticeEngine.matchRepeatedWord(practice: practice, sounds: sounds([24,25,31,28]), wordBar: 1, final: true) {
        fatalError("Un mot encore incomplet ne doit pas être validé.")
    }
    guard case .matched(_,6) = WordPracticeEngine.matchRepeatedWord(practice: practice,
        sounds: sounds([24,25,31,28,4,31,28,31,24]), wordBar: 1, final: false) else {
        fatalError("La répétition ne doit pas absorber le début du mot suivant.")
    }
    let pause = Phoneme.sites(from: [21,35,27,32], wordBar: 1)
    let endingMark = WaqfEnding.atWord(pause, text: "فِيهِ ۛ", verseEnd: false)!
    let tone = sounds(pause.map(\.id))
    precondition(endingMark.permitsStoppedMadd(pause[1], consonantSound: tone[2], tail: tone[3], nextMs: 650))
    precondition(!endingMark.permitsStoppedMadd(pause[1], consonantSound: tone[2], tail: tone[3], nextMs: 330))
    let onset = BrainFinding(kind: .letter, check: "cons_sub", unit: 4, word: 2, experimental: false,
                             expected: 27, heard: 2, fromMs: 640, toMs: 680)
    precondition(endingMark.isBriefRestart(onset, sounds: tone))
    precondition(!endingMark.isBriefRestart(onset, sounds: tone + [HeardSound(id: 32, firstMs: 550, lastMs: 590, confidence: 0.99)]))
    print("Oublis et mots incomplets vérifiés sur Al-Mulk, Al-Ikhlâs, Al-Baqara et Fatir.")
}
