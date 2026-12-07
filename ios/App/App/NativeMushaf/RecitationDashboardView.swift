// Complete Native SwiftUI Tracking Dashboard ("Tableau de suivi")
// Faithful port of RecitationDashboardSheet.tsx (Profil, Mots fragiles, Sourates, Séances)
// + 5th FSRS & Hifz Daily Plan tab (Sabaq / Sabqi / Muraja'ah + Hesitation analytics)
import QvpKit
import SwiftUI

enum DashboardTab: String, CaseIterable, Identifiable {
    case profile = "Profil"
    case words = "Mots"
    case surahs = "Sourates"
    case sessions = "Séances"
    case fsrs = "FSRS"
    var id: String { rawValue }

    var icon: String {
        switch self {
        case .profile: return "chart.bar.fill"
        case .words: return "exclamationmark.circle.fill"
        case .surahs: return "book.fill"
        case .sessions: return "clock.fill"
        case .fsrs: return "brain.head.profile"
        }
    }
}

struct RecitationDashboardView: View {
    @ObservedObject var store: CoachHistoryStore
    let atlas: QvpAtlas?
    let onListenWord: (Int, Int, Int) -> Void
    let onJumpToPassage: (Int, Int, Int?) -> Void
    let onOpenHifzStudio: () -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var tab: DashboardTab = .profile
    @State private var expandedSessionId: String? = nil
    @State private var showClearConfirm = false
    @State private var surahMosaicMode = true

    private let parchmentBg = Color(red: 0.965, green: 0.945, blue: 0.902)
    private let cardSurface = Color(red: 0.985, green: 0.974, blue: 0.948)
    private let darkGold = Color(red: 0.42, green: 0.31, blue: 0.14)
    private let softGreen = Color(red: 0.13, green: 0.56, blue: 0.30)
    private let coralRed = Color(red: 0.84, green: 0.22, blue: 0.20)
    private let warmAmber = Color(red: 0.82, green: 0.47, blue: 0.08)

    private func surahLabel(_ id: Int) -> String {
        if let s = atlas?.surah(id) {
            return s.latin.isEmpty ? s.arabic : s.latin
        }
        return "Sourate \(id)"
    }

    private func surahArabic(_ id: Int) -> String {
        atlas?.surah(id)?.arabic ?? ""
    }

    var body: some View {
        let profile = store.computeProfile()
        let recurringWords = store.computeRecurringWords()
        let surahProgress = store.computeSurahProgress()
        let dailyPlan = store.dailyFSRSPlan()

        NavigationStack {
            ZStack {
                parchmentBg.ignoresSafeArea()

                VStack(spacing: 0) {
                    // 5-Tab Bar with live counters
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(DashboardTab.allCases) { item in
                                let badge: Int = {
                                    switch item {
                                    case .profile: return 0
                                    case .words: return recurringWords.count
                                    case .surahs: return surahProgress.filter { $0.status == .review }.count
                                    case .sessions: return store.sessions.count
                                    case .fsrs: return dailyPlan.totalDue
                                    }
                                }()
                                let active = (tab == item)
                                Button {
                                    withAnimation(.easeInOut(duration: 0.18)) { tab = item }
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: item.icon)
                                            .font(.system(size: 11.5, weight: .bold))
                                        Text(item.rawValue)
                                            .font(.system(size: 12.5, weight: .bold))
                                        if badge > 0 {
                                            Text("\(badge)")
                                                .font(.system(size: 10, weight: .heavy))
                                                .foregroundStyle(active ? darkGold : .white)
                                                .padding(.horizontal, 5.5)
                                                .padding(.vertical, 1.5)
                                                .background(active ? .white : darkGold.opacity(0.75), in: Capsule())
                                        }
                                    }
                                    .foregroundStyle(active ? .white : darkGold)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 8)
                                    .background(active ? darkGold : cardSurface, in: Capsule())
                                    .overlay(Capsule().stroke(darkGold.opacity(active ? 0 : 0.18), lineWidth: 1))
                                }
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                    }

                    ScrollView {
                        VStack(spacing: 14) {
                            switch tab {
                            case .profile:
                                profileTab(profile)
                            case .words:
                                wordsTab(recurringWords)
                            case .surahs:
                                surahsTab(surahProgress)
                            case .sessions:
                                sessionsTab()
                            case .fsrs:
                                fsrsTab(dailyPlan, profile: profile)
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.bottom, 28)
                    }
                }
            }
            .navigationTitle("Tableau de suivi")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                            onOpenHifzStudio()
                        }
                    } label: {
                        Label("Studio Hifz", systemImage: "sparkles")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(softGreen)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") { dismiss() }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(darkGold)
                }
            }
            .alert("Effacer tout l'historique ?", isPresented: $showClearConfirm) {
                Button("Annuler", role: .cancel) {}
                Button("Tout effacer", role: .destructive) { store.clearHistory() }
            } message: {
                Text("Les séances enregistrées, statistiques de confusion, cartes FSRS et la heatmap Rayons X seront réinitialisées.")
            }
        }
        .preferredColorScheme(.light)
    }

    // MARK: - Tab 1: Profil (4 KPIs + Confusions + Madd Gauge + Omission Map + Strengths)

    @ViewBuilder
    private func profileTab(_ p: RecitationProfile) -> some View {
        if store.sessions.isEmpty {
            emptyState(
                icon: "chart.bar.xaxis",
                title: "Aucune séance enregistrée",
                subtitle: "Lance une récitation avec le Maître Coranique, le Mode Examen ou le Mushaf Fantôme pour bâtir ton profil vocal et ta carte FSRS."
            )
        } else {
            let totalMinutes = max(p.totalDurationSec > 0 ? 1 : 0, Int((Double(p.totalDurationSec) / 60.0).rounded()))

            // 4 KPI cards
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                kpiCard(
                    value: "\(p.avgAccuracy)%",
                    label: "Précision moyenne",
                    accent: softGreen,
                    trend: p.recentTrend
                )
                kpiCard(value: "\(p.totalWords)", label: "Mots récités", accent: darkGold)
                kpiCard(value: "\(p.totalSessions)", label: "Séances", accent: darkGold)
                kpiCard(value: "\(totalMinutes) min", label: "Temps cumulé", accent: darkGold)
            }

            // Hesitations & Talqin micro-pill if present
            if p.totalHesitations > 0 || p.totalHints > 0 {
                HStack(spacing: 12) {
                    Label("\(p.totalHesitations) hésitation\(p.totalHesitations > 1 ? "s" : "") (>2,5s)", systemImage: "hourglass")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(warmAmber)
                    Spacer()
                    Label("\(p.totalHints) souffle\(p.totalHints > 1 ? "s" : "") Talqin", systemImage: "wind")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(darkGold)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(warmAmber.opacity(0.22), lineWidth: 1))
            }

            // Letter & Vowel Confusions
            sectionCard(title: "Confusions de lettres & voyelles") {
                if p.letterConfusions.isEmpty && p.vowelConfusions.isEmpty {
                    Text("Aucune confusion récurrente détectée pour l'instant.")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                } else {
                    if !p.letterConfusions.isEmpty {
                        confusionGrid(p.letterConfusions, tint: coralRed)
                    }
                    if !p.vowelConfusions.isEmpty {
                        Text("Voyelles (Harakat)")
                            .font(.system(size: 11.5, weight: .bold))
                            .foregroundStyle(.secondary)
                            .padding(.top, 4)
                        confusionGrid(p.vowelConfusions, tint: warmAmber)
                    }
                }
            }

            // Madd Balance Gauge
            sectionCard(
                title: "Équilibre des prolongations (Madd)",
                trailing: "\(p.maddBalance.shortCount) courts · \(p.maddBalance.longCount) longs"
            ) {
                VStack(spacing: 8) {
                    GeometryReader { geo in
                        let w = max(1, geo.size.width)
                        let pct = CGFloat(max(4, min(96, p.maddBalance.tendencyScore))) / 100.0
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(darkGold.opacity(0.12))
                                .frame(height: 10)
                            // Ideal sweetspot in the middle
                            Capsule()
                                .fill(softGreen.opacity(0.28))
                                .frame(width: w * 0.26, height: 10)
                                .offset(x: w * 0.37)
                            // Tendency marker dot
                            Circle()
                                .fill(abs(p.maddBalance.tendencyScore - 50) <= 15 ? softGreen : warmAmber)
                                .frame(width: 18, height: 18)
                                .overlay(Circle().stroke(.white, lineWidth: 2))
                                .shadow(color: .black.opacity(0.18), radius: 3, y: 1)
                                .offset(x: w * pct - 9)
                        }
                    }
                    .frame(height: 20)

                    HStack {
                        Text("Trop court")
                        Spacer()
                        Text("Équilibré").fontWeight(.bold).foregroundStyle(softGreen)
                        Spacer()
                        Text("Trop long")
                    }
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)
                }
            }

            // Omission Map
            if p.omissionMap.total > 0 {
                sectionCard(title: "Carte des oublis", trailing: "\(p.omissionMap.total)") {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        omissionPill("De mémoire", p.omissionMap.fromMemory)
                        omissionPill("En lecture", p.omissionMap.whileReading)
                        omissionPill("Début verset", p.omissionMap.atStart)
                        omissionPill("Milieu", p.omissionMap.inMiddle)
                        omissionPill("Fin verset", p.omissionMap.atEnd)
                    }
                }
            }

            // Positive Strengths
            if !p.strengths.isEmpty {
                sectionCard(title: "Points forts maîtrisés") {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(p.strengths) { st in
                            HStack(spacing: 8) {
                                Image(systemName: "checkmark.seal.fill")
                                    .foregroundStyle(softGreen)
                                Text("\(st.category.frenchRuleName) — 0 erreur sur \(st.wordsChecked) mots")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(Color(red: 0.10, green: 0.36, blue: 0.20))
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(softGreen.opacity(0.10), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }
            }
        }
    }

    // MARK: - Tab 2: Mots Fragiles

    @ViewBuilder
    private func wordsTab(_ words: [RecurringWordEntry]) -> some View {
        if words.isEmpty {
            emptyState(
                icon: "checkmark.circle.fill",
                title: "Aucun mot fragile",
                subtitle: "Les mots où tu commets des erreurs répétées apparaîtront ici avec écoute directe et saut sur la page."
            )
        } else {
            ForEach(words.prefix(40)) { entry in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 7) {
                            Text(entry.wordText.isEmpty ? "—" : entry.wordText)
                                .font(.system(size: 21, weight: .bold))
                                .foregroundStyle(darkGold)
                            Text("\(entry.count)×")
                                .font(.system(size: 11, weight: .heavy))
                                .foregroundStyle(coralRed)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(coralRed.opacity(0.12), in: Capsule())
                            Text("\(surahLabel(entry.surah)) · v.\(entry.ayah)")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                        }
                        Text(entry.lastLabel)
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button {
                        onListenWord(entry.surah, entry.ayah, entry.word)
                    } label: {
                        Image(systemName: "speaker.wave.2.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(darkGold)
                            .frame(width: 34, height: 34)
                            .background(darkGold.opacity(0.10), in: Circle())
                    }
                    Button {
                        dismiss()
                        onJumpToPassage(entry.surah, entry.ayah, entry.word)
                    } label: {
                        Text("Retravailler")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(softGreen, in: Capsule())
                    }
                }
                .padding(12)
                .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
            }
        }
    }

    // MARK: - Tab 3: Sourates (Interactive 114-Surah Visual Mosaic + Detailed List)

    @ViewBuilder
    private func surahsTab(_ items: [SurahProgressEntry]) -> some View {
        let bySurah = Dictionary(uniqueKeysWithValues: items.map { ($0.surah, $0) })
        let solidCount = items.filter { $0.status == .solid }.count
        let reviewCount = items.filter { $0.status == .review }.count
        let learningCount = items.filter { $0.status == .learning }.count

        // Mosaic vs Detailed List segmented toggle + KPI strip
        VStack(spacing: 10) {
            HStack {
                Text("\(items.count) / 114 sourates · \(solidCount) solide\(solidCount > 1 ? "s" : "")")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
                Picker("Vue", selection: $surahMosaicMode) {
                    Text("Mosaïque 114").tag(true)
                    Text("Liste").tag(false)
                }
                .pickerStyle(.segmented)
                .frame(width: 175)
            }

            // Legend pills
            HStack(spacing: 10) {
                mosaicLegendDot(color: softGreen, label: "Solide (\(solidCount))")
                mosaicLegendDot(color: warmAmber, label: "En cours (\(learningCount))")
                mosaicLegendDot(color: coralRed, label: "À revoir (\(reviewCount))")
                mosaicLegendDot(color: darkGold.opacity(0.18), label: "À découvrir")
                Spacer()
            }
        }
        .padding(12)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.15), lineWidth: 1))

        if surahMosaicMode {
            // Interactive 114-Surah Mosaic Grid (tap ANY tile to jump straight to that surah!)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 54, maximum: 68), spacing: 7)], spacing: 7) {
                ForEach(1...114, id: \.self) { num in
                    let entry = bySurah[num]
                    let tileBg: Color = {
                        guard let e = entry else { return darkGold.opacity(0.08) }
                        switch e.status {
                        case .solid: return softGreen
                        case .learning: return warmAmber
                        case .review: return coralRed
                        }
                    }()
                    let isColored = entry != nil
                    Button {
                        dismiss()
                        onJumpToPassage(num, entry?.nextAyahToReview ?? 1, nil)
                    } label: {
                        VStack(spacing: 2) {
                            Text("\(num)")
                                .font(.system(size: 13, weight: .heavy))
                                .foregroundStyle(isColored ? .white : darkGold)
                            let shortAr = surahArabic(num)
                            Text(shortAr.isEmpty ? surahLabel(num) : shortAr)
                                .font(.system(size: 9.5, weight: .semibold))
                                .foregroundStyle(isColored ? .white.opacity(0.92) : .secondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.65)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 46)
                        .padding(.horizontal, 3)
                        .background(tileBg, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(isColored ? .clear : darkGold.opacity(0.14), lineWidth: 0.8)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(10)
            .background(cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
        } else if items.isEmpty {
            emptyState(
                icon: "book.closed",
                title: "Aucune sourate suivie",
                subtitle: "Touche n'importe quelle tuile de la mosaïque ou commence une récitation pour suivre la solidité de chaque sourate."
            )
        } else {
            ForEach(items) { item in
                let pillColor: Color = item.status == .review ? coralRed : (item.status == .solid ? softGreen : warmAmber)
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text("\(item.surah). \(surahLabel(item.surah))")
                                .font(.system(size: 14.5, weight: .bold))
                                .foregroundStyle(darkGold)
                            let ar = surahArabic(item.surah)
                            if !ar.isEmpty {
                                Text(ar)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.secondary)
                            }
                            Text(item.status.label)
                                .font(.system(size: 10.5, weight: .bold))
                                .foregroundStyle(pillColor)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(pillColor.opacity(0.12), in: Capsule())
                        }
                        HStack(spacing: 6) {
                            if let acc = item.lastAccuracy { Text("\(acc)%") }
                            if item.fragileWordsCount > 0 { Text("· \(item.fragileWordsCount) fragile\(item.fragileWordsCount > 1 ? "s" : "")") }
                            if item.dueCardsCount > 0 { Text("· \(item.dueCardsCount) FSRS dû") }
                            if let days = item.daysSinceLast {
                                Text(days == 0 ? "· Aujourd'hui" : "· il y a \(days)j")
                            }
                        }
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button {
                        dismiss()
                        onJumpToPassage(item.surah, item.nextAyahToReview, nil)
                    } label: {
                        Label("Réviser", systemImage: "play.fill")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(darkGold, in: Capsule())
                    }
                }
                .padding(12)
                .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(pillColor.opacity(0.22), lineWidth: 1))
            }
        }
    }

    private func mosaicLegendDot(color: Color, label: String) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(label).font(.system(size: 10.5, weight: .semibold)).foregroundStyle(.secondary)
        }
    }

    // MARK: - Tab 4: Séances (Expandable + "J'avais bien lu" Dismiss)

    @ViewBuilder
    private func sessionsTab() -> some View {
        if store.sessions.isEmpty {
            emptyState(
                icon: "clock",
                title: "Historique vide",
                subtitle: "Chaque récitation enregistrera sa durée, son score et le détail de ses remarques."
            )
        } else {
            ForEach(store.sessions) { s in
                let expanded = expandedSessionId == s.id
                let rangeText = s.startSurah == s.endSurah
                    ? surahLabel(s.startSurah)
                    : "\(surahLabel(s.startSurah)) → \(surahLabel(s.endSurah))"
                let scoreColor: Color = s.accuracyPercent >= 85 ? softGreen : (s.accuracyPercent < 65 ? coralRed : warmAmber)

                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Button {
                            withAnimation(.easeInOut(duration: 0.2)) {
                                expandedSessionId = expanded ? nil : s.id
                            }
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack(spacing: 6) {
                                        Text(rangeText)
                                            .font(.system(size: 14.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                        Text(s.mode.label)
                                            .font(.system(size: 10.5, weight: .bold))
                                            .foregroundStyle(darkGold)
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 2)
                                            .background(darkGold.opacity(0.10), in: Capsule())
                                    }
                                    Text("\(formatShortDate(s.endedAt)) · \(formatClock(s.durationSec)) · \(s.totalRead) mots")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text("\(s.accuracyPercent)%")
                                    .font(.system(size: 13, weight: .heavy))
                                    .foregroundStyle(scoreColor)
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(scoreColor.opacity(0.14), in: Capsule())
                                Image(systemName: expanded ? "chevron.up" : "chevron.down")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .buttonStyle(.plain)

                        Button {
                            store.deleteSession(s.id)
                        } label: {
                            Image(systemName: "trash")
                                .font(.system(size: 13))
                                .foregroundStyle(.secondary)
                                .frame(width: 30, height: 30)
                        }
                    }

                    if expanded {
                        Divider()
                        if s.mistakes.isEmpty {
                            Text("Aucune erreur détectée sur cette séance — bravo !")
                                .font(.system(size: 12.5))
                                .foregroundStyle(softGreen)
                        } else {
                            ForEach(s.mistakes) { m in
                                let dismissed = m.status == .dismissed
                                HStack(spacing: 8) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack(spacing: 6) {
                                            Text(m.wordText)
                                                .font(.system(size: 18, weight: .bold))
                                                .strikethrough(dismissed)
                                                .foregroundStyle(dismissed ? .secondary : coralRed)
                                            Text("\(surahLabel(m.surah)) · v.\(m.ayah)")
                                                .font(.system(size: 11, weight: .semibold))
                                                .foregroundStyle(.secondary)
                                        }
                                        Text(m.headerTitle)
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Button {
                                        onListenWord(m.surah, m.ayah, m.word)
                                    } label: {
                                        Image(systemName: "speaker.wave.2.fill")
                                            .font(.system(size: 12))
                                            .foregroundStyle(darkGold)
                                            .frame(width: 30, height: 30)
                                            .background(darkGold.opacity(0.10), in: Circle())
                                    }
                                    if !dismissed {
                                        Button {
                                            store.dismissMistake(sessionId: s.id, mistakeId: m.id)
                                        } label: {
                                            Label("J'avais bien lu", systemImage: "checkmark")
                                                .font(.system(size: 11, weight: .bold))
                                                .foregroundStyle(softGreen)
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 5)
                                                .background(softGreen.opacity(0.12), in: Capsule())
                                        }
                                    }
                                }
                                .opacity(dismissed ? 0.55 : 1.0)
                            }
                        }
                    }
                }
                .padding(12)
                .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
            }

            Button(role: .destructive) {
                showClearConfirm = true
            } label: {
                Label("Tout effacer", systemImage: "trash")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(coralRed)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(coralRed.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .padding(.top, 4)
        }
    }

    // MARK: - Tab 5: FSRS Daily Hifz Plan (Sabaq · Sabqi · Muraja'ah)

    @ViewBuilder
    private func fsrsTab(_ plan: DailyFSRSPlan, profile: RecitationProfile) -> some View {
        // X-Ray Heatmap Quick Toggle Card
        HStack(spacing: 12) {
            Image(systemName: "waveform.path.ecg")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(store.xRayHeatmapEnabled ? softGreen : darkGold)
                .frame(width: 40, height: 40)
                .background((store.xRayHeatmapEnabled ? softGreen : darkGold).opacity(0.12), in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text("Vue Rayons X sur le Mushaf")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(darkGold)
                Text("Colore les mots solides (vert), hésitants (ambre) et fragiles (rouge).")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Toggle("", isOn: $store.xRayHeatmapEnabled)
                .labelsHidden()
                .tint(softGreen)
        }
        .padding(12)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.16), lineWidth: 1))

        if store.fsrsCards.isEmpty {
            emptyState(
                icon: "brain.head.profile",
                title: "Plan FSRS prêt à se calibrer",
                subtitle: "Tes hésitations (>2,5s), souffles Talqin et erreurs alimentent automatiquement ta courbe d'oubli pour générer tes blocs Sabaq, Sabqi et Muraja'ah."
            )
        } else {
            fsrsBlockCard(
                title: "Muraja'ah · Ancien acquis à maintenir",
                subtitle: "Versets dont la courbe d'oubli approche du seuil",
                tint: coralRed,
                cards: plan.murajaah
            )
            fsrsBlockCard(
                title: "Sabqi · 7 derniers jours",
                subtitle: "Consolidation des passages récents",
                tint: warmAmber,
                cards: plan.sabqi
            )
            fsrsBlockCard(
                title: "Sabaq · Nouveaux passages",
                subtitle: "Ancrage initial en cours",
                tint: softGreen,
                cards: plan.sabaq
            )
        }
    }

    @ViewBuilder
    private func fsrsBlockCard(title: String, subtitle: String, tint: Color, cards: [FSRSVerseCard]) -> some View {
        sectionCard(title: title, trailing: "\(cards.count)") {
            if cards.isEmpty {
                Text("Rien d'urgent dans ce bloc aujourd'hui.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
            } else {
                VStack(spacing: 8) {
                    ForEach(cards) { c in
                        let rPct = Int((c.retrievability() * 100.0).rounded())
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(surahLabel(c.surah)) · Verset \(c.ayah)")
                                    .font(.system(size: 13.5, weight: .bold))
                                    .foregroundStyle(darkGold)
                                Text("Rétention \(rPct)% · Stabilité \(String(format: "%.1f", c.stability))j · \(c.hesitationsTotal) hésit.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                dismiss()
                                onJumpToPassage(c.surah, c.ayah, nil)
                            } label: {
                                Text("Réviser")
                                    .font(.system(size: 11.5, weight: .bold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(tint, in: Capsule())
                            }
                        }
                        .padding(9)
                        .background(tint.opacity(0.07), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }
                }
            }
        }
    }

    // MARK: - Reusable UI Components

    private func kpiCard(value: String, label: String, accent: Color, trend: Int = 0) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(value)
                    .font(.system(size: 22, weight: .heavy))
                    .foregroundStyle(accent)
                if trend != 0 {
                    Text("\(trend > 0 ? "+" : "")\(trend)")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(trend > 0 ? softGreen : coralRed)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background((trend > 0 ? softGreen : coralRed).opacity(0.12), in: Capsule())
                }
            }
            Text(label)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(13)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(accent.opacity(0.18), lineWidth: 1))
    }

    private func sectionCard<Content: View>(title: String, trailing: String? = nil, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(title)
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(darkGold)
                Spacer()
                if let trailing {
                    Text(trailing)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
            }
            content()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(darkGold.opacity(0.15), lineWidth: 1))
    }

    private func confusionGrid(_ pairs: [ConfusionPair], tint: Color) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 8) {
            ForEach(pairs) { pair in
                HStack(spacing: 5) {
                    Text(pair.expected)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(softGreen)
                    Image(systemName: "arrow.right")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.secondary)
                    Text(pair.heard)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(tint)
                    Spacer(minLength: 2)
                    Text("\(pair.count)×")
                        .font(.system(size: 10.5, weight: .heavy))
                        .foregroundStyle(tint)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(tint.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }

    private func omissionPill(_ title: String, _ count: Int) -> some View {
        VStack(spacing: 2) {
            Text("\(count)")
                .font(.system(size: 16, weight: .heavy))
                .foregroundStyle(darkGold)
            Text(title)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(darkGold.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func emptyState(icon: String, title: String, subtitle: String) -> some View {
        VStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(darkGold.opacity(0.55))
            Text(title)
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(darkGold)
            Text(subtitle)
                .font(.system(size: 13))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(28)
        .frame(maxWidth: .infinity)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
        .padding(.top, 12)
    }

    private func formatClock(_ sec: Int) -> String {
        let m = sec / 60
        let s = sec % 60
        return m > 0 ? "\(m)m \(s)s" : "\(s)s"
    }

    private func formatShortDate(_ ts: TimeInterval) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.dateFormat = "d MMM · HH:mm"
        return f.string(from: Date(timeIntervalSince1970: ts))
    }
}
