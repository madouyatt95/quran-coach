// Native Swift port of Quran Coach's vocal brain:
// - quranLabFeedback.ts (CTC forward/backward dual-head fusion + ML timing alignment + Madd/Qalqalah/Gemination)
// - continuousAligner.ts (semi-global multi-verse DP aligner with Isti'adha/Basmala skip & waqf tolerance)
// - pronunciationLive.ts (acoustics corroboration, onset skip, strict multi-word omission, live vowel windows)
// - pronunciationBoundary.ts (next-verse boundary + final-word omission guard)
// - pronunciationTiming.ts (rolling pace tracker + live Madd/Qalqalah timing coach)
// - pronunciationWord.ts (intelligent single-word / in-context repeat validation)
// - pronunciationFeedback.ts (French diagnostic labels & Arabic glyphs)
import Foundation

// MARK: - Core Types & Phoneme Helpers

enum QuranLabPreset: String, CaseIterable {
    case strict
    case balanced
    case sensitive
    case verySensitive = "very_sensitive"
}

struct QuranLabHead {
    let frames: Int
    let classes: Int
    let values: [Float]

    @inline(__always)
    func emission(frame: Int, unit: Int) -> Double {
        Double(values[frame * classes + unit])
    }
}

struct HeardSound {
    let id: Int
    let firstMs: Int
    let lastMs: Int
    let confidence: Double?
}

struct PronunciationChunk {
    let sounds: [HeardSound]
    let settled: Int
    let firstFrame: Int
    let endMs: Int
    let early: QuranLabHead?
    let final: QuranLabHead?
    let timing: QuranLabHead?
    let qalqalah: QuranLabHead?
    var gem: QuranLabHead? = nil
}

struct PronunciationSite: Hashable {
    let id: Int
    let word: Int
    let unit: Int
}

struct PronunciationReference {
    let phonemes: [Int]
    let positions: [Int]
    let vowelsAfter: [Int]
    let wordCount: Int
    let vowelsOnly: Bool
}

enum MaddClass: String {
    case fixed2, muttasil, free, lazim
}

struct LengtheningSite {
    let unit: Int
    let kind: MaddClass
    let scoring: [Int]
}

struct QuranLabAnnotations {
    let lengthening: [LengtheningSite]
    let geminate: [Int]
}

enum FindingKind: String {
    case word
    case letter
    case haraka
    case madd
    case shadda
    case qalqalah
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

struct BrainFinding: Identifiable {
    let id = UUID()
    let kind: FindingKind
    let check: String
    let unit: Int
    let word: Int           // 1-based word index inside ayah
    let experimental: Bool
    var expected: Int?
    var heard: Int?
    var counts: [Int]?
    var fromMs: Int?
    var toMs: Int?
    var incomplete: Bool = false

    // French UI descriptions filled by describeFinding
    var letter: String?
    var targetLabel: String = ""
    var observedLabel: String = ""
    var targetGlyph: String?
    var observedGlyph: String?
}

struct TajwidCoachOptions {
    var madd: Bool = true
    var qalqalah: Bool = true
}

enum Phoneme {
    /// String.hasPrefix compares extended grapheme clusters. A vocalized
    /// lām (sukūn, shadda…) is not equal to the bare letter in "ٱل".
    static func beginsWithArticle(_ text: String) -> Bool {
        var letters = text.unicodeScalars.lazy.filter { $0.properties.generalCategory == .otherLetter }.makeIterator()
        guard let alif = letters.next(), alif.value == 0x0671 || alif.value == 0x0627 else { return false }
        return letters.next()?.value == 0x0644
    }

    static let vocabularySize = 38
    static let timingMs = 20
    static let qalqalahUnits: Set<Int> = [3, 6, 9, 17, 22]

    @inline(__always) static func isConsonant(_ u: Int) -> Bool { u >= 2 && u <= 29 }
    @inline(__always) static func isShortVowel(_ u: Int) -> Bool { u >= 31 && u <= 33 }
    @inline(__always) static func isLongVowel(_ u: Int) -> Bool { u >= 34 && u <= 36 }
    @inline(__always) static func isVowel(_ u: Int) -> Bool { u >= 31 && u <= 36 }
    @inline(__always) static func isVoiced(_ u: Int) -> Bool { u >= 2 && u <= 37 }

    /// Compare the vowel's identity independently of its measured duration.
    static func sameSound(_ expected: Int, _ heard: Int) -> Bool {
        expected == heard || (isVowel(expected) && isVowel(heard) && abs(expected - heard) == 3)
    }

    @inline(__always)
    static func isBriefVowel(expected: Int, heard: HeardSound, next: HeardSound?) -> Bool {
        guard isShortVowel(expected), heard.id == expected + 3,
              heard.lastMs - heard.firstMs <= 80,
              let next, isConsonant(next.id),
              next.firstMs - heard.firstMs <= 200 else { return false }
        return true
    }

    /// The release burst can produce a brief vowel-like token between the
    /// stopped consonant and the following consonant.
    static func isQalqalahRelease(_ bonus: HeardSound, before next: HeardSound, after consonant: HeardSound) -> Bool {
        qalqalahUnits.contains(consonant.id) && isShortVowel(bonus.id) && isConsonant(next.id)
            && (0...65).contains(bonus.lastMs - bonus.firstMs)
            && (0...120).contains(bonus.firstMs - consonant.lastMs)
            && next.firstMs >= bonus.lastMs && next.firstMs - bonus.firstMs <= 150
    }

    @inline(__always)
    static func logAdd(_ a: Double, _ b: Double) -> Double {
        if a == -.infinity { return b }
        if b == -.infinity { return a }
        return a > b ? a + log1p(exp(b - a)) : b + log1p(exp(a - b))
    }

    static func reference(from units: [Int], wordBar: Int) -> PronunciationReference {
        let vowelsOnly = !units.contains(where: isConsonant)
        var phonemes: [Int] = []
        var positions: [Int] = []
        var vowelsAfter: [Int] = []
        var word = 1
        for i in 0..<units.count {
            let u = units[i]
            if u == wordBar {
                word += 1
            } else if vowelsOnly ? isVowel(u) : isConsonant(u) {
                phonemes.append(u)
                positions.append(word)
                let nxt = (i + 1 < units.count) ? units[i + 1] : 0
                vowelsAfter.append(isVowel(nxt) ? nxt : 0)
            }
        }
        return PronunciationReference(
            phonemes: phonemes,
            positions: positions,
            vowelsAfter: vowelsAfter,
            wordCount: word,
            vowelsOnly: vowelsOnly
        )
    }

    static func sites(from units: [Int], wordBar: Int) -> [PronunciationSite] {
        var out: [PronunciationSite] = []
        out.reserveCapacity(units.count)
        var word = 1
        for u in units {
            if u == wordBar {
                word += 1
            } else {
                out.append(PronunciationSite(id: u, word: word, unit: out.count))
            }
        }
        return out
    }

    static func remainingUnits(_ units: [Int], wordBar: Int, fromWord: Int) -> [Int] {
        var first = 0
        var word = 1
        while first < units.count && word < fromWord {
            if units[first] == wordBar { word += 1 }
            first += 1
        }
        return word == fromWord ? Array(units[first...]) : []
    }

    static func mapRefWordToPrinted(word: Int, refWordCount: Int, printedWordCount: Int) -> Int {
        if printedWordCount <= 0 { return max(1, word) }
        if refWordCount <= 0 || refWordCount == printedWordCount {
            return min(printedWordCount, max(1, word))
        }
        let ratio = (Double(word) - 0.5) / Double(refWordCount)
        return min(printedWordCount, max(1, Int(floor(ratio * Double(printedWordCount))) + 1))
    }
}

// MARK: - 114-Surah Phonetic Annotations Store (Madd Classes & Gemination)

final class QuranLabPhoneticStore {
    private var cache: [Int: [Any]] = [:]

    func annotations(surah: Int, ayah: Int, expectedUnits: [Int]) -> QuranLabAnnotations? {
        let rows: [Any]
        if let cached = cache[surah] {
            rows = cached
        } else {
            guard let url = Bundle.main.url(forResource: "\(surah)", withExtension: "json", subdirectory: "TajwidData/phonetics"),
                  let data = try? Data(contentsOf: url),
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [Any] else {
                return nil
            }
            if cache.count >= 24, let firstKey = cache.keys.first { cache.removeValue(forKey: firstKey) }
            cache[surah] = arr
            rows = arr
        }
        guard ayah >= 1, ayah <= rows.count,
              let row = rows[ayah - 1] as? [Any], row.count >= 3,
              let encoded = row[0] as? String,
              let decoded = Data(base64Encoded: encoded) else {
            return nil
        }
        // Match against expected units (with wordBars stripped or raw — verify exact match)
        let stripped = expectedUnits.filter { $0 != 1 }
        let target: [Int]
        if decoded.count == expectedUnits.count {
            target = expectedUnits
        } else if decoded.count == stripped.count {
            target = stripped
        } else {
            return nil
        }
        for i in 0..<decoded.count {
            if Int(decoded[i]) != target[i] { return nil }
        }
        var lengthening: [LengtheningSite] = []
        if let rawLengths = row[1] as? [[Any]] {
            for item in rawLengths {
                guard item.count >= 3,
                      let unit = item[0] as? Int,
                      let kindStr = item[1] as? String,
                      let kind = MaddClass(rawValue: kindStr),
                      let scoring = item[2] as? [Int] else { continue }
                lengthening.append(LengtheningSite(unit: unit, kind: kind, scoring: scoring))
            }
        }
        let geminate = (row[2] as? [Int]) ?? []
        return QuranLabAnnotations(lengthening: lengthening, geminate: geminate)
    }
}

// MARK: - Calibration Parser (model.calibration.data)

final class QuranLabCalibration {
    struct Fusion {
        let heads: [String]
        let a: [String: Double]
        let clipLow: Double
        let clipHigh: Double
        let inter1Prep: String
    }

    struct SiteConfig {
        let status: String
        let thresholds: [String: Double]
    }

    struct CalibratedTau {
        let status: String
        let tau: Double?
        let presetTau: [String: Double]
    }

    struct MaddCut {
        let status: String
        let cut24: Double?
        let cut46: Double?
    }

    struct MaddConfig {
        let status: String
        let minShortVowels: Int?
        let cuts: [String: MaddCut]
        let presetCuts: [String: [String: MaddCut]]
    }

    struct ContextParams {
        let fusion: Fusion?
        let sites: [String: SiteConfig]
        let gemination: CalibratedTau?
        let qalqalah: CalibratedTau?
        let madd: MaddConfig?
    }

    let classes: [String]
    let contexts: [String: ContextParams]

    init?(data: Data) {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        self.classes = (root["classes"] as? [String]) ?? []
        var parsedContexts: [String: ContextParams] = [:]
        if let rawContexts = root["contexts"] as? [String: [String: Any]] {
            for (ctxName, ctx) in rawContexts {
                var fusion: Fusion?
                if let f = ctx["fusion"] as? [String: Any],
                   let heads = f["heads"] as? [String],
                   let clip = f["clip"] as? [NSNumber], clip.count >= 2 {
                    var aMap: [String: Double] = [:]
                    if let rawA = f["a"] as? [String: NSNumber] {
                        for (k, v) in rawA { aMap[k] = v.doubleValue }
                    }
                    fusion = Fusion(
                        heads: heads,
                        a: aMap,
                        clipLow: clip[0].doubleValue,
                        clipHigh: clip[1].doubleValue,
                        inter1Prep: (f["inter1_prep"] as? String) ?? ""
                    )
                }

                var sitesMap: [String: SiteConfig] = [:]
                if let rawSites = ctx["sites"] as? [String: [String: Any]] {
                    for (sName, sDict) in rawSites {
                        var th: [String: Double] = [:]
                        if let rawTh = sDict["thresholds"] as? [String: NSNumber] {
                            for (k, v) in rawTh { th[k] = v.doubleValue }
                        }
                        sitesMap[sName] = SiteConfig(status: (sDict["status"] as? String) ?? "", thresholds: th)
                    }
                }

                func parseTau(_ dict: [String: Any]?) -> CalibratedTau? {
                    guard let dict else { return nil }
                    var pt: [String: Double] = [:]
                    if let rawPt = dict["preset_tau"] as? [String: NSNumber] {
                        for (k, v) in rawPt { pt[k] = v.doubleValue }
                    }
                    return CalibratedTau(
                        status: (dict["status"] as? String) ?? "",
                        tau: (dict["tau"] as? NSNumber)?.doubleValue,
                        presetTau: pt
                    )
                }

                func parseCut(_ dict: [String: Any]) -> MaddCut {
                    MaddCut(
                        status: (dict["status"] as? String) ?? "",
                        cut24: (dict["2|4"] as? NSNumber)?.doubleValue,
                        cut46: (dict["4|6"] as? NSNumber)?.doubleValue
                    )
                }

                var maddCfg: MaddConfig?
                if let mDict = ctx["madd"] as? [String: Any] {
                    var cuts: [String: MaddCut] = [:]
                    if let rawCuts = mDict["cuts"] as? [String: [String: Any]] {
                        for (k, v) in rawCuts { cuts[k] = parseCut(v) }
                    }
                    var presetCuts: [String: [String: MaddCut]] = [:]
                    if let rawPC = mDict["preset_cuts"] as? [String: [String: [String: Any]]] {
                        for (presetKey, byClass) in rawPC {
                            var sub: [String: MaddCut] = [:]
                            for (k, v) in byClass { sub[k] = parseCut(v) }
                            presetCuts[presetKey] = sub
                        }
                    }
                    maddCfg = MaddConfig(
                        status: (mDict["status"] as? String) ?? "",
                        minShortVowels: (mDict["min_short_vowels"] as? NSNumber)?.intValue,
                        cuts: cuts,
                        presetCuts: presetCuts
                    )
                }

                parsedContexts[ctxName] = ContextParams(
                    fusion: fusion,
                    sites: sitesMap,
                    gemination: parseTau(ctx["gemination"] as? [String: Any]),
                    qalqalah: parseTau(ctx["qalqalah"] as? [String: Any]),
                    madd: maddCfg
                )
            }
        }
        self.contexts = parsedContexts
    }

    static func allows(status: String?, optIn: Bool) -> Bool {
        status == "validated" || (optIn && (status == "experimental" || status == "unverified"))
    }
}

// MARK: - Calibrated CTC Forward/Backward & ML Timing Scorer (quranLabFeedback.ts)

struct TimingSpan {
    var from: Int
    var to: Int
}

enum QuranLabScorer {
    struct Alternative {
        let check: String
        let position: Int
        let remove: Int
        let replacement: Int?
    }

    static func readHead(_ head: QuranLabHead?, classes: Int) -> QuranLabHead? {
        guard let head, head.frames > 0, head.frames <= 4000,
              head.classes == classes, head.values.count == head.frames * classes else { return nil }
        return head
    }

    static func siteAlternatives(path: [Int], site: Int) -> [Alternative] {
        var out: [Alternative] = []
        let next = (site + 1 < path.count) ? path[site + 1] : 0
        for u in 2...30 where u != path[site] {
            out.append(Alternative(check: "cons_sub", position: site, remove: 1, replacement: u))
        }
        out.append(Alternative(check: "cons_del", position: site, remove: 1, replacement: nil))
        if Phoneme.isVowel(next) {
            for u in 31...36 where u != next {
                let check = (next + 3 == u) ? "short_to_long" : (next - 3 == u ? "long_to_short" : "vowel_sub")
                out.append(Alternative(check: check, position: site + 1, remove: 1, replacement: u))
            }
            out.append(Alternative(check: "vowel_del", position: site + 1, remove: 1, replacement: nil))
        } else {
            for u in 31...36 {
                out.append(Alternative(check: "vowel_ins", position: site + 1, remove: 0, replacement: u))
            }
        }
        return out
    }

    struct CTCLikelihoods {
        let base: Double
        let states: [Int]
        let frameCount: Int
        let forward: [Double]
        let backward: [Double]
        let head: QuranLabHead
        let mergeBar: Bool

        @inline(__always)
        private func read(_ frame: Int, _ unit: Int) -> Double {
            if mergeBar && unit == 0 {
                return Phoneme.logAdd(head.emission(frame: frame, unit: 0), head.emission(frame: frame, unit: 1))
            }
            return head.emission(frame: frame, unit: unit)
        }

        func alternative(_ edit: Alternative) -> Double {
            let stateCount = states.count
            let prefix = 2 * edit.position - 1
            let suffix = 2 * (edit.position + edit.remove) + 1
            let hasPrefix = prefix >= 0
            let hasSuffix = suffix < stateCount
            let leftToken = hasPrefix ? states[prefix] : -1
            let rightToken = hasSuffix ? states[suffix] : -1
            let nextToken = edit.replacement

            var before = hasPrefix ? -.infinity : read(0, 0)
            var token: Double = (hasPrefix || nextToken == nil) ? -.infinity : read(0, nextToken!)
            var after: Double = -.infinity
            var result = (!hasPrefix && nextToken == nil && hasSuffix) ? backward[suffix] : -.infinity

            for frame in 1..<frameCount {
                let row = frame * stateCount
                let left = hasPrefix ? forward[row - stateCount + prefix] : -.infinity
                if hasSuffix {
                    var exitVal = (nextToken == nil) ? before : after
                    let canSkip = (nextToken == nil) ? (leftToken != rightToken) : (nextToken! != rightToken)
                    if canSkip {
                        exitVal = Phoneme.logAdd(exitVal, nextToken == nil ? left : token)
                    }
                    result = Phoneme.logAdd(result, exitVal + backward[row + suffix])
                }
                if let nt = nextToken {
                    after = Phoneme.logAdd(after, token) + read(frame, 0)
                    var enter = Phoneme.logAdd(token, before)
                    if leftToken != nt { enter = Phoneme.logAdd(enter, left) }
                    token = enter + read(frame, nt)
                }
                before = Phoneme.logAdd(before, left) + read(frame, 0)
            }
            if hasSuffix { return result }
            if nextToken != nil { return Phoneme.logAdd(after, token) }
            let lastRow = (frameCount - 1) * stateCount
            return Phoneme.logAdd(before, hasPrefix ? forward[lastRow + prefix] : -.infinity)
        }
    }

    static func computeLikelihoods(head: QuranLabHead, path: [Int], mergeBar: Bool) -> CTCLikelihoods {
        var states: [Int] = [0]
        states.reserveCapacity(path.count * 2 + 1)
        for u in path {
            states.append(u)
            states.append(0)
        }
        let stateCount = states.count
        let frameCount = head.frames
        var forward = [Double](repeating: -.infinity, count: frameCount * stateCount)
        var backward = [Double](repeating: -.infinity, count: frameCount * stateCount)

        @inline(__always)
        func read(_ f: Int, _ u: Int) -> Double {
            mergeBar && u == 0
                ? Phoneme.logAdd(head.emission(frame: f, unit: 0), head.emission(frame: f, unit: 1))
                : head.emission(frame: f, unit: u)
        }
        @inline(__always)
        func jumpInto(_ s: Int) -> Bool {
            s >= 2 && states[s] != 0 && states[s] != states[s - 2]
        }

        forward[0] = read(0, 0)
        if stateCount > 1 { forward[1] = read(0, states[1]) }
        for frame in 1..<frameCount {
            let row = frame * stateCount
            let prev = row - stateCount
            for s in 0..<stateCount {
                var v = forward[prev + s]
                if s > 0 { v = Phoneme.logAdd(v, forward[prev + s - 1]) }
                if jumpInto(s) { v = Phoneme.logAdd(v, forward[prev + s - 2]) }
                forward[row + s] = v + read(frame, states[s])
            }
        }

        let lastRow = (frameCount - 1) * stateCount
        backward[lastRow + stateCount - 1] = read(frameCount - 1, 0)
        if stateCount >= 2 {
            backward[lastRow + stateCount - 2] = read(frameCount - 1, states[stateCount - 2])
        }
        if frameCount >= 2 {
            for frame in stride(from: frameCount - 2, through: 0, by: -1) {
                let row = frame * stateCount
                let next = row + stateCount
                for s in stride(from: stateCount - 1, through: 0, by: -1) {
                    var v = backward[next + s]
                    if s + 1 < stateCount { v = Phoneme.logAdd(v, backward[next + s + 1]) }
                    if s + 2 < stateCount && jumpInto(s + 2) { v = Phoneme.logAdd(v, backward[next + s + 2]) }
                    backward[row + s] = v + read(frame, states[s])
                }
            }
        }

        let base = stateCount >= 2
            ? Phoneme.logAdd(forward[lastRow + stateCount - 1], forward[lastRow + stateCount - 2])
            : forward[lastRow]
        return CTCLikelihoods(base: base, states: states, frameCount: frameCount, forward: forward, backward: backward, head: head, mergeBar: mergeBar)
    }

    /// Maximum-likelihood timing alignment (20ms frames, blank states only at word boundaries).
    static func alignTiming(head: QuranLabHead, path: [Int], words: [Int]) -> [TimingSpan]? {
        guard !path.isEmpty, let head = readHead(head, classes: Phoneme.vocabularySize),
              head.frames >= path.count, head.frames * path.count <= 3_000_000 else { return nil }
        var states: [Int] = [0]
        var indices: [Int] = [-1]
        for i in 0..<path.count {
            if i > 0 && words[i] != words[i - 1] {
                states.append(0)
                indices.append(-1)
            }
            states.append(path[i])
            indices.append(i)
        }
        states.append(0)
        indices.append(-1)

        let n = states.count
        var pointers = [UInt8](repeating: 0, count: head.frames * n)
        var previous = [Double](repeating: -.infinity, count: n)
        var current = [Double](repeating: -.infinity, count: n)
        previous[0] = head.emission(frame: 0, unit: 0)
        if n > 1 { previous[1] = head.emission(frame: 0, unit: states[1]) }

        for frame in 1..<head.frames {
            for s in 0..<n {
                var best = previous[s]
                var step: UInt8 = 0
                if s > 0 && previous[s - 1] > best {
                    best = previous[s - 1]
                    step = 1
                }
                if s > 1 && states[s - 1] == 0 && previous[s - 2] > best {
                    best = previous[s - 2]
                    step = 2
                }
                current[s] = best + head.emission(frame: frame, unit: states[s])
                pointers[frame * n + s] = step
            }
            swap(&previous, &current)
        }

        var state = (n >= 2 && previous[n - 1] < previous[n - 2]) ? (n - 2) : (n - 1)
        guard previous[state].isFinite else { return nil }
        var spans = [TimingSpan](repeating: TimingSpan(from: -1, to: -1), count: path.count)
        for frame in stride(from: head.frames - 1, through: 0, by: -1) {
            let idx = indices[state]
            if idx >= 0 {
                spans[idx].from = frame
                if spans[idx].to < 0 { spans[idx].to = frame + 1 }
            }
            state -= Int(pointers[frame * n + state])
        }
        return spans.allSatisfy({ $0.from >= 0 }) ? spans : nil
    }

    static func maddCount(ratio: Double, lower: Double, upper: Double) -> Int {
        ratio < lower ? 2 : (ratio < max(lower, upper) ? 4 : 6)
    }

    struct TimingChecker {
        let minShortVowels: Int?
        let params: QuranLabCalibration.ContextParams?
        let preset: QuranLabPreset
        let optInMadd: Bool
        let optInQalqalah: Bool

        func checkMadd(kind: MaddClass, counts: [Int], ratio: Double) -> (heard: Int, valid: Bool, experimental: Bool)? {
            guard minShortVowels != nil, ratio.isFinite, ratio > 0, !counts.isEmpty,
                  let madd = params?.madd else { return nil }
            let pKey = preset.rawValue
            let cut = madd.presetCuts[pKey]?[kind.rawValue]
                ?? madd.cuts[kind.rawValue]
                ?? madd.presetCuts[pKey]?["free"]
                ?? madd.cuts["free"]
            guard let cut, let c24 = cut.cut24, let c46 = cut.cut46,
                  c24.isFinite, c46.isFinite else { return nil }
            if kind == .lazim && !QuranLabCalibration.allows(status: cut.status, optIn: optInMadd) { return nil }
            let heard = QuranLabScorer.maddCount(ratio: ratio, lower: c24, upper: c46)
            let exp = madd.status != "validated" || (kind == .lazim && cut.status != "validated")
            return (heard, counts.contains(heard), exp)
        }

        func checkQalqalah(probability: Double) -> (valid: Bool, experimental: Bool)? {
            guard let q = params?.qalqalah,
                  QuranLabCalibration.allows(status: q.status, optIn: optInQalqalah) else { return nil }
            let threshold = q.presetTau[preset.rawValue] ?? q.tau
            guard let threshold, threshold.isFinite, threshold >= 0, threshold <= 1,
                  probability.isFinite, probability >= 0, probability <= 1 else { return nil }
            return (probability >= threshold, q.status != "validated")
        }
    }

    static func makeTimingChecker(
        calibration: QuranLabCalibration?,
        context: String,
        preset: QuranLabPreset,
        optInMadd: Bool,
        optInQalqalah: Bool
    ) -> TimingChecker {
        let params = calibration?.contexts[context]
        var minShort: Int?
        if let m = params?.madd, QuranLabCalibration.allows(status: m.status, optIn: optInMadd), let v = m.minShortVowels {
            minShort = max(1, v)
        }
        return TimingChecker(
            minShortVowels: minShort,
            params: params,
            preset: preset,
            optInMadd: optInMadd,
            optInQalqalah: optInQalqalah
        )
    }

    /// Compare the two already anchored word fragments with just one letter
    /// changed. The phoneme peaks can straddle frames for a short consonant.
    static func supportsConsonantEdit(
        units: [Int], at index: Int, observed: Int?, final: QuranLabHead, early: QuranLabHead,
        calibration: QuranLabCalibration?, context: String, preset: QuranLabPreset,
        exactContext: Bool = false, evidence: ((Double, Double, Double?) -> Void)? = nil
    ) -> Bool {
        guard units.indices.contains(index), Phoneme.isConsonant(units[index]),
              (observed.map { Phoneme.isConsonant($0) && $0 != units[index] } ?? true),
              final.frames == early.frames, final.frames >= units.count, final.frames <= 45,
              readHead(final, classes: Phoneme.vocabularySize) != nil,
              readHead(early, classes: Phoneme.vocabularySize) != nil else { return false }
        let edit = Alternative(check: observed == nil ? "cons_del" : "cons_sub", position: index, remove: 1, replacement: observed)
        let late = computeLikelihoods(head: final, path: units, mergeBar: false)
        let first = computeLikelihoods(head: early, path: units, mergeBar: true)
        let lateRatio = late.alternative(edit) - late.base
        let firstRatio = first.alternative(edit) - first.base
        evidence?(lateRatio, firstRatio, calibration?.contexts[context]?.sites[edit.check]?.thresholds[preset.rawValue])
        guard lateRatio.isFinite, firstRatio.isFinite else { return false }
        if let params = calibration?.contexts[context], let fusion = params.fusion,
           let weight = fusion.a[edit.check], (0...1).contains(weight),
           let limit = params.sites[edit.check]?.thresholds[preset.rawValue] {
            // With a fully matched syllable and four consonant anchors, each
            // head must independently prefer the edit by the calibrated margin.
            let margin = observed != nil && exactContext ? min(1.5, max(log(2.0), limit)) : 1.5
            return min(lateRatio, firstRatio) >= margin && weight * lateRatio + (1 - weight) * firstRatio > limit
        }
        return lateRatio >= 1.5 && firstRatio >= 1.5 && lateRatio + firstRatio >= 5
    }

    /// Full calibrated scoring of a take (or a local live vowel window when `liveVowel != nil`).
    static func scoreTake(
        units: [Int],
        finalHead: QuranLabHead?,
        earlyHead: QuranLabHead?,
        timingHead: QuranLabHead?,
        gemHead: QuranLabHead?,
        qalqalahHead: QuranLabHead?,
        calibration: QuranLabCalibration?,
        context: String,
        preset: QuranLabPreset = .strict,
        allowExperimental: Bool = false,
        timingRules: TajwidCoachOptions = TajwidCoachOptions(),
        annotations: QuranLabAnnotations? = nil,
        liveVowel: Int? = nil
    ) -> [BrainFinding] {
        guard let calibration, let params = calibration.contexts[context],
              !units.isEmpty, units.count <= 1200 else { return [] }

        var word = 1
        var path: [Int] = []
        var words: [Int] = []
        for u in units {
            if u < 1 || u > 36 { return [] }
            if u == 1 { word += 1 }
            else { path.append(u); words.append(word) }
        }
        guard !path.isEmpty else { return [] }

        let canAlign = readHead(timingHead, classes: Phoneme.vocabularySize) != nil
            && (timingHead?.frames ?? 0) >= path.count
            && (timingHead?.frames ?? 0) * path.count <= 3_000_000
        let spans = (canAlign && timingHead != nil) ? alignTiming(head: timingHead!, path: path, words: words) : nil

        var findings: [BrainFinding] = []
        func add(_ f: BrainFinding) {
            var item = f
            if let spans, item.unit >= 0, item.unit < spans.count {
                item.fromMs = spans[item.unit].from * Phoneme.timingMs
                item.toMs = spans[item.unit].to * Phoneme.timingMs
            }
            findings.append(item)
        }

        // 1. Dual-head fused CTC site scoring (vowel_sub, vowel_del, vowel_ins, short_to_long, long_to_short)
        if let fusion = params.fusion,
           fusion.heads.joined(separator: ",") == "log_probs,inter1_log_probs",
           fusion.inter1Prep.contains("merged into blank"),
           fusion.clipLow < fusion.clipHigh {
            var thresholds: [(check: String, limit: Double, weight: Double, experimental: Bool)] = []
            for check in calibration.classes {
                if liveVowel != nil && check != "vowel_sub" && check != "vowel_del" { continue }
                guard let entry = params.sites[check],
                      QuranLabCalibration.allows(status: entry.status, optIn: allowExperimental),
                      let limit = entry.thresholds[preset.rawValue],
                      let weight = fusion.a[check] ?? fusion.a["default"],
                      weight >= 0 && weight <= 1 else { continue }
                thresholds.append((check, limit, weight, entry.status != "validated"))
            }
            let thMap = Dictionary(uniqueKeysWithValues: thresholds.map { ($0.check, $0) })
            if !thresholds.isEmpty,
               let fHead = readHead(finalHead, classes: Phoneme.vocabularySize),
               let eHead = readHead(earlyHead, classes: Phoneme.vocabularySize),
               fHead.frames == eHead.frames,
               fHead.frames >= path.count,
               fHead.frames * path.count <= 1_000_000 {
                let a = computeLikelihoods(head: fHead, path: path, mergeBar: false)
                let b = computeLikelihoods(head: eHead, path: path, mergeBar: true)
                if a.base.isFinite && b.base.isFinite {
                    for i in 0..<path.count {
                        if !Phoneme.isConsonant(path[i]) { continue }
                        if let lv = liveVowel, i + 1 != lv { continue }
                        var bestByClass: [String: (edit: Alternative, val: Double)] = [:]
                        for edit in siteAlternatives(path: path, site: i) {
                            guard let th = thMap[edit.check] else { continue }
                            let llrA = a.alternative(edit) - a.base
                            let llrB = b.alternative(edit) - b.base
                            let fused = th.weight * llrA + (1.0 - th.weight) * llrB
                            let val = max(fusion.clipLow, min(fusion.clipHigh, fused.isNaN ? -30.0 : fused))
                            if val > th.limit && val > (bestByClass[edit.check]?.val ?? -.infinity) {
                                bestByClass[edit.check] = (edit, val)
                            }
                        }
                        var best: (edit: Alternative, val: Double)?
                        for th in thresholds {
                            if let found = bestByClass[th.check] {
                                if best == nil || found.val > best!.val { best = found }
                            }
                        }
                        guard let edit = best?.edit,
                              edit.check != "cons_sub", edit.check != "cons_del" else { continue }
                        let unitIdx = edit.remove > 0 ? edit.position : i
                        let kind: FindingKind = (edit.check == "long_to_short" || edit.check == "short_to_long") ? .madd : .haraka
                        add(BrainFinding(
                            kind: kind,
                            check: edit.check,
                            unit: unitIdx,
                            word: words[unitIdx],
                            experimental: thMap[edit.check]?.experimental ?? false,
                            expected: edit.remove > 0 ? path[unitIdx] : nil,
                            heard: edit.replacement
                        ))
                    }
                }
            }
        }

        if liveVowel != nil { return findings }

        let checker = makeTimingChecker(
            calibration: calibration,
            context: context,
            preset: preset,
            optInMadd: allowExperimental,
            optInQalqalah: timingRules.qalqalah || allowExperimental
        )

        // 2. Calibrated Madd duration checks
        if timingRules.madd, let annotations, let spans, let minShort = checker.minShortVowels {
            let shortLens = (0..<path.count).compactMap { i in
                Phoneme.isShortVowel(path[i]) ? (spans[i].to - spans[i].from) : nil
            }.sorted()
            if shortLens.count >= minShort {
                let mid = shortLens.count >> 1
                let median: Double = (shortLens.count % 2 == 1)
                    ? Double(shortLens[mid])
                    : Double(shortLens[mid - 1] + shortLens[mid]) / 2.0
                if median > 0 {
                    var sites = annotations.lengthening
                    let lastVowel = path.count - 2
                    if lastVowel >= 0,
                       Phoneme.isLongVowel(path[lastVowel]),
                       Phoneme.isConsonant(path[lastVowel + 1]),
                       words[lastVowel] == words[lastVowel + 1],
                       !sites.contains(where: { $0.unit == lastVowel }) {
                        sites.append(LengtheningSite(unit: lastVowel, kind: .free, scoring: [2, 4, 6]))
                    }
                    for site in sites {
                        guard site.unit >= 0, site.unit < path.count,
                              Phoneme.isLongVowel(path[site.unit]), !site.scoring.isEmpty else { continue }
                        let atStop = site.unit == lastVowel && lastVowel + 1 < path.count
                            && Phoneme.isConsonant(path[lastVowel + 1]) && words[lastVowel] == words[lastVowel + 1]
                        let atFreeStop = atStop && site.kind == .fixed2
                        let kind: MaddClass = atFreeStop ? .free : site.kind
                        let expectedCounts = atFreeStop ? [2, 4, 6] : site.scoring
                        let span = spans[site.unit]
                        let ratio = Double(span.to - span.from) / median
                        if let res = checker.checkMadd(kind: kind, counts: expectedCounts, ratio: ratio), !res.valid {
                            add(BrainFinding(
                                kind: .madd,
                                check: "madd",
                                unit: site.unit,
                                word: words[site.unit],
                                experimental: res.experimental,
                                expected: path[site.unit],
                                heard: res.heard,
                                counts: expectedCounts
                            ))
                        }
                    }
                }
            }
        }

        // 3. Gemination (Shadda)
        if let annotations, let spans, let gemCfg = params.gemination,
           QuranLabCalibration.allows(status: gemCfg.status, optIn: allowExperimental),
           let tau = gemCfg.presetTau[preset.rawValue] ?? gemCfg.tau,
           tau >= 0 && tau <= 1,
           let gem = readHead(gemHead, classes: 2), gem.frames == timingHead?.frames {
            for i in annotations.geminate {
                guard i >= 0, i < path.count, Phoneme.isConsonant(path[i]) else { continue }
                let sp = spans[i]
                guard sp.to > sp.from else { continue }
                var held = 0.0
                for f in sp.from..<sp.to { held += gem.emission(frame: f, unit: 1) }
                let prob = held / Double(sp.to - sp.from)
                if prob.isFinite && prob >= 0 && prob <= 1 && prob < tau {
                    add(BrainFinding(
                        kind: .shadda,
                        check: "gemination",
                        unit: i,
                        word: words[i],
                        experimental: gemCfg.status != "validated",
                        expected: path[i]
                    ))
                }
            }
        }

        // 4. Qalqalah
        if timingRules.qalqalah, let spans,
           let burst = readHead(qalqalahHead, classes: 3), burst.frames == timingHead?.frames {
            for i in 0..<path.count {
                let u = path[i]
                let nextU = (i + 1 < path.count) ? path[i + 1] : 0
                if !Phoneme.qalqalahUnits.contains(u) || Phoneme.isVowel(nextU) { continue }
                let start = spans[i].to + 2
                let end = min(start + 12, burst.frames)
                if start >= end { continue }
                var total = 0.0
                for f in start..<end {
                    total += burst.emission(frame: f, unit: 1) + burst.emission(frame: f, unit: 2)
                }
                if let res = checker.checkQalqalah(probability: total / Double(end - start)), !res.valid {
                    add(BrainFinding(
                        kind: .qalqalah,
                        check: "qalqalah",
                        unit: i,
                        word: words[i],
                        experimental: res.experimental,
                        expected: u
                    ))
                }
            }
        }

        return findings
    }
}

// MARK: - Continuous Multi-Verse Stream Aligner (continuousAligner.ts)

struct TrackUnit {
    let id: Int
    let verse: Int
    let word: Int
    let printedWord: Int
    let wordCount: Int
    let printedWordCount: Int
    let isVerseStart: Bool
    var isVerseEnd: Bool
}

struct VerseTrackInput {
    let verse: Int
    let units: [Int]
    let printedWordCount: Int
    var fromWord: Int = 1
}

struct ContinuousTrack {
    let units: [TrackUnit]
    let vowelsOnly: Bool
    let verseRanges: [Int: (start: Int, end: Int, wordCount: Int, printedWordCount: Int)]
}

struct StreamAlignment {
    let verse: Int
    let word: Int
    let printedWord: Int
    let trackIndex: Int
    let verseComplete: Bool
    let verseSoundOffset: Int
    let onsetSoundIndex: Int
    let quality: Double
}

enum ContinuousStreamAligner {
    static func buildTrack(_ verses: [VerseTrackInput], wordBar: Int) -> ContinuousTrack {
        var units: [TrackUnit] = []
        var ranges: [Int: (start: Int, end: Int, wordCount: Int, printedWordCount: Int)] = [:]
        let anyCons = verses.contains { $0.units.contains(where: Phoneme.isConsonant) }
        let vowelsOnly = !anyCons

        for v in verses {
            let ref = Phoneme.reference(from: v.units, wordBar: wordBar)
            let startWord = max(1, v.fromWord)
            let startIdx = units.count
            let printedCount = max(1, v.printedWordCount > 0 ? v.printedWordCount : ref.wordCount)
            for i in 0..<ref.phonemes.count {
                let w = ref.positions[i]
                if w < startWord { continue }
                units.append(TrackUnit(
                    id: ref.phonemes[i],
                    verse: v.verse,
                    word: w,
                    printedWord: Phoneme.mapRefWordToPrinted(word: w, refWordCount: ref.wordCount, printedWordCount: printedCount),
                    wordCount: ref.wordCount,
                    printedWordCount: printedCount,
                    isVerseStart: units.count == startIdx,
                    isVerseEnd: false
                ))
            }
            if units.count > startIdx {
                units[units.count - 1].isVerseEnd = true
                ranges[v.verse] = (startIdx, units.count, ref.wordCount, printedCount)
            }
        }
        return ContinuousTrack(units: units, vowelsOnly: vowelsOnly, verseRanges: ranges)
    }

    static func align(
        track: ContinuousTrack,
        sounds: [HeardSound],
        allowFreeStart: Bool = true,
        allowVerseSearch: Bool = true,
        minConfidence: Double = 0.4,
        pauseMs: Int = 0,
        minTrackIndex: Int = 0
    ) -> StreamAlignment? {
        let expected = track.units
        guard !expected.isEmpty, !sounds.isEmpty else { return nil }

        var obs: [(id: Int, soundIndex: Int, conf: Double)] = []
        for (idx, s) in sounds.enumerated() {
            let rel = track.vowelsOnly ? Phoneme.isVowel(s.id) : Phoneme.isConsonant(s.id)
            if !rel { continue }
            let conf = s.confidence ?? 0.9
            if conf < minConfidence { continue }
            obs.append((s.id, idx, conf))
        }
        guard !obs.isEmpty else { return nil }

        let m = obs.count
        let n = expected.count
        let maxObs = min(m, n + 40)
        let obsOffset = m - maxObs
        let slice = obsOffset > 0 ? Array(obs[obsOffset...]) : obs
        let rows = slice.count

        let MATCH = 3, MISMATCH = -2, GAP = -2, NEG_INF = -1_000_000
        let strideLen = n + 1
        var dp = [Int32](repeating: 0, count: (rows + 1) * strideLen)
        var startObsRow = [Int32](repeating: 0, count: (rows + 1) * strideLen)
        var trace = [UInt8](repeating: 0, count: (rows + 1) * strideLen)

        for j in 1...n {
            dp[j] = Int32(j * GAP)
            trace[j] = 3
        }

        for i in 1...rows {
            let rowOff = i * strideLen
            let prevOff = (i - 1) * strideLen
            if allowFreeStart {
                dp[rowOff] = 0
                startObsRow[rowOff] = Int32(i)
                trace[rowOff] = 0
            } else {
                dp[rowOff] = Int32(i * GAP)
                startObsRow[rowOff] = 0
                trace[rowOff] = 2
            }
            let obsId = slice[i - 1].id
            for j in 1...n {
                let diag = Int(dp[prevOff + j - 1]) + (obsId == expected[j - 1].id ? MATCH : MISMATCH)
                let up = Int(dp[prevOff + j]) + GAP
                let left = Int(dp[rowOff + j - 1]) + GAP
                var best = diag
                var dir: UInt8 = 1
                var st = startObsRow[prevOff + j - 1]
                if up > best { best = up; dir = 2; st = startObsRow[prevOff + j] }
                if left > best { best = left; dir = 3; st = startObsRow[rowOff + j - 1] }
                // When allowFreeStart is true, allow starting cleanly at track index 0 (or any verse start!) from any obs row
                if allowFreeStart && (j == 1 || (allowVerseSearch && expected[j - 1].isVerseStart)) {
                    let fresh = (obsId == expected[j - 1].id) ? MATCH : MISMATCH
                    // Slight penalty (-1) for skipping earlier verses so verse 1 wins whenever it matches
                    let penalized = (j == 1) ? fresh : (fresh - 1)
                    if penalized > best { best = penalized; dir = 0; st = Int32(i - 1) }
                }
                dp[rowOff + j] = Int32(best)
                startObsRow[rowOff + j] = st
                trace[rowOff + j] = dir
            }
        }

        var bestScore = NEG_INF
        var bestJ = 0
        var bestRow = rows
        let minJ = min(n, max(1, minTrackIndex + 1))
        let rowCandidates = rows >= 2 ? [rows, rows - 1] : [rows]
        for r in rowCandidates {
            let rowOff = r * strideLen
            let rowPenalty = (r == rows) ? 0 : 2
            for j in 1...n {
                let raw = Int(dp[rowOff + j]) - rowPenalty
                let bonus = j >= minJ ? 1 : 0
                let sc = raw + bonus
                if sc > bestScore || (sc == bestScore && j < bestJ) {
                    bestScore = sc
                    bestJ = j
                    bestRow = r
                }
            }
        }
        guard bestJ > 0 && bestScore > 0 else { return nil }

        let targetUnit = expected[bestJ - 1]
        let activeVerse = targetUnit.verse
        var i = bestRow
        var j = bestJ
        var matchedCount = 0
        var spanCount = 0
        var onsetRow = Int(startObsRow[bestRow * strideLen + bestJ])
        var verseFirstObsRow = bestRow - 1

        while i > 0 && j > 0 {
            let dir = trace[i * strideLen + j]
            if dir == 0 {
                if slice[i - 1].id == expected[j - 1].id { matchedCount += 1 }
                spanCount += 1
                onsetRow = i - 1
                if expected[j - 1].verse == activeVerse { verseFirstObsRow = i - 1 }
                break
            } else if dir == 1 {
                if slice[i - 1].id == expected[j - 1].id { matchedCount += 1 }
                spanCount += 1
                if expected[j - 1].verse == activeVerse { verseFirstObsRow = i - 1 }
                i -= 1; j -= 1
            } else if dir == 2 {
                spanCount += 1
                if expected[j - 1].verse == activeVerse { verseFirstObsRow = i - 1 }
                i -= 1
            } else {
                spanCount += 1
                j -= 1
            }
        }

        guard matchedCount > 0, spanCount > 0 else { return nil }
        let quality = Double(matchedCount) / Double(spanCount)
        if onsetRow > 0 {
            if matchedCount < 3 || quality < 0.72 { return nil }
        } else if spanCount <= 2 {
            if quality < 1.0 { return nil }
        } else if quality < 0.60 {
            return nil
        }

        let range = track.verseRanges[activeVerse]
        let atExactEnd = range.map { bestJ >= $0.end } ?? targetUnit.isVerseEnd
        let atWaqfPenultimate: Bool
        if let range {
            atWaqfPenultimate = (range.end - range.start >= 4) && bestJ == range.end - 1 && pauseMs >= 420 && quality >= 0.72
        } else {
            atWaqfPenultimate = false
        }

        let onsetIdx = slice[max(0, min(slice.count - 1, onsetRow))].soundIndex
        let verseOffset = slice[max(0, min(slice.count - 1, verseFirstObsRow))].soundIndex

        return StreamAlignment(
            verse: activeVerse,
            word: targetUnit.word,
            printedWord: targetUnit.printedWord,
            trackIndex: bestJ - 1,
            verseComplete: atExactEnd || atWaqfPenultimate,
            verseSoundOffset: verseOffset,
            onsetSoundIndex: onsetIdx,
            quality: quality
        )
    }
}

// MARK: - Live Acoustics Corroboration & Dual-Head Frame Window (pronunciationLive.ts)

final class PronunciationAcoustics {
    private var history: [[Float]?] = []
    private let width = 38
    private let frameMs = 40.0

    func reset() { history.removeAll(keepingCapacity: true) }

    func update(_ chunk: PronunciationChunk) {
        guard let head = chunk.early, head.classes == width, head.values.count == head.frames * width else { return }
        if chunk.firstFrame < history.count {
            history.removeSubrange(chunk.firstFrame..<history.count)
        } else if chunk.firstFrame > history.count {
            history.append(contentsOf: repeatElement(nil, count: chunk.firstFrame - history.count))
        }
        for f in 0..<head.frames {
            let base = f * width
            history.append(Array(head.values[base..<(base + width)]))
        }
    }

    func supports(expected: Int, heard: HeardSound) -> Bool {
        guard let conf = heard.confidence, conf >= 0.88, !history.isEmpty else { return false }
        let start = max(0, Int(round(Double(heard.firstMs) / frameMs)) - 4)
        let stop = min(history.count - 1, Int(round(Double(heard.lastMs) / frameMs)) + 1)
        if start > stop { return false }
        var strong = false
        var votes = 0
        for f in start...stop {
            guard let frame = history[f], heard.id < frame.count, expected < frame.count else { continue }
            let actual = Double(frame[heard.id])
            let margin = actual - Double(frame[expected])
            if actual >= -4.3 && margin >= 1.8 { votes += 1 }
            if actual >= -0.9 && margin >= 2.4 {
                var beaten = false
                for tok in 2..<frame.count {
                    if Double(frame[tok]) > actual { beaten = true; break }
                }
                if !beaten { strong = true }
            }
        }
        return strong && votes >= 2
    }

    func omitsShortVowel(expected: Int, before: HeardSound, after: HeardSound) -> Bool {
        guard after.firstMs - before.lastMs <= 220, !history.isEmpty else { return false }
        func peak(_ s: HeardSound) -> Int {
            let first = max(0, Int(round(Double(s.firstMs) / frameMs)) - 4)
            let last = min(history.count - 1, Int(round(Double(s.lastMs) / frameMs)) + 1)
            if first > last { return -1 }
            var bestFrame = -1
            var bestProb = -3.0
            for f in first...last {
                if let frame = history[f], s.id < frame.count {
                    let v = Double(frame[s.id])
                    if v > bestProb { bestProb = v; bestFrame = f }
                }
            }
            return bestFrame
        }
        let left = peak(before)
        let right = peak(after)
        guard left >= 0, right > left, right - left <= 8 else { return false }
        for f in left...right {
            guard let frame = history[f], expected < frame.count else { return false }
            if Double(frame[expected]) >= -4.0 { return false }
        }
        return true
    }
}

final class PronunciationFrameWindow {
    private struct Packet {
        let first: Int
        let final: QuranLabHead
        let early: QuranLabHead
    }
    private var packets: [Int: Packet] = [:]
    private var tail = 0

    func reset() { packets.removeAll(); tail = 0 }

    func update(_ chunk: PronunciationChunk) {
        guard let f = chunk.final, let e = chunk.early,
              f.classes == 38, e.classes == 38, f.frames == e.frames,
              f.values.count == f.frames * 38, e.values.count == e.frames * 38 else { return }
        packets[chunk.firstFrame] = Packet(first: chunk.firstFrame, final: f, early: e)
        tail = max(tail, chunk.firstFrame + f.frames)
        for (k, p) in packets where k + p.final.frames < tail - 1500 {
            packets.removeValue(forKey: k)
        }
    }

    /// Identify a short vowel between the aligned consonants. Require both
    /// acoustic heads to agree on the sound and its time in that small window.
    func shortVowel(fromMs: Int, toMs: Int) -> (id: Int, fromMs: Int, toMs: Int)? {
        guard toMs - fromMs >= 40, toMs - fromMs <= 280,
              let heads = range(fromMs: fromMs, toMs: toMs, padding: 0) else { return nil }

        func peak(_ head: QuranLabHead) -> (id: Int, frame: Int)? {
            let vowels = (31...33).map { id in
                (0..<head.frames).reduce((id: id, frame: 0, value: -.infinity as Double)) { best, frame in
                    let value = head.emission(frame: frame, unit: id)
                    return value > best.value ? (id, frame, value) : best
                }
            }.sorted { $0.value > $1.value }
            let chosen = vowels[0]
            guard chosen.value >= -2.0, chosen.value - vowels[1].value >= 1.5 else { return nil }
            let competitor = (2...36).filter { $0 != chosen.id }
                .map { head.emission(frame: chosen.frame, unit: $0) }.max() ?? -.infinity
            return chosen.value > competitor + 0.45 ? (chosen.id, chosen.frame) : nil
        }

        guard let final = peak(heads.final), let early = peak(heads.early), final.id == early.id,
              abs(final.frame - early.frame) <= 2 else { return nil }
        let start = (fromMs / 40 + min(final.frame, early.frame)) * 40
        return (final.id, start, (fromMs / 40 + max(final.frame, early.frame) + 1) * 40)
    }

    /// A short, anchored consonant can occupy a single frame on each head.
    /// Use agreement between the heads to corroborate a decoder substitution.
    func consonant(expected: Int, observed: Int, fromMs: Int, toMs: Int) -> Int? {
        guard Phoneme.isConsonant(expected), Phoneme.isConsonant(observed), expected != observed,
              toMs - fromMs >= 40, toMs - fromMs <= 300,
              let heads = range(fromMs: fromMs, toMs: toMs, padding: 0) else { return nil }

        func winner(_ head: QuranLabHead) -> (id: Int, frame: Int)? {
            func peak(_ id: Int) -> (frame: Int, score: Double) {
                (0..<head.frames).reduce((0, -.infinity)) { best, frame in
                    let score = head.emission(frame: frame, unit: id)
                    return score > best.score ? (frame, score) : best
                }
            }
            let reference = peak(expected)
            let alternative = peak(observed)
            let (id, best, other) = reference.score > alternative.score
                ? (expected, reference, alternative)
                : (observed, alternative, reference)
            guard best.score >= -1.8, best.score - other.score >= 1.15 else { return nil }
            let competingConsonant = (2...29).contains {
                $0 != id && head.emission(frame: best.frame, unit: $0) > best.score
            }
            return competingConsonant ? nil : (id, best.frame)
        }

        guard let early = winner(heads.early), let final = winner(heads.final),
              early.id == final.id, abs(early.frame - final.frame) <= 2 else { return nil }
        return final.id
    }

    func range(fromMs: Int, toMs: Int, padding: Int = 4) -> (final: QuranLabHead, early: QuranLabHead)? {
        let first = max(0, Int(floor(Double(fromMs) / 40.0)) - padding)
        let last = min(tail, Int(ceil(Double(toMs) / 40.0)) + padding)
        let frames = last - first
        guard frames > 0, frames <= 1500, tail >= Int(ceil(Double(toMs) / 40.0)) else { return nil }
        var fVals = [Float](repeating: 0, count: frames * 38)
        var eVals = [Float](repeating: 0, count: frames * 38)
        var covered = [UInt8](repeating: 0, count: frames)
        for key in packets.keys.sorted() {
            guard let p = packets[key] else { continue }
            let from = max(first, p.first)
            let to = min(last, p.first + p.final.frames)
            if from >= to { continue }
            for fr in from..<to {
                let src = (fr - p.first) * 38
                let dst = (fr - first) * 38
                covered[fr - first] = 1
                for sym in 0..<38 {
                    fVals[dst + sym] = p.final.values[src + sym]
                    eVals[dst + sym] = p.early.values[src + sym]
                }
            }
        }
        if covered.contains(0) { return nil }
        return (
            QuranLabHead(frames: frames, classes: 38, values: fVals),
            QuranLabHead(frames: frames, classes: 38, values: eVals)
        )
    }
}

// MARK: - Live Detectors (Onset, Strict Omission, Final-Word Guard, Live Substitutions, Vowel Windows)

enum LivePronunciationDetectors {

    static func lcsLength(_ a: [Int], _ b: [Int]) -> Int {
        let m = a.count, n = b.count
        guard m > 0, n > 0 else { return 0 }
        var prev = [Int](repeating: 0, count: n + 1)
        var curr = [Int](repeating: 0, count: n + 1)
        for i in 1...m {
            for j in 1...n {
                curr[j] = (a[i - 1] == b[j - 1]) ? (prev[j - 1] + 1) : max(prev[j], curr[j - 1])
            }
            swap(&prev, &curr)
        }
        return prev[n]
    }

    static func editDistance(_ a: [Int], _ b: [Int]) -> Int {
        var prev = Array(0...b.count)
        var curr = [Int](repeating: 0, count: b.count + 1)
        for i in 0..<a.count {
            curr[0] = i + 1
            for j in 1...b.count {
                let sub = prev[j - 1] + (a[i] == b[j - 1] ? 0 : 1)
                curr[j] = min(prev[j] + 1, curr[j - 1] + 1, sub)
            }
            swap(&prev, &curr)
        }
        return prev[b.count]
    }

    /// Discard detached sound or opening Isti'adha / Basmala before verse 1 once verse opening is recognised.
    static func pronunciationOnset(
        reference: PronunciationReference,
        sounds: [HeardSound],
        settled: Int,
        allowOpeningFormula: Bool
    ) -> Int {
        let opening = Array(reference.phonemes.prefix(6))
        guard !reference.vowelsOnly, !sounds.isEmpty else { return 0 }

        if opening.count >= 4 && settled > 0 {
            let limit = min(settled, 11)
            for i in 1..<limit {
                let before = sounds[i - 1]
                let after = sounds[i]
                let duration = before.lastMs - sounds[0].firstMs
                let pause = after.firstMs - before.lastMs
                if duration > 1200 { break }
                if pause < 220 || after.id != opening[0] { continue }
                let prefix = sounds[0..<i].filter { Phoneme.isConsonant($0.id) }
                if prefix.first?.id == opening[0] && (reference.positions.count < 2 || reference.positions[1] != 1 || (prefix.count > 1 && prefix[1].id == opening[1])) {
                    return 0
                }
                let anchors = sounds[i..<min(i + 18, settled)].filter { Phoneme.isConsonant($0.id) }
                func matches(_ id: Int, _ n: Int) -> Bool {
                    n < anchors.count && anchors[n].id == id && (anchors[n].confidence ?? 0) >= 0.9
                }
                if duration > 720 || pause < (duration > 420 || i > 6 ? 500 : 320) {
                    if opening.count == 6 && prefix.allSatisfy({ $0.id != opening[0] }) && opening.enumerated().allSatisfy({ matches($0.element, $0.offset) }) {
                        return i
                    }
                    continue
                }
                if opening.prefix(4).enumerated().allSatisfy({ matches($0.element, $0.offset) }) { return i }
                if opening.count == 6
                    && opening[3..<6].enumerated().allSatisfy({ matches($0.element, $0.offset + 3) })
                    && matches(opening[0], 0) && (matches(opening[1], 1) || matches(opening[2], 2)) {
                    return i
                }
            }
        }

        if allowOpeningFormula && opening.count >= 3 {
            let target = Array(opening.prefix(min(5, opening.count)))
            let allCons = sounds.filter { Phoneme.isConsonant($0.id) }
            if allCons.count >= target.count && allCons[0].id == target[0] {
                let matches0 = (0..<target.count).filter { allCons[$0].id == target[$0] }.count
                if matches0 >= target.count - 1 { return 0 }
            }
            for i in 1..<sounds.count {
                let after = sounds[i]
                if !Phoneme.isConsonant(after.id) || after.id != target[0] { continue }
                let before = sounds[i - 1]
                let duration = before.lastMs - sounds[0].firstMs
                if duration > 18_000 { break }
                let prefixCons = sounds[0..<i].filter { Phoneme.isConsonant($0.id) }
                if prefixCons.count < 2 { continue }
                let pause = after.firstMs - before.lastMs
                if pause < 140 && prefixCons.count < 3 { continue }
                let anchors = sounds[i..<min(i + 20, sounds.count)].filter { Phoneme.isConsonant($0.id) }
                if anchors.count < target.count { continue }
                var matched = 0
                for n in 0..<target.count {
                    if anchors[n].id == target[n] && (anchors[n].confidence ?? 1.0) >= 0.75 { matched += 1 }
                }
                let required = target.count <= 4 ? target.count : target.count - 1
                let lastOk = anchors[target.count - 1].id == target[target.count - 1]
                if matched >= required && (target.count <= 4 || lastOk) { return i }
            }
        }
        return 0
    }

    /// Locate a single gap before considering multiple missing words or a
    /// pronunciation error. Same evidence as the web coach's liveWordOmission.
    static func liveWordOmission(reference: PronunciationReference, stable: [HeardSound],
                                 allowClippedJoin: Bool = true) -> (word: Int, incomplete: Bool)? {
        guard !reference.vowelsOnly, reference.wordCount > 1 else { return nil }
        let ref = reference.phonemes, pos = reference.positions
        let heard = stable.filter { Phoneme.isConsonant($0.id) }
        guard heard.count >= 3, let first = (0..<min(heard.count, ref.count)).first(where: {
            heard[$0].id != ref[$0]
        }) else { return nil }

        func matches(_ start: Int, _ join: Int, _ count: Int) -> Bool {
            guard start >= 0, join >= 0, start + count <= ref.count, join + count <= heard.count else { return false }
            return (0..<count).allSatisfy {
                heard[join + $0].id == ref[start + $0] && (heard[join + $0].confidence ?? 0) >= 0.90
            }
        }
        func distinct(_ start: Int, _ end: Int, _ count: Int, _ minimum: Int) -> Bool {
            guard end + count <= ref.count else { return false }
            return (0..<count).filter { ref[start + $0] != ref[end + $0] }.count >= minimum
        }
        let starts = pos.indices.filter { $0 == 0 || pos[$0] != pos[$0-1] }
        let spans = zip(starts, starts.dropFirst()).filter { pos[$0.1] == pos[$0.0] + 1 }
        var exact: Int?
        for (start, end) in spans where start <= first && start != 1 {
            let count = min(max(5, first - start + 3), heard.count - start, ref.count - end)
            guard end - start >= (start == 0 ? 3 : 2), count >= (start == 0 ? 5 : 3),
                  start + count > first, distinct(start, end, count, start == 0 ? 3 : 2),
                  matches(0, 0, start) else { continue }
            let weakOnset = start >= 2 && count >= 5 && heard[start].id == ref[end]
                && (heard[start].confidence ?? 0) >= 0.85 && matches(end+1, start+1, count-1)
            guard matches(end, start, count) || weakOnset else { continue }
            if exact != nil { return nil }
            exact = pos[start]
        }
        if let exact { return (exact, false) }

        if allowClippedJoin, first >= 3, let (start,end) = spans.first(where: { $0.0 == first-1 }),
           end >= start+2, ref[end] == 2, matches(0, 0, first), matches(end+1, first, 2) {
            return (pos[start], true)
        }

        // The decoder can lose one sound on either side of a join. Require
        // a longer continuation, and never guess between competing gaps.
        var shifted: (word: Int, incomplete: Bool)?
        for (start, end) in spans where start >= 2 && end > first && end >= start+2 && start+3 <= heard.count {
            let word = pos[start]
            for join in [start, start-1] where join >= 2 {
                let prefix = heard.prefix(join)
                guard prefix.filter({ ($0.confidence ?? 0) >= 0.90 }).count >= max(2, start-1) else { continue }
                let dropped = join < start
                let lost = dropped ? min(first, join) : start
                if dropped && first < join, let left = prefix.last,
                   let vowel = stable.first(where: { $0.firstMs > left.firstMs }),
                   Phoneme.isVowel(vowel.id), (vowel.confidence ?? 0) >= 0.90,
                   vowel.firstMs - left.lastMs <= 240, reference.vowelsAfter[start-1] != 0,
                   !Phoneme.sameSound(reference.vowelsAfter[start-1], vowel.id) { continue }
                let differences = prefix.indices.filter { heard[$0].id != ref[$0 < lost ? $0 : $0+1] }
                if !differences.isEmpty {
                    guard !dropped, start >= 6, differences.count == 1, differences[0] < start-3 else { continue }
                    if !matches(end, join, 6) {
                        guard end-start >= 3, end+6 < pos.count, pos[end+1] == word+1, pos[end+6] > word+1,
                              distinct(start, end+1, 6, 4), matches(end+1, join, 6) else { continue }
                        if let shifted, shifted.word != word { return nil }
                        shifted = (word, false)
                        continue
                    }
                }
                let doubled = !dropped && end-start >= 3 && heard[join].id == ref[end]
                    && (heard[join].confidence ?? 0) >= 0.90 && heard[join+1].firstMs - heard[join].lastMs <= 180
                    && matches(end, join+1, 5)
                if distinct(start, end, 4, 2) && (matches(end, join, 4) || doubled) {
                    if let shifted, shifted.word != word { return nil }
                    shifted = (word, false)
                }
                guard !dropped, end+5 < pos.count, pos[end+1] == word+1, pos[end+5] > word+1 else { continue }
                let partial = heard[join].id == ref[start] && (heard[join].confidence ?? 0) >= 0.90
                let at = partial ? join+1 : join
                guard end-start >= (partial ? 3 : 2), distinct(at, end+1, 5, 3) else { continue }
                let changedOnset = !partial && heard[at].id != ref[end] && matches(end+1, at+1, 5)
                let clipped = partial && matches(end+1, at, 1) && matches(end+3, at+2, 3)
                if changedOnset || matches(end+1, at, 5) || clipped {
                    if let shifted, shifted.word != word { return nil }
                    if shifted == nil { shifted = (word, partial) }
                }
            }
        }
        return shifted
    }

    /// Prefer a unique, anchored omission over a hypothesis of multiple
    /// missing words. Keep the older detector for hesitation and short words.
    static func wordOmission(reference: PronunciationReference, stable: [HeardSound],
                             afterRepair: Bool = false) -> (word: Int, incomplete: Bool)? {
        // A single substituted letter cannot on its own establish a word
        // skip, even if a later word accidentally has the same onset.
        let ref = reference.phonemes
        let consonants = stable.filter { Phoneme.isConsonant($0.id) }
        let common = 0..<min(consonants.count, ref.count)
        guard let first = common.first(where: { ref[$0] != consonants[$0].id }),
              ((first+1)..<common.upperBound).contains(where: { ref[$0] != consonants[$0].id }) else { return nil }
        // If removing one consonant makes the entire prefix exact, it can
        // only be a word omission when that sound forms a word on its own.
        // Include identical neighbouring consonants at a joined boundary.
        if consonants.count < ref.count,
           (first..<consonants.count).allSatisfy({ consonants[$0].id == ref[$0+1] }) {
            let pos = reference.positions
            var start = first
            while start > 0 && ref[start-1] == ref[first] { start -= 1 }
            guard (start...first).contains(where: { i in
                (i == 0 || pos[i-1] != pos[i]) && pos[i] != pos[i+1]
            }) else { return nil }
        }
        if let gap = liveWordOmission(reference: reference, stable: stable) { return gap }
        // On the first breath after a repair the decoder can merge the
        // onset with the corrected word. Match across the next two words,
        // never accepting an isolated substituted letter as an omission.
        if afterRepair, !reference.vowelsOnly, let second = reference.positions.firstIndex(of: 2),
           second >= 3, second + 5 < ref.count, reference.positions[second+1] == 2,
           reference.positions[second+5] >= 3 {
            let onset = consonants.prefix(6)
            let suffix = Array(ref[(second+1)...(second+5)])
            func matches(_ offset: Int) -> Bool {
                guard onset.count >= offset + 5,
                      suffix.indices.filter({ suffix[$0] != ref[$0 + offset] }).count >= 3 else { return false }
                return suffix.indices.allSatisfy {
                    onset[$0 + offset].id == suffix[$0] && (onset[$0 + offset].confidence ?? 0) >= 0.9
                }
            }
            let lost = matches(0)
            let changed = onset.count >= 6 && !ref.prefix(second).contains(onset[0].id) && matches(1)
            if lost != changed { return (1, false) }
        }
        return strictMultiWordOmission(reference: reference, stable: stable)
    }

    /// Strict omission detector for Maître Coranique (1-consonant words, multi-word skips, hesitation-then-skip).
    static func strictMultiWordOmission(
        reference: PronunciationReference,
        stable: [HeardSound]
    ) -> (word: Int, incomplete: Bool)? {
        guard !reference.vowelsOnly, reference.wordCount >= 2 else { return nil }
        let phonemes = reference.phonemes
        let positions = reference.positions
        let wordCount = reference.wordCount
        let heard = stable.filter { Phoneme.isConsonant($0.id) }
        guard heard.count >= 4 else { return nil }

        func anchorMatchesAt(_ anchor: [Int], at: Int) -> Bool {
            guard at >= 0, at + anchor.count <= heard.count else { return false }
            let minSingle = anchor.count >= 3 ? 0.55 : 0.78
            let minAvg = anchor.count >= 3 ? 0.68 : 0.84
            var sum = 0.0
            for k in 0..<anchor.count {
                let s = heard[at + k]
                let c = s.confidence ?? 0
                if s.id != anchor[k] || c < minSingle { return false }
                sum += c
            }
            return sum / Double(anchor.count) >= minAvg
        }

        var wordStart = [Int](repeating: -1, count: wordCount + 1)
        for w in 1...wordCount {
            wordStart[w] = positions.firstIndex(of: w) ?? -1
        }
        func wordCons(_ w: Int) -> [Int] {
            guard w >= 1, w <= wordCount else { return [] }
            let s = wordStart[w]
            guard s >= 0, s < phonemes.count else { return [] }
            var e = phonemes.count
            if w < wordCount {
                for nxt in (w + 1)...wordCount where wordStart[nxt] >= 0 {
                    e = wordStart[nxt]
                    break
                }
            }
            guard e > s, e <= phonemes.count else { return [] }
            return Array(phonemes[s..<e])
        }
        func isAmbiguousDuplicate(_ w: Int) -> Bool {
            let cur = wordCons(w)
            return !cur.isEmpty && (cur == wordCons(w+1) || cur == wordCons(w-1))
        }
        // A clipped preceding word shifts the real beginning of the word
        // to the left. Do not report its suffix as an abandoned attempt.
        func alreadySpoken(_ skipped: [Int], before join: Int) -> Bool {
            guard skipped.count >= 2, join >= skipped.count else { return false }
            return anchorMatchesAt(skipped, at: join - skipped.count)
        }

        guard let mismatch = (0..<min(heard.count, phonemes.count)).first(where: { heard[$0].id != phonemes[$0] }) else {
            return nil
        }

        // Pass 1: Direct aligned-prefix skip detection
        for w in 1..<wordCount {
            let startW = wordStart[w]
            if startW < 0 || isAmbiguousDuplicate(w) { continue }
            var bestShift = 0
            if startW > 0 {
                var bestMatches = -1
                for shift in [0, -1, 1] {
                    var m = 0
                    for i in 0..<startW {
                        let hi = i + shift
                        if hi >= 0 && hi < heard.count && heard[hi].id == phonemes[i] { m += 1 }
                    }
                    if m > bestMatches { bestMatches = m; bestShift = shift }
                }
                let allowedDiffs = max(bestShift != 0 ? 1 : 0, Int(floor(Double(startW) * 0.2)))
                if startW - bestMatches > allowedDiffs { continue }
            }
            let skippedCons = wordCons(w)
            if startW + skippedCons.count <= mismatch { continue }
            for targetW in (w + 1)...wordCount {
                let targetStart = wordStart[targetW]
                if targetStart < 0 { continue }
                let rem = phonemes.count - targetStart
                // A short word can share the next word's onset. Extend the
                // anchor until at least two consonants disambiguate the gap.
                var anchorLen = min(rem, targetW > w+1 ? 5 : 3)
                if anchorLen < 2 { continue }
                while anchorLen < min(rem, 6) &&
                        (0..<anchorLen).filter({ phonemes[startW+$0] != phonemes[targetStart+$0] }).count < 2 {
                    anchorLen += 1
                }
                let baseGap = startW + bestShift
                let hasExtraWasl = (baseGap >= 0 && baseGap < heard.count && heard[baseGap].id == 2 && phonemes[startW] != 2)
                let skippedSpan = targetStart - startW
                let maxHes = min(2, max(0, skippedSpan - 1))
                var gapCandidates: [Int] = []
                func pushGap(_ g: Int) { if g >= 0 && !gapCandidates.contains(g) { gapCandidates.append(g) } }
                pushGap(baseGap)
                if bestShift == 0 { pushGap(startW - 1) }
                if hasExtraWasl { pushGap(baseGap + 1) }
                if maxHes >= 1 {
                    for extra in 1...maxHes { pushGap(baseGap + extra) }
                }
                let anchor = Array(phonemes[targetStart..<(targetStart + anchorLen)])
                let unskipped = Array(phonemes[startW..<min(phonemes.count, startW + anchorLen)])
                let diffs = (0..<min(anchor.count, unskipped.count)).filter { anchor[$0] != unskipped[$0] }.count
                if diffs < min(2, anchorLen) { continue }

                for gapAt in gapCandidates {
                    if gapAt < 0 || gapAt + anchorLen > heard.count { continue }
                    let isHes = gapAt > baseGap && !(hasExtraWasl && gapAt == baseGap + 1)
                    if !isHes && gapAt > mismatch + 1 && bestShift == 0 && !hasExtraWasl {
                        // A prior isolated decoder mismatch is not a permanent
                        // veto if both sides of this new gap are intact.
                        guard gapAt == startW, startW >= 3, mismatch < startW - 2,
                              anchorMatchesAt(Array(phonemes[(startW - 3)..<startW]), at: gapAt - 3),
                              rem >= 4, anchorMatchesAt(Array(phonemes[targetStart..<(targetStart+4)]), at: gapAt) else { continue }
                    }
                    if isHes {
                        if alreadySpoken(skippedCons, before: gapAt) { continue }
                        let safeBase = max(0, min(baseGap, gapAt))
                        let betweenSounds = Array(heard[safeBase..<gapAt])
                        let betweenIds = betweenSounds.map(\.id)
                        let matchedSkipped = lcsLength(betweenIds, skippedCons)
                        let gapMs = gapAt > 0 ? (heard[gapAt].firstMs - heard[gapAt - 1].lastMs) : 0
                        let spokenSpanMs = (betweenSounds.last?.lastMs ?? 0) - (betweenSounds.first?.firstMs ?? 0)
                        // CRITICAL MISPRONUNCIATION GUARD:
                        // If the user actually pronounced consonants in this word's slot (2+ consonants or >= 240ms of speech),
                        // they MISPRONOUNCED the word — they did NOT forget it! Let Lahn detection handle it instead.
                        if betweenIds.count >= max(2, skippedCons.count - 1) { continue }
                        if spokenSpanMs >= 240 && betweenIds.count >= 1 { continue }
                        if matchedSkipped >= skippedCons.count { continue }
                        if skippedCons.first == 2 && matchedSkipped >= skippedCons.count - 1 { continue }
                        if skippedCons.count >= 3 && matchedSkipped >= skippedCons.count - 1 { continue }
                        if skippedCons.count == 2 && matchedSkipped >= 1 && gapMs < 350 { continue }
                        if anchorLen < 3 && gapMs < 260 { continue }
                    }
                    if anchorMatchesAt(anchor, at: gapAt) {
                        return (w, isHes)
                    }
                }
            }
        }

        // Pass 2: Pause/hesitation-recovery skip detection
        for w in 1..<wordCount {
            let startW = wordStart[w]
            if startW < 0 || isAmbiguousDuplicate(w) { continue }
            let skippedCons = wordCons(w)
            if skippedCons.isEmpty || startW + skippedCons.count <= mismatch { continue }
            let prevCons = w > 1 ? wordCons(w - 1) : []
            for targetW in (w + 1)...wordCount {
                let targetStart = wordStart[targetW]
                if targetStart < 0 { continue }
                let rem = phonemes.count - targetStart
                // Require 3-consonant anchor whenever available to avoid false omission triggers
                let anchorLen = min(rem, 3)
                if anchorLen < 2 || (rem >= 3 && anchorLen < 3) { continue }
                let anchor = Array(phonemes[targetStart..<(targetStart + anchorLen)])
                let unskipped = Array(phonemes[startW..<min(phonemes.count, startW + anchorLen)])
                let diffs = (0..<min(anchor.count, unskipped.count)).filter { anchor[$0] != unskipped[$0] }.count
                if diffs < min(2, anchorLen) { continue }
                if skippedCons.count >= 2 && lcsLength(anchor, skippedCons) >= anchorLen { continue }
                guard heard.count >= anchorLen else { continue }

                // A pause many words later can repeat the same consonants.
                // Limit recovery to the expected junction, allowing one
                // extra onset and one hesitation, or one missing phoneme.
                let earliest = max(0, startW - 1)
                let latest = min(heard.count - anchorLen, startW + 2)
                guard earliest <= latest else { continue }
                for pos in earliest...latest {
                    if !anchorMatchesAt(anchor, at: pos) { continue }
                    var prevEnd = 0
                    if w > 1 {
                        if prevCons.isEmpty { continue }
                        var foundPrev = -1
                        let lastPrevId = prevCons.last!
                        let minPrev = prevCons.count <= 2 ? prevCons.count : prevCons.count - 1
                        if pos >= 1 {
                            for p in stride(from: pos - 1, through: 0, by: -1) {
                                if heard[p].id != lastPrevId { continue }
                                let exactStart = p - prevCons.count + 1
                                if exactStart >= 0 && heard[exactStart].id == prevCons[0] {
                                    let win = heard[exactStart...p].map(\.id)
                                    if lcsLength(win, prevCons) >= minPrev { foundPrev = p + 1; break }
                                }
                                if prevCons.count >= 2 && prevCons[0] == 2 {
                                    let noWaslStart = p - prevCons.count + 2
                                    if noWaslStart >= 0 && heard[noWaslStart].id == prevCons[1] {
                                        let win = heard[noWaslStart...p].map(\.id)
                                        if lcsLength(win, Array(prevCons.dropFirst())) >= prevCons.count - 1 { foundPrev = p + 1; break }
                                    }
                                }
                            }
                        }
                        if foundPrev < 0 || abs(foundPrev - startW) > 1 { continue }
                        prevEnd = foundPrev
                    } else if pos == 0 {
                        continue
                    }

                    var maxPause = 0
                    let pauseFrom = max(1, prevEnd)
                    if pauseFrom <= pos {
                        for k in pauseFrom...pos {
                            maxPause = max(maxPause, heard[k].firstMs - heard[k - 1].lastMs)
                        }
                    }
                    if maxPause < 350 { continue }
                    guard prevEnd >= 0, prevEnd <= pos, pos <= heard.count else { continue }
                    let between = Array(heard[prevEnd..<pos])
                    // CRITICAL MISPRONUNCIATION GUARD:
                    // If the user actually spoke consonants in this word's slot (e.g. a mispronounced word, not a clean skip!),
                    // NEVER turn a pronunciation mistake into "Mot oublié"! Only flag true empty/aborted skips.
                    let spokenSpanMs = (between.last?.lastMs ?? 0) - (between.first?.firstMs ?? 0)
                    if between.count >= max(2, skippedCons.count - 1) || (between.count >= 1 && spokenSpanMs >= 240) {
                        continue
                    }
                    let matchedSkipped = lcsLength(between.map(\.id), skippedCons)
                    let isOmitted = (between.isEmpty && matchedSkipped == 0)
                        || (between.count == 1 && skippedCons.count >= 3 && matchedSkipped <= 1)
                    if isOmitted {
                        if alreadySpoken(skippedCons, before: pos) { continue }
                        return (w, !between.isEmpty)
                    }
                }
            }
        }
        return nil
    }

    /// Final-word omission guard (omittedBeforeNextVerse from pronunciationBoundary.ts):
    /// Detects when the reciter skipped the last word of the current ayah and jumped straight into the next ayah!
    static func omittedBeforeNextVerse(
        current: PronunciationReference,
        next: PronunciationReference,
        sounds: [HeardSound],
        nextStartsWithWasl: Bool,
        afterRepeat: Bool = false,
        repeatsAtVerseStart: Bool = false,
        minimumOpeningSounds: Int? = nil
    ) -> Bool {
        guard !current.vowelsOnly, !next.vowelsOnly, next.phonemes.count >= 4,
              let lastWordIdx = current.positions.firstIndex(of: current.wordCount),
              lastWordIdx >= 2 || (afterRepeat && lastWordIdx == 0 && next.phonemes.count >= 5) else { return false }

        let heard = sounds.filter { Phoneme.isConsonant($0.id) }
        let baseOpening = Array(next.phonemes.prefix(5))
        var openings: [[Int]] = [baseOpening]
        if nextStartsWithWasl {
            if baseOpening.first == 2 {
                openings.append(Array(next.phonemes.dropFirst().prefix(5)))
            } else {
                openings.insert([2] + baseOpening, at: 0)
            }
        }
        // The decoder can merge the onset if the corrected word is also
        // the first word of the following verse. Require four clear anchors.
        if afterRepeat && repeatsAtVerseStart, let second = next.positions.firstIndex(of: 2), second > 1 {
            for offset in 1..<second {
                let suffix = Array(next.phonemes.dropFirst(offset).prefix(4))
                if suffix.count == 4 { openings.append(suffix) }
            }
        }
        let prefix = Array(current.phonemes[0..<lastWordIdx])
        let ending = Array(current.phonemes[lastWordIdx...])
        guard !ending.isEmpty else { return false }
        // A joined verse can lose its initial hamza. Preserve the final
        // anchors, and allow a single earlier dropout in a long prefix.
        let prefixCount: Int
        if heard.count >= prefix.count && prefix.indices.allSatisfy({ heard[$0].id == prefix[$0] }) {
            prefixCount = prefix.count
        } else if prefix.count >= 4, heard.count >= prefix.count-1,
                  let missing = prefix.indices.first(where: { $0 >= heard.count || heard[$0].id != prefix[$0] }),
                  (missing == 0 && prefix[0] == 2 || prefix.count >= 7 && missing < prefix.count-3),
                  (missing..<(prefix.count-1)).allSatisfy({ heard[$0].id == prefix[$0+1] }) {
            prefixCount = prefix.count - 1
        } else { return false }
        // A held consonant before the next breath can have a lower score
        // even though the entire preceding sequence was decoded correctly.
        // Keep three strong anchors, require the exact uncut prefix and five
        // further anchors across two words before reporting an omission.
        let softEdge = prefixCount > 0 && (heard[prefixCount - 1].confidence ?? 0) < 0.90
        if softEdge {
            guard prefixCount == prefix.count, prefixCount >= 4,
                  (heard[prefixCount - 1].confidence ?? 0) >= 0.80,
                  heard.prefix(prefixCount - 1).suffix(3).allSatisfy({ ($0.confidence ?? 0) >= 0.95 }) else { return false }
        } else if !heard.prefix(prefixCount).suffix(3).allSatisfy({ ($0.confidence ?? 0) >= 0.90 }) {
            return false
        }
        // A weak hamzat al-wasl can appear in the settled stream even when
        // the connection would also be decoded without it. Do not count
        // that uncertain onset as evidence. Verify five subsequent sounds.
        let weakWasl = nextStartsWithWasl && heard.indices.contains(prefixCount)
            && heard[prefixCount].id == 2 && (heard[prefixCount].confidence ?? 0) < 0.9
        if weakWasl {
            let body = next.phonemes.dropFirst(baseOpening.first == 2 ? 1 : 0)
            guard body.count >= 5 else { return false }
            openings = [[2] + body.prefix(5)]
        }
        for start in openings {
            let intact = ending + start
            // A long last word is eligible when the following verse's
            // opening spans two words and is distinct from the intact ending.
            if ending.count >= start.count && (start.count < 5 || !next.positions.indices.contains(4) || next.positions[4] < 2) { continue }
            let evidenceStart = weakWasl ? 1 : 0
            if softEdge && (start.count - evidenceStart < 5 || !next.positions.indices.contains(4) || next.positions[4] < 2) { continue }
            let diffs = (evidenceStart..<start.count).filter { start[$0] != intact[$0] }.count
            if diffs < 2 { continue }
            let available = min(start.count, heard.count - prefixCount)
            if available < (minimumOpeningSounds ?? start.count) { continue }
            // A tentative opening only holds the cursor. A confirmed
            // omission still requires the complete distinct sequence.
            if minimumOpeningSounds != nil && !(0..<available).contains(where: { start[$0] != intact[$0] }) { continue }
            guard available > evidenceStart else { continue }
            let matched = (evidenceStart..<available).allSatisfy { i in
                heard[prefixCount + i].id == start[i] && (heard[prefixCount + i].confidence ?? 0) >= 0.9
            }
            if matched { return true }
        }
        return false
    }

    /// Banded prefix alignment for live substitution & internal vowel window checks.
    static func alignPrefix(sites: [PronunciationSite], sounds: [HeardSound], allowClippedOnset: Bool = false) -> [Int]? {
        guard !sites.isEmpty, !sounds.isEmpty else { return nil }
        let band = 12
        let width = 2 * band + 1
        let unreachable = 10000
        guard sounds.count <= sites.count + band else { return nil }
        var trace = [UInt8](repeating: 0, count: (sounds.count + 1) * width)
        var prev = [Int](repeating: unreachable, count: width)
        var row = [Int](repeating: unreachable, count: width)
        for col in band..<width { prev[col] = col - band }

        for i in 1...sounds.count {
            for c in 0..<width { row[c] = unreachable }
            let jLow = max(0, i - band)
            let jHigh = min(sites.count, i + band)
            for j in jLow...jHigh {
                let col = j - i + band
                let diag = j > 0 ? prev[col] + (sites[j - 1].id == sounds[i - 1].id ? 0 : 1) : unreachable
                let added = (col + 1 < width) ? (prev[col + 1] + 1) : unreachable
                let omitted = (j > 0 && col > 0) ? (row[col - 1] + 1) : unreachable
                let best = min(diag, added, omitted)
                row[col] = best
                trace[i * width + col] = (best == diag) ? 1 : (best == added ? 2 : 3)
            }
            swap(&prev, &row)
        }
        var end = -1
        var cost = unreachable
        for col in 0..<width {
            if prev[col] < cost {
                end = sounds.count + col - band
                cost = prev[col]
            }
        }
        let allowed = max(allowClippedOnset ? 1 : 0, Int(floor(Double(sounds.count) * 0.3)))
        guard end >= 1, cost <= allowed else { return nil }
        var matched = [Int](repeating: -1, count: sounds.count)
        var i = sounds.count
        var j = end
        while i > 0 {
            let step = trace[i * width + j - i + band]
            if step == 1 { i -= 1; j -= 1; matched[i] = j }
            else if step == 2 { i -= 1 }
            else if step == 3 { j -= 1 }
            else { return nil }
        }
        return matched
    }

    // At microphone startup the first frames of a joined article can be
    // clipped. Require agreement between the measured vowel and the
    // decoded syllable before interrupting the reciter on that onset.
    static func disputedOpeningVowel(_ issue: BrainFinding, sites: [PronunciationSite],
                                    sounds: [HeardSound]) -> Bool {
        guard issue.unit == 1, issue.check == "vowel_sub" || issue.check == "vowel_del",
              sites.count >= 3, sites[0].id == 2, Phoneme.isShortVowel(sites[1].id),
              Phoneme.isConsonant(sites[2].id), sites[2].word == sites[0].word else { return false }
        let start = Array(sounds.lazy.filter { Phoneme.isVoiced($0.id) }.prefix(3))
        guard start.count >= 2, start[0].id == 2, start[0].firstMs <= 400 else { return false }
        let right = Phoneme.isShortVowel(start[1].id) ? 2 : 1
        guard start.indices.contains(right), start[right].id == sites[2].id,
              start[right].firstMs - start[0].lastMs <= 480 else { return false }
        if issue.check == "vowel_del" { return right == 2 && (start[1].confidence ?? 0) >= 0.9 }
        return right != 2 || start[1].id != issue.heard || (start[1].confidence ?? 0) < 0.84
    }

    /// Find a local observation window for the specific short vowel that
    /// scoring flagged. At a clipped onset we need two matching consonants
    /// from this same word, so the previous word cannot supply its vowel.
    static func vowelEvidenceWindow(sites: [PronunciationSite], sounds: [HeardSound], unit: Int) -> (from: Int, to: Int)? {
        guard let targetIndex = sites.firstIndex(where: { $0.unit == unit }), targetIndex > 0 else { return nil }
        let target = sites[targetIndex]
        guard Phoneme.isShortVowel(target.id) else { return nil }
        let reference = sites.enumerated().filter { Phoneme.isConsonant($0.element.id) }
        let voiced = sounds.filter { Phoneme.isConsonant($0.id) }
        let mayHaveClippedOnset = sites[targetIndex - 1].id == 2 && sites[targetIndex - 1].word == target.word
            && (targetIndex == 1 || sites[targetIndex - 2].word < target.word)
        guard voiced.count >= 2,
              let match = alignPrefix(sites: reference.map(\.element), sounds: voiced, allowClippedOnset: mayHaveClippedOnset),
              let afterIndex = reference.firstIndex(where: { $0.offset == targetIndex + 1 }),
              let right = match.firstIndex(of: afterIndex),
              voiced[right].id == reference[afterIndex].element.id, (voiced[right].confidence ?? 0) >= 0.88 else { return nil }
        let end = voiced[right].firstMs + 24
        if let beforeIndex = reference.firstIndex(where: { $0.offset == targetIndex - 1 }),
           right > 0, match[right - 1] == beforeIndex,
           voiced[right - 1].id == reference[beforeIndex].element.id, (voiced[right - 1].confidence ?? 0) >= 0.88 {
            let preceding = voiced[right - 1]
            let from = max(0, voiced[right].firstMs - 200, preceding.lastMs - 24)
            return end - from >= 40 ? (from, end) : nil
        }

        // If the hamza was clipped, only search immediately before the
        // following consonant and after the last sound of the previous word.
        guard mayHaveClippedOnset, reference[afterIndex].element.word == target.word,
              right + 1 < match.count, afterIndex + 1 < reference.count, match[right + 1] == afterIndex + 1,
              reference[afterIndex + 1].element.word == target.word,
              voiced[right + 1].id == reference[afterIndex + 1].element.id, (voiced[right + 1].confidence ?? 0) >= 0.88 else { return nil }
        let prior = right > 0 ? voiced[right - 1].lastMs : 0
        let from = max(0, voiced[right].firstMs - 180, prior + (right > 0 ? 120 : 0))
        guard end - from >= 40 else { return nil }
        return (from, end)
    }

    struct VowelWindowCandidate {
        let target: PronunciationSite
        let startMs: Int
        let endMs: Int
        let units: [Int]
    }

    struct LetterWindowCandidate {
        let target: PronunciationSite
        let observed: HeardSound?
        let exactContext: Bool
        let startMs: Int
        let endMs: Int
        let units: [Int]
        let index: Int
        let fromMs: Int
        let toMs: Int
    }

    static func liveLetterWindows(sites: [PronunciationSite], stable: [HeardSound],
                                  alreadyChecked: Set<Int>) -> [LetterWindowCandidate] {
        let reference = sites.enumerated().filter { Phoneme.isConsonant($0.element.id) }
        let observed = stable.filter { Phoneme.isConsonant($0.id) }
        guard observed.count >= 4,
              let alignment = alignPrefix(sites: reference.map(\.element), sounds: observed) else { return [] }

        func matches(_ i: Int, _ j: Int) -> Bool {
            observed.indices.contains(i) && reference.indices.contains(j) && alignment[i] == j
                && observed[i].id == reference[j].element.id && (observed[i].confidence ?? 0) >= 0.80
        }
        func candidate(at j: Int, left i: Int, right k: Int, picked: HeardSound?) -> LetterWindowCandidate? {
            guard reference.indices.contains(j), matches(i, j-1), matches(k, j+1),
                  matches(i-1, j-2) || matches(k+1, j+2),
                  observed[k].firstMs - observed[i].lastMs <= 650 else { return nil }

            let target = reference[j].element
            guard !alreadyChecked.contains(target.unit) else { return nil }
            if let picked {
                // Confidence selects candidates, not verdicts. For a weaker
                // token, insist on both extra anchors and two acoustic heads.
                guard target.id != picked.id, let confidence = picked.confidence,
                      confidence >= 0.84 || (confidence >= 0.60 && matches(i-1, j-2)
                        && matches(k+1, j+2) && target.id != 2 && picked.id != 2) else { return nil }
            } else {
                // A merged repeated consonant is not proof of an omitted letter.
                guard target.word == reference[j-1].element.word,
                      target.id != observed[i].id, target.id != observed[k].id else { return nil }
            }
            let left = reference[j-1].offset
            let right = reference[j+1].offset
            // i already denotes the left anchor. Including the preceding
            // consonant puts a foreign symbol in both CTC paths and can
            // index before the first sound of a freshly resumed stream.
            let fromMs = max(0, observed[i].firstMs - 45)
            let toMs = observed[k].lastMs + 55
            let exactContext: Bool
            if let picked, target.id != 2, picked.id != 2, matches(i-1, j-2), matches(k+1, j+2) {
                let syllable = stable.filter { $0.firstMs >= observed[i].firstMs && $0.firstMs <= observed[k].firstMs && Phoneme.isVoiced($0.id) }
                let focus = reference[j].offset - left
                exactContext = syllable.count == right - left + 1 && syllable.indices.allSatisfy { n in
                    if n == focus { return syllable[n].id == picked.id }
                    return syllable[n].id == sites[left + n].id && (syllable[n].confidence ?? 0) >= 0.70
                }
            } else { exactContext = false }
            return LetterWindowCandidate(target: target, observed: picked, exactContext: exactContext, startMs: fromMs, endMs: toMs,
                                         units: sites[left...right].map(\.id), index: reference[j].offset - left,
                                         fromMs: picked?.firstMs ?? observed[i].lastMs,
                                         toMs: picked?.lastMs ?? observed[k].firstMs)
        }
        var result: [LetterWindowCandidate] = []
        for i in 1..<observed.count {
            if i + 1 < observed.count,
               let substitution = candidate(at: alignment[i], left: i-1, right: i+1, picked: observed[i]) {
                result.append(substitution)
            }
            if alignment[i-1] >= 0, alignment[i] == alignment[i-1] + 2,
               let omission = candidate(at: alignment[i] - 1, left: i-1, right: i, picked: nil) {
                result.append(omission)
            }
        }
        return result
    }

    static func liveVowelWindows(sites: [PronunciationSite], stable: [HeardSound], alreadyChecked: Set<Int>) -> [VowelWindowCandidate] {
        let consonants = sites.enumerated().compactMap { Phoneme.isConsonant($0.element.id) ? (site: $0.element, i: $0.offset) : nil }
        let heard = stable.enumerated().compactMap { Phoneme.isConsonant($0.element.id) ? (sound: $0.element, i: $0.offset) : nil }
        guard heard.count >= 3,
              let reference = alignPrefix(sites: consonants.map(\.site), sounds: heard.map(\.sound)) else { return [] }

        func exact(_ idx: Int) -> Bool {
            guard idx >= 0, idx < heard.count, reference[idx] >= 0, reference[idx] < consonants.count else { return false }
            return consonants[reference[idx]].site.id == heard[idx].sound.id && (heard[idx].sound.confidence ?? 0) >= 0.84
        }

        var out: [VowelWindowCandidate] = []
        for i in 1..<heard.count {
            if !exact(i - 1) || !exact(i) || reference[i] != reference[i - 1] + 1 { continue }
            if !(exact(i - 2) && reference[i - 2] == reference[i - 1] - 1)
                && !(exact(i + 1) && reference[i + 1] == reference[i] + 1) { continue }
            let prev = consonants[reference[i - 1]]
            let next = consonants[reference[i]]
            guard next.i == prev.i + 2, prev.i + 1 < sites.count else { continue }
            let target = sites[prev.i + 1]
            if !Phoneme.isShortVowel(target.id) || target.word != prev.site.word || target.word != next.site.word || alreadyChecked.contains(target.unit) {
                continue
            }
            let left = heard[i - 1]
            let right = heard[i]
            if right.sound.firstMs - left.sound.lastMs > 480 { continue }
            let between = stable[(left.i + 1)..<right.i]
            if between.contains(where: { $0.id == target.id && ($0.confidence ?? 0) >= 0.8 }) { continue }
            if between.filter({ Phoneme.isShortVowel($0.id) }).count > 1 { continue }
            let before = left.i > 0 ? stable[left.i - 1] : nil
            let after = right.i + 1 < stable.count ? stable[right.i + 1] : nil
            let startMs = max(0, max(left.sound.firstMs - 120, before.map { ($0.lastMs + left.sound.firstMs) / 2 - 55 } ?? 0))
            let endMs = min(right.sound.lastMs + 80, after.map { (right.sound.lastMs + $0.firstMs) / 2 + 36 } ?? Int.max)
            out.append(VowelWindowCandidate(
                target: target,
                startMs: startMs,
                endMs: endMs,
                units: sites[prev.i...next.i].map(\.id)
            ))
        }
        return out
    }
}

// MARK: - Waqf

struct WaqfEnding {
    let vowel: PronunciationSite
    let consonant: PronunciationSite
    let lengthensFatha: Bool

    static func hasReplacementAlif(_ text: String) -> Bool {
        let lastLetter = text.unicodeScalars.last { $0.properties.generalCategory == .otherLetter }
        // A taa marbuta stops on h, even when it carries fathatan.
        return lastLetter?.value != 0x0629
            && text.unicodeScalars.contains { $0.value == 0x064B || $0.value == 0x08F0 }
    }

    static func atWord(_ sites: [PronunciationSite], text: String, verseEnd: Bool) -> WaqfEnding? {
        // ۖ ۗ ۘ ۚ ۛ mark a permitted stop, including continuation preferred.
        // ۙ forbids a stop; ۜ is a brief breathless sakt, not a regular stop.
        let stopMarks: Set<UInt32> = [0x06D6, 0x06D7, 0x06D8, 0x06DA, 0x06DB]
        guard verseEnd || text.unicodeScalars.contains(where: { stopMarks.contains($0.value) }) else { return nil }
        let end = sites.last?.id == 30 ? sites.dropLast() : sites[...]
        guard end.count >= 2, let vowel = end.last, Phoneme.isShortVowel(vowel.id) else { return nil }
        let consonant = end[end.index(end.endIndex, offsetBy: -2)]
        guard Phoneme.isConsonant(consonant.id) else { return nil }
        return WaqfEnding(vowel: vowel, consonant: consonant, lengthensFatha: vowel.id == 31 && hasReplacementAlif(text))
    }

    // At a marked pause the decoder sometimes emits a fleeting short
    // vowel immediately after the final consonant. Only grant the stopping
    // form to the long vowel immediately before that consonant.
    func permitsStoppedMadd(_ longVowel: PronunciationSite, consonantSound: HeardSound,
                            tail: HeardSound, nextMs: Int) -> Bool {
        !lengthensFatha && longVowel.word == consonant.word && longVowel.unit + 1 == consonant.unit
            && Phoneme.isLongVowel(longVowel.id) && consonantSound.id == consonant.id
            && tail.id == vowel.id && (0...80).contains(tail.lastMs - tail.firstMs)
            && (0...120).contains(tail.firstMs - consonantSound.lastMs)
            && nextMs - tail.lastMs >= 240
    }

    // At the start of a new breath the decoder can emit a brief glottal
    // onset. Require acoustic confirmation there, just as at verse start.
    func isBriefRestart(_ finding: BrainFinding, sounds: [HeardSound]) -> Bool {
        guard finding.check == "cons_sub", finding.heard == 2, finding.expected != 2,
              finding.unit == vowel.unit + 1, finding.word == vowel.word + 1,
              let from = finding.fromMs, let to = finding.toMs, (0...80).contains(to - from),
              let left = sounds.last(where: { $0.firstMs < from && Phoneme.isVoiced($0.id) }),
              left.id == vowel.id || left.id == consonant.id else { return false }
        return from - left.lastMs >= 240
    }

    func permits(_ finding: BrainFinding, alignedTo sites: [PronunciationSite], sounds: [HeardSound],
                 throughMs: Int) -> Bool {
        guard finding.unit == vowel.unit, finding.expected == vowel.id,
              (lengthensFatha && finding.check == "short_to_long" && finding.heard == 34)
                || (!lengthensFatha && finding.check == "vowel_del") else { return false }
        let voiced = sounds.filter { Phoneme.isVoiced($0.id) }
        guard let aligned = LivePronunciationDetectors.alignPrefix(sites: sites, sounds: voiced),
              let i = aligned.firstIndex(where: { sites.indices.contains($0) && sites[$0].unit == consonant.unit }),
              voiced[i].id == consonant.id else { return false }

        var end = i
        if let following = voiced.dropFirst(i + 1).first, Phoneme.sameSound(vowel.id, following.id),
           following.firstMs - voiced[i].lastMs <= 220 {
            end += 1
        } else if lengthensFatha {
            return false
        }
        let nextStart = voiced.dropFirst(end + 1).first?.firstMs ?? throughMs
        return nextStart - voiced[end].lastMs >= 160
    }
}

// MARK: - Live Phonetic Error Watcher (createLivePronunciation)

final class LivePronunciationWatcher {
    private let sites: [PronunciationSite]
    private let omitUnit: Int?
    private let acoustics: PronunciationAcoustics
    private let frames: PronunciationFrameWindow?
    private var previousSettled = 0

    init(sites: [PronunciationSite], omitUnit: Int? = nil, acoustics: PronunciationAcoustics,
         frames: PronunciationFrameWindow? = nil) {
        self.sites = sites
        self.omitUnit = omitUnit
        self.acoustics = acoustics
        self.frames = frames
    }

    private func sameClass(_ a: Int, _ b: Int) -> Bool {
        (Phoneme.isConsonant(a) && Phoneme.isConsonant(b)) || (Phoneme.isShortVowel(a) && Phoneme.isShortVowel(b))
    }

    func feed(_ chunk: PronunciationChunk, minimumWord: Int = 1, endOfVerse: Bool = false) -> BrainFinding? {
        let settled = chunk.sounds.prefix(chunk.settled).filter { Phoneme.isVoiced($0.id) }
        acoustics.update(chunk)
        let first = endOfVerse ? 0 : max(0, min(previousSettled, settled.count) - 5)
        previousSettled = settled.count
        let refCons = sites.filter { Phoneme.isConsonant($0.id) }
        let heardCons = settled.filter { Phoneme.isConsonant($0.id) }
        let consonantAlignment = LivePronunciationDetectors.alignPrefix(sites: refCons, sounds: heardCons)
        func agreesWithConsonantAlignment(_ expected: PronunciationSite, _ heard: HeardSound) -> Bool {
            guard let consonantAlignment,
                  let observed = heardCons.firstIndex(where: { $0.id == heard.id && $0.firstMs == heard.firstMs }),
                  refCons.indices.contains(consonantAlignment[observed]) else { return false }
            return refCons[consonantAlignment[observed]].unit == expected.unit
        }

        func signal(_ expected: PronunciationSite, _ heard: HeardSound) -> BrainFinding? {
            guard expected.word >= minimumWord, expected.unit != omitUnit else { return nil }
            let isLetter = Phoneme.isConsonant(expected.id)
            if isLetter && !agreesWithConsonantAlignment(expected, heard) { return nil }
            let corroborated = isLetter ? frames?.consonant(
                expected: expected.id, observed: heard.id,
                fromMs: max(0, heard.firstMs - 25), toMs: max(heard.firstMs + 45, heard.lastMs + 25)
            ) : nil
            // A brief glottal onset can be emitted before the decoder has
            // identified the first real consonant of the recitation.
            if expected.unit == sites.first?.unit, heard.id == 2, expected.id != 2,
               heard.lastMs - heard.firstMs <= 80, corroborated != heard.id { return nil }
            // A stop or fricative can have just one 40 ms CTC peak. Two
            // aligned heads can support it even when the early head alone
            // cannot supply two votes. Never infer it from text confidence.
            let compactLetter = isLetter && corroborated == heard.id
                && heard.lastMs - heard.firstMs <= 40 && (heard.confidence ?? 0) >= 0.92
                && expected.id != 2 && heard.id != 2
            guard corroborated != expected.id,
                  compactLetter || acoustics.supports(expected: expected.id, heard: heard) else { return nil }
            return BrainFinding(
                kind: isLetter ? .letter : .haraka,
                check: isLetter ? "cons_sub" : "vowel_sub",
                unit: expected.unit,
                word: expected.word,
                experimental: false,
                expected: expected.id,
                heard: heard.id,
                fromMs: heard.firstMs,
                toMs: heard.lastMs
            )
        }

        // 1. Anchored 1–3 phoneme substitution check
        if first < settled.count {
            for i in first..<settled.count {
                for length in 1...3 {
                    let next = i + length
                    let reqRight = max(2, 3 - i)
                    let right = min(reqRight, settled.count - next)
                    if right < 0 || (right < reqRight && (!endOfVerse || i < 2)) { break }
                    if right > 0 && next < settled.count && settled[next].firstMs - settled[next - 1].lastMs > 650 { break }
                    let left = min(i, right > 0 ? 2 : 4)
                    var candidates: [Int] = []
                    let lower = i < 2 ? i : max(left, i - 2)
                    let upper = min(i < 2 ? i : i + 2, sites.count - length - right)
                    if lower <= upper {
                        for at in lower...upper {
                            if right < 2 && at + length + right != sites.count { continue }
                            var ok = true
                            for n in 0..<left {
                                if sites[at - left + n].id != settled[i - left + n].id { ok = false; break }
                            }
                            if !ok { continue }
                            for n in 0..<right {
                                if sites[at + length + n].id != settled[next + n].id { ok = false; break }
                            }
                            if !ok { continue }
                            for n in 0..<length {
                                let exp = sites[at + n].id, hrd = settled[i + n].id
                                if exp == hrd || !sameClass(exp, hrd) { ok = false; break }
                            }
                            if ok { candidates.append(at) }
                        }
                    }
                    if candidates.count != 1 { continue }
                    let at = candidates[0]
                    for n in 0..<length {
                        let exp = sites[at + n], hrd = settled[i + n]
                        if right == 0 && !Phoneme.isConsonant(exp.id) { continue }
                        if let f = signal(exp, hrd) { return f }
                    }
                }
            }
        }

        // 2. First mismatch with right anchors
        if let index = settled.indices.first(where: { $0 < sites.count && sites[$0].id != settled[$0].id }),
           index >= 2, sameClass(sites[index].id, settled[index].id) {
            let rightLim = min(settled.count, index + 5)
            var anchorCount = 0
            if index + 1 < rightLim {
                for k in (index + 1)..<rightLim {
                    if k < sites.count && settled[k].id == sites[k].id && (settled[k].confidence ?? 0) >= 0.85 {
                        anchorCount += 1
                    }
                }
            }
            if anchorCount >= 2, let f = signal(sites[index], settled[index]) { return f }
        }

        // 3. Banded prefix alignment for shifted substitutions & omitted short vowels
        if settled.count >= 6, let ref = LivePronunciationDetectors.alignPrefix(sites: sites, sounds: settled) {
            func exact(_ i: Int) -> Bool {
                guard i >= 0, i < settled.count, ref[i] >= 0, ref[i] < sites.count else { return false }
                return sites[ref[i]].id == settled[i].id && (settled[i].confidence ?? 0) >= 0.85
            }
            let startI = max(2, first)
            if startI + 2 < settled.count {
                for i in startI..<(settled.count - 2) {
                    let at = ref[i]
                    guard at >= 0, at < sites.count else { continue }
                    let site = sites[at], sound = settled[i]
                    if site.id == sound.id || !sameClass(site.id, sound.id) { continue }
                    if !exact(i - 1) || !exact(i - 2) || ref[i - 1] != at - 1
                        || !exact(i + 1) || !exact(i + 2) || ref[i + 1] != at + 1 || ref[i + 2] != at + 2
                        || settled[i + 1].firstMs - sound.lastMs > 650 { continue }
                    if let f = signal(site, sound) { return f }
                }
            }
            if startI + 1 < settled.count {
                for i in startI..<(settled.count - 1) {
                    let at = ref[i] - 1
                    guard at >= 1, at + 1 < sites.count else { continue }
                    let v = sites[at], before = sites[at - 1], after = sites[at + 1]
                    if !Phoneme.isShortVowel(v.id) || v.word < minimumWord || v.unit == omitUnit { continue }
                    if before.word != v.word || after.word != v.word || !Phoneme.isConsonant(before.id) || !Phoneme.isConsonant(after.id) { continue }
                    if ref[i - 2] != at - 2 || ref[i - 1] != at - 1 || ref[i + 1] != at + 2
                        || !exact(i - 2) || !exact(i - 1) || !exact(i) || !exact(i + 1) { continue }
                    if acoustics.omitsShortVowel(expected: v.id, before: settled[i - 1], after: settled[i]) {
                        return BrainFinding(
                            kind: .haraka, check: "vowel_del", unit: v.unit, word: v.word,
                            experimental: false, expected: v.id,
                            fromMs: settled[i - 1].firstMs, toMs: settled[i].lastMs
                        )
                    }
                }
            }
        }

        // 4. Whole-word / multi-consonant substitution anchored on both sides
        if refCons.count >= 4 && heardCons.count >= 4 {
            var seenWords = Set<Int>()
            let wordsInRef = refCons.compactMap { s -> Int? in
                seenWords.insert(s.word).inserted ? s.word : nil
            }
            for w in wordsInRef where w >= minimumWord {
                guard let wStart = refCons.firstIndex(where: { $0.word == w }), wStart >= 2 else { continue }
                let wEnd = refCons.firstIndex(where: { $0.word > w })
                let wordCons = wEnd.map { Array(refCons[wStart..<$0]) } ?? Array(refCons[wStart...])
                if wordCons.count < 2 { continue }

                let leftAnchor = Array(refCons[(wStart - 2)..<wStart])
                var heardWordStart = -1
                let leftMin = max(0, wStart - 5)
                let leftMax = min(heardCons.count - 2, wStart)
                if leftMin <= leftMax {
                    let expectedPosition = wStart - leftAnchor.count
                    var distance = Int.max
                    for at in leftMin...leftMax where heardCons[at].id == leftAnchor[0].id
                        && (heardCons[at].confidence ?? 0) >= 0.76
                        && heardCons[at + 1].id == leftAnchor[1].id && (heardCons[at + 1].confidence ?? 0) >= 0.76 {
                        // The same anchor can occur earlier in the ayah.
                        // Prefer the position that belongs to this word.
                        let candidateDistance = abs(at - expectedPosition)
                        if candidateDistance < distance {
                            heardWordStart = at + leftAnchor.count
                            distance = candidateDistance
                        }
                    }
                }
                if heardWordStart < 0 { continue }

                var heardWordEnd = -1
                if let wEnd {
                    let rEnd = min(refCons.count, wEnd + 2)
                    guard rEnd - wEnd >= 2 else { continue }
                    let rightAnchor = Array(refCons[wEnd..<rEnd])
                    let rightMin = heardWordStart + 1
                    let rightMax = min(heardCons.count - 2, heardWordStart + wordCons.count + 5)
                    if rightMin <= rightMax {
                        for at in rightMin...rightMax {
                            if heardCons[at].id == rightAnchor[0].id && (heardCons[at].confidence ?? 0) >= 0.78
                                && heardCons[at + 1].id == rightAnchor[1].id && (heardCons[at + 1].confidence ?? 0) >= 0.78 {
                                heardWordEnd = at
                                break
                            }
                        }
                    }
                } else if endOfVerse && heardCons.count - heardWordStart >= min(2, wordCons.count) {
                    heardWordEnd = heardCons.count
                }
                if heardWordEnd <= heardWordStart { continue }

                let heardSlice = Array(heardCons[heardWordStart..<heardWordEnd])
                var matchedInOrder = 0
                for h in heardSlice {
                    if matchedInOrder < wordCons.count && h.id == wordCons[matchedInOrder].id {
                        matchedInOrder += 1
                    }
                }
                if matchedInOrder == wordCons.count { continue }
                // A clipped onset shifts every consonant in a positional comparison.
                // An intact suffix alone cannot establish a letter substitution.
                if heardSlice.count < wordCons.count,
                   heardSlice.map(\.id) == wordCons.suffix(heardSlice.count).map(\.id) { continue }

                let limit = min(wordCons.count, heardSlice.count)
                var confirmedDiff: (PronunciationSite, HeardSound)?
                var highConfFirstDiff: (PronunciationSite, HeardSound)?
                var diffCount = 0
                var highConfDiffCount = 0
                for k in 0..<limit {
                    if heardSlice[k].id != wordCons[k].id {
                        diffCount += 1
                        if wordCons[k].unit != omitUnit {
                            if (heardSlice[k].confidence ?? 0) >= 0.85 {
                                highConfDiffCount += 1
                                if highConfFirstDiff == nil { highConfFirstDiff = (wordCons[k], heardSlice[k]) }
                            }
                            if confirmedDiff == nil && acoustics.supports(expected: wordCons[k].id, heard: heardSlice[k]) {
                                confirmedDiff = (wordCons[k], heardSlice[k])
                            }
                        }
                    }
                }
                let picked = confirmedDiff ?? (highConfDiffCount >= 2 ? highConfFirstDiff : nil)
                if let picked, agreesWithConsonantAlignment(picked.0, picked.1),
                   (wEnd != nil || diffCount >= 2 || wordCons.count <= 2) {
                    return BrainFinding(
                        kind: .letter, check: "cons_sub", unit: picked.0.unit, word: picked.0.word,
                        experimental: false, expected: picked.0.id, heard: picked.1.id,
                        fromMs: picked.1.firstMs, toMs: picked.1.lastMs
                    )
                }
            }
        }
        return nil
    }
}

// MARK: - Live Tajwid Timing Coach (pronunciationTiming.ts)

final class TajwidPace {
    var shortVowels: [Int] = []
    var twoCountVowels: [Int] = []

    func rememberShort(_ frames: Int) {
        shortVowels.append(frames)
        if shortVowels.count > 24 { shortVowels.removeFirst() }
    }

    func rememberTwoCount(_ frames: Int) {
        twoCountVowels.append(frames)
        if twoCountVowels.count > 12 { twoCountVowels.removeFirst() }
    }

    static func median(_ samples: [Int]) -> Double {
        guard !samples.isEmpty else { return 0 }
        let s = samples.sorted()
        return Double(s[s.count >> 1] + s[(s.count - 1) >> 1]) / 2.0
    }
}

final class TajwidTimingCoach {
    private final class AcousticFrames {
        let classes: Int
        var rows: [[Float]?] = []
        init(classes: Int) { self.classes = classes }

        func update(first: Int, head: QuranLabHead?) {
            guard let head, head.classes == classes, head.frames > 0,
                  head.values.count == head.frames * classes else { return }
            if first < rows.count {
                rows.removeSubrange(first..<rows.count)
            } else if first > rows.count {
                rows.append(contentsOf: repeatElement(nil, count: first - rows.count))
            }
            for f in 0..<head.frames {
                let b = f * classes
                rows.append(Array(head.values[b..<(b + classes)]))
            }
        }

        func slice(first: Int, last: Int) -> QuranLabHead? {
            let frames = last - first
            guard frames > 0, frames <= 600, first >= 0, last <= rows.count else { return nil }
            var vals = [Float](repeating: 0, count: frames * classes)
            for f in first..<last {
                guard let row = rows[f] else { return nil }
                let dst = (f - first) * classes
                for c in 0..<classes { vals[dst + c] = row[c] }
            }
            return QuranLabHead(frames: frames, classes: classes, values: vals)
        }

        func burst(from: Int, to: Int) -> Double? {
            guard to > from, from >= 0, to <= rows.count else { return nil }
            var sum = 0.0
            for i in from..<to {
                guard let r = rows[i], r.count >= 3 else { return nil }
                sum += Double(r[1] + r[2])
            }
            return sum / Double(to - from)
        }
    }

    private let checker: QuranLabScorer.TimingChecker
    private let sensitiveMadd: QuranLabScorer.TimingChecker
    private let settings: TajwidCoachOptions
    private let pace: TajwidPace
    private let timing = AcousticFrames(classes: 38)
    private let qalqalah = AcousticFrames(classes: 3)
    private let gem = AcousticFrames(classes: 2)
    private var countedShort = Set<Int>()
    private var countedTwo = Set<Int>()
    private var measuredReleases = Set<Int>()
    private var checkedWords = Set<Int>()
    private var pendingFound: [Int: (sites: [PronunciationSite], sounds: [HeardSound], before: HeardSound?, after: HeardSound?, stopped: Bool)] = [:]
    private var throughMs = 0

    init(calibration: QuranLabCalibration?, context: String, preset: QuranLabPreset, settings: TajwidCoachOptions, pace: TajwidPace) {
        self.checker = QuranLabScorer.makeTimingChecker(
            calibration: calibration, context: context, preset: preset,
            optInMadd: settings.madd, optInQalqalah: settings.qalqalah
        )
        self.sensitiveMadd = QuranLabScorer.makeTimingChecker(
            calibration: calibration, context: context, preset: .verySensitive,
            optInMadd: settings.madd, optInQalqalah: false
        )
        self.settings = settings
        self.pace = pace
    }

    func beginVerse() {
        checkedWords.removeAll()
        countedShort.removeAll()
        countedTwo.removeAll()
        measuredReleases.removeAll()
        pendingFound.removeAll()
    }

    func update(_ chunk: PronunciationChunk) {
        timing.update(first: chunk.firstFrame * 2, head: chunk.timing)
        qalqalah.update(first: chunk.firstFrame * 2, head: chunk.qalqalah)
        gem.update(first: chunk.firstFrame * 2, head: chunk.gem)
        throughMs = chunk.endMs > 0 ? chunk.endMs : timing.rows.count * Phoneme.timingMs
    }

    private func sameSound(_ expected: Int, _ heard: Int) -> Bool {
        expected == heard || (Phoneme.isLongVowel(expected) && heard == expected - 3)
    }

    private func frameAt(_ ms: Int) -> Int { Int(round(Double(ms) / Double(Phoneme.timingMs))) }

    // Both the initial reading and the retry need the same measurement.
    // A missing packet or a truncated ending is not a weak release.
    #if DEBUG
    private(set) var releaseTrace: String = ""
    private(set) var maddTrace: String = ""
    #endif
    // The discrete decoder may skip a held vowel. A long gap alone can also
    // be silence. Require a sustained, dominant vowel on the independent
    // 20 ms timing head between two confidently recognised consonants.
    func missingMadd(sites: [PronunciationSite], sounds: [HeardSound], unit: Int, retry: Bool = false) -> (index: Int, sound: HeardSound)? {
        guard settings.madd, let i = sites.firstIndex(where: { $0.unit == unit }),
              i > 0, i + 1 < sites.count, Phoneme.isLongVowel(sites[i].id),
              Phoneme.isConsonant(sites[i-1].id), Phoneme.isConsonant(sites[i+1].id) else { return nil }
        let voiced = sounds.indices.filter { Phoneme.isVoiced(sounds[$0].id) }
        let clipped = retry && i >= 3 && sites[0].id == 2 && Phoneme.isShortVowel(sites[1].id)
            && voiced.first.map({ sounds[$0].id }) == sites[1].id
        let offset = clipped ? 1 : 0
        let index = i - offset
        guard voiced.count > index,
              (0..<index).allSatisfy({ Phoneme.sameSound(sites[$0 + offset].id, sounds[voiced[$0]].id) }),
              voiced[index] == voiced[index-1] + 1 else { return nil }
        let left = sounds[voiced[index-1]], right = sounds[voiced[index]]
        let from = frameAt(left.lastMs), to = frameAt(right.firstMs)
        guard right.id == sites[i+1].id, (left.confidence ?? 0) >= 0.85, (right.confidence ?? 0) >= 0.85,
              (8...125).contains(to - from), let head = timing.slice(first: from, last: to) else { return nil }
        let id = sites[i].id
        var first: Int?, last = 0, votes = 0, support = 0.0
        var conflictingFrames = 0
        for n in 0..<head.frames {
            let conflicting = (31...36).contains { other in
                !Phoneme.sameSound(id, other) && head.emission(frame: n, unit: other) > -0.5
            }
            conflictingFrames = conflicting ? conflictingFrames + 1 : 0
            if conflictingFrames >= 3 { return nil }
            let score = head.emission(frame: n, unit: id)
            guard score > -0.69, (0..<head.classes).allSatisfy({ $0 == id || head.emission(frame: n, unit: $0) < score }) else { continue }
            if first == nil { first = n }
            last = n
            votes += 1
            support += exp(score)
        }
        #if DEBUG
        if ProcessInfo.processInfo.environment["QC_VOICE_TRACE"] == "1" { maddTrace = "hold@\(unit)=\(votes)/\(head.frames)" }
        #endif
        guard let first, votes >= 6, votes * 2 >= head.frames, votes * 4 >= (last - first + 1) * 3 else { return nil }
        return (voiced[index], HeardSound(id: id, firstMs: (from + first) * Phoneme.timingMs,
            lastMs: (from + last + 1) * Phoneme.timingMs, confidence: min(1, support / Double(votes))))
    }

    // For an isolated, previously omitted word, a sparse transcript cannot
    // validate a consonant. Decode the timing head without supplying the
    // target path. Every sound must win independently, in the right order.
    func completeRetry(sites: [PronunciationSite], sounds: [HeardSound]) -> Bool {
        let voiced = sounds.filter { Phoneme.isVoiced($0.id) }
        guard voiced.count >= 3, voiced.count < sites.count, sites.count - voiced.count <= 3,
              let first = voiced.first, let last = voiced.last, last.id == sites.last?.id,
              voiced.allSatisfy({ ($0.confidence ?? 0) >= 0.8 }),
              sites.filter({ Phoneme.isConsonant($0.id) }).count >= 3 else { return false }
        let from = max(0, frameAt(first.firstMs) - 12)
        let end = min(timing.rows.count, frameAt(last.lastMs) + 6)
        guard let head = timing.slice(first: from, last: end) else { return false }
        var peaks: [(id: Int, start: Int, end: Int)] = []
        for n in 0..<head.frames {
            guard let winner = (0..<head.classes).max(by: { head.emission(frame: n, unit: $0) < head.emission(frame: n, unit: $1) }),
                  Phoneme.isVoiced(winner), head.emission(frame: n, unit: winner) > -0.5 else { continue }
            if let prev = peaks.last, winner == prev.id, n - prev.end <= 2 {
                peaks[peaks.count - 1].end = n
            } else {
                peaks.append((winner, n, n))
            }
        }
        #if DEBUG
        if ProcessInfo.processInfo.environment["QC_VOICE_TRACE"] == "1" {
            maddTrace = "take=" + peaks.prefix(28).map { "\($0.id)x\($0.end - $0.start + 1)" }.joined(separator: ",")
        }
        #endif
        guard peaks.map(\.id) == sites.map(\.id) else { return false }
        var pos = 0
        for (i, peak) in peaks.enumerated() {
            if i > 0 && peak.start - peaks[i - 1].end > 5 { return false }
            if pos < voiced.count, voiced[pos].id == peak.id,
               (peak.start - 5 ... peak.end + 5).contains(frameAt(voiced[pos].firstMs) - from) {
                pos += 1
            } else if peak.end - peak.start + 1 < (Phoneme.isLongVowel(peak.id) ? 5 : 2) {
                return false
            }
        }
        return pos == voiced.count
    }

    func confirmsShortVowel(_ id: Int, fromMs: Int, toMs: Int) -> Bool {
        guard Phoneme.isShortVowel(id), (40...280).contains(toMs - fromMs),
              let head = timing.slice(first: frameAt(fromMs), last: frameAt(toMs)) else { return false }
        var consecutive = 0
        for n in 0..<head.frames {
            consecutive = head.emission(frame: n, unit: id) > -0.5 ? consecutive + 1 : 0
            if consecutive >= 2 { return true }
        }
        return false
    }

    private func shortSample(_ site: PronunciationSite, _ sound: HeardSound, stoppedTail: Bool) -> Bool {
        Phoneme.isShortVowel(site.id) && site.id == sound.id && !stoppedTail
    }

    // Use identical calibration for a continuous reading and a prompted retry.
    // The two-count reference only contains unambiguous natural lengths.
    private func assessMadd(kind: MaddClass, counts: [Int], elapsed: Int, short: [Int], unit: Int,
                            learn: Bool) -> (heard: Int, valid: Bool, experimental: Bool)? {
        guard let minimum = checker.minShortVowels, short.count >= minimum else { return nil }
        let med = TajwidPace.median(short)
        guard med > 0 else { return nil }
        let ratio = Double(elapsed) / med
        guard var result = checker.checkMadd(kind: kind, counts: counts, ratio: ratio) else { return nil }
        let reference = Array(pace.twoCountVowels.suffix(4))
        let typical = TajwidPace.median(reference)
        if kind == .fixed2, counts == [2] {
            let stricter = sensitiveMadd.checkMadd(kind: kind, counts: counts, ratio: ratio)
            if result.valid, let stricter, !stricter.valid, elapsed >= 36,
               typical > 0 ? Double(elapsed) >= 3 * typical : ratio >= 5 {
                result = stricter
            } else if !result.valid, result.heard == 4, ratio < 4, elapsed < 36, reference.count >= 2,
                      Double(elapsed) < typical * 1.5, (reference.min() ?? 0) * 3 >= (reference.max() ?? 0) * 2 {
                // A few very short decoded vowels can shift the 2/4 boundary.
                // Compare with the local pulse only when it is itself stable.
                result = (2, true, result.experimental)
            } else if learn, result.valid, stricter?.valid == true, countedTwo.insert(unit).inserted {
                pace.rememberTwoCount(elapsed)
            }
        }
        #if DEBUG
        if ProcessInfo.processInfo.environment["QC_VOICE_TRACE"] == "1" {
            maddTrace = "madd@\(unit)=\(elapsed)/\(med)/\(typical)/\(result.heard)"
        }
        #endif
        return result
    }

    private func releaseVerdict(at edge: Int) -> (valid: Bool, experimental: Bool)? {
        var readings = [Double]()
        for offset in [0, 2, 4] {
            let first = edge + offset
            guard let p = qalqalah.burst(from: first, to: first + 12), (0...1).contains(p) else { return nil }
            readings.append(p)
        }
        // The middle window is the model's calibrated release position.
        // One neighbouring frame alone may be the following consonant.
        // Flag only when the centre and at least one neighbour are weak.
        let score = max(readings[1], min(readings[0], readings[2]))
        #if DEBUG
        if ProcessInfo.processInfo.environment["QC_VOICE_TRACE"] == "1",
           let params = checker.params?.qalqalah {
            let threshold = params.presetTau[checker.preset.rawValue] ?? params.tau ?? -1
            releaseTrace = "release@\(edge * 20)=" + (readings + [threshold]).map { String(format: "%.3f", $0) }.joined(separator: "/")
        }
        #endif
        return checker.checkQalqalah(probability: score)
    }

    /// Reassess the original site against frames from this microphone take only.
    func verifyRepeat(sites: [PronunciationSite], sounds: [HeardSound], after: HeardSound?,
                      target: BrainFindingSnapshot, annotations: QuranLabAnnotations?,
                      final: Bool, ending: WaqfEnding? = nil,
                      confirmsBoundary: ((Int, HeardSound) -> Bool)? = nil) -> (verified: Bool, issue: BrainFinding?) {
        var local = sites
        var spoken = sounds
        if let first = sites.first, first.id != 2, spoken.first?.id == 2, spoken.dropFirst().first?.id == 31 {
            spoken.removeFirst(2)
        } else if sites.first?.id != 31 && sites.first?.id != 2 && spoken.first?.id == 31 {
            spoken.removeFirst()
        } else if sites.first?.id == 2 && spoken.first?.id == sites.dropFirst().first?.id {
            local.removeFirst()
        }
        if target.kind == .qalqalah, local.count >= 8,
           local.prefix(4).allSatisfy({ $0.unit != target.unit }),
           Phoneme.isConsonant(local[0].id), Phoneme.isShortVowel(local[1].id),
           Phoneme.isConsonant(local[2].id), spoken.first?.id == local[2].id,
           spoken.count == local.count - 2 || spoken.count == local.count - 1 {
            local.removeFirst(2)
        }
        if target.kind == .qalqalah,
           let focus = local.firstIndex(where: { $0.unit == target.unit }),
           focus + 1 < local.count, focus + 2 < spoken.count,
           spoken[focus].id == local[focus].id, spoken[focus + 2].id == local[focus + 1].id,
           Phoneme.isQalqalahRelease(spoken[focus + 1], before: spoken[focus + 2], after: spoken[focus]) {
            spoken.remove(at: focus + 1)
        }
        let stopped = after.map { $0.firstMs - (spoken.last?.lastMs ?? 0) >= 150 } ?? (final || throughMs - (spoken.last?.lastMs ?? 0) >= 150)
        let replacement = ending?.lengthensFatha == true && ending?.vowel.unit == sites.last?.unit
        if stopped, replacement, spoken.last?.id == 34, let tail = local.last, local.count == spoken.count {
            local[local.count - 1] = PronunciationSite(id: 34, word: tail.word, unit: tail.unit)
        }
        if stopped, local.count == spoken.count + 1, let last = local.last, Phoneme.isShortVowel(last.id) { local.removeLast() }
        // A missing token far from the release (often the initial kasra)
        // must not move the time window onto a neighbouring sound. The
        // independent vowel audit runs first. Require the exact consonants,
        // one unambiguous gap and the complete syllable around the release.
        if target.kind == .qalqalah, stopped, local.count == spoken.count + 1,
           let focus = local.firstIndex(where: { $0.unit == target.unit }),
           focus >= 3, focus + 2 < local.count,
           local.filter({ Phoneme.isConsonant($0.id) }).count >= 4 {
            let gaps = local.indices.filter { gap in
                guard gap > 0, gap + 1 < local.count, abs(gap - focus) > 2,
                      Phoneme.isShortVowel(local[gap].id),
                      Phoneme.isConsonant(local[gap - 1].id), Phoneme.isConsonant(local[gap + 1].id),
                      spoken[gap].firstMs - spoken[gap - 1].lastMs <= 220 else { return false }
                return spoken.indices.allSatisfy { n in
                    Phoneme.sameSound(local[n < gap ? n : n + 1].id, spoken[n].id)
                        && (spoken[n].confidence ?? 0) >= 0.8
                }
            }
            if gaps.count == 1 {
                let center = focus - (gaps[0] < focus ? 1 : 0)
                local = Array(local[(focus - 2)...(focus + 2)])
                spoken = Array(spoken[(center - 2)...(center + 2)])
            }
        }
        var confirmedBoundary = false
        guard !spoken.isEmpty, local.count == spoken.count, let i = local.firstIndex(where: { $0.unit == target.unit }),
              local.indices.allSatisfy({ n in
                  let expected = local[n].id
                  let decoded = spoken[n]
                  guard (decoded.confidence ?? 0) >= 0.65 else { return false }
                  if target.kind == .qalqalah, n != i, Phoneme.sameSound(expected, decoded.id) { return true }
                  if sameSound(expected, decoded.id) { return true }
                  guard target.kind == .qalqalah, !confirmedBoundary, n != i,
                        n == 0 || n == local.count - 1,
                        confirmsBoundary?(expected, decoded) == true else { return false }
                  confirmedBoundary = true
                  return true
              }),
              let onset = spoken.first, let tail = spoken.last else { return (false,nil) }
        let first = max(0, frameAt(onset.firstMs) - 2)
        let end = min(timing.rows.count, frameAt(tail.lastMs) + 4, after.map { frameAt($0.firstMs) + 1 } ?? timing.rows.count)
        guard let head = timing.slice(first: first, last: end),
              let spans = QuranLabScorer.alignTiming(head: head, path: local.map(\.id), words: local.map(\.word)) else { return (false,nil) }
        let span = spans[i]
        let site = local[i]
        func issue(_ heard: Int? = nil, _ counts: [Int]? = nil) -> BrainFinding {
            BrainFinding(kind: target.kind, check: target.check, unit: site.unit, word: site.word, experimental: false,
                         expected: site.id, heard: heard, counts: counts, fromMs: spoken[i].firstMs, toMs: spoken[i].lastMs)
        }
        switch target.check {
        case "madd":
            let note = annotations?.lengthening.first { $0.unit == site.unit }
            let markedStop = i == local.count - 3 && ending?.permitsStoppedMadd(site, consonantSound: spoken[i+1],
                tail: tail, nextMs: after?.firstMs ?? throughMs) == true
            let atStop = stopped && !replacement && (markedStop || (i == local.count - 2 && Phoneme.isConsonant(local[i+1].id)))
            let free = atStop && (note == nil || note?.kind == .fixed2)
            let counts = free ? [2,4,6] : (note?.scoring ?? target.counts ?? [])
            var short = pace.shortVowels
            for (j, other) in local.enumerated() where shortSample(other, spoken[j], stoppedTail: stopped && j == local.count - 1) {
                short.append(spans[j].to - spans[j].from)
            }
            let kind = free ? MaddClass.free : (note?.kind ?? .free)
            guard let check = assessMadd(kind: kind, counts: counts, elapsed: span.to - span.from,
                short: short, unit: site.unit, learn: false) else { return (false,nil) }
            return check.valid ? (true,nil) : (false,issue(check.heard,counts))
        case "qalqalah":
            let nextId = i+1 < local.count ? local[i+1].id : after?.id
            // A linked reading can legitimately remove a stop-only release.
            if let nextId, Phoneme.isVowel(nextId), i+1 < local.count { return (true,nil) }
            guard let check = releaseVerdict(at: first + span.to) else { return (false,nil) }
            if check.valid { return (true,nil) }
            return (false,issue())
        case "gemination":
            guard let config = checker.params?.gemination, QuranLabCalibration.allows(status: config.status, optIn: false),
                  let threshold = config.presetTau[checker.preset.rawValue] ?? config.tau, (0...1).contains(threshold),
                  let held = gem.slice(first: first+span.from, last: first+span.to) else { return (false,nil) }
            let probability = (0..<held.frames).reduce(0.0) { $0 + held.emission(frame: $1, unit: 1) } / Double(held.frames)
            guard (0...1).contains(probability) else { return (false,nil) }
            return probability >= threshold ? (true,nil) : (false,issue())
        default: return (false,nil)
        }
    }

    func follow(sites: [PronunciationSite], sounds rawSounds: [HeardSound], minWord: Int, annotations: QuranLabAnnotations?,
                stopEndings: [Int: WaqfEnding] = [:], final: Bool = false) -> BrainFinding? {
        guard settings.madd || settings.qalqalah else { return nil }
        let sounds = rawSounds.filter { Phoneme.isVoiced($0.id) }
        let aligned = LivePronunciationDetectors.alignPrefix(sites: sites, sounds: sounds) ?? []
        var heardIndices: [Int: Int] = [:]
        for (heardIndex, siteIndex) in aligned.enumerated() where siteIndex >= 0 {
            heardIndices[siteIndex] = heardIndex
        }
        var words: [[PronunciationSite]] = []
        for s in sites {
            if let last = words.last, last[0].word == s.word {
                words[words.count - 1].append(s)
            } else {
                words.append([s])
            }
        }
        var offset = 0
        for (wordIndex, word) in words.enumerated() {
            let number = word[0].word
            let canonical = offset
            offset += word.count
            if number < minWord || checkedWords.contains(number) { continue }
            let nextWord = wordIndex + 1 < words.count ? words[wordIndex + 1] : nil
            let earlier = canonical > 0 ? sites[canonical - 1] : nil

            // The decoder can lose the opening of a word after a correction.
            // A well-anchored suffix can still locate an internal qalqalah.
            let clippedPrefix = word.indices.dropFirst().first { Phoneme.isConsonant(word[$0].id) }
            let qalqalahSuffix = clippedPrefix.flatMap { prefix -> Int? in
                guard settings.qalqalah, prefix <= 2, word.count - prefix >= 6,
                      word.indices.dropFirst(prefix + 1).contains(where: {
                          $0 + 1 < word.count && Phoneme.qalqalahUnits.contains(word[$0].id)
                              && Phoneme.isConsonant(word[$0+1].id)
                      }) else { return nil }
                return prefix
            }
            for prefix in [0] + (qalqalahSuffix.map { [$0] } ?? []) {
                let local = Array(word.dropFirst(prefix))
                let alignedStart = heardIndices[canonical + prefix]
                if prefix > 0 && alignedStart == nil { continue }
                let estimate = alignedStart ?? canonical
                let startMin = max(0, estimate - 2)
                let startMax = min(sounds.count - 1, estimate + 2)
                guard startMin <= startMax else { continue }
                var hits: [(sounds: [HeardSound], before: HeardSound?, after: HeardSound?, stopped: Bool)] = []
                for start in startMin...startMax {
                    let before = start > 0 ? sounds[start - 1] : nil
                    // Recover only inside a fully anchored word. This copy is
                    // local to duration scoring, never fed to the word tracker.
                    var window = Array(sounds[start..<min(sounds.count, start + local.count + 1)])
                    if prefix == 0, start == estimate, settings.madd,
                       let gap = local.indices.first(where: { $0 < window.count && !Phoneme.sameSound(local[$0].id, window[$0].id) }),
                       Phoneme.isLongVowel(local[gap].id),
                       annotations?.lengthening.contains(where: { $0.unit == local[gap].unit }) == true,
                       let measured = missingMadd(sites: local, sounds: window, unit: local[gap].unit) {
                        window.insert(measured.sound, at: measured.index)
                    }
                    let lengths = Phoneme.isShortVowel(local.last!.id) && local.count > 1 ? [local.count, local.count - 1] : [local.count]
                    for len in lengths {
                        guard len <= window.count else { continue }
                        let heard = Array(window.prefix(len))
                        let after = len < window.count ? window[len] : nil
                        let tail = heard[len - 1]
                        guard (0..<len).allSatisfy({
                            Phoneme.sameSound(local[$0].id, heard[$0].id) && (heard[$0].confidence ?? 0) >= 0.8
                        }) else { continue }
                        let gap = (after?.firstMs ?? throughMs) - tail.lastMs
                        let stopped = gap >= 150 || (after == nil && final)
                        if len < local.count && !stopped { continue }
                        if start != canonical && start != alignedStart {
                            let nextOk = after.flatMap { sound in
                                nextWord?.first.map { sameSound($0.id, sound.id) }
                            } ?? false
                            let prevOk = before.flatMap { sound in earlier.map { sameSound($0.id, sound.id) } } ?? false
                            if !nextOk && !prevOk { continue }
                        }
                        if after == nil && gap < 150 && !final { continue }
                        hits.append((heard, before, after, stopped))
                        break
                    }
                }
                if hits.count == 1, let hit = hits.first {
                    pendingFound[number] = (Array(local.prefix(hit.sounds.count)), hit.sounds, hit.before, hit.after, hit.stopped)
                    break
                }
            }
        }

        // Prune stale entries > 4.5s old or before minWord
        let latestMs = sounds.last?.lastMs ?? 0
        for (num, item) in pendingFound {
            if num < minWord || (latestMs > 0 && latestMs - (item.sounds.last?.lastMs ?? 0) > 4500) {
                pendingFound.removeValue(forKey: num)
            }
        }

        // First align every found word to populate rolling short-vowel pace before judging duration!
        var alignedItems: [(number: Int, item: (sites: [PronunciationSite], sounds: [HeardSound], before: HeardSound?, after: HeardSound?, stopped: Bool), firstF: Int, spans: [TimingSpan])] = []
        for number in pendingFound.keys.sorted() {
            guard let item = pendingFound[number], !item.sounds.isEmpty else { continue }
            let startF = frameAt(item.sounds[0].firstMs)
            let endF = frameAt(item.sounds.last!.lastMs)
            let firstF = max(0, max(startF - 2, item.before.map { min(startF, frameAt($0.lastMs) + 1) } ?? 0))
            let lastF = min(timing.rows.count, min(endF + 4, item.after.map { max(endF + 1, frameAt($0.firstMs)) } ?? timing.rows.count))
            var path = item.sites.map(\.id)
            if item.stopped, let tail = item.sites.last, stopEndings[tail.unit]?.lengthensFatha == true,
               item.sounds.last?.id == 34 { path[path.count - 1] = 34 }
            guard let localHead = timing.slice(first: firstF, last: lastF),
                  let spans = QuranLabScorer.alignTiming(head: localHead, path: path, words: item.sites.map(\.word)) else {
                continue
            }
            for (i, sp) in spans.enumerated() {
                let s = item.sites[i]
                if shortSample(s, item.sounds[i], stoppedTail: item.stopped && i == spans.count - 1) && !countedShort.contains(s.unit) {
                    countedShort.insert(s.unit)
                    pace.rememberShort(sp.to - sp.from)
                }
            }
            alignedItems.append((number, item, firstF, spans))
        }

        for entry in alignedItems {
            let number = entry.number
            let hit = entry.item
            let localSites = hit.sites
            let firstF = entry.firstF
            let spans = entry.spans

            var pending = false
            var anyChecked = false

            for (i, s) in localSites.enumerated() {
                let sp = spans[i]
                let fMs = (firstF + sp.from) * Phoneme.timingMs
                let tMs = (firstF + sp.to) * Phoneme.timingMs
                let followingId = (i + 1 < localSites.count) ? localSites[i + 1].id : (hit.after?.id ?? 0)

                if settings.madd && Phoneme.isLongVowel(s.id) {
                    let note = annotations?.lengthening.first(where: { $0.unit == s.unit })
                    var markedStop = false
                    if i == localSites.count - 3, let ending = stopEndings[s.unit+2], !ending.lengthensFatha {
                        // Do not grade a fixed madd during the interval between
                        // obtaining the last vowel and confirming a possible stop.
                        let tail = hit.sounds[i+2]
                        if hit.after == nil && !final && throughMs - tail.lastMs < 240 {
                            pending = true
                            continue
                        }
                        markedStop = ending.permitsStoppedMadd(s, consonantSound: hit.sounds[i+1],
                            tail: tail, nextMs: hit.after?.firstMs ?? throughMs)
                    }
                    let atStop = hit.stopped && stopEndings[s.unit+2]?.lengthensFatha != true && (markedStop ||
                        (i == localSites.count - 2 && Phoneme.isConsonant(localSites[i + 1].id)))
                    if note != nil || atStop {
                        let freeStop = atStop && (note == nil || note?.kind == .fixed2)
                        let counts = freeStop ? [2, 4, 6] : (note?.scoring ?? [])
                        let kind: MaddClass = freeStop ? .free : (note?.kind ?? .free)
                        guard let res = assessMadd(kind: kind, counts: counts, elapsed: sp.to - sp.from,
                            short: pace.shortVowels, unit: s.unit, learn: true) else {
                            if checker.minShortVowels != nil && !counts.isEmpty { pending = true }
                            continue
                        }
                        anyChecked = true
                        if !res.valid {
                            return BrainFinding(
                                kind: .madd, check: "madd", unit: s.unit, word: s.word,
                                experimental: res.experimental, expected: s.id, heard: res.heard,
                                counts: counts, fromMs: fMs, toMs: tMs
                            )
                        }
                    }
                }

                // At a marked stop with replacement alif, the terminal
                // consonant still has a vowel (e.g. ṭibāqā), so no qalqalah.
                let hasVowelAtStop = hit.stopped && stopEndings[s.unit + 1]?.lengthensFatha == true
                // A short final vowel can disappear from the decoder before
                // the next packet. Never invent a stopped consonant from it.
                let nextIndex = s.unit + 1 - (sites.first?.unit ?? 0)
                let clippedVowel = i == localSites.count - 1 && sites.indices.contains(nextIndex)
                    && sites[nextIndex].word == s.word && Phoneme.isVowel(sites[nextIndex].id)
                let atPermittedStop = hit.stopped && stopEndings[s.unit + 1] != nil
                if settings.qalqalah && Phoneme.qalqalahUnits.contains(s.id) && !Phoneme.isVowel(followingId)
                    && (!clippedVowel || atPermittedStop)
                    && !hasVowelAtStop && !measuredReleases.contains(s.unit) {
                    if let res = releaseVerdict(at: firstF + sp.to) {
                        measuredReleases.insert(s.unit)
                        anyChecked = true
                        if !res.valid {
                            return BrainFinding(
                                kind: .qalqalah, check: "qalqalah", unit: s.unit, word: s.word,
                                experimental: res.experimental, expected: s.id, fromMs: fMs, toMs: tMs
                            )
                        }
                    } else {
                        pending = true
                    }
                }
            }
            if anyChecked && !pending {
                checkedWords.insert(number)
                pendingFound.removeValue(forKey: number)
            }
        }
        return nil
    }
}

// MARK: - Word Practice & Repeat Validator (pronunciationWord.ts)

struct WordForm {
    let units: [Int]
    let focus: Int
    var needsPause: Bool = false
    var needsContinuation: Bool = false
    var prefix: Int = 0
    var clippedOpening: Bool = false
}

struct WordPracticeSpec {
    let forms: [WordForm]
    let next: [[Int]]
    let isQalqalah: Bool
    var requiresExactConsonants: Bool = false
    var joinedArticleRetry: Bool = false
}

enum WordRepeatResult {
    case matched(first: Int, consumed: Int)
    case waiting
    case repeatAgain
    case unclear
}

enum WordPracticeEngine {
    /// For an isolated repeat the consonant peak may fall just outside
    /// the decoder time stamp. Compare whole paths from this take when
    /// every other sound agrees. Never override a contrary local peak.
    static func confirmRepeatedEdit(
        sites: [PronunciationSite], sounds: [HeardSound], unit: Int, observed: HeardSound,
        frames: PronunciationFrameWindow, calibration: QuranLabCalibration?, context: String,
        preset: QuranLabPreset
    ) -> Bool {
        guard let i = sites.firstIndex(where: { $0.unit == unit }) else { return false }
        let expected = sites[i].id
        if let peak = frames.consonant(expected: expected, observed: observed.id,
            fromMs: max(0, observed.firstMs - 20), toMs: max(observed.firstMs + 45, observed.lastMs + 20)) {
            return peak == observed.id
        }
        let take = sounds.filter { Phoneme.isVoiced($0.id) }
        guard take.count == sites.count, take.count >= 3, take[i].id == observed.id,
              take[i].firstMs == observed.firstMs, (observed.confidence ?? 0) >= 0.88,
              take.indices.allSatisfy({ n in
                  n == i || (take[n].id == sites[n].id && (take[n].confidence ?? 0) >= 0.8)
              }), let first = take.first, let last = take.last,
              let window = frames.range(fromMs: max(0, first.firstMs - 120), toMs: last.lastMs + 80, padding: 0)
        else { return false }
        return QuranLabScorer.supportsConsonantEdit(units: sites.map(\.id), at: i, observed: observed.id,
            final: window.final, early: window.early, calibration: calibration, context: context, preset: preset)
    }

    /// Re-evaluate the consonant actually heard on an isolated retry. A
    /// different letter needs a new explanation, even at the same position.
    static func repeatedLetterError(
        sites: [PronunciationSite], sounds: [HeardSound], previous: BrainFindingSnapshot,
        corroborates: (Int, HeardSound) -> Bool
    ) -> BrainFinding? {
        guard previous.kind == .letter else { return nil }
        let expected = sites.filter { Phoneme.isConsonant($0.id) }
        let heard = sounds.filter { Phoneme.isConsonant($0.id) }
        guard expected.count >= 2, heard.count == expected.count,
              let i = expected.firstIndex(where: { $0.unit == previous.unit }),
              expected[i].id == previous.expected, heard[i].id != expected[i].id,
              (heard[i].confidence ?? 0) >= 0.84,
              expected.indices.allSatisfy({ $0 == i || (heard[$0].id == expected[$0].id
                  && (heard[$0].confidence ?? 0) >= 0.7) }),
              corroborates(expected[i].id, heard[i]) else { return nil }
        return BrainFinding(kind: .letter, check: "cons_sub", unit: expected[i].unit,
            word: expected[i].word, experimental: false, expected: expected[i].id,
            heard: heard[i].id, fromMs: heard[i].firstMs, toMs: heard[i].lastMs)
    }

    static func startsWithJoinedArticle(units: [Int], text: String) -> Bool {
        !units.isEmpty && units[0] != 2 && Phoneme.beginsWithArticle(text)
    }

    static func buildPractice(
        sites: [PronunciationSite],
        finding: BrainFinding,
        wordText: String,
        nextWordText: String = "",
        followingWord: [PronunciationSite] = [],
        precedingText: ((Int) -> String)? = nil
    ) -> WordPracticeSpec? {
        let wordSites = sites.filter { $0.word == finding.word }
        guard !wordSites.isEmpty else { return nil }
        let focus: Int
        if finding.kind == .word {
            focus = -1
        } else {
            focus = wordSites.firstIndex(where: {
                $0.unit == finding.unit && ($0.id == finding.expected || (finding.expected == nil && (finding.check == "madd" || finding.check == "qalqalah" || finding.check == "gemination" || finding.check == "vowel_ins")))
            }) ?? -1
            if focus < 0 { return nil }
        }
        let units = wordSites.map(\.id)
        var forms: [WordForm] = [WordForm(units: units, focus: focus)]
        if finding.kind == .madd && finding.check == "madd", focus >= 0, Phoneme.isLongVowel(units[focus]) {
            var shortCopy = units
            shortCopy[focus] -= 3
            forms.append(WordForm(units: shortCopy, focus: focus))
        }
        if startsWithJoinedArticle(units: units, text: wordText) {
            for f in forms {
                forms.append(WordForm(units: [2, 31] + f.units, focus: focus < 0 ? -1 : focus + 2))
                forms.append(WordForm(units: [31] + f.units, focus: focus < 0 ? -1 : focus + 1))
            }
        } else if Phoneme.beginsWithArticle(wordText),
                  units.count >= 2, units[0] == 2, Phoneme.isShortVowel(units[1]), focus != 0 {
            forms.append(WordForm(units: Array(units.dropFirst()), focus: focus < 0 ? -1 : focus - 1))
        }

        for f in forms {
            if f.focus < 0, f.units.last == 30, f.units.count >= 2, Phoneme.isShortVowel(f.units[f.units.count - 2]) {
                forms.append(WordForm(units: Array(f.units.dropLast()), focus: f.focus, needsContinuation: true))
                forms.append(WordForm(units: Array(f.units.dropLast()) + [26], focus: f.focus, needsPause: true))
            }
            if f.focus < f.units.count - 1, let lastU = f.units.last, Phoneme.isShortVowel(lastU) {
                forms.append(WordForm(units: Array(f.units.dropLast()), focus: f.focus, needsPause: true))
                if lastU == 31 && (WaqfEnding.hasReplacementAlif(wordText) || wordText.hasSuffix("ا") || wordText.hasSuffix("ى")) {
                    forms.append(WordForm(units: Array(f.units.dropLast()) + [34], focus: f.focus, needsPause: true))
                }
            }
        }

        // Allow repeating in context (starting 1–2 words earlier or from start of verse)
        if let precedingText {
            let isolated = forms
            let startSet = Set([finding.word - 1, finding.word - 2, 1].filter { $0 >= 1 && $0 < finding.word })
            for from in startSet {
                let prefix = sites.filter { $0.word >= from && $0.word < finding.word }.map(\.id)
                if prefix.isEmpty { continue }
                var variants: [[Int]] = [prefix]
                if startsWithJoinedArticle(units: prefix, text: precedingText(from)) {
                    variants.append([2, 31] + prefix)
                    variants.append([31] + prefix)
                } else if prefix.count >= 4 && prefix[0] == 2 && Phoneme.isShortVowel(prefix[1]) {
                    variants.append(Array(prefix.dropFirst()))
                }
                for lead in variants {
                    for f in isolated {
                        forms.append(WordForm(
                            units: lead + f.units,
                            focus: f.focus < 0 ? -1 : lead.count + f.focus,
                            needsPause: f.needsPause,
                            needsContinuation: f.needsContinuation,
                            prefix: lead.count
                        ))
                    }
                }
            }
        }

        if finding.kind == .qalqalah, focus >= 4, units.count >= 8,
           Phoneme.isConsonant(units[0]), Phoneme.isShortVowel(units[1]), Phoneme.isConsonant(units[2]) {
            forms.append(WordForm(units: Array(units.dropFirst(2)), focus: focus - 2, clippedOpening: true))
        }
        // verifyRepeat can already measure an internal madd when the
        // decoder drops the initial glottal onset but retains its vowel.
        // Let that exact stem reach the timing check. This form is never
        // used to approve a missed word, a consonant or a vowel correction.
        if finding.check == "madd", finding.kind == .madd, focus >= 3, focus + 1 < units.count,
           units[0] == 2, Phoneme.isShortVowel(units[1]),
           Phoneme.isConsonant(units[focus - 1]), Phoneme.isConsonant(units[focus + 1]) {
            for form in forms where form.prefix == 0 && form.units.first == 2 && form.focus == focus {
                forms.append(WordForm(units: Array(form.units.dropFirst()), focus: focus - 1,
                    needsPause: form.needsPause, needsContinuation: form.needsContinuation, clippedOpening: true))
            }
        }
        let nextSites = sites.filter { $0.word == finding.word + 1 }.prefix(2).map(\.id)
        let nextArr = nextSites.isEmpty ? Array(followingWord.prefix(2).map(\.id)) : Array(nextSites)
        let nextStarts = startsWithJoinedArticle(units: nextArr, text: nextWordText) ? [nextArr, [2, 31] + nextArr] : [nextArr]
        return WordPracticeSpec(forms: forms, next: nextStarts, isQalqalah: finding.kind == .qalqalah,
                                requiresExactConsonants: finding.kind == .letter || finding.kind == .word,
                                joinedArticleRetry: finding.kind == .word && startsWithJoinedArticle(units: units, text: wordText))
    }

    /// A newly measured internal vowel error on an otherwise clearly identified word.
    /// Verify the audible vowel in a new take. A silent ending at a stop does
    /// not count as a substitution, and a heard ending needs the word's stem.
    static func changedVowel(sites: [PronunciationSite], sounds: [HeardSound], previous: BrainFindingSnapshot,
                             corroborates: ((Int, HeardSound) -> Bool)? = nil,
                             settledVowel: ((HeardSound) -> Bool)? = nil) -> BrainFinding? {
        let spoken = sounds.filter { Phoneme.isVoiced($0.id) }
        // In a prompted word the learner can correct the initial consonant but
        // change its vowel. Both acoustic heads must support that new error
        // before diagnosing it from the onset alone.
        if sites.count >= 3, spoken.count >= 2, let corroborates,
           previous.kind == .letter && previous.unit == sites[0].unit || previous.kind == .haraka && previous.unit == sites[1].unit,
           Phoneme.isConsonant(sites[0].id), spoken[0].id == sites[0].id, (spoken[0].confidence ?? 0) >= 0.9,
           Phoneme.isShortVowel(sites[1].id), Phoneme.isShortVowel(spoken[1].id), spoken[1].id != sites[1].id,
           spoken[1].firstMs - spoken[0].lastMs <= 200, corroborates(sites[1].id, spoken[1]) {
            return BrainFinding(kind: .haraka, check: "vowel_sub", unit: sites[1].unit, word: sites[1].word,
                                experimental: false, expected: sites[1].id, heard: spoken[1].id,
                                fromMs: spoken[1].firstMs, toMs: spoken[1].lastMs)
        }
        if previous.kind == .haraka, let target = sites.last, target.unit == previous.unit,
           Phoneme.isShortVowel(target.id), sites.count >= 4,
           Phoneme.isConsonant(sites[sites.count - 2].id) {
            let at = sites.count - 1
            for start in spoken.indices.prefix(3) {
                // A word excerpt can include the preceding vowel. The
                // consonants of the prompted word still have to line up.
                guard start == 0 || (spoken[..<start].allSatisfy({ Phoneme.isVowel($0.id) }) &&
                    spoken[start].firstMs - spoken[0].firstMs <= 300) else { continue }
                for length in [at, at - 1] {
                    let heardAt = start + length
                    guard spoken.indices.contains(heardAt) else { continue }
                    let clippedConsonant = length != at
                    let last = spoken[heardAt]
                    guard Phoneme.isShortVowel(last.id), target.id != last.id,
                          (last.confidence ?? 0) >= 0.88 else { continue }
                    if clippedConsonant {
                        // Require a distinct vowel after an anchored stem
                        // when the decoder clips the last consonant.
                        guard at >= 5, sites[0..<length].filter({ Phoneme.isConsonant($0.id) }).count >= 3,
                              last.firstMs - spoken[heardAt - 1].lastMs >= 55 else { continue }
                    }
                    let stemMatches = (0..<length).allSatisfy { i in
                        let expected = sites[i].id
                        let heard = spoken[start + i]
                        let matches = expected == heard.id || (Phoneme.isVowel(expected) && Phoneme.isVowel(heard.id)
                            && abs(expected - heard.id) == 3)
                        return matches && (heard.confidence ?? 0) >= (clippedConsonant ? 0.86 : 0.72)
                    }
                    guard stemMatches, last.firstMs - spoken[heardAt - 1].lastMs <= (clippedConsonant ? 280 : 220) else { continue }
                    // A settled decoder result is usable when the complete
                    // word is aligned and no acoustic measurement contradicts it.
                    let clearlyDecoded = !clippedConsonant && (last.confidence ?? 0) >= 0.90 && settledVowel?(last) == true
                    if corroborates?(target.id, last) == true || clearlyDecoded {
                        return BrainFinding(kind: .haraka, check: "vowel_sub", unit: target.unit, word: target.word,
                            experimental: false, expected: target.id, heard: last.id,
                            fromMs: last.firstMs, toMs: last.lastMs)
                    }
                }
            }
        }
        let silentEnding = Array(sites.dropFirst(spoken.count)).map(\.id)
        // A final kasratān or ḍammatān is absent when the word is repeated at a stop.
        let validStop = silentEnding.count == 1 && Phoneme.isShortVowel(silentEnding[0])
            || silentEnding == [32, 30] || silentEnding == [33, 30]
        guard spoken.count >= 3, spoken.count <= sites.count, silentEnding.isEmpty || validStop else { return nil }
        let mismatches = spoken.indices.filter { spoken[$0].id != sites[$0].id }
        guard mismatches.count == 1, let i = mismatches.first, i > 0, i + 1 < spoken.count,
              Phoneme.isShortVowel(sites[i].id), Phoneme.isVowel(spoken[i].id),
              (spoken[i].confidence ?? 0) >= 0.88,
              (spoken[i - 1].confidence ?? 0) >= 0.72, (spoken[i + 1].confidence ?? 0) >= 0.72,
              spoken.allSatisfy({ ($0.confidence ?? 0) >= 0.55 }) else { return nil }
        // Move the cue to a different position only after hearing the previously
        // targeted letter or vowel in the correct position on this attempt.
        if previous.kind != .word && previous.unit != sites[i].unit {
            guard previous.kind == .letter || previous.kind == .haraka,
                  let old = sites.firstIndex(where: { $0.unit == previous.unit }), old < spoken.count,
                  (spoken[old].confidence ?? 0) >= 0.88 else { return nil }
        }
        let site = sites[i], observed = spoken[i]
        let tooLong = observed.id == site.id + 3
        if tooLong && Phoneme.isBriefVowel(expected: site.id, heard: observed, next: spoken[i+1]) { return nil }
        if tooLong && observed.lastMs - observed.firstMs < 140 { return nil }
        return BrainFinding(kind: tooLong ? .madd : .haraka, check: tooLong ? "short_to_long" : "vowel_sub", unit: site.unit,
                            word: site.word, experimental: false, expected: site.id, heard: observed.id, fromMs: observed.firstMs, toMs: observed.lastMs)
    }

    static func matchRepeatedWord(
        practice: WordPracticeSpec,
        sounds: [HeardSound],
        wordBar: Int,
        final: Bool,
        pauseMs: Int = 0,
        confirmsOnset: ((Int, HeardSound) -> Bool)? = nil,
        confirmsBoundary: ((Int, HeardSound) -> Bool)? = nil
    ) -> WordRepeatResult {
        let decoded = sounds.enumerated().compactMap { ($0.element.id != wordBar && $0.element.id != 0) ? (sound: $0.element, index: $0.offset) : nil }
        guard !decoded.isEmpty else { return final ? .unclear : .waiting }

        func sameSound(_ expected: Int, _ heard: Int, _ isFocus: Bool) -> Bool {
            if expected == heard { return true }
            if !isFocus {
                if (Phoneme.isShortVowel(expected) && heard == expected + 3)
                    || (Phoneme.isShortVowel(heard) && expected == heard + 3) {
                    return true
                }
            }
            return false
        }

        let onset = decoded[0]
        let start = decoded.count > 1 ? decoded[1] : nil
        let detachedHamza: Bool = {
            guard onset.sound.id == 2, onset.sound.lastMs - onset.sound.firstMs <= 45,
                  let start, start.sound.id != 2, Phoneme.isConsonant(start.sound.id),
                  start.sound.firstMs - onset.sound.lastMs >= 140 else { return false }
            return practice.forms.contains { $0.prefix == 0 && $0.units.first == start.sound.id }
        }()
        let baseHeard = detachedHamza ? Array(decoded.dropFirst()) : decoded
        let effectivelyFinished = final || pauseMs >= 220
        let maxShift = min(3, max(0, baseHeard.count - 1))

        // A joined article can lose its initial laam in the transcript.
        // Require independent evidence *before* an intact, isolated stem.
        if effectivelyFinished, practice.joinedArticleRetry, let onset = decoded.first, let last = decoded.last,
           let canonical = practice.forms.first, canonical.units.first == 24,
           canonical.units.dropFirst().filter({ Phoneme.isConsonant($0) }).count >= 3,
           decoded.map({ $0.sound.id }) == Array(canonical.units.dropFirst()),
           decoded.allSatisfy({ ($0.sound.confidence ?? 0) >= 0.85 }),
           confirmsOnset?(24, onset.sound) == true {
            return .matched(first: onset.index, consumed: last.index + 1)
        }

        // Pass 1: Crisp form-by-form match (with sliding onset + instant validation on short pause!)
        for shift in 0...maxShift {
            let shifted = shift == 0 ? baseHeard : Array(baseHeard.dropFirst(shift))
            for form in practice.forms {
                if form.clippedOpening {
                    // This is a timing correction inside a well identified
                    // word. Keep any actually decoded onset consonant as evidence.
                    if shift > 1 || (shift == 1 && !Phoneme.isShortVowel(baseHeard[0].sound.id)) { continue }
                }
                var heard = shifted
                let focus = form.focus
                if practice.isQalqalah, focus >= 0, focus + 1 < form.units.count, focus + 2 < heard.count,
                   heard[focus].sound.id == form.units[focus], heard[focus + 2].sound.id == form.units[focus + 1],
                   Phoneme.isQalqalahRelease(heard[focus + 1].sound, before: heard[focus + 2].sound, after: heard[focus].sound) {
                    heard.remove(at: focus + 1)
                }
                guard heard.count >= form.units.count else { continue }
                let tail = Array(heard.dropFirst(form.units.count))
                let following = !tail.isEmpty && practice.next.contains { pref in
                    !pref.isEmpty && tail.count >= pref.count && (0..<pref.count).allSatisfy { tail[$0].sound.id == pref[$0] }
                }
                if form.needsContinuation && !following && !effectivelyFinished { continue }
                let stopped = !tail.isEmpty
                    ? (tail[0].sound.firstMs - heard[form.units.count - 1].sound.lastMs >= 150)
                    : effectivelyFinished
                if tail.isEmpty && !effectivelyFinished { continue }
                if form.needsPause && !stopped { continue }

                var confirmedBoundary = false
                let allMatch = (0..<form.units.count).allSatisfy { n in
                    let s = heard[n].sound
                    let nxt = (n + 1 < heard.count) ? heard[n + 1].sound : nil
                    let isFocus = (form.focus >= 0 && n == form.focus)
                    let minConf = isFocus ? 0.45 : 0.22
                    guard (s.confidence ?? 0) >= minConf else { return false }
                    if sameSound(form.units[n], s.id, isFocus)
                        || (practice.isQalqalah && !isFocus && Phoneme.isBriefVowel(expected: form.units[n], heard: s, next: nxt)) {
                        return true
                    }
                    guard practice.isQalqalah, !form.clippedOpening, !confirmedBoundary, !isFocus, form.prefix == 0, shift == 0,
                          form.units.count >= 5, stopped || following, n == 0 || n == form.units.count - 1,
                          confirmsBoundary?(form.units[n], s) == true else { return false }
                    confirmedBoundary = true
                    return true
                }
                if allMatch {
                    return .matched(first: heard[form.prefix].index, consumed: heard[form.units.count - 1].index + 1)
                }
            }
        }

        // Pass 2: Resilient consonant-skeleton + exact-focus validation!
        if effectivelyFinished || baseHeard.count >= 4 {
            let heardCons = baseHeard.filter { Phoneme.isConsonant($0.sound.id) && ($0.sound.confidence ?? 0) >= 0.32 }

            for form in practice.forms where form.prefix == 0 && !form.clippedOpening {
                let expectedCons = form.units.filter { Phoneme.isConsonant($0) }
                guard !expectedCons.isEmpty else { continue }
                if practice.requiresExactConsonants {
                    // Accept the corrected consonant only in its aligned
                    // position, and leave the next word in the live stream.
                    let word = heardCons.prefix(expectedCons.count)
                    guard word.map({ $0.sound.id }) == expectedCons, let last = word.last,
                          let lastIndex = baseHeard.firstIndex(where: { $0.index == last.index }) else { continue }
                    let remaining = baseHeard.dropFirst(lastIndex + 1)
                    let end = remaining.prefix(while: { Phoneme.isVowel($0.sound.id) }).last ?? last
                    let continuation = baseHeard.drop(while: { $0.index <= end.index })
                    let continues = practice.next.contains { prefix in
                        !prefix.isEmpty && Array(continuation.prefix(prefix.count).map({ $0.sound.id })) == prefix
                    }
                    if continues || (effectivelyFinished && continuation.isEmpty) {
                        return .matched(first: baseHeard[0].index, consumed: end.index + 1)
                    }
                    continue
                }

                var cMatched = 0
                var lastMatchedConsIdx = 0
                for (hIdx, item) in baseHeard.enumerated() {
                    if cMatched < expectedCons.count && item.sound.id == expectedCons[cMatched] && (item.sound.confidence ?? 0) >= 0.30 {
                        cMatched += 1
                        lastMatchedConsIdx = hIdx
                    }
                }
                let neededCons = expectedCons.count <= 3 ? expectedCons.count : expectedCons.count - 1
                guard cMatched >= neededCons else { continue }
                if heardCons.count > expectedCons.count + 5 { continue }

                if form.focus < 0 {
                    let consumed = baseHeard[min(baseHeard.count - 1, lastMatchedConsIdx)].index + 1
                    return .matched(first: baseHeard[0].index, consumed: consumed)
                } else if form.focus < form.units.count {
                    let focusUnit = form.units[form.focus]
                    if let fIdx = baseHeard.firstIndex(where: { $0.sound.id == focusUnit && ($0.sound.confidence ?? 0) >= 0.48 }) {
                        var neighborOk = true
                        if Phoneme.isShortVowel(focusUnit) && form.focus > 0 && Phoneme.isConsonant(form.units[form.focus - 1]) {
                            let prevC = form.units[form.focus - 1]
                            let lo = max(0, fIdx - 2)
                            neighborOk = baseHeard[lo..<fIdx].contains { $0.sound.id == prevC }
                        }
                        if neighborOk && (effectivelyFinished || lastMatchedConsIdx < baseHeard.count - 1) {
                            let endIdx = max(lastMatchedConsIdx, fIdx)
                            let consumed = baseHeard[min(baseHeard.count - 1, endIdx)].index + 1
                            return .matched(first: baseHeard[0].index, consumed: consumed)
                        }
                    }
                }
            }
        }

        if !final { return .waiting }

        let clearSub = practice.forms.contains { form in
            if form.focus < 0 {
                return baseHeard.count >= max(2, form.units.count - 1)
                    && baseHeard.count <= form.units.count + 2
                    && baseHeard.allSatisfy { ($0.sound.confidence ?? 0) >= 0.85 }
            }
            guard form.focus < baseHeard.count, baseHeard.count >= form.units.count else { return false }
            let target = baseHeard[form.focus].sound
            return target.id != form.units[form.focus] && (target.confidence ?? 0) >= 0.88
        }
        return clearSub ? .repeatAgain : .unclear
    }
}

// MARK: - French Diagnostic Labels & Arabic Glyphs (pronunciationFeedback.ts)

enum FrenchFindingDescriber {
    // Short enough for the existing two-line correction card. The prompt
    // describes the target articulation, never a guessed mouth position.
    static func articulation(_ letter: String) -> String? {
        switch letter {
        case "ق": return "Appuie le fond de la langue contre le voile du palais."
        case "ك": return "Place le dos de la langue un peu en avant du ق."
        case "ف": return "Effleure la lèvre du bas avec les incisives du haut."
        case "ب": return "Ferme les deux lèvres, puis ouvre-les brièvement."
        case "م": return "Ferme les lèvres et laisse le son passer par le nez."
        case "ط": return "Pose la pointe à la base des incisives du haut. Élève le dos de la langue."
        case "ت", "د": return "Pose la pointe de la langue à la base des incisives du haut."
        case "ث", "ذ": return "Approche la pointe de la langue du bord des incisives du haut."
        case "ظ": return "Pointe de langue au bord des incisives du haut, dos relevé."
        case "س", "ز": return "Rapproche la pointe des incisives du bas. Laisse filer l’air."
        case "ص": return "Pointe près des incisives du bas, arrière de la langue relevé."
        case "ض": return "Appuie le côté de la langue contre les molaires du haut."
        case "ج": return "Presse le milieu de la langue contre le palais, puis relâche."
        case "ش": return "Rapproche le milieu de la langue du palais et laisse passer l’air."
        case "ي": return "Rapproche le milieu de la langue du palais."
        case "ن": return "Pose la pointe sur la gencive du haut et laisse résonner le nez."
        case "ر": return "Donne une brève touche de langue à la gencive du haut."
        case "ل": return "Pose les bords de la pointe contre la gencive du haut."
        case "و": return "Arrondis les lèvres en laissant une petite ouverture."
        case "ح": return "Laisse passer un souffle au milieu de la gorge."
        case "ع": return "Fais résonner la voix au milieu de la gorge, sans forcer."
        case "خ": return "Fais passer l’air en haut de la gorge, près de la bouche."
        case "غ": return "Fais vibrer la voix en haut de la gorge, près de la bouche."
        case "ه": return "Laisse sortir un souffle doux du fond de la gorge."
        case "ء", "أ", "إ": return "Marque une brève fermeture au fond de la gorge."
        default: return nil
        }
    }

    static func release(_ letter: String?) -> String {
        switch letter {
        case "ب": return "بْ · Ferme les lèvres puis relâche-les d’un coup, sans ajouter de voyelle."
        case "ق": return "قْ · Relâche le fond de la langue du palais, sans ajouter de voyelle."
        case "ج": return "جْ · Détache le milieu de la langue du palais, sans ajouter de voyelle."
        case "د", "ط": return "\(letter ?? "")ْ · Détache la pointe de la langue d’un coup, sans ajouter de voyelle."
        default: return "Fais entendre un bref rebond sans ajouter de voyelle."
        }
    }

    private static let vowelLabels: [String: (label: String, mark: String?)] = [
        "a": ("fatḥa (a)", "َ"),
        "i": ("kasra (i)", "ِ"),
        "u": ("ḍamma (u)", "ُ"),
        "aa": ("ā long", nil),
        "ii": ("ī long", nil),
        "uu": ("ū long", nil)
    ]

    static func describe(_ finding: BrainFinding, units: [Int], tokenName: (Int) -> String?) -> BrainFinding {
        var out = finding
        if finding.kind == .word {
            out.targetLabel = finding.incomplete ? "Mot incomplet" : "Mot oublié"
            out.observedLabel = "Mot sauté ou inaudible"
            return out
        }
        let vowelChange = finding.kind == .haraka || finding.kind == .madd
        let letterIdx = (vowelChange && finding.check != "vowel_ins") ? (finding.unit - 1) : finding.unit
        let stripped = units.filter { $0 != 1 }
        let letterRaw = (letterIdx >= 0 && letterIdx < stripped.count) ? tokenName(stripped[letterIdx]) : nil
        let isArabicLetter = letterRaw.map { str in
            str.unicodeScalars.count == 1 && str.unicodeScalars.first!.value >= 0x0621 && str.unicodeScalars.first!.value <= 0x064A
        } ?? false
        let letter = isArabicLetter ? letterRaw : nil
        out.letter = letter

        switch finding.kind {
        case .letter:
            out.targetLabel = "Lettre attendue"
            out.observedLabel = "Lettre entendue"
            out.targetGlyph = letter
            out.observedGlyph = finding.heard.flatMap(tokenName)
        case .qalqalah:
            out.targetLabel = "Rebond (qalqala) sur \(letter ?? "la lettre")"
            out.observedLabel = "Rebond peu audible"
            out.targetGlyph = letter
        case .shadda:
            out.targetLabel = "Consonne redoublée (shadda)"
            out.observedLabel = "Redoublement peu audible"
            out.targetGlyph = letter.map { $0 + "ّ" }
        case .madd:
            let expName = finding.expected.flatMap(tokenName) ?? ""
            if let counts = finding.counts, !counts.isEmpty {
                let signMap = ["aa": "َا", "ii": "ِي", "uu": "ُو"]
                let cntStr = counts.map(String.init).joined(separator: " ou ")
                out.targetLabel = "\(cntStr) temps"
                out.observedLabel = finding.heard.map { "\($0) temps estimés" } ?? "Durée non mesurée"
                if let letter, let sign = signMap[expName] { out.targetGlyph = letter + sign }
            } else {
                let expV = vowelLabels[expName]
                let hrdV = finding.heard.flatMap(tokenName).flatMap { vowelLabels[$0] }
                out.targetLabel = expV?.label ?? "Voyelle longue (madd)"
                out.observedLabel = hrdV?.label ?? "Durée inexacte"
                if let letter, let m = expV?.mark { out.targetGlyph = letter + m }
                if let letter, let m = hrdV?.mark { out.observedGlyph = letter + m }
            }
        case .haraka:
            let expV = finding.expected.flatMap(tokenName).flatMap { vowelLabels[$0] }
            let hrdV = finding.heard.flatMap(tokenName).flatMap { vowelLabels[$0] }
            out.targetLabel = expV?.label ?? (finding.check == "vowel_ins" ? "Sans voyelle ajoutée" : "Voyelle du récitateur")
            out.observedLabel = hrdV?.label ?? (finding.check == "vowel_del" ? "Voyelle peu audible" : "Son à réécouter")
            if let letter, let m = expV?.mark { out.targetGlyph = letter + m }
            if let letter, let m = hrdV?.mark { out.observedGlyph = letter + m }
        case .word:
            break
        }
        return out
    }
}
