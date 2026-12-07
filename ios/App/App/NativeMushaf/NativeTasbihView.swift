// NativeTasbihView — Pure OLED Studio 3D Tasbih Counter
// Features:
// 1. Sunnah "Après la prière" auto-sequence (33 SubhanAllah -> 33 Alhamdulillah -> 33 Allahu Akbar -> 1 Tahlil = 100)
// 2. "Yeux fermés / Mosquée" discreet OLED mode (ultra-dim + tap anywhere + 11/22/33/100 milestone haptics)
// 3. CoreMotion gyroscope living light reflections + luminous completion halo aura
// 4. 6 Artisanal 3D PBR Materials (Bois d'olivier, Ambre royal, Turquoise, Onyx & Or, Jade émeraude, Perle nacrée)
// 5. Horizontal swipe gesture on the text column to cycle seamlessly between Dhikrs!
import SwiftUI

struct TasbihDhikrItem: Identifiable, Equatable {
    let id: String
    let arabic: String
    let label: String
    let meaning: String
    let target: Int
}

struct NativeTasbihView: View {
    let items: [TasbihDhikrItem]
    let initialId: String
    let initialCounts: [String: Int]
    let onClose: ([String: Int], String) -> Void

    @AppStorage("quranCoach.tasbihMaterial") private var materialRaw: String = TasbihMaterial.oliveWood.rawValue
    @AppStorage("quranCoach.tasbihSound") private var soundEnabled: Bool = true

    @State private var activeId: String
    @State private var counts: [String: Int]
    @State private var showDhikrPicker = false
    @State private var showMaterialShowcase = false
    @State private var previousCounts: [String: Int]? = nil

    // Feature 1: Sunnah "Après la prière" (33 + 33 + 33 + 1) automatic sequence!
    @State private var sunnahMode = false
    @State private var sunnahStepIndex = 0
    @State private var sunnahStepCount = 0
    @State private var sunnahFinished = false

    // Feature 2: "Yeux fermés / Mosquée" discreet mode + full-screen tap trigger
    @State private var eyesClosedMode = false
    @State private var externalTapToken = 0

    // Feature 3: Soft luminous aura halo on 33 / 100 cycle completion!
    @State private var completionHaloOpacity: Double = 0.0

    private static let sunnahStages: [TasbihDhikrItem] = [
        TasbihDhikrItem(
            id: "subhanallah",
            arabic: "سُبْحَانَ اللَّهِ",
            label: "SubhanAllah",
            meaning: "Gloire à Allah",
            target: 33
        ),
        TasbihDhikrItem(
            id: "alhamdulillah",
            arabic: "الْحَمْدُ لِلَّهِ",
            label: "Alhamdulillah",
            meaning: "Louange à Allah",
            target: 33
        ),
        TasbihDhikrItem(
            id: "allahuakbar",
            arabic: "اللَّهُ أَكْبَرُ",
            label: "Allahu Akbar",
            meaning: "Allah est le Plus Grand",
            target: 33
        ),
        TasbihDhikrItem(
            id: "tahlil-100",
            arabic: "لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ",
            label: "La ilaha illallahu wahdahu la sharika lahu, lahul-mulku wa lahul-hamdu wa huwa 'ala kulli shay'in qadir",
            meaning: "Nulle divinité digne d'adoration hormis Allah, Seul sans associé. À Lui la royauté, à Lui la louange, et Il est Omnipotent.",
            target: 1
        )
    ]

    init(
        items: [TasbihDhikrItem],
        initialId: String,
        initialCounts: [String: Int],
        onClose: @escaping ([String: Int], String) -> Void
    ) {
        let fallbackItems: [TasbihDhikrItem] = items.isEmpty ? [
            TasbihDhikrItem(id: "subhanallah", arabic: "سُبْحَانَ اللَّهِ", label: "SubhanAllah", meaning: "Gloire à Allah", target: 33),
            TasbihDhikrItem(id: "alhamdulillah", arabic: "الْحَمْدُ لِلَّهِ", label: "Alhamdulillah", meaning: "Louange à Allah", target: 33),
            TasbihDhikrItem(id: "allahuakbar", arabic: "اللَّهُ أَكْبَرُ", label: "Allahu Akbar", meaning: "Allah est le Plus Grand", target: 34),
            TasbihDhikrItem(id: "astaghfirullah", arabic: "أَسْتَغْفِرُ اللَّهَ", label: "Astaghfirullah", meaning: "Je demande pardon à Allah", target: 100),
            TasbihDhikrItem(id: "tahlil", arabic: "لَا إِلَٰهَ إِلَّا اللَّهُ", label: "La ilaha illallah", meaning: "Nulle divinité digne d'adoration hormis Allah", target: 100),
        ] : items
        self.items = fallbackItems
        self.initialId = initialId
        self.initialCounts = initialCounts
        self.onClose = onClose
        let validId = fallbackItems.contains(where: { $0.id == initialId }) ? initialId : fallbackItems[0].id
        _activeId = State(initialValue: validId)
        _counts = State(initialValue: initialCounts)
    }

    private var material: TasbihMaterial {
        TasbihMaterial(rawValue: materialRaw) ?? .oliveWood
    }

    private var activeItem: TasbihDhikrItem {
        if sunnahMode {
            return Self.sunnahStages[min(sunnahStepIndex, Self.sunnahStages.count - 1)]
        }
        return items.first(where: { $0.id == activeId }) ?? items[0]
    }

    private var currentCount: Int {
        sunnahMode ? sunnahStepCount : (counts[activeItem.id] ?? 0)
    }

    private var displayCycleCount: Int {
        if sunnahMode { return sunnahStepCount }
        let t = activeItem.target
        guard t > 0 else { return currentCount }
        if currentCount == 0 { return 0 }
        let mod = currentCount % t
        return mod == 0 ? t : mod
    }

    private var completedDiamondsCount: Int {
        if sunnahMode {
            return sunnahFinished ? 3 : min(3, sunnahStepIndex)
        }
        let t = activeItem.target
        guard t > 0 else { return min(3, currentCount / 33) }
        return min(3, currentCount / t)
    }

    private var totalAllDhikrs: Int {
        if sunnahMode {
            let prior = Self.sunnahStages.prefix(sunnahStepIndex).reduce(0) { $0 + $1.target }
            return prior + sunnahStepCount
        }
        return counts.values.reduce(0, +)
    }

    var body: some View {
        GeometryReader { geo in
            let isWide = geo.size.width >= 540
            let strandOffset: Float = isWide ? 1.85 : 1.38

            ZStack {
                Color.black.ignoresSafeArea()

                // 0. Luminous Cycle-Completion Aura Halo (blooms gently on bead 33 / 100!)
                RadialGradient(
                    colors: [
                        material.accentColor.opacity(completionHaloOpacity * 0.42),
                        material.accentColor.opacity(completionHaloOpacity * 0.14),
                        .clear
                    ],
                    center: UnitPoint(x: 0.72, y: 0.50),
                    startRadius: 20,
                    endRadius: geo.size.width * 0.75
                )
                .ignoresSafeArea()
                .allowsHitTesting(false)

                // 1. Full-Screen 120fps Interactive 3D PBR Tasbih Strand (with Gyroscope + 6 Materials!)
                Tasbih3DSceneView(
                    material: material,
                    count: currentCount,
                    target: activeItem.target,
                    soundEnabled: soundEnabled,
                    strandOffsetX: strandOffset,
                    enableGyroscope: !eyesClosedMode,
                    externalTriggerToken: externalTapToken,
                    onAdvanceBead: { handleBeadAdvance() },
                    onCycleCompleted: { triggerCompletionHalo() }
                )
                .opacity(eyesClosedMode ? 0.16 : 1.0)
                .animation(.easeInOut(duration: 0.35), value: eyesClosedMode)
                .ignoresSafeArea()

                // 2. Dramatic Studio Top & Bottom Vignette
                VStack(spacing: 0) {
                    LinearGradient(
                        colors: [.black, .black.opacity(0.65), .clear],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    .frame(height: geo.size.height * 0.16)
                    Spacer()
                    LinearGradient(
                        colors: [.clear, .black.opacity(0.68), .black],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    .frame(height: geo.size.height * 0.17)
                }
                .ignoresSafeArea()
                .allowsHitTesting(false)

                // 3. Left Luxury Minimalist Typography Column (swipe left/right to switch Dhikr!)
                HStack(spacing: 0) {
                    VStack(alignment: .trailing, spacing: 0) {
                        Spacer()

                        if sunnahMode {
                            HStack(spacing: 5) {
                                Image(systemName: "moon.stars.fill")
                                    .font(.system(size: 10, weight: .bold))
                                Text(sunnahFinished ? "TAQABBAL ALLÂH · 100/100" : "APRÈS LA PRIÈRE · ÉTAPE \(sunnahStepIndex + 1)/4")
                                    .font(.system(size: 10, weight: .bold))
                                    .tracking(1.6)
                            }
                            .foregroundStyle(material.accentColor)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(material.accentColor.opacity(0.14), in: Capsule())
                            .padding(.bottom, 12)
                        }

                        // Arabic Dhikr Calligraphy
                        Text(activeItem.arabic)
                            .font(.system(size: activeItem.arabic.count > 42 ? (isWide ? 26 : 21) : (isWide ? 42 : 34), weight: .regular))
                            .foregroundStyle(material.textTint)
                            .multilineTextAlignment(.trailing)
                            .lineSpacing(4)
                            .fixedSize(horizontal: false, vertical: true)
                            .environment(\.layoutDirection, .rightToLeft)
                            .padding(.bottom, 10)

                        // Full Multi-line Phonetic Transliteration + Chevron
                        Button {
                            if !sunnahMode { showDhikrPicker = true }
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(activeItem.label.uppercased())
                                    .font(.system(size: activeItem.label.count > 28 ? 10.5 : (isWide ? 13 : 11.5), weight: .medium))
                                    .tracking(activeItem.label.count > 28 ? 1.0 : 2.2)
                                    .multilineTextAlignment(.trailing)
                                    .fixedSize(horizontal: false, vertical: true)
                                if !sunnahMode {
                                    Image(systemName: "chevron.down")
                                        .font(.system(size: 10, weight: .semibold))
                                }
                            }
                            .foregroundStyle(material.textTint.opacity(0.78))
                        }
                        .padding(.bottom, activeItem.meaning.isEmpty ? 18 : 8)

                        // French Meaning right on screen!
                        if !activeItem.meaning.isEmpty {
                            Text("« \(activeItem.meaning) »")
                                .font(.system(size: isWide ? 14 : 12.5, weight: .regular, design: .serif))
                                .italic()
                                .foregroundStyle(material.textTint.opacity(0.54))
                                .multilineTextAlignment(.trailing)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.bottom, 16)
                        }

                        // Massive Classic Serif Counter
                        Text("\(displayCycleCount)")
                            .font(.system(size: isWide ? 104 : 84, weight: .regular, design: .serif))
                            .foregroundStyle(material.textTint)
                            .contentTransition(.numericText())
                            .animation(.easeOut(duration: 0.16), value: displayCycleCount)
                            .padding(.bottom, 6)

                        // Target caption
                        Text(activeItem.target > 0 ? "SUR \(activeItem.target)" : "LIBRE")
                            .font(.system(size: 12, weight: .medium))
                            .tracking(2.2)
                            .foregroundStyle(material.textTint.opacity(0.56))
                            .padding(.bottom, 14)

                        // 3 Progression Diamonds (◆ ◇ ◇)
                        HStack(spacing: 8) {
                            ForEach(0..<3, id: \.self) { idx in
                                let filled = idx < completedDiamondsCount
                                Rectangle()
                                    .fill(filled ? material.accentColor : Color.clear)
                                    .frame(width: 8, height: 8)
                                    .overlay(
                                        Rectangle()
                                            .stroke(
                                                filled ? material.accentColor : material.textTint.opacity(0.45),
                                                lineWidth: 1.0
                                            )
                                    )
                                    .rotationEffect(.degrees(45))
                                    .animation(.spring(response: 0.30, dampingFraction: 0.72), value: filled)
                            }
                        }
                        .padding(.bottom, 12)

                        if totalAllDhikrs > 0 {
                            Text(sunnahMode ? "\(totalAllDhikrs) / 100" : "\(totalAllDhikrs) AU TOTAL")
                                .font(.system(size: 11, weight: .medium))
                                .tracking(2.0)
                                .foregroundStyle(material.textTint.opacity(0.42))
                        }

                        if sunnahMode && sunnahFinished {
                            Button {
                                restartSunnahSequence()
                            } label: {
                                Label("Recommencer (99+1)", systemImage: "arrow.counterclockwise")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(.black)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(material.accentColor, in: Capsule())
                            }
                            .padding(.top, 14)
                        }

                        Spacer()
                    }
                    .frame(width: geo.size.width * (isWide ? 0.48 : 0.56), alignment: .trailing)
                    .padding(.leading, 18)
                    .contentShape(Rectangle())
                    // Feature 5: Horizontal swipe on text column switches Dhikr smoothly!
                    .gesture(
                        DragGesture(minimumDistance: 36, coordinateSpace: .local)
                            .onEnded { val in
                                guard !sunnahMode && !eyesClosedMode else { return }
                                if abs(val.translation.width) > abs(val.translation.height) * 1.4 {
                                    shiftDhikr(by: val.translation.width < 0 ? 1 : -1)
                                }
                            }
                    )

                    Spacer()
                }
                .opacity(eyesClosedMode ? 0.14 : 1.0)
                .animation(.easeInOut(duration: 0.35), value: eyesClosedMode)

                // Feature 2: Full-screen invisible tap/swipe-down canvas when "Yeux fermés / Mosquée" mode is ON!
                if eyesClosedMode {
                    Color.black.opacity(0.001)
                        .ignoresSafeArea()
                        .onTapGesture {
                            externalTapToken += 1
                        }
                        .gesture(
                            DragGesture(minimumDistance: 28)
                                .onEnded { val in
                                    if val.translation.height > 24 {
                                        externalTapToken += 1
                                    }
                                }
                        )
                }

                // 4. Discreet Studio Controls (Top & Bottom)
                VStack {
                    HStack(spacing: 8) {
                        Button {
                            onClose(counts, activeId)
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(material.textTint.opacity(eyesClosedMode ? 0.35 : 0.78))
                                .frame(width: 38, height: 38)
                                .background(Color.white.opacity(eyesClosedMode ? 0.04 : 0.08), in: Circle())
                        }
                        .accessibilityLabel("Fermer le Tasbih")

                        // Feature 1: Sunnah "Après la prière (99+1)" 1-Tap Toggle!
                        if !eyesClosedMode {
                            Button {
                                withAnimation(.spring(response: 0.30, dampingFraction: 0.85)) {
                                    if sunnahMode {
                                        sunnahMode = false
                                    } else {
                                        sunnahMode = true
                                        sunnahStepIndex = 0
                                        sunnahStepCount = 0
                                        sunnahFinished = false
                                    }
                                }
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: "moon.stars.fill")
                                        .font(.system(size: 11, weight: .bold))
                                    Text("Après prière")
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .lineLimit(1)
                                }
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(sunnahMode ? .black : material.textTint.opacity(0.80))
                                .padding(.horizontal, 11)
                                .frame(height: 34)
                                .background(
                                    sunnahMode ? material.accentColor : Color.white.opacity(0.08),
                                    in: Capsule()
                                )
                            }
                        }

                        Spacer()

                        HStack(spacing: 8) {
                            // Feature 2: "Yeux fermés / Mosquée" Discreet Mode Toggle
                            Button {
                                withAnimation(.easeInOut(duration: 0.30)) {
                                    eyesClosedMode.toggle()
                                }
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: eyesClosedMode ? "eye.slash.fill" : "eye")
                                        .font(.system(size: 13, weight: .semibold))
                                    if eyesClosedMode {
                                        Text("Mosquée")
                                            .font(.system(size: 11, weight: .bold))
                                            .lineLimit(1)
                                    }
                                }
                                .fixedSize(horizontal: true, vertical: false)
                                .foregroundStyle(eyesClosedMode ? material.accentColor.opacity(0.75) : material.textTint.opacity(0.72))
                                .padding(.horizontal, eyesClosedMode ? 10 : 0)
                                .frame(width: eyesClosedMode ? nil : 36, height: 36)
                                .background(Color.white.opacity(eyesClosedMode ? 0.06 : 0.08), in: Capsule())
                            }
                            .accessibilityLabel("Mode Yeux fermés / Mosquée")

                            if !eyesClosedMode {
                                if previousCounts != nil && !sunnahMode {
                                    Button {
                                        if let prev = previousCounts {
                                            counts = prev
                                            previousCounts = nil
                                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                        }
                                    } label: {
                                        Image(systemName: "arrow.uturn.backward")
                                            .font(.system(size: 13.5, weight: .semibold))
                                            .foregroundStyle(material.textTint.opacity(0.70))
                                            .frame(width: 36, height: 36)
                                            .background(Color.white.opacity(0.08), in: Circle())
                                    }
                                }

                                Button {
                                    soundEnabled.toggle()
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                } label: {
                                    Image(systemName: soundEnabled ? "speaker.wave.2.fill" : "speaker.slash.fill")
                                        .font(.system(size: 13.5, weight: .semibold))
                                        .foregroundStyle(soundEnabled ? material.accentColor : material.textTint.opacity(0.45))
                                        .frame(width: 36, height: 36)
                                        .background(Color.white.opacity(0.08), in: Circle())
                                }

                                Button {
                                    if sunnahMode {
                                        restartSunnahSequence()
                                    } else {
                                        previousCounts = counts
                                        counts[activeItem.id] = 0
                                    }
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                } label: {
                                    Image(systemName: "arrow.counterclockwise")
                                        .font(.system(size: 13.5, weight: .semibold))
                                        .foregroundStyle(material.textTint.opacity(0.70))
                                        .frame(width: 36, height: 36)
                                        .background(Color.white.opacity(0.08), in: Circle())
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 10)

                    Spacer()

                    if eyesClosedMode {
                        Text("Mode Mosquée · Touche n'importe où · Vibrations 11 / 22 / 33")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(material.textTint.opacity(0.28))
                            .padding(.bottom, 22)
                            .allowsHitTesting(false)
                    } else {
                        // Bottom-left: 6-Material Studio Showcase Pill!
                        HStack {
                            Button {
                                showMaterialShowcase = true
                            } label: {
                                HStack(spacing: 8) {
                                    HStack(spacing: -4) {
                                        ForEach(TasbihMaterial.allCases.prefix(4)) { m in
                                            Circle()
                                                .fill(m.accentColor)
                                                .frame(width: 11, height: 11)
                                                .overlay(Circle().stroke(.black, lineWidth: 1.2))
                                        }
                                    }
                                    Text(material.title)
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(material.textTint.opacity(0.84))
                                }
                                .padding(.horizontal, 13)
                                .padding(.vertical, 8)
                                .background(Color.white.opacity(0.08), in: Capsule())
                                .overlay(Capsule().stroke(material.accentColor.opacity(0.30), lineWidth: 1))
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 18)
                        .padding(.bottom, 16)
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
        .sheet(isPresented: $showDhikrPicker) {
            dhikrPickerSheet
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .fullScreenCover(isPresented: $showMaterialShowcase) {
            TasbihMaterialShowcaseSheet(selected: Binding(
                get: { material },
                set: { materialRaw = $0.rawValue }
            ))
        }
    }

    // MARK: - Actions & Transitions

    private func handleBeadAdvance() {
        if sunnahMode {
            if sunnahFinished {
                restartSunnahSequence()
                return
            }
            let stage = Self.sunnahStages[sunnahStepIndex]
            sunnahStepCount += 1
            // Also keep the Home screen counts in sync for SubhanAllah / Alhamdulillah / Allahu Akbar!
            if items.contains(where: { $0.id == stage.id }) {
                counts[stage.id] = (counts[stage.id] ?? 0) + 1
            }

            if sunnahStepCount >= stage.target {
                triggerCompletionHalo()
                if sunnahStepIndex + 1 < Self.sunnahStages.count {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.38) {
                        withAnimation(.easeInOut(duration: 0.30)) {
                            sunnahStepIndex += 1
                            sunnahStepCount = 0
                        }
                    }
                } else {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.80)) {
                        sunnahFinished = true
                    }
                }
            }
        } else {
            previousCounts = counts
            counts[activeItem.id] = currentCount + 1
        }
    }

    private func restartSunnahSequence() {
        withAnimation(.easeInOut(duration: 0.25)) {
            sunnahStepIndex = 0
            sunnahStepCount = 0
            sunnahFinished = false
        }
    }

    private func shiftDhikr(by delta: Int) {
        guard let idx = items.firstIndex(where: { $0.id == activeId }), items.count > 1 else { return }
        let nextIdx = (idx + delta + items.count) % items.count
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        withAnimation(.easeInOut(duration: 0.22)) {
            activeId = items[nextIdx].id
        }
    }

    private func triggerCompletionHalo() {
        withAnimation(.easeOut(duration: 0.28)) {
            completionHaloOpacity = 1.0
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) {
            withAnimation(.easeInOut(duration: 0.90)) {
                completionHaloOpacity = 0.0
            }
        }
    }

    // MARK: - Dhikr Selector Sheet

    private var dhikrPickerSheet: some View {
        NavigationStack {
            List {
                Section {
                    Button {
                        showDhikrPicker = false
                        withAnimation {
                            sunnahMode = true
                            sunnahStepIndex = 0
                            sunnahStepCount = 0
                            sunnahFinished = false
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "moon.stars.fill")
                                .font(.system(size: 18))
                                .foregroundStyle(material.accentColor)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Séquence « Après la prière » (99 + 1)")
                                    .font(.system(size: 15, weight: .bold))
                                    .foregroundStyle(.white)
                                Text("SubhanAllah 33 → Alhamdulillah 33 → Allahu Akbar 33 → Tahlil 1")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                    .listRowBackground(material.accentColor.opacity(0.14))
                }

                Section("Tes invocations de l'accueil") {
                    ForEach(items) { item in
                        let c = counts[item.id] ?? 0
                        let isSelected = !sunnahMode && item.id == activeId
                        Button {
                            sunnahMode = false
                            activeId = item.id
                            showDhikrPicker = false
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.label)
                                        .font(.system(size: 15, weight: .bold))
                                        .foregroundStyle(isSelected ? material.accentColor : .white)
                                    if !item.meaning.isEmpty {
                                        Text(item.meaning)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(2)
                                    }
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(item.arabic)
                                        .font(.system(size: 17, weight: .semibold))
                                        .foregroundStyle(material.textTint)
                                        .lineLimit(1)
                                    Text(item.target > 0 ? "\(c) / \(item.target)" : "\(c)")
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(isSelected ? material.accentColor : .secondary)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .listRowBackground(isSelected ? material.accentColor.opacity(0.14) : Color(white: 0.08))
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.black.ignoresSafeArea())
            .navigationTitle("Choisir un Dhikr")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { showDhikrPicker = false }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

// MARK: - 6-Material Studio Gallery Showcase (2 Pages × 3 Live 3D Strands Side-by-Side!)

struct TasbihMaterialShowcaseSheet: View {
    @Binding var selected: TasbihMaterial
    @Environment(\.dismiss) private var dismiss
    @State private var galleryPage = 0

    private let pages: [[TasbihMaterial]] = [
        [.oliveWood, .amber, .turquoise],
        [.onyxGold, .emeraldJade, .ivoryPearl]
    ]

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Choisir les perles")
                            .font(.system(size: 19, weight: .semibold, design: .serif))
                            .foregroundStyle(Color(red: 0.92, green: 0.87, blue: 0.78))
                        Text(galleryPage == 0 ? "Collection Classique (1/2) · Glisser →" : "Collection Précieuse (2/2) · ← Glisser")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.white.opacity(0.45))
                    }
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(.white.opacity(0.75))
                            .frame(width: 34, height: 34)
                            .background(Color.white.opacity(0.10), in: Circle())
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 14)

                TabView(selection: $galleryPage) {
                    ForEach(0..<pages.count, id: \.self) { pIdx in
                        HStack(spacing: 0) {
                            ForEach(pages[pIdx]) { mat in
                                let isChosen = (selected == mat)
                                VStack(spacing: 10) {
                                    ZStack {
                                        Tasbih3DSceneView(
                                            material: mat,
                                            count: 34,
                                            target: 33,
                                            soundEnabled: false,
                                            strandOffsetX: 0.0,
                                            enableGyroscope: false,
                                            onAdvanceBead: {}
                                        )
                                        .allowsHitTesting(false)

                                        VStack {
                                            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                                                .frame(height: 60)
                                            Spacer()
                                            LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                                                .frame(height: 60)
                                        }
                                        .allowsHitTesting(false)
                                    }
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                    .contentShape(Rectangle())
                                    .onTapGesture {
                                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                        selected = mat
                                        dismiss()
                                    }

                                    VStack(spacing: 4) {
                                        Text(mat.title)
                                            .font(.system(size: 13.5, weight: .bold))
                                            .foregroundStyle(isChosen ? mat.accentColor : .white.opacity(0.84))
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.8)

                                        Circle()
                                            .fill(isChosen ? mat.accentColor : Color.clear)
                                            .frame(width: 8, height: 8)
                                            .overlay(Circle().stroke(mat.accentColor.opacity(0.65), lineWidth: 1))
                                    }
                                    .padding(.bottom, 34)
                                    .onTapGesture {
                                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                        selected = mat
                                        dismiss()
                                    }
                                }
                            }
                        }
                        .tag(pIdx)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .always))
            }
        }
        .preferredColorScheme(.dark)
        .onAppear {
            if pages[1].contains(selected) {
                galleryPage = 1
            }
        }
    }
}
