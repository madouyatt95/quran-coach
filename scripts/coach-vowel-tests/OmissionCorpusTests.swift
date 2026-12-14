import Foundation

// Optional slower pass. Simulates settled consonants, not a microphone.
// Run an optimized build from the repository root with --corpus.
func runOmissionCorpusTests() throws {
    let path = URL(fileURLWithPath: "ios/App/App/TajwidData/phonetics", isDirectory: true)
    var verses = 0, correct = 0, wrong = 0, missed = 0, incomplete = 0
    var endings = 0, foundEnds = 0, substitutions = 0, clipped = 0

    func settled(_ ids: [Int]) -> [HeardSound] {
        ids.enumerated().map { n, id in
            HeardSound(id: id, firstMs: n * 80, lastMs: n * 80 + 40, confidence: 0.99)
        }
    }

    for surah in 1...114 {
        let data = try Data(contentsOf: path.appendingPathComponent("\(surah).json"))
        let rows = try JSONSerialization.jsonObject(with: data) as! [[Any]]
        let versesInSurah = rows.map { row in
            Phoneme.reference(from: Data(base64Encoded: row[0] as! String)!.map(Int.init), wordBar: 1)
        }
        for (index, ref) in versesInSurah.enumerated() {
            let seq = ref.phonemes
            let location = "\(surah):\(index + 1)"
            verses += 1
            func omission(_ ids: [Int]) -> (word: Int, incomplete: Bool)? {
                LivePronunciationDetectors.wordOmission(reference: ref, stable: settled(ids))
            }
            precondition(omission(seq) == nil, "Faux oubli sur \(location)")
            if index + 1 < versesInSurah.count, let last = ref.positions.firstIndex(of: ref.wordCount) {
                let next = versesInSurah[index + 1]
                func skippedEnd(_ prefix: [Int]) -> Bool {
                    LivePronunciationDetectors.omittedBeforeNextVerse(current: ref, next: next,
                        sounds: settled(prefix + next.phonemes.prefix(6)), nextStartsWithWasl: false)
                }
                precondition(!skippedEnd(seq), "Fausse omission en fin de \(location)")
                if skippedEnd(Array(seq.prefix(last))) { foundEnds += 1 }
                endings += 1
            }
            let starts = ref.positions.indices.filter { $0 == 0 || ref.positions[$0] != ref.positions[$0 - 1] }
            for start in starts {
                var altered = Array(seq.prefix(start + 8))
                altered[start] = altered[start] == 22 ? 21 : 22
                precondition(omission(altered) == nil, "Lettre confondue avec un oubli sur \(location)")
                substitutions += 1
            }
            for (start, end) in zip(starts, starts.dropFirst()) {
                let word = ref.positions[start]
                let prefix = Array(seq.prefix(start))
                if end - start >= 3 {
                    let lostOnset = prefix + seq.dropFirst(start + 1).prefix(8)
                    precondition(omission(lostOnset) == nil, "Début tronqué sur \(location) mot \(word)")
                    clipped += 1
                }
                // Stop at the first alert, as the coach would in a real session.
                var stream = prefix
                var result: (word: Int, incomplete: Bool)?
                for id in seq.dropFirst(end).prefix(7) {
                    stream.append(id)
                    result = omission(stream)
                    if result != nil { break }
                }
                guard let result else { missed += 1; continue }
                if result.word != word { wrong += 1; continue }
                if result.incomplete { incomplete += 1 }
                correct += 1
            }
        }
    }
    print("\(verses) versets intacts, \(substitutions) substitutions et \(clipped) attaques tronquées sans faux oubli.")
    print("\(correct) mots localisés dont \(incomplete) signalés incomplets, \(wrong) mal localisés, \(missed) sans alerte.")
    print("\(foundEnds) derniers mots détectés sur \(endings) transitions.")
    precondition(verses == 6236 && endings == 6122 && correct + wrong + missed == 71245)
    precondition(correct >= 70959 && wrong <= 49 && foundEnds >= 5734, "Régression sur les omissions")
}
