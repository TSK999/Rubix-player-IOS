import Foundation
import UIKit
import UniformTypeIdentifiers
import Capacitor
import RubixShellCore

@objc(RubixShellPlugin)
public final class RubixShellPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "RubixShellPlugin"
    public let jsName = "RubixShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "bootstrap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "savePreferences", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveEndpoint", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importDocument", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportDocument", returnType: CAPPluginReturnPromise)
    ]
    private let work = DispatchQueue(label: "com.rubix.player.settings")
    private var observers: [NSObjectProtocol] = []
    private var documentCall: CAPPluginCall?
    public override func load() {
        for (name, active) in [(UIApplication.didBecomeActiveNotification, true), (UIApplication.willResignActiveNotification, false)] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.notifyListeners("appStateChange", data: ["active": active])
            })
        }
    }
    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }
    @objc func bootstrap(_ call: CAPPluginCall) {
        work.async {
            do {
                let state = try RubixSettings.store().load(), info = Bundle.main.infoDictionary ?? [:]
                call.resolve(["schemaVersion": 1, "preferences": state.preferences, "endpoint": state.endpoint,
                              "recoveredPreferences": state.recovered,
                              "capabilities": ["milestone": 1, "nativePlayback": false, "networking": false],
                              "info": ["name": info["CFBundleDisplayName"] as? String ?? "Rubix Player",
                                       "version": info["CFBundleShortVersionString"] as? String ?? "unknown",
                                       "build": info["CFBundleVersion"] as? String ?? "unknown",
                                       "bundleIdentifier": Bundle.main.bundleIdentifier ?? "unknown"]])
            } catch { call.reject("Native settings could not load. Retry startup.") }
        }
    }
    @objc func savePreferences(_ call: CAPPluginCall) {
        guard let preferences = call.getObject("preferences"), let appearance = call.getObject("appearance") else {
            call.reject("Invalid settings data."); return
        }
        work.async {
            do {
                try RubixSettings.store().save(preferences: preferences, appearance: appearance)
                DispatchQueue.main.async { [weak self] in
                    (self?.bridge?.viewController as? RubixViewController)?.applyAppearance(appearance)
                    call.resolve()
                }
            } catch { call.reject("Cannot save native settings. No credentials are accepted in settings files.") }
        }
    }
    @objc func saveEndpoint(_ call: CAPPluginCall) {
        guard let endpoint = call.getString("endpoint") else { call.reject("Enter a server address."); return }
        work.async {
            do { try RubixSettings.store().save(endpoint: endpoint); call.resolve() }
            catch { call.reject("Use the existing Tailscale HTTPS origin on port 8443.") }
        }
    }
    @objc func importDocument(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.documentCall == nil, let controller = self.bridge?.viewController else {
                call.reject("A document operation is already open."); return
            }
            self.documentCall = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json], asCopy: true)
            picker.delegate = self; picker.allowsMultipleSelection = false
            controller.present(picker, animated: true)
        }
    }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        documentCall?.resolve(["data": NSNull()]); documentCall = nil
    }
    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = documentCall else { return }; documentCall = nil
        guard let url = urls.first else { call.resolve(["data": NSNull()]); return }
        work.async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let size = (try url.resourceValues(forKeys: [.fileSizeKey])).fileSize ?? 0
                guard size <= PreferencesStore.maximumBytes else { throw ShellStorageError.oversized }
                let data = try PreferencesStore.readBounded(url)
                guard data.count <= PreferencesStore.maximumBytes,
                      let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw ShellStorageError.invalidSettings }
                call.resolve(["data": object])
            } catch { call.reject("Choose a valid JSON settings or theme file smaller than 256 KB.") }
        }
    }
    @objc func exportDocument(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), ["Rubix-Theme.json", "Rubix-Settings.json"].contains(name),
              let object = call.getObject("data"),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .prettyPrinted]),
              data.count <= PreferencesStore.maximumBytes else { call.reject("Invalid export data."); return }
        do { try RubixSettings.store().validateExport(object, name: name) }
        catch { call.reject("Only credential-free Rubix theme and settings documents can be exported."); return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.documentCall == nil, let controller = self.bridge?.viewController else {
                call.reject("A document operation is already open."); return
            }
            self.documentCall = call
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let file = folder.appendingPathComponent(name)
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                share.popoverPresentationController?.sourceView = controller.view
                share.popoverPresentationController?.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 1, height: 1)
                share.completionWithItemsHandler = { [weak self] _, completed, _, _ in
                    try? FileManager.default.removeItem(at: folder)
                    self?.documentCall = nil; call.resolve(["saved": completed])
                }
                controller.present(share, animated: true)
            } catch { self.documentCall = nil; try? FileManager.default.removeItem(at: folder); call.reject("Cannot create the settings export.") }
        }
    }
}
