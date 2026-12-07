// Clean UIKit & French navigation helpers for NativeMushaf inside Quran Coach main iOS app
import QvpKit
import SwiftUI
import UIKit

struct PageViewRep: UIViewRepresentable {
    let view: QvpPageView
    func makeUIView(context: Context) -> QvpPageView { view }
    func updateUIView(_ uiView: QvpPageView, context: Context) {}
}

struct GoToSheet: View {
    @ObservedObject var m: DemoModel
    @Environment(\.dismiss) private var dismiss
    @State private var ayahKey = ""
    @State private var query = ""

    private var surahs: [QvpAtlasSurah] { m.atlas?.surahs() ?? [] }
    private var filtered: [QvpAtlasSurah] {
        query.isEmpty ? surahs : (m.atlas?.searchSurahs(query) ?? [])
    }

    @ViewBuilder private var ayahSection: some View {
        Section {
            HStack {
                TextField("Verset, ex. 2:255", text: $ayahKey)
                    .keyboardType(.numbersAndPunctuation)
                    .submitLabel(.go)
                    .onSubmit(goAyah)
                Button("Aller", action: goAyah).disabled(ayahKey.isEmpty)
            }
        } footer: {
            Text("Les 604 pages du Mushaf sont disponibles hors ligne. Saisis un verset, choisis un Juz ou recherche une sourate.")
        }
    }

    @ViewBuilder private var juzSection: some View {
        Section("Juz (1 à 30)") {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(1...30, id: \.self) { j in
                        Button("\(j)") { goJuz(j) }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                    }
                }
            }
        }
    }

    @ViewBuilder private func surahRow(_ s: QvpAtlasSurah) -> some View {
        Button {
            m.loadPage(s.page)
            dismiss()
        } label: {
            HStack {
                Text("\(s.number)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .frame(width: 30, alignment: .trailing)
                VStack(alignment: .leading) {
                    Text(s.latin).font(.body)
                    Text("\(s.ayahCount) versets · page \(s.page)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Text(s.arabic).font(.title3)
            }
        }
        .tint(.primary)
    }

    var body: some View {
        NavigationStack {
            List {
                ayahSection
                juzSection
                Section("Sourates") {
                    ForEach(filtered, id: \.number) { s in surahRow(s) }
                }
            }
            .searchable(text: $query, prompt: "Nom ou numéro de sourate")
            .navigationTitle("Aller à…")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fermer") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
    }

    private func goJuz(_ j: Int) {
        guard let d = m.atlas?.juz(j) else { return }
        m.loadPage(d.page)
        dismiss()
    }

    private func goAyah() {
        m.gotoField = ayahKey
        m.goto()
        dismiss()
    }
}
