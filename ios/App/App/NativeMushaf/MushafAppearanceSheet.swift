// Simplified, 100% French Appearance & Mushaf Ornaments Sheet
// Replaces raw developer sliders (DressSheet / SettingsSheet) with clean 1-tap visual presets!
import QvpKit
import SwiftUI

struct MushafAppearanceSheet: View {
    @ObservedObject var mushaf: DemoModel
    @Binding var ambianceRaw: String
    @Binding var duoModeRaw: String
    let isWideDevice: Bool
    let onStyleChanged: () -> Void
    @Environment(\.dismiss) private var dismiss

    private var ambiance: MushafAmbiance { MushafAmbiance(rawValue: ambianceRaw) ?? .ivory }

    private var hasBorder: Bool { mushaf.dressPageFrame >= 0 }
    private var isLineArt: Bool { !mushaf.dressLineArt.isEmpty }

    private func friendlyPresetName(_ raw: String) -> String {
        let lower = raw.lowercased()
        if lower.contains("deluxe") { return "Enluminé Royal" }
        if lower.contains("hafs") { return "Médine Classique" }
        if lower.contains("warsh") { return "Maghrébin (Warsh)" }
        if lower.contains("indo") || lower.contains("pak") { return "Calligraphie Indo-Pak" }
        if lower.contains("qpc") || lower.contains("king") { return "Roi Fahd" }
        return raw.replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "-", with: " ")
            .capitalized
    }

    var body: some View {
        let bg = ambiance.bgColor
        let card = ambiance.cardSurface
        let gold = ambiance.accentGold
        let green = ambiance.emerald

        NavigationStack {
            ZStack {
                bg.ignoresSafeArea()
                ScrollView {
                    VStack(spacing: 16) {
                        // 1. Ambiance Papier (3 visual cards)
                        sectionBox(title: "Ambiance papier", card: card, gold: gold) {
                            HStack(spacing: 10) {
                                ForEach(MushafAmbiance.allCases) { amb in
                                    let active = (amb == ambiance)
                                    Button {
                                        ambianceRaw = amb.rawValue
                                        onStyleChanged()
                                    } label: {
                                        VStack(spacing: 7) {
                                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                                .fill(amb.paperColor)
                                                .frame(height: 44)
                                                .overlay(
                                                    Image(systemName: amb.icon)
                                                        .font(.system(size: 18, weight: .semibold))
                                                        .foregroundStyle(amb.accentGold)
                                                )
                                                .overlay(
                                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                                        .stroke(active ? green : gold.opacity(0.22), lineWidth: active ? 2.2 : 1)
                                                )
                                            Text(amb.title)
                                                .font(.system(size: 11.5, weight: active ? .bold : .semibold))
                                                .foregroundStyle(active ? green : ambiance.primaryText)
                                                .lineLimit(1)
                                                .minimumScaleFactor(0.8)
                                        }
                                        .frame(maxWidth: .infinity)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        // 2. Ornements du Mushaf (1-tap presets + 2 simple toggles — zero complex sliders!)
                        sectionBox(title: "Ornements & cadres du Mushaf", card: card, gold: gold) {
                            let presets = mushaf.dressPresets
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                                // Clean "Épuré (Sans cadre)" preset
                                let isNone = (mushaf.dressAyahMark < 0 && mushaf.dressSurahHeader < 0 && mushaf.dressPageFrame < 0)
                                ornamentChip(
                                    title: "Épuré (Imprimé)",
                                    icon: "doc.plaintext",
                                    active: isNone,
                                    gold: gold,
                                    green: green
                                ) {
                                    mushaf.undress()
                                    onStyleChanged()
                                }

                                ForEach(presets, id: \.style) { preset in
                                    let active = (mushaf.dressStyle == preset.style)
                                    ornamentChip(
                                        title: friendlyPresetName(preset.style),
                                        icon: "seal.fill",
                                        active: active,
                                        gold: gold,
                                        green: green
                                    ) {
                                        mushaf.dressStyle = preset.style
                                        onStyleChanged()
                                    }
                                }
                            }

                            if mushaf.dressAyahMark >= 0 || mushaf.dressSurahHeader >= 0 || mushaf.dressPageFrame >= 0 {
                                Divider().padding(.vertical, 2)

                                Toggle(isOn: Binding(
                                    get: { hasBorder },
                                    set: { show in
                                        if show {
                                            if let firstFrame = mushaf.ornaments?.ofKind(.pageFrame).first {
                                                mushaf.dressPageFrame = firstFrame.index
                                            }
                                        } else {
                                            mushaf.dressPageFrame = -1
                                        }
                                        onStyleChanged()
                                    }
                                )) {
                                    Label("Afficher la bordure extérieure", systemImage: "square.dashed")
                                        .font(.system(size: 13.5, weight: .semibold))
                                }
                                .tint(green)

                                Toggle(isOn: Binding(
                                    get: { isLineArt },
                                    set: { on in
                                        mushaf.dressLineArt = on ? Set(OrnamentKind.allCases) : []
                                        onStyleChanged()
                                    }
                                )) {
                                    Label("Style gravure (trait fin)", systemImage: "pencil.and.outline")
                                        .font(.system(size: 13.5, weight: .semibold))
                                }
                                .tint(green)
                            }
                        }

                        // 3. Taille de calligraphie & Lecture
                        sectionBox(title: "Taille & confort de lecture", card: card, gold: gold) {
                            let stepCount = mushaf.zoomSteps.count
                            if stepCount > 0 {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("Taille du texte")
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                    Picker("Taille", selection: $mushaf.zoomStep) {
                                        Text("Page entière").tag(0)
                                        ForEach(0..<min(stepCount, 3), id: \.self) { i in
                                            Text(["Confort", "Grand", "Très grand"][i]).tag(i + 1)
                                        }
                                    }
                                    .pickerStyle(.segmented)
                                }
                            }

                            Toggle(isOn: $mushaf.hideMarks) {
                                Label("Masquer les voyelles (Tashkil)", systemImage: "textformat.abc.dottedunderline")
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .tint(green)

                            Toggle(isOn: $mushaf.goldAyahMarks) {
                                Label("Numéros de versets dorés", systemImage: "sparkle")
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .tint(green)
                        }

                        // 4. iPhone Duo Adaptation
                        if isWideDevice {
                            sectionBox(title: "iPhone Duo (Charnière)", card: card, gold: gold) {
                                Picker("Mode Duo", selection: $duoModeRaw) {
                                    ForEach(DuoLayoutModePreference.allCases) { mode in
                                        Text(mode.label).tag(mode.rawValue)
                                    }
                                }
                                .pickerStyle(.segmented)

                                Text("En mode Auto Duo : déplié vertical → 1 grande page, déplié paysage → 2 pages ouvertes, demi-plié posé → Mode Pupitre (Mushaf en haut, Sheikh en bas), fermé → 1 page.")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(14)
                }
            }
            .navigationTitle("Apparence & Ornements")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Fermer") { dismiss() }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(gold)
                }
            }
        }
        .preferredColorScheme(ambiance.colorScheme)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    private func sectionBox<Content: View>(title: String, card: Color, gold: Color, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(gold)
            content()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(gold.opacity(0.16), lineWidth: 1))
    }

    private func ornamentChip(title: String, icon: String, active: Bool, gold: Color, green: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Image(systemName: icon)
                    .font(.system(size: 13, weight: .semibold))
                Text(title)
                    .font(.system(size: 12.5, weight: .bold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .foregroundStyle(active ? .white : gold)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 10)
            .padding(.vertical, 10)
            .background(active ? green : gold.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(active ? green : gold.opacity(0.16), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}
