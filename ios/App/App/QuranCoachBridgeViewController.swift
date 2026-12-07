import Capacitor
import SwiftUI
import UIKit

final class QuranCoachBridgeViewController: CAPBridgeViewController {
    static var pendingWidgetPath: String?
    private var isVisible = false
    private let layoutPlugin = QuranCoachLayoutPlugin()

    // Let Duo use its compact system bar on the appropriate edge. The web
    // shell respects the corresponding safe insets; immersion hides status.
    @available(iOS 27.1, *)
    override var preferredVerticalBarBehavior: UIVerticalBarBehavior { .automatic }

    override func capacitorDidLoad() {
        // Match the PWA's edge-to-edge viewport. Native inset adjustment moves
        // even fixed HTML controls when the document reaches a scroll boundary.
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        webView?.scrollView.contentInset = .zero
        webView?.scrollView.bounces = false
        webView?.scrollView.alwaysBounceVertical = false
        webView?.scrollView.alwaysBounceHorizontal = false
        bridge?.registerPluginInstance(QuranCoachCarPlugin())
        bridge?.registerPluginInstance(SpeechRecognition())
        bridge?.registerPluginInstance(QuranLabVoicePlugin())
        bridge?.registerPluginInstance(NativeMushafPlugin())
        bridge?.registerPluginInstance(layoutPlugin)
        let args = ProcessInfo.processInfo.arguments
        if let idx = args.firstIndex(of: "-qcStartPath"), idx + 1 < args.count {
            Self.pendingWidgetPath = args[idx + 1]
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutPlugin.layoutDidChange()
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in
            // Query again after UIKit and the WKWebView finish rotating together.
            self?.layoutPlugin.layoutDidChange()
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        layoutPlugin.layoutDidChange()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        isVisible = true
        openPendingWidgetPath()
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-qcOpenTasbih"), presentedViewController == nil {
            let root = NativeTasbihView(items: [], initialId: "subhanallah", initialCounts: ["subhanallah": 30]) { [weak self] _, _ in
                self?.dismiss(animated: true)
            }
            let hc = UIHostingController(rootView: root)
            hc.overrideUserInterfaceStyle = .dark
            hc.modalPresentationStyle = .overFullScreen
            present(hc, animated: false)
        }
    }

    func openWidgetPath(_ path: String) {
        Self.pendingWidgetPath = path
        if isVisible { openPendingWidgetPath() }
    }

    private func openPendingWidgetPath() {
        guard let path = Self.pendingWidgetPath,
              let base = bridge?.config.appStartServerURL,
              let destination = QuranCoachWidgetRoute.appURL(base: base, path: path) else { return }
        Self.pendingWidgetPath = nil
        webView?.load(URLRequest(url: destination))
    }
}

/// Only UIKit's active reserved regions identify a physical fold. No device-name
/// or orientation inference is used, and older iOS releases return empty regions.
@objc(QuranCoachLayoutPlugin)
final class QuranCoachLayoutPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "QuranCoachLayoutPlugin"
    let jsName = "QuranCoachLayout"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getLayout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setImmersive", returnType: CAPPluginReturnPromise)
    ]
    private var lastSnapshot: NSDictionary?

    @objc func getLayout(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            call.resolve(self?.snapshot() ?? [:])
        }
    }

    @objc func setImmersive(_ call: CAPPluginCall) {
        let hidden = call.getBool("hidden") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? CAPBridgeViewController else {
                call.reject("Reader controller unavailable"); return
            }
            controller.setStatusBarVisible(!hidden)
            // Status may change without changing the WKWebView's bounds or
            // safe insets. Refresh reserved regions after UIKit's transition,
            // including a return from the full-screen reader to another menu.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                self?.layoutDidChange()
            }
            call.resolve()
        }
    }

    func layoutDidChange() {
        guard bridge != nil else { return }
        let value = snapshot()
        let comparable = value as NSDictionary
        guard lastSnapshot?.isEqual(comparable) != true else { return }
        lastSnapshot = comparable
        notifyListeners("layoutChanged", data: value)
    }

    private func snapshot() -> JSObject {
        guard let content = bridge?.webView else { return [:] }
        var divisions: [JSObject] = []
        var occlusions: [JSObject] = []
        if #available(iOS 27.1, *) {
            func frames(_ kind: UIView.ReservedRegion.Kind) -> [JSObject] {
                content.reservedRegions(kind: kind).filter(\.isActive).map { region in
                    let frame = region.frame
                    return ["x": Double(frame.minX), "y": Double(frame.minY),
                            "width": Double(frame.width), "height": Double(frame.height)]
                }
            }
            divisions = frames(.division)
            occlusions = frames(.occlusion)
        }
        let statusFrame = content.convert(content.window?.windowScene?.statusBarManager?.statusBarFrame ?? .zero, from: nil)
        return ["width": Double(content.bounds.width), "height": Double(content.bounds.height),
                "divisions": divisions, "occlusions": occlusions,
                "statusBar": ["x": Double(statusFrame.minX), "y": Double(statusFrame.minY),
                              "width": Double(statusFrame.width), "height": Double(statusFrame.height)]]
    }
}
