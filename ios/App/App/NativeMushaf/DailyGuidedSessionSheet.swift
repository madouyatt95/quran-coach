// DailyGuidedSessionSheet (Sabaq / Sabqi / Muraja'ah 1-tap plan + daily goal ring)
// + OfflinePacksSheet (100% offline Surah / Juz audio & French translation downloads)
// + PageNotesSheet (Personal Hifz notes viewer for the current page & all pages)
import QvpKit
import SwiftUI

// MARK: - 1-Tap Daily Guided Hifz Session Sheet (Sabaq / Sabqi / Muraja'ah)

struct DailyGuidedSessionSheet: View {
    @ObservedObject var history: CoachHistoryStore
    @ObservedObject var personal: MushafPersonalStore
    let currentSurah: Int
    let currentAyah: Int
    let currentPage: Int
    let surahNameProvider: (Int) -> String
    let ambiance: MushafAmbiance
    let onLaunchVerse: (Int, Int, Bool) -> Void   // (surah, ayah, masked)

    @Environment(\.dismiss) private var dismiss

    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var warmAmber: Color { ambiance.amber }
    private var coralRed: Color { ambiance.coral }

    private var todayDurationSec: Int {
        let startOfDay = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970
        return history.sessions
            .filter { $0.startedAt >= startOfDay }
            .reduce(0) { $0 + $1.durationSec }
    }

    private var todayMinutes: Double { Double(todayDurationSec) / 60.0 }
    private var goalProgress: Double {
        min(1.0, todayMinutes / Double(max(1, personal.dailyGoalMinutes)))
    }

    private var dueCards: [FSRSVerseCard] {
        let now = Date().timeIntervalSince1970
        return history.fsrsCards.values
            .filter { $0.isDue(now: now) }
            .sorted { $0.retrievability(now: now) < $1.retrievability(now: now) }
    }

    private var murajaahDue: [FSRSVerseCard] {
        dueCards.filter { $0.block() == .murajaah }
    }
    private var sabqiDue: [FSRSVerseCard] {
        dueCards.filter { $0.block() == .sabqi }
    }
    private var sabaqDue: [FSRSVerseCard] {
        dueCards.filter { $0.block() == .sabaq }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    dailyGoalCard

                    // 1-Tap Main Action: Jump right into the most urgent FSRS due verse (or current page Sabaq!)
                    if let firstDue = dueCards.first {
                        Button {
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                                onLaunchVerse(firstDue.surah, firstDue.ayah, true)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "play.fill")
                                    .font(.system(size: 15, weight: .bold))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Lancer ma séance du jour")
                                        .font(.system(size: 15.5, weight: .bold))
                                    Text("Commence par \(surahNameProvider(firstDue.surah)) v.\(firstDue.ayah) · \(dueCards.count) à réviser")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .opacity(0.90)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 13, weight: .bold))
                            }
                            .foregroundStyle(.white)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .background(softGreen, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        }
                    } else {
                        Button {
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                                onLaunchVerse(currentSurah, currentAyah, false)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "sparkles")
                                    .font(.system(size: 15, weight: .bold))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Toutes tes révisions sont à jour !")
                                        .font(.system(size: 15, weight: .bold))
                                    Text("Lancer un nouveau Sabaq sur \(surahNameProvider(currentSurah)) v.\(currentAyah)")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .opacity(0.90)
                                }
                                Spacer()
                            }
                            .foregroundStyle(.white)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .background(softGreen, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        }
                    }

                    // 3 Pillars Breakdown
                    planBlockSection(
                        title: "Muraja'ah · Consolidation ancienne",
                        badgeColor: coralRed,
                        cards: murajaahDue,
                        emptyText: "Aucun verset ancien en retard aujourd'hui."
                    )

                    planBlockSection(
                        title: "Sabqi · Récent (7 derniers jours)",
                        badgeColor: warmAmber,
                        cards: sabqiDue,
                        emptyText: "Tes récents acquis sont bien ancrés."
                    )

                    planBlockSection(
                        title: "Sabaq · Nouveaux versets en cours",
                        badgeColor: softGreen,
                        cards: sabaqDue,
                        emptyText: "Prêt pour apprendre de nouveaux versets sur la page \(currentPage)."
                    )
                }
                .padding(16)
            }
            .background(ambiance.bgColor.ignoresSafeArea())
            .navigationTitle("Ma séance du jour")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private var dailyGoalCard: some View {
        HStack(spacing: 16) {
            ZStack {
                Circle()
                    .stroke(softGreen.opacity(0.18), lineWidth: 7)
                Circle()
                    .trim(from: 0, to: goalProgress)
                    .stroke(softGreen, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                VStack(spacing: 0) {
                    Text("\(Int(todayMinutes.rounded()))")
                        .font(.system(size: 20, weight: .heavy))
                        .foregroundStyle(softGreen)
                    Text("/ \(personal.dailyGoalMinutes)m")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(.secondary)
                }
            }
            .frame(width: 68, height: 68)

            VStack(alignment: .leading, spacing: 6) {
                Text("Objectif quotidien")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(darkGold)
                Text(goalProgress >= 1.0
                     ? "Objectif atteint aujourd'hui — mâ shâ' Allah !"
                     : "Encore \(max(1, personal.dailyGoalMinutes - Int(todayMinutes))) min pour boucler ton objectif.")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    ForEach([5, 10, 15, 20, 30], id: \.self) { m in
                        let sel = personal.dailyGoalMinutes == m
                        Button {
                            personal.dailyGoalMinutes = m
                        } label: {
                            Text("\(m)m")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(sel ? .white : darkGold)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(sel ? darkGold : darkGold.opacity(0.10), in: Capsule())
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.16), lineWidth: 1))
    }

    private func planBlockSection(
        title: String,
        badgeColor: Color,
        cards: [FSRSVerseCard],
        emptyText: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Circle().fill(badgeColor).frame(width: 9, height: 9)
                Text(title)
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
                Text("\(cards.count)")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(badgeColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(badgeColor.opacity(0.14), in: Capsule())
            }

            if cards.isEmpty {
                Text(emptyText)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            } else {
                ForEach(cards.prefix(6)) { c in
                    Button {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                            onLaunchVerse(c.surah, c.ayah, true)
                        }
                    } label: {
                        HStack {
                            Text("\(surahNameProvider(c.surah)) · verset \(c.ayah)")
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(darkGold)
                            Spacer()
                            Text("Rétention \(Int((c.retrievability() * 100).rounded()))%")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(badgeColor)
                            Image(systemName: "play.circle.fill")
                                .foregroundStyle(softGreen)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(ambiance.bgColor.opacity(0.70), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
    }
}

// MARK: - 100% Offline Audio & Translation Packs Manager Sheet

struct OfflinePacksSheet: View {
    @ObservedObject var packs = OfflineAudioPackManager.shared
    @ObservedObject var voice: RawTajweedVoiceController
    let currentSurah: Int
    let surahNameProvider: (Int) -> String
    let ambiance: MushafAmbiance

    @Environment(\.dismiss) private var dismiss
    @State private var searchText = ""

    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var coralRed: Color { ambiance.coral }

    private var filteredSurahs: [Int] {
        let all = Array(1...114)
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return all }
        return all.filter { s in
            "\(s)".contains(q) || surahNameProvider(s).lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Récitateur pour le hors-ligne")
                                .font(.subheadline.weight(.semibold))
                            Text("Stockage utilisé : \(packs.formattedSize(packs.totalDownloadedBytes(for: voice.reciter)))")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Picker("Récitateur", selection: $voice.reciter) {
                            ForEach(ReciterChoice.allCases) { q in
                                Text(q.shortName).tag(q)
                            }
                        }
                        .labelsHidden()
                        .pickerStyle(.menu)
                    }

                    if packs.isDownloading {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(packs.activeDownloadLabel ?? "Téléchargement…")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(softGreen)
                                Spacer()
                                Text("\(Int((packs.downloadProgress * 100).rounded())) %")
                                    .font(.caption.weight(.bold))
                                Button("Annuler") { packs.cancelDownload() }
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(coralRed)
                            }
                            ProgressView(value: packs.downloadProgress)
                                .tint(softGreen)
                        }
                        .padding(.vertical, 4)
                    }

                    if let err = packs.lastError {
                        Text(err)
                            .font(.caption)
                            .foregroundStyle(coralRed)
                    }
                } footer: {
                    Text("Le Mushaf (604 pages), le Tajwid lettre par lettre et le moteur vocal sont déjà 100 % hors-ligne. Ces packs ajoutent l'audio du récitateur et les traductions françaises pour la mosquée ou l'avion.")
                }

                Section("Packs rapides") {
                    Button {
                        packs.downloadSurahs([currentSurah], reciter: voice.reciter, label: "\(surahNameProvider(currentSurah)) · \(voice.reciter.shortName)")
                    } label: {
                        HStack {
                            Label("Sourate actuelle : \(surahNameProvider(currentSurah))", systemImage: packs.isSurahDownloaded(currentSurah, reciter: voice.reciter) ? "checkmark.circle.fill" : "arrow.down.circle.fill")
                                .foregroundStyle(packs.isSurahDownloaded(currentSurah, reciter: voice.reciter) ? softGreen : darkGold)
                            Spacer()
                            Text("\(OfflineAudioPackManager.verseCount(forSurah: currentSurah)) v.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .disabled(packs.isDownloading)

                    Button {
                        packs.downloadSurahs(Array(78...114), reciter: voice.reciter, label: "Juz Amma (78–114) · \(voice.reciter.shortName)")
                    } label: {
                        HStack {
                            Label("Télécharger Juz Amma (78–114)", systemImage: "square.and.arrow.down.on.square")
                                .foregroundStyle(softGreen)
                            Spacer()
                            Text("37 sourates")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .disabled(packs.isDownloading)

                    Button {
                        packs.downloadSurahs(Array(67...77), reciter: voice.reciter, label: "Juz Tabarak (67–77) · \(voice.reciter.shortName)")
                    } label: {
                        HStack {
                            Label("Télécharger Juz Tabarak (67–77)", systemImage: "square.and.arrow.down.on.square")
                                .foregroundStyle(darkGold)
                            Spacer()
                            Text("11 sourates")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .disabled(packs.isDownloading)
                }

                Section("Par sourate (\(packs.downloadedSurahsByReciter[voice.reciter.rawValue]?.count ?? 0) / 114 téléchargées)") {
                    ForEach(filteredSurahs, id: \.self) { s in
                        let downloaded = packs.isSurahDownloaded(s, reciter: voice.reciter)
                        HStack {
                            Text("\(s).")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.secondary)
                                .frame(width: 28, alignment: .leading)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(surahNameProvider(s))
                                    .font(.subheadline.weight(.semibold))
                                Text("\(OfflineAudioPackManager.verseCount(forSurah: s)) versets")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if downloaded {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(softGreen)
                                Button {
                                    packs.deleteSurah(s, reciter: voice.reciter)
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.caption)
                                        .foregroundStyle(coralRed)
                                }
                                .buttonStyle(.borderless)
                            } else {
                                Button {
                                    packs.downloadSurahs([s], reciter: voice.reciter, label: "\(surahNameProvider(s)) · \(voice.reciter.shortName)")
                                } label: {
                                    Image(systemName: "arrow.down.circle")
                                        .font(.system(size: 18))
                                        .foregroundStyle(darkGold)
                                }
                                .buttonStyle(.borderless)
                                .disabled(packs.isDownloading)
                            }
                        }
                    }
                }
            }
            .searchable(text: $searchText, prompt: "Rechercher une sourate…")
            .navigationTitle("Packs Hors-Ligne")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
    }
}

// MARK: - Personal Hifz Notes Sheet (Current Page & All Saved Memorization Notes)

struct PageNotesSheet: View {
    @ObservedObject var personal: MushafPersonalStore
    let currentPage: Int
    let surahNameProvider: (Int) -> String
    let onJumpToNote: (MushafWordNote) -> Void

    @Environment(\.dismiss) private var dismiss

    private var pageNotes: [MushafWordNote] { personal.notesForPage(currentPage) }
    private var otherNotes: [MushafWordNote] {
        personal.notes.values
            .filter { $0.page != currentPage }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    var body: some View {
        NavigationStack {
            List {
                if pageNotes.isEmpty && otherNotes.isEmpty {
                    Section {
                        VStack(spacing: 8) {
                            Image(systemName: "note.text")
                                .font(.system(size: 30))
                                .foregroundStyle(.secondary)
                            Text("Aucune note de mémorisation")
                                .font(.headline)
                            Text("Fais un appui long sur n'importe quel mot du Mushaf pour y ajouter un mémo personnel (piège, liaison, astuce de mémorisation).")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                    }
                }

                if !pageNotes.isEmpty {
                    Section("Notes sur cette page (p.\(currentPage))") {
                        ForEach(pageNotes) { item in
                            noteRow(item)
                        }
                    }
                }

                if !otherNotes.isEmpty {
                    Section("Toutes mes notes (\(otherNotes.count))") {
                        ForEach(otherNotes) { item in
                            noteRow(item)
                        }
                    }
                }
            }
            .navigationTitle("Mes notes de Hifz")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private func noteRow(_ item: MushafWordNote) -> some View {
        Button {
            dismiss()
            onJumpToNote(item)
        } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(item.wordText)
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(.primary)
                    Spacer()
                    Text("\(surahNameProvider(item.surah)) \(item.surah):\(item.ayah) · p.\(item.page)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                Text(item.note)
                    .font(.subheadline)
                    .foregroundStyle(.primary.opacity(0.88))
            }
            .padding(.vertical, 3)
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                personal.deleteNote(key: item.key)
            } label: {
                Label("Supprimer", systemImage: "trash")
            }
        }
    }
}
