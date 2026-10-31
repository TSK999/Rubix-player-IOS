import UIKit
import WebKit
import Capacitor
import RubixShellCore

enum RubixSettings {
    private static let shared = Result<PreferencesStore, Error> {
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                              appropriateFor: nil, create: true)
        return try PreferencesStore(url: root.appendingPathComponent("Rubix/native-settings.json"))
    }
    static func store() throws -> PreferencesStore { try shared.get() }
}

final class RubixViewController: CAPBridgeViewController {
    private var saved: ShellSettings?
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        saved = try? RubixSettings.store().load()
        if let payload = saved?.launchPayload,
           let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
           let json = String(data: data, encoding: .utf8) {
            // Add after Capacitor installs its content controller, before the first document.
            let script = """
            (() => {
              if (window.top !== window || location.protocol !== 'capacitor:' || location.hostname !== 'rubix.local') return;
              Object.defineProperty(window, '__RUBIX_STARTUP__', { value: \(json), writable: false, configurable: false });
            })();
            """
            configuration.userContentController.addUserScript(WKUserScript(source: script,
                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        return super.webView(with: frame, configuration: configuration)
    }
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RubixShellPlugin())
        applyAppearance(saved?.appearance)
    }
    func applyAppearance(_ appearance: [String: Any]?) {
        let hex = appearance?["background"] as? String ?? "#191919"
        let number = UInt32(hex.dropFirst(), radix: 16) ?? 0x191919
        let r = CGFloat((number >> 16) & 255) / 255, g = CGFloat((number >> 8) & 255) / 255, b = CGFloat(number & 255) / 255
        let color = UIColor(red: r, green: g, blue: b, alpha: 1)
        webView?.isOpaque = false
        view.backgroundColor = color
        webView?.backgroundColor = color
        webView?.scrollView.backgroundColor = color
        statusBarStyle = (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.5 ? .darkContent : .lightContent
        setNeedsStatusBarAppearanceUpdate()
    }
}
