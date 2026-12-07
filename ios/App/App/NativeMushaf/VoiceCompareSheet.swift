// VoiceCompareSheet — 1-Tap "Ta voix vs Récitateur" A/B Comparator & Reciter Picker
// Works both right after any recitation (even with 0 errors!) and before reciting to listen to reference Qaris.
import SwiftUI

struct VoiceCompareSheet: View {
    @ObservedObject var voice: RawTajweedVoiceController
    @ObservedObject var coach: CoachVoiceDirector
    let currentSurah: Int
    let currentAyah: Int
    let surahNameProvider: (Int) -> String
    let ambiance: MushafAmbiance
    let onStartReciting: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var playbackRate: Float = 1.0
    @State private var repeatCount: Int = 1

    private var darkGold: Color { ambiance.accentGold }
    private var softGreen: Color { ambiance.emerald }
    private var warmAmber: Color { ambiance.amber }
    private var coralRed: Color { ambiance.coral }

    private var activeTake: RecitationTakeSnapshot? { voice.lastRecitationTake }

    private var displaySurah: Int { activeTake?.surah ?? currentSurah }
    private var displayRangeText: String {
        if let take = activeTake {
            if take.startAyah == take.endAyah {
                return "\(surahNameProvider(take.surah)) · verset \(take.startAyah)"
            }
            return "\(surahNameProvider(take.surah)) · versets \(take.startAyah)–\(take.endAyah)"
        }
        return "\(surahNameProvider(currentSurah)) · verset \(currentAyah)"
    }

    private var isUserPlaying: Bool { voice.comparePhase == .userVoice }
    private var isPausePhase: Bool { voice.comparePhase == .pause }
    private var isReciterPlaying: Bool {
        if case .reciter = voice.comparePhase { return true }
        return false
    }
    private var reciterProgressLabel: String? {
        if case let .reciter(idx, total) = voice.comparePhase, total > 1 {
            return "v.\(idx)/\(total)"
        }
        return nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    headerBanner

                    abStageCards

                    if let err = voice.compareErrorText {
                        Label(err, systemImage: "wifi.exclamationmark")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(coralRed)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(coralRed.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    primaryActionControls

                    speedSelector

                    reciterPickerSection

                    verseByVerseQuickListen
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(ambiance.bgColor.ignoresSafeArea())
            .navigationTitle("Comparer avec le récitateur")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") {
                        voice.stopVoiceCompare()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .onDisappear {
                voice.stopVoiceCompare()
            }
        }
    }

    // MARK: - Header Banner

    private var headerBanner: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle()
                    .fill(softGreen.opacity(0.15))
                    .frame(width: 44, height: 44)
                Image(systemName: "waveform.and.magnifyingglass")
                    .font(.system(size: 19, weight: .bold))
                    .foregroundStyle(softGreen)
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(displayRangeText)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(darkGold)
                if let take = activeTake {
                    Text(String(format: "Dernière récitation capturée · %.1f s", take.durationSec))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(softGreen)
                } else {
                    Text("Récite d'abord un verset pour comparer ta voix en A/B")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
        }
        .padding(14)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(darkGold.opacity(0.16), lineWidth: 1))
    }

    // MARK: - Side-by-Side Visual A/B Stage

    private var abStageCards: some View {
        HStack(spacing: 10) {
            // A — User Voice Card
            Button {
                if let take = activeTake {
                    if isUserPlaying {
                        voice.stopVoiceCompare()
                    } else {
                        voice.playTakeUserOnly(take, rate: playbackRate)
                    }
                } else {
                    voice.stopVoiceCompare()
                    dismiss()
                    onStartReciting()
                }
            } label: {
                VStack(spacing: 10) {
                    HStack {
                        Text("A")
                            .font(.system(size: 11, weight: .heavy))
                            .foregroundStyle(.white)
                            .frame(width: 22, height: 22)
                            .background(isUserPlaying ? warmAmber : darkGold.opacity(0.65), in: Circle())
                        Spacer()
                        Image(systemName: isUserPlaying ? "stop.circle.fill" : "mic.fill")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(isUserPlaying ? warmAmber : darkGold)
                    }

                    LiveVoiceWaveformView(
                        level: isUserPlaying ? max(0.18, coach.playbackLevel) : 0.0,
                        tint: warmAmber,
                        active: isUserPlaying
                    )
                    .frame(height: 26)

                    VStack(spacing: 2) {
                        Text("Ta voix")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(darkGold)
                        Text(activeTake != nil
                             ? (isUserPlaying ? "Lecture en cours…" : "Toucher pour écouter")
                             : "Aucun enregistrement")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(isUserPlaying ? warmAmber : .secondary)
                            .lineLimit(1)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity)
                .background(
                    ambiance.cardSurface,
                    in: RoundedRectangle(cornerRadius: 18, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(isUserPlaying ? warmAmber : darkGold.opacity(0.18), lineWidth: isUserPlaying ? 2.0 : 1)
                )
                .shadow(color: isUserPlaying ? warmAmber.opacity(0.22) : .clear, radius: 10, y: 2)
            }
            .buttonStyle(.plain)

            // Center A <-> B Transition Indicator
            VStack(spacing: 4) {
                Image(systemName: isPausePhase ? "ellipsis" : "arrow.left.arrow.right")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(isPausePhase ? warmAmber : (voice.comparePhase.isActive ? softGreen : .secondary))
                    .frame(width: 30, height: 30)
                    .background(
                        (voice.comparePhase.isActive ? softGreen.opacity(0.14) : darkGold.opacity(0.08)),
                        in: Circle()
                    )
            }

            // B — Reciter Card
            Button {
                if isReciterPlaying {
                    voice.stopVoiceCompare()
                } else if let take = activeTake {
                    voice.playTakeReciterOnly(take, reciter: voice.reciter, rate: playbackRate)
                } else {
                    voice.playSingleReciterAyah(surah: currentSurah, ayah: currentAyah, reciter: voice.reciter, rate: playbackRate)
                }
            } label: {
                VStack(spacing: 10) {
                    HStack {
                        Text("B")
                            .font(.system(size: 11, weight: .heavy))
                            .foregroundStyle(.white)
                            .frame(width: 22, height: 22)
                            .background(isReciterPlaying ? softGreen : softGreen.opacity(0.70), in: Circle())
                        Spacer()
                        if let prog = reciterProgressLabel {
                            Text(prog)
                                .font(.system(size: 10.5, weight: .bold))
                                .foregroundStyle(softGreen)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(softGreen.opacity(0.14), in: Capsule())
                        }
                        Image(systemName: isReciterPlaying ? "stop.circle.fill" : "speaker.wave.2.fill")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(softGreen)
                    }

                    LiveVoiceWaveformView(
                        level: isReciterPlaying ? max(0.18, coach.playbackLevel) : 0.0,
                        tint: softGreen,
                        active: isReciterPlaying
                    )
                    .frame(height: 26)

                    VStack(spacing: 2) {
                        Text(voice.reciter.shortName)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(darkGold)
                            .lineLimit(1)
                        Text(isReciterPlaying ? "Lecture en cours…" : "Toucher pour écouter")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(isReciterPlaying ? softGreen : .secondary)
                            .lineLimit(1)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity)
                .background(
                    ambiance.cardSurface,
                    in: RoundedRectangle(cornerRadius: 18, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(isReciterPlaying ? softGreen : darkGold.opacity(0.18), lineWidth: isReciterPlaying ? 2.0 : 1)
                )
                .shadow(color: isReciterPlaying ? softGreen.opacity(0.22) : .clear, radius: 10, y: 2)
            }
            .buttonStyle(.plain)
        }
    }

    // MARK: - Primary 1-Tap A/B Comparison CTA

    private var primaryActionControls: some View {
        VStack(spacing: 10) {
            if let take = activeTake {
                Button {
                    voice.compareTakeAB(take, reciter: voice.reciter, rate: playbackRate, repeatCount: repeatCount)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: voice.comparePhase.isActive ? "stop.fill" : "arrow.left.arrow.right")
                            .font(.system(size: 14, weight: .bold))
                        Text(voice.comparePhase.isActive
                             ? "Arrêter la comparaison"
                             : "Comparer : Ta voix → \(voice.reciter.shortName)\(repeatCount == 1 ? "" : " (\(PassageLoopEngine.repeatLabel(repeatCount)))")")
                            .font(.system(size: 14.5, weight: .bold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.80)
                    }
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(
                        voice.comparePhase.isActive ? coralRed : softGreen,
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                }
            } else {
                Button {
                    voice.stopVoiceCompare()
                    dismiss()
                    onStartReciting()
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "mic.fill")
                            .font(.system(size: 14, weight: .bold))
                        Text("Réciter pour enregistrer ta voix")
                            .font(.system(size: 15, weight: .bold))
                    }
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(darkGold, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
            }
        }
    }

    // MARK: - Full Speed Control (0.5x -> 1.5x) & Repetition Count

    private var speedSelector: some View {
        VStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Label("Vitesse d'écoute", systemImage: "gauge.with.dots.needle.50percent")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(darkGold)
                    Spacer()
                    Text(PassageLoopEngine.speedLabel(playbackRate))
                        .font(.system(size: 13, weight: .heavy))
                        .foregroundStyle(softGreen)
                }
                Slider(value: $playbackRate, in: 0.5...1.5, step: 0.05)
                    .tint(darkGold)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(PassageLoopEngine.speedPresets, id: \.self) { rate in
                            let selected = abs(playbackRate - rate) < 0.03
                            Button { playbackRate = rate } label: {
                                Text(PassageLoopEngine.speedLabel(rate))
                                    .font(.system(size: 11.5, weight: .bold))
                                    .foregroundStyle(selected ? .white : darkGold)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(selected ? darkGold : darkGold.opacity(0.10), in: Capsule())
                            }
                        }
                    }
                }
            }

            Divider()

            HStack(spacing: 8) {
                Label("Répétitions", systemImage: "repeat")
                    .font(.system(size: 13, weight: .semibold))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .foregroundStyle(darkGold)
                Spacer(minLength: 4)
                HStack(spacing: 5) {
                    ForEach([1, 3, 5, 10, 0], id: \.self) { count in
                        let sel = repeatCount == count
                        Button { repeatCount = count } label: {
                            Text(PassageLoopEngine.repeatLabel(count))
                                .font(.system(size: 11.5, weight: .bold))
                                .lineLimit(1)
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(sel ? .white : softGreen)
                                .padding(.horizontal, 8.5)
                                .padding(.vertical, 5)
                                .background(sel ? softGreen : softGreen.opacity(0.13), in: Capsule())
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).stroke(darkGold.opacity(0.14), lineWidth: 1))
    }

    // MARK: - Reciter Picker (4 Reference Qaris)

    private var reciterPickerSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Récitateur de référence")
                .font(.system(size: 13.5, weight: .bold))
                .foregroundStyle(darkGold)
                .padding(.horizontal, 2)

            VStack(spacing: 8) {
                ForEach(ReciterChoice.allCases) { qari in
                    let selected = voice.reciter == qari
                    Button {
                        voice.reciter = qari
                        // Instant preview of current verse with newly chosen reciter if not actively comparing
                        if !voice.comparePhase.isActive {
                            let targetAyah = activeTake?.verses.first?.ayah ?? currentAyah
                            voice.playSingleReciterAyah(surah: displaySurah, ayah: targetAyah, reciter: qari, rate: playbackRate)
                        }
                    } label: {
                        HStack(spacing: 12) {
                            ZStack {
                                Circle()
                                    .fill(selected ? softGreen.opacity(0.18) : darkGold.opacity(0.08))
                                    .frame(width: 36, height: 36)
                                Image(systemName: selected ? "checkmark.circle.fill" : "person.wave.2.fill")
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(selected ? softGreen : darkGold.opacity(0.75))
                            }

                            VStack(alignment: .leading, spacing: 2) {
                                Text(qari.fullName)
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(darkGold)
                                Text(qari.styleNote)
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if selected {
                                Text("Actif")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(softGreen)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(softGreen.opacity(0.14), in: Capsule())
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(ambiance.cardSurface, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 15, style: .continuous)
                                .stroke(selected ? softGreen.opacity(0.55) : darkGold.opacity(0.14), lineWidth: selected ? 1.5 : 1)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Verse-by-Verse Quick Listen Chips

    @ViewBuilder
    private var verseByVerseQuickListen: some View {
        if let take = activeTake, take.verses.count > 1 {
            VStack(alignment: .leading, spacing: 8) {
                Text("Écouter un verset précis (\(voice.reciter.shortName))")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(darkGold)
                    .padding(.horizontal, 2)

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(take.verses) { v in
                            Button {
                                voice.playSingleReciterAyah(surah: v.surah, ayah: v.ayah, reciter: voice.reciter, rate: playbackRate)
                            } label: {
                                Label("Verset \(v.ayah)", systemImage: "play.fill")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(darkGold)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(ambiance.cardSurface, in: Capsule())
                                    .overlay(Capsule().stroke(darkGold.opacity(0.20), lineWidth: 1))
                            }
                        }
                    }
                }
            }
        }
    }
}
