// MushafPersonalStore & OfflineAudioPackManager:
// 1) Physical Ribbon Bookmark (Signet ruban) + saved bookmarks
// 2) Personal Hifz Memorization Notes attached to any word or verse
// 3) Daily Hifz Goal tracking (minutes / words today)
// 4) 100% Offline Audio & French Translation Pack Downloader (by Surah or Juz)
import Foundation
import SwiftUI

struct MushafBookmark: Identifiable, Codable, Equatable {
    let id: String
    let page: Int
    let surah: Int
    let ayah: Int
    let label: String
    let savedAt: TimeInterval
}

struct MushafWordNote: Identifiable, Codable, Equatable {
    var id: String { key }
    let key: String          // "surah:ayah:word" (or "surah:ayah:0" for verse note)
    let surah: Int
    let ayah: Int
    let word: Int
    let wordText: String
    let page: Int
    var note: String
    var updatedAt: TimeInterval
}

@MainActor
final class MushafPersonalStore: ObservableObject {
    static let shared = MushafPersonalStore()

    @Published var ribbonBookmark: MushafBookmark? = nil
    @Published var notes: [String: MushafWordNote] = [:]
    @Published var dailyGoalMinutes: Int = 10 {
        didSet { UserDefaults.standard.set(dailyGoalMinutes, forKey: "quranCoach.dailyGoalMin") }
    }

    private let fileURL: URL

    private struct DiskPayload: Codable {
        var ribbonBookmark: MushafBookmark?
        var notes: [String: MushafWordNote]
    }

    private init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = support.appendingPathComponent("QuranCoachPersonal", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.fileURL = dir.appendingPathComponent("personal_v1.json")

        let savedGoal = UserDefaults.standard.integer(forKey: "quranCoach.dailyGoalMin")
        if savedGoal >= 3 { self.dailyGoalMinutes = savedGoal }
        loadFromDisk()
    }

    // MARK: - Ribbon Bookmark (Signet ruban)

    func isRibbonOn(page: Int) -> Bool {
        ribbonBookmark?.page == page
    }

    func toggleRibbon(page: Int, surah: Int, ayah: Int, surahName: String) {
        if ribbonBookmark?.page == page {
            ribbonBookmark = nil
        } else {
            ribbonBookmark = MushafBookmark(
                id: "ribbon",
                page: page,
                surah: surah,
                ayah: ayah,
                label: "\(surahName) · v.\(ayah)",
                savedAt: Date().timeIntervalSince1970
            )
        }
        saveToDisk()
    }

    // MARK: - Personal Hifz Notes

    func noteKey(surah: Int, ayah: Int, word: Int) -> String {
        "\(surah):\(ayah):\(word)"
    }

    func noteFor(surah: Int, ayah: Int, word: Int) -> MushafWordNote? {
        notes[noteKey(surah: surah, ayah: ayah, word: word)]
    }

    func notesForAyah(surah: Int, ayah: Int) -> [MushafWordNote] {
        notes.values
            .filter { $0.surah == surah && $0.ayah == ayah }
            .sorted { $0.word < $1.word }
    }

    func notesForPage(_ page: Int) -> [MushafWordNote] {
        notes.values
            .filter { $0.page == page }
            .sorted { ($0.surah, $0.ayah, $0.word) < ($1.surah, $1.ayah, $1.word) }
    }

    func setNote(surah: Int, ayah: Int, word: Int, wordText: String, page: Int, text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = noteKey(surah: surah, ayah: ayah, word: word)
        if trimmed.isEmpty {
            notes.removeValue(forKey: key)
        } else {
            notes[key] = MushafWordNote(
                key: key,
                surah: surah,
                ayah: ayah,
                word: word,
                wordText: wordText,
                page: page,
                note: trimmed,
                updatedAt: Date().timeIntervalSince1970
            )
        }
        saveToDisk()
    }

    func deleteNote(key: String) {
        notes.removeValue(forKey: key)
        saveToDisk()
    }

    // MARK: - Persistence

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: fileURL),
              let payload = try? JSONDecoder().decode(DiskPayload.self, from: data) else { return }
        self.ribbonBookmark = payload.ribbonBookmark
        self.notes = payload.notes
    }

    private func saveToDisk() {
        let payload = DiskPayload(ribbonBookmark: ribbonBookmark, notes: notes)
        if let data = try? JSONEncoder().encode(payload) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }
}

// MARK: - 100% Offline Audio & Translation Pack Manager (Surah / Juz)

@MainActor
final class OfflineAudioPackManager: ObservableObject {
    static let shared = OfflineAudioPackManager()

    @Published var downloadedSurahsByReciter: [String: Set<Int>] = [:]
    @Published var activeDownloadLabel: String? = nil
    @Published var downloadProgress: Double = 0.0
    @Published var isDownloading: Bool = false
    @Published var lastError: String? = nil

    private let rootDir: URL
    private let translationsDir: URL
    private var downloadTask: Task<Void, Never>?

    /// Exact verse counts for all 114 surahs (Hafs Madinah)
    static let surahVerseCounts: [Int] = [
        7, 286, 200, 176, 120, 165, 206, 75, 129, 109,
        123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
        112, 78, 118, 64, 77, 227, 93, 88, 69, 60,
        34, 30, 73, 54, 45, 83, 182, 88, 75, 85,
        54, 53, 89, 59, 37, 35, 38, 29, 18, 45,
        60, 49, 62, 55, 78, 96, 29, 22, 24, 13,
        14, 11, 11, 18, 12, 12, 30, 52, 52, 44,
        28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
        29, 19, 36, 25, 22, 17, 19, 26, 30, 20,
        15, 21, 11, 8, 8, 19, 5, 8, 8, 11,
        11, 8, 3, 9, 5, 4, 7, 3, 6, 3,
        5, 4, 5, 6
    ]

    static func verseCount(forSurah surah: Int) -> Int {
        guard surah >= 1 && surah <= surahVerseCounts.count else { return 7 }
        return surahVerseCounts[surah - 1]
    }

    private init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        self.rootDir = support.appendingPathComponent("OfflineQuranAudio", isDirectory: true)
        self.translationsDir = support.appendingPathComponent("OfflineQuranTranslations", isDirectory: true)
        try? FileManager.default.createDirectory(at: rootDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: translationsDir, withIntermediateDirectories: true)
        scanDownloadedPacks()
    }

    // MARK: - Local Disk Lookup (0ms offline playback!)

    func localAudioURL(reciter: ReciterChoice, surah: Int, ayah: Int) -> URL {
        let dir = rootDir
            .appendingPathComponent(reciter.rawValue, isDirectory: true)
            .appendingPathComponent(String(format: "%03d", surah), isDirectory: true)
        return dir.appendingPathComponent(String(format: "%03d%03d.mp3", surah, ayah))
    }

    func cachedAudioData(reciter: ReciterChoice, surah: Int, ayah: Int) -> Data? {
        let url = localAudioURL(reciter: reciter, surah: surah, ayah: ayah)
        return try? Data(contentsOf: url)
    }

    func localTranslationURL(surah: Int) -> URL {
        translationsDir.appendingPathComponent(String(format: "fr_%03d.json", surah))
    }

    func cachedFrenchTranslation(surah: Int, ayah: Int) -> String? {
        let url = localTranslationURL(surah: surah)
        guard let data = try? Data(contentsOf: url),
              let map = try? JSONDecoder().decode([String: String].self, from: data) else {
            return nil
        }
        return map["\(ayah)"]
    }

    func saveSingleFrenchTranslation(surah: Int, ayah: Int, text: String) {
        let url = localTranslationURL(surah: surah)
        var map = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } ?? [:]
        map["\(ayah)"] = text
        if let out = try? JSONEncoder().encode(map) {
            try? out.write(to: url, options: .atomic)
        }
    }

    func isSurahDownloaded(_ surah: Int, reciter: ReciterChoice) -> Bool {
        downloadedSurahsByReciter[reciter.rawValue]?.contains(surah) == true
    }

    func totalDownloadedBytes(for reciter: ReciterChoice? = nil) -> Int64 {
        let base = reciter.map { rootDir.appendingPathComponent($0.rawValue, isDirectory: true) } ?? rootDir
        guard let enumerator = FileManager.default.enumerator(at: base, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
        var total: Int64 = 0
        for case let fileURL as URL in enumerator {
            if let size = try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize {
                total += Int64(size)
            }
        }
        return total
    }

    func formattedSize(_ bytes: Int64) -> String {
        if bytes < 1024 * 1024 {
            return "\(max(0, bytes / 1024)) Ko"
        }
        return String(format: "%.1f Mo", Double(bytes) / (1024.0 * 1024.0))
    }

    func scanDownloadedPacks() {
        var result: [String: Set<Int>] = [:]
        for q in ReciterChoice.allCases {
            var set = Set<Int>()
            let qDir = rootDir.appendingPathComponent(q.rawValue, isDirectory: true)
            if let items = try? FileManager.default.contentsOfDirectory(atPath: qDir.path) {
                for folder in items {
                    if let s = Int(folder), s >= 1 && s <= 114 {
                        let sDir = qDir.appendingPathComponent(folder, isDirectory: true)
                        let files = (try? FileManager.default.contentsOfDirectory(atPath: sDir.path)) ?? []
                        let mp3s = files.filter { $0.hasSuffix(".mp3") }
                        if mp3s.count >= Self.verseCount(forSurah: s) {
                            set.insert(s)
                        }
                    }
                }
            }
            result[q.rawValue] = set
        }
        downloadedSurahsByReciter = result
    }

    // MARK: - Download Surah or Batch of Surahs (Audio + French Translations)

    func cancelDownload() {
        downloadTask?.cancel()
        downloadTask = nil
        isDownloading = false
        activeDownloadLabel = nil
    }

    func downloadSurahs(_ surahs: [Int], reciter: ReciterChoice, label: String) {
        cancelDownload()
        let uniqueSurahs = Array(Set(surahs.filter { $0 >= 1 && $0 <= 114 })).sorted()
        guard !uniqueSurahs.isEmpty else { return }

        isDownloading = true
        activeDownloadLabel = label
        downloadProgress = 0.0
        lastError = nil

        downloadTask = Task { [weak self] in
            guard let self else { return }
            let totalVerses = uniqueSurahs.reduce(0) { $0 + Self.verseCount(forSurah: $1) }
            var completed = 0
            var failures = 0

            for s in uniqueSurahs {
                if Task.isCancelled { break }
                let sDir = self.rootDir
                    .appendingPathComponent(reciter.rawValue, isDirectory: true)
                    .appendingPathComponent(String(format: "%03d", s), isDirectory: true)
                try? FileManager.default.createDirectory(at: sDir, withIntermediateDirectories: true)

                // 1. Download French translations for this entire surah in 1 fast API call!
                await self.downloadSurahFrenchTranslation(surah: s)

                // 2. Download verse MP3s (skipping any already cached on disk!)
                let count = Self.verseCount(forSurah: s)
                for a in 1...count {
                    if Task.isCancelled { break }
                    let dest = self.localAudioURL(reciter: reciter, surah: s, ayah: a)
                    if !FileManager.default.fileExists(atPath: dest.path) {
                        if let remote = reciter.ayahAudioURL(surah: s, ayah: a) {
                            let req = URLRequest(url: remote, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10.0)
                            if let (data, resp) = try? await URLSession.shared.data(for: req),
                               (resp as? HTTPURLResponse)?.statusCode == 200, !data.isEmpty {
                                try? data.write(to: dest, options: .atomic)
                            } else {
                                failures += 1
                            }
                        }
                    }
                    completed += 1
                    self.downloadProgress = Double(completed) / Double(max(1, totalVerses))
                }
            }

            self.scanDownloadedPacks()
            self.isDownloading = false
            self.activeDownloadLabel = nil
            if failures > 0 && !Task.isCancelled {
                self.lastError = "\(failures) verset(s) n'ont pas pu être téléchargés (vérifie la connexion)."
            }
        }
    }

    func deleteSurah(_ surah: Int, reciter: ReciterChoice) {
        let sDir = rootDir
            .appendingPathComponent(reciter.rawValue, isDirectory: true)
            .appendingPathComponent(String(format: "%03d", surah), isDirectory: true)
        try? FileManager.default.removeItem(at: sDir)
        scanDownloadedPacks()
    }

    func deleteAll(for reciter: ReciterChoice) {
        let qDir = rootDir.appendingPathComponent(reciter.rawValue, isDirectory: true)
        try? FileManager.default.removeItem(at: qDir)
        scanDownloadedPacks()
    }

    private func downloadSurahFrenchTranslation(surah: Int) async {
        let dest = localTranslationURL(surah: surah)
        if FileManager.default.fileExists(atPath: dest.path) { return }
        guard let url = URL(string: "https://api.alquran.cloud/v1/surah/\(surah)/fr.hamidullah") else { return }
        let req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 8.0)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let payload = json["data"] as? [String: Any],
              let ayahs = payload["ayahs"] as? [[String: Any]] else { return }
        var map: [String: String] = [:]
        for item in ayahs {
            if let num = item["numberInSurah"] as? Int, let text = item["text"] as? String {
                map["\(num)"] = text
            }
        }
        if !map.isEmpty, let out = try? JSONEncoder().encode(map) {
            try? out.write(to: dest, options: .atomic)
        }
    }
}
