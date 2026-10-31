import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // UIKit may already have created the window/controller from Main.storyboard.
        // Reuse it instead of constructing a second bridge/WKWebView.
        let appWindow = window ?? UIWindow(windowScene: windowScene)
        let controller = (appWindow.rootViewController as? RubixViewController) ?? RubixViewController()
        // Resolve saved colors and install document-start settings before showing WKWebView.
        controller.loadViewIfNeeded()
        appWindow.backgroundColor = controller.view.backgroundColor
        appWindow.rootViewController = controller
        window = appWindow
        appWindow.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
