// Capacitor Bridge Plugin hosting the 100% Native SwiftUI Mushaf & Memorization Suite
// inside the main Quran Coach iOS app (replaces the Web/HTML memorization screens on iOS!)
import Capacitor
import Foundation
import SwiftUI
import UIKit

final class NativeMushafHostingController: UIHostingController<TeacherMushafView> {
    @available(iOS 27.1, *)
    override var preferredVerticalBarBehavior: UIVerticalBarBehavior { .automatic }
}

@objc(NativeMushafPlugin)
final class NativeMushafPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NativeMushafPlugin"
    let jsName = "NativeMushaf"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openTasbih", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getHistory", returnType: CAPPluginReturnPromise)
    ]

    private weak var presentedVC: UIViewController?
    private weak var presentedTasbihVC: UIViewController?
    private var activeCall: CAPPluginCall?
    private var activeTasbihCall: CAPPluginCall?

    @objc func open(_ call: CAPPluginCall) {
        let surah = call.getInt("surah")
        let ayah = call.getInt("ayah")
        let page = call.getInt("page")
        let openIkhtibar = call.getBool("openIkhtibar") ?? false
        let openDashboard = call.getBool("openDashboard") ?? false

        DispatchQueue.main.async { [weak self] in
            guard let self, let host = self.bridge?.viewController else {
                call.reject("ViewController indisponible.")
                return
            }

            if let existing = self.presentedVC {
                existing.dismiss(animated: false)
                self.presentedVC = nil
            }
            self.activeCall = call

            let root = TeacherMushafView(
                initialSurah: surah,
                initialAyah: ayah,
                initialPage: page,
                openIkhtibarOnLaunch: openIkhtibar,
                openDashboardOnLaunch: openDashboard,
                onClose: { [weak self] lastPage, lastSurah, lastAyah in
                    self?.dismissAndResolve(page: lastPage, surah: lastSurah, ayah: lastAyah)
                }
            )
            let hc = NativeMushafHostingController(rootView: root)
            let savedAmb = UserDefaults.standard.string(forKey: "quranCoach.ambiance") ?? "ivory"
            hc.overrideUserInterfaceStyle = (savedAmb == "night") ? .dark : .light
            hc.modalPresentationStyle = .overFullScreen
            hc.modalTransitionStyle = .crossDissolve
            self.presentedVC = hc
            host.present(hc, animated: true)
        }
    }

    @objc func openTasbih(_ call: CAPPluginCall) {
        let initialId = call.getString("initialId") ?? "subhanallah"
        let rawItems = call.getArray("items") as? [[String: Any]] ?? []
        let rawCounts = call.getObject("counts") ?? [:]

        let parsedItems: [TasbihDhikrItem] = rawItems.compactMap { obj in
            guard let id = obj["id"] as? String else { return nil }
            let arabic = (obj["text"] as? String) ?? ""
            let label = (obj["textFr"] as? String) ?? id
            let meaning = (obj["descFr"] as? String) ?? ""
            let target = (obj["target"] as? Int) ?? (obj["target"] as? NSNumber)?.intValue ?? 33
            return TasbihDhikrItem(id: id, arabic: arabic, label: label, meaning: meaning, target: target)
        }

        var parsedCounts: [String: Int] = [:]
        for (k, v) in rawCounts {
            if let n = v as? Int { parsedCounts[k] = n }
            else if let num = v as? NSNumber { parsedCounts[k] = num.intValue }
        }

        DispatchQueue.main.async { [weak self] in
            guard let self, let host = self.bridge?.viewController else {
                call.reject("ViewController indisponible.")
                return
            }
            if let existing = self.presentedTasbihVC {
                existing.dismiss(animated: false)
                self.presentedTasbihVC = nil
            }
            self.activeTasbihCall = call

            let root = NativeTasbihView(
                items: parsedItems,
                initialId: initialId,
                initialCounts: parsedCounts,
                onClose: { [weak self] updatedCounts, lastId in
                    guard let self else { return }
                    let pending = self.activeTasbihCall
                    self.activeTasbihCall = nil
                    if let vc = self.presentedTasbihVC {
                        self.presentedTasbihVC = nil
                        vc.dismiss(animated: true) {
                            pending?.resolve(["counts": updatedCounts, "lastId": lastId])
                        }
                    } else {
                        pending?.resolve(["counts": updatedCounts, "lastId": lastId])
                    }
                }
            )
            let hc = UIHostingController(rootView: root)
            hc.overrideUserInterfaceStyle = .dark
            hc.modalPresentationStyle = .overFullScreen
            hc.modalTransitionStyle = .crossDissolve
            self.presentedTasbihVC = hc
            host.present(hc, animated: true)
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.dismissAndResolve(page: nil, surah: nil, ayah: nil)
            call.resolve(["closed": true])
        }
    }

    @objc func getHistory(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(self.buildHistoryPayload())
        }
    }

    @MainActor
    private func dismissAndResolve(page: Int?, surah: Int?, ayah: Int?) {
        let pending = activeCall
        activeCall = nil
        let payload = buildHistoryPayload(page: page, surah: surah, ayah: ayah)

        if let vc = presentedVC {
            presentedVC = nil
            vc.dismiss(animated: true) {
                pending?.resolve(payload)
            }
        } else {
            pending?.resolve(payload)
        }
    }

    @MainActor
    private func buildHistoryPayload(page: Int? = nil, surah: Int? = nil, ayah: Int? = nil) -> [String: Any] {
        let store = CoachHistoryStore.shared
        var out: [String: Any] = ["closed": true]
        if let page { out["page"] = page }
        if let surah { out["surah"] = surah }
        if let ayah { out["ayah"] = ayah }

        if let data = try? JSONEncoder().encode(store.sessions),
           let json = String(data: data, encoding: .utf8) {
            out["sessionsJson"] = json
        }
        if let data = try? JSONEncoder().encode(Array(store.fsrsCards.values)),
           let json = String(data: data, encoding: .utf8) {
            out["fsrsJson"] = json
        }
        return out
    }
}
