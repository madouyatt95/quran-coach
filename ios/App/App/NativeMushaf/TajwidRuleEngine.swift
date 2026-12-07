// Official quran-ws/quran-tajweed v0.4.3 engine over QvpKit:
// Colors exact letters when a .qvl letter layer is present, or primary word rulings across all 604 pages,
// and exposes all 13 French Tajwid rule families + per-word inspection.
import Foundation
import QvpKit
import SwiftUI

struct TajwidFamily: Identifiable, Hashable {
    let id: Int
    let key: String
    let frenchName: String
    let arabicName: String
    let shortHelp: String
    let rgba: UInt32
    let prefixes: [String]
    let priority: Int // Higher priority wins when coloring whole word without .qvl

    var color: Color {
        let c = QvpColor.components(rgba)
        return Color(red: c.r, green: c.g, blue: c.b, opacity: c.a)
    }
}

struct WordTajwidMark: Identifiable, Hashable {
    let id = UUID()
    let wordIndex: Int
    let fromChar: Int
    let toChar: Int
    let ruleId: String
    let familyId: Int
    let arabicRuleLabel: String?
}

@MainActor
final class TajwidRuleEngine: ObservableObject {
    static let families: [TajwidFamily] = [
        TajwidFamily(id: 0, key: "ghn", frenchName: "Ghunnah (nasalisation)", arabicName: "غنّة", shortHelp: "Maintenir la nasalisation 2 temps sur النّ أو المّ.", rgba: 0xE66A00FF, prefixes: ["noon-mushaddadah", "meem-mushaddadah"], priority: 9),
        TajwidFamily(id: 1, key: "qlq", frenchName: "Qalqala (rebond)", arabicName: "قلقلة", shortHelp: "Faire rebondir la lettre (ق ط ب ج د) lorsqu'elle porte un sukûn.", rgba: 0xD6001CFF, prefixes: ["qalqalah-"], priority: 10),
        TajwidFamily(id: 2, key: "idgh_ghn", frenchName: "Idgham avec ghunnah", arabicName: "إدغام بغنّة", shortHelp: "Fusionner le Nûn sakin/tanwîn avec nasalisation (ي ن م و).", rgba: 0x168A00FF, prefixes: ["idgham-bi-ghunnah"], priority: 8),
        TajwidFamily(id: 3, key: "idgh_w_ghn", frenchName: "Idgham sans ghunnah", arabicName: "إدغام بغير غنّة", shortHelp: "Fusionner complètement dans ل ou ر sans nasalisation.", rgba: 0x0B5E00FF, prefixes: ["idgham-bila-ghunnah"], priority: 7),
        TajwidFamily(id: 4, key: "iqlb", frenchName: "Iqlab (substitution)", arabicName: "إقلاب", shortHelp: "Transformer le Nûn sakin/tanwîn en Mîm nasalisé avant ب.", rgba: 0x008FD6FF, prefixes: ["iqlab-"], priority: 9),
        TajwidFamily(id: 5, key: "ikhf", frenchName: "Ikhfa (dissimulation)", arabicName: "إخفاء", shortHelp: "Prononcer le Nûn entre clair et fusionné avec nasalisation.", rgba: 0x8F00A8FF, prefixes: ["ikhfa-haqiqi", "ikhfa-ghunnah"], priority: 8),
        TajwidFamily(id: 6, key: "ikhf_shfw", frenchName: "Ikhfa shafawi", arabicName: "إخفاء شفوي", shortHelp: "Dissimuler le Mîm sakin avant la lettre ب avec ghunnah.", rgba: 0xC4009EFF, prefixes: ["ikhfa-shafawi", "mutajanisain-ikhfa-shafawi"], priority: 8),
        TajwidFamily(id: 7, key: "idghm_shfw", frenchName: "Idgham shafawi", arabicName: "إدغام شفوي", shortHelp: "Fusionner le Mîm sakin dans un second Mîm avec ghunnah.", rgba: 0x4A9E00FF, prefixes: ["idgham-shafawi"], priority: 7),
        TajwidFamily(id: 8, key: "madd_lazim", frenchName: "Madd Lazim (6 temps)", arabicName: "مدّ لازم", shortHelp: "Prolongation obligatoire longue de 6 temps.", rgba: 0x0013B8FF, prefixes: ["madd-lazim"], priority: 10),
        TajwidFamily(id: 9, key: "madd_muttasil", frenchName: "Madd Muttasil (4–5 temps)", arabicName: "مدّ واجب متّصل", shortHelp: "Prolongation obligatoire de 4 ou 5 temps (hamza dans le même mot).", rgba: 0x1E40C4FF, prefixes: ["madd-muttasil"], priority: 9),
        TajwidFamily(id: 10, key: "madd_jaiz", frenchName: "Madd Jaiz (2–4–5 temps)", arabicName: "مدّ جائز", shortHelp: "Prolongation permise (Munfasil, Arid lis-sukûn, Silah Kubra).", rgba: 0x3558FFFF, prefixes: ["madd-munfasil", "madd-arid", "madd-silah-kubra"], priority: 6),
        TajwidFamily(id: 11, key: "madd_normal", frenchName: "Madd naturel (2 temps)", arabicName: "مدّ طبيعي", shortHelp: "Prolongation naturelle régulière de 2 temps.", rgba: 0x5282F5FF, prefixes: ["madd-tabee"], priority: 2),
        TajwidFamily(id: 12, key: "idgh_mus", frenchName: "Idgham mutamathilayn", arabicName: "إدغام متماثلين", shortHelp: "Fusion de deux lettres identiques ou proches.", rgba: 0x767676FF, prefixes: ["mutamathilain-idgham", "mutajanisain-idgham"], priority: 5),
    ]

    @Published var enabled: Bool = true
    @Published var disabledFamilies: Set<Int> = [11] // Natural madd off by default for cleaner visual clarity (toggleable!)
    @Published private(set) var loaded: Bool = false

    private struct AnnotationsPayload: Decodable {
        let ruleIds: [String]
        let spans: [String: [[Int]]]
    }
    private struct RulesPayload: Decodable {
        struct RuleItem: Decodable {
            let id: String
            let label: [String: String]?
        }
        let rules: [RuleItem]?
    }

    private var ruleIds: [String] = []
    private var ruleFamilyMap: [Int] = []
    private var spansByAyah: [String: [[Int]]] = [:]
    private var ruleLabelAr: [String: String] = [:]

    private var currentMarks: [WordTajwidMark] = []
    private var activeStyleHandles: [Int] = []

    init() {
        loadBundleData()
    }

    private func loadBundleData() {
        guard let annURL = Bundle.main.url(forResource: "tajwid_annotations", withExtension: "json", subdirectory: "TajwidData"),
              let annData = try? Data(contentsOf: annURL),
              let ann = try? JSONDecoder().decode(AnnotationsPayload.self, from: annData) else {
            return
        }
        self.ruleIds = ann.ruleIds
        self.spansByAyah = ann.spans
        self.ruleFamilyMap = ann.ruleIds.map { rid in
            Self.families.firstIndex { fam in fam.prefixes.contains { rid.hasPrefix($0) } } ?? -1
        }
        if let rURL = Bundle.main.url(forResource: "tajwid_rules", withExtension: "json", subdirectory: "TajwidData"),
           let rData = try? Data(contentsOf: rURL),
           let rules = try? JSONDecoder().decode(RulesPayload.self, from: rData),
           let list = rules.rules {
            for r in list {
                if let ar = r.label?["ar"] { ruleLabelAr[r.id] = ar }
            }
        }
        self.loaded = true
    }

    func computeMarks(for page: QvpPage) {
        currentMarks = []
        guard loaded else { return }

        // Group page words by ayah key "surah:ayah", skipping Arabic-Indic ayah numbers (matches engine.quran.ws)
        var byAyah: [String: [(word: QvpWord, qpc: String)]] = [:]
        var ayahOrder: [String] = []
        for w in page.words {
            let qpc = page.wordForm(w.index, .qpc)
            if Self.isAyahNumber(qpc) { continue }
            let k = "\(w.surah):\(w.ayah)"
            if byAyah[k] == nil { ayahOrder.append(k) }
            byAyah[k, default: []].append((w, qpc))
        }

        var marks: [WordTajwidMark] = []
        for key in ayahOrder {
            guard let ws = byAyah[key], let ayahSpans = spansByAyah[key], !ws.isEmpty else { continue }
            let s = ws[0].word.surah, a = ws[0].word.ayah
            guard page.ayahWordCount(s, a).isComplete else { continue }

            // Compute Unicode scalar start offset of each word using QPC form (1-to-1 with quran-tajweed v0.4.3)
            var at = 0
            var starts: [Int] = []
            var lengths: [Int] = []
            for item in ws {
                let len = item.qpc.isEmpty ? item.word.text.unicodeScalars.count : item.qpc.unicodeScalars.count
                starts.append(at)
                lengths.append(len)
                at += len + 1
            }

            for sp in ayahSpans {
                guard sp.count >= 3 else { continue }
                let start = sp[0], end = sp[1], rIdx = sp[2]
                let fs = sp.count >= 5 ? sp[3] : start
                let fe = sp.count >= 5 ? sp[4] : end
                guard rIdx >= 0 && rIdx < ruleIds.count else { continue }
                let fam = ruleFamilyMap[rIdx]
                guard fam >= 0 else { continue }
                let rid = ruleIds[rIdx]
                for i in 0..<ws.count {
                    let from = max(fs, starts[i]) - starts[i]
                    let to = min(fe, starts[i] + lengths[i]) - 1 - starts[i]
                    if from <= to {
                        marks.append(WordTajwidMark(
                            wordIndex: ws[i].word.index,
                            fromChar: from,
                            toChar: to,
                            ruleId: rid,
                            familyId: fam,
                            arabicRuleLabel: ruleLabelAr[rid]
                        ))
                    }
                }
            }
        }

        // Non-natural madd overrides natural madd on the same span (matches engine.quran.ws)
        let strongMadds = marks.filter { $0.ruleId.hasPrefix("madd-") && !$0.ruleId.hasPrefix("madd-tabee") }
        currentMarks = marks.filter { m in
            guard m.ruleId.hasPrefix("madd-tabee") else { return true }
            return !strongMadds.contains { o in o.wordIndex == m.wordIndex && o.fromChar <= m.toChar && o.toChar >= m.fromChar }
        }
    }

    func paint(on page: QvpPage, hasLetters: Bool, view: QvpPageView) {
        for h in activeStyleHandles { page.removeStyle(h) }
        activeStyleHandles.removeAll()
        guard enabled, !currentMarks.isEmpty else {
            view.setNeedsDisplay()
            return
        }

        if hasLetters {
            // Exact letter-by-letter coloring via QvpKit wordChars!
            for m in currentMarks where !disabledFamilies.contains(m.familyId) {
                let rgba = Self.families[m.familyId].rgba
                let h = page.style(Selector.wordChars(m.wordIndex, m.fromChar, m.toChar), rgba, transitionMs: 180, layer: QvpLayer.THEME)
                if h != 0 { activeStyleHandles.append(h) }
            }
        } else {
            // Word-level primary Tajwid coloring across all 604 pages without .qvl
            var bestByWord: [Int: TajwidFamily] = [:]
            for m in currentMarks where !disabledFamilies.contains(m.familyId) {
                let fam = Self.families[m.familyId]
                if let prev = bestByWord[m.wordIndex] {
                    if fam.priority > prev.priority { bestByWord[m.wordIndex] = fam }
                } else {
                    bestByWord[m.wordIndex] = fam
                }
            }
            for (wIdx, fam) in bestByWord {
                let h = page.style(Selector.word(wIdx), fam.rgba, transitionMs: 180, layer: QvpLayer.THEME)
                if h != 0 { activeStyleHandles.append(h) }
            }
        }
        view.setNeedsDisplay()
    }

    func familiesForWord(_ wordIndex: Int) -> [TajwidFamily] {
        var seen = Set<Int>()
        var out: [TajwidFamily] = []
        for m in currentMarks where m.wordIndex == wordIndex {
            if !seen.contains(m.familyId) {
                seen.insert(m.familyId)
                out.append(Self.families[m.familyId])
            }
        }
        return out.sorted { $0.priority > $1.priority }
    }

    private static func isAyahNumber(_ s: String) -> Bool {
        let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        return trimmed.unicodeScalars.allSatisfy { u in
            (u.value >= 0x0660 && u.value <= 0x0669) || (u.value >= 0x06F0 && u.value <= 0x06F9) || u.value == 0x06DD
        }
    }

    func toggleFamily(_ id: Int) {
        if disabledFamilies.contains(id) { disabledFamilies.remove(id) } else { disabledFamilies.insert(id) }
    }

    func showAll() { enabled = true; disabledFamilies.removeAll() }
    func hideAll() { disabledFamilies = Set(Self.families.map(\.id)) }
}
