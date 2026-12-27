import UIKit
import WebKit

/// The whole app: one web view showing the bundled quizmill build, and
/// around it the things that make it an app rather than a page — a launch
/// that hands over to the first screen, a status-bar strip that is always
/// the page's own colour, haptics, sound and confetti for the moments the
/// web app announces (Web/boot.js), plus what a browser tab gives for free
/// and a bare web view does not: dialogs, downloads, links that leave.
///
/// Everything a learner does is stored by the web app itself
/// (localStorage in the web view's persistent data store).
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private let confetti = ConfettiView()
    private let feedback = Feedback()
    private var splash: UIImageView?
    private var downloads: [WKDownload: URL] = [:]
    private var darkChrome = true

    private var startURL: URL { URL(string: AssetSchemeHandler.origin + "/")! }

    override var preferredStatusBarStyle: UIStatusBarStyle { darkChrome ? .lightContent : .darkContent }

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            AssetSchemeHandler(), forURLScheme: AssetSchemeHandler.scheme
        )
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let content = configuration.userContentController
        content.add(WeakMessageHandler(self), name: "quizmill")
        content.addUserScript(WKUserScript(
            source: Self.cssHandover(Self.resource("boot", "css")) + Self.resource("boot", "js"),
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        // The bottom tab bar pads itself by env(safe-area-inset-bottom)
        // (viewport-fit=cover), so the scroll view must not inset it again.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        // Hidden until the first screen is ready; the splash covers the wait.
        webView.alpha = 0
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif

        // The web view starts BELOW the status bar and runs to the bottom
        // edge. The web app pads its bottom for the home indicator but not
        // its top — in a browser or an installed web app the status bar is
        // never over the page. The strip left above it is this container,
        // kept the page's own background colour (`chrome` messages), so
        // the screen reads as one surface edge to edge.
        let container = UIView()
        container.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        confetti.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        container.addSubview(confetti)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            confetti.topAnchor.constraint(equalTo: container.topAnchor),
            confetti.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            confetti.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            confetti.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        ])

        // The same icon, in the same place, as the system launch screen
        // (Info.plist UILaunchScreen) — so launch → app is one continuous
        // picture until `reveal` sends it off.
        if let image = UIImage(named: "Splash") {
            let splash = UIImageView(image: image)
            splash.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(splash)
            NSLayoutConstraint.activate([
                splash.centerXAnchor.constraint(equalTo: container.centerXAnchor),
                splash.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            ])
            self.splash = splash
        }
        view = container
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.load(URLRequest(url: startURL))
        // Whatever happens to the first load, never sit on the splash.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.reveal() }

        Updater.shared.check(force: true)
        let center = NotificationCenter.default
        center.addObserver(
            self, selector: #selector(didEnterBackground),
            name: UIApplication.didEnterBackgroundNotification, object: nil
        )
        center.addObserver(
            self, selector: #selector(willEnterForeground),
            name: UIApplication.willEnterForegroundNotification, object: nil
        )
    }

    // MARK: Over-the-air updates

    private var backgroundedAt: Date?

    @objc private func didEnterBackground() {
        backgroundedAt = Date()
    }

    /// Back in the foreground. A newer web build that finished downloading
    /// is switched to here, but only after a real break (five minutes) —
    /// never under someone who just glanced at a message mid-question.
    @objc private func willEnterForeground() {
        let away = backgroundedAt.map { Date().timeIntervalSince($0) } ?? 0
        if away > 5 * 60, WebFiles.shared.hasStagedBuild, WebFiles.shared.activate() {
            webView.load(URLRequest(url: startURL))
        }
        Updater.shared.check()
    }

    // MARK: Launch

    private var revealed = false
    private var pageColour: UIColor?

    /// The first screen is ready: the icon swells and fades, the page
    /// fades up underneath, and the strip behind the status bar turns
    /// from the launch colour to the page's.
    private func reveal() {
        guard !revealed else { return }
        revealed = true
        UIView.animate(withDuration: 0.5, delay: 0, options: [.curveEaseOut]) {
            self.webView.alpha = 1
            self.splash?.alpha = 0
            self.splash?.transform = CGAffineTransform(scaleX: 1.35, y: 1.35)
            self.applyChrome()
        } completion: { _ in
            self.splash?.removeFromSuperview()
            self.splash = nil
        }
    }

    private func applyChrome() {
        guard let colour = pageColour else { return }
        view.backgroundColor = colour
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        colour.getRed(&red, green: &green, blue: &blue, alpha: nil)
        darkChrome = (0.299 * red + 0.587 * green + 0.114 * blue) < 0.5
        setNeedsStatusBarAppearanceUpdate()
        // Native dialogs and the share sheet follow the page, not the
        // system setting — the web app has its own light/dark switch.
        view.window?.overrideUserInterfaceStyle = darkChrome ? .dark : .light
    }

    // MARK: Messages from boot.js

    fileprivate func handle(_ body: Any) {
        guard let message = body as? [String: Any], let type = message["type"] as? String else { return }
        switch type {
        case "chrome":
            guard let text = message["colour"] as? String, let colour = Self.colour(css: text) else { return }
            pageColour = colour
            if revealed { UIView.animate(withDuration: 0.25) { self.applyChrome() } }
        case "tap":
            feedback.tap()
        case "moment":
            guard let kind = (message["kind"] as? String).flatMap(Feedback.Moment.init(rawValue:)) else { return }
            feedback.play(kind)
            switch kind {
            case .correct:
                let x = message["x"] as? Double ?? Double(webView.bounds.midX)
                let y = message["y"] as? Double ?? Double(webView.bounds.midY)
                confetti.burst(at: webView.convert(CGPoint(x: x, y: y), to: confetti))
            case .sticker, .finish:
                confetti.shower()
            case .wrong:
                break
            }
        default:
            break
        }
    }

    /// `rgb(r, g, b)`, `rgba(r, g, b, a)` or `color(srgb r g b)` — what
    /// getComputedStyle reports for a background colour.
    static func colour(css: String) -> UIColor? {
        let unit = css.hasPrefix("color(")
        let numbers = css
            .components(separatedBy: CharacterSet(charactersIn: "0123456789.").inverted)
            .compactMap(Double.init)
        guard numbers.count >= 3 else { return nil }
        let scale = unit ? 1.0 : 255.0
        return UIColor(
            red: CGFloat(numbers[0] / scale), green: CGFloat(numbers[1] / scale),
            blue: CGFloat(numbers[2] / scale), alpha: 1
        )
    }

    // MARK: Injected resources

    private static func resource(_ name: String, _ ext: String) -> String {
        guard let url = Bundle.main.url(forResource: name, withExtension: ext),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return text
    }

    /// boot.css as a JavaScript string for boot.js to add to the page.
    private static func cssHandover(_ css: String) -> String {
        let literal = (try? JSONSerialization.data(withJSONObject: [css]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return "window.__QUIZMILL_NATIVE_CSS__ = \(literal)[0];\n"
    }

    private func isAppURL(_ url: URL) -> Bool {
        url.scheme == AssetSchemeHandler.scheme || url.scheme == "about" || url.scheme == "blob"
            || url.scheme == "data"
    }

    private func present(_ alert: UIAlertController) {
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(alert, animated: true)
    }
}

/// WKUserContentController retains its message handlers, and the web view
/// retains the controller — a direct reference would keep the view
/// controller alive forever.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var owner: WebViewController?

    init(_ owner: WebViewController) { self.owner = owner }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handle(message.body)
    }
}

// MARK: - Navigation

extension WebViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        preferences: WKWebpagePreferences,
        decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
    ) {
        guard let url = action.request.url else {
            decisionHandler(.cancel, preferences)
            return
        }
        // `<a download>` (the progress export) and anything else WebKit
        // flags as a download.
        if action.shouldPerformDownload {
            decisionHandler(.download, preferences)
            return
        }
        // A page of the app, or a frame inside one: load it here.
        if isAppURL(url) || action.targetFrame?.isMainFrame == false {
            decisionHandler(.allow, preferences)
            return
        }
        // Anything else (a source link, the privacy page, mailto:) leaves
        // the app; the learner comes back to exactly where they were.
        UIApplication.shared.open(url)
        decisionHandler(.cancel, preferences)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    /// iOS kills the web content process of a backgrounded app under memory
    /// pressure, leaving a blank view. Progress is already on disk, so
    /// loading the page again is a full recovery.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // A beat for the page to hydrate and report its colour, so the
        // splash hands over to a finished screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in self?.reveal() }
        #if DEBUG
        SmokeTest.pageDidFinish(webView)
        #endif
    }
}

// MARK: - Dialogs and new windows

extension WebViewController: WKUIDelegate {
    /// `target="_blank"` and window.open: there is only one window, so an
    /// app page loads in it and anything else opens outside.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url {
            if isAppURL(url) { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    // Without these three, alert() is silent, confirm() answers false and
    // prompt() answers null — so "Delete this sheet?" could never be agreed to.

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?, initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        present(alert)
    }
}

// MARK: - Downloads

extension WebViewController: WKDownloadDelegate {
    /// A download has no Downloads folder to land in here, so it is saved
    /// to a temporary file and handed to the share sheet (Save to Files,
    /// AirDrop, Mail…).
    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse,
        suggestedFilename: String, completionHandler: @escaping (URL?) -> Void
    ) {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let name = suggestedFilename.isEmpty ? "download" : suggestedFilename
        let destination = directory.appendingPathComponent(name)
        downloads[download] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: download) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        // iPad shows it as a popover and needs an anchor.
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(
            x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0
        )
        sheet.popoverPresentationController?.permittedArrowDirections = []
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: download)
    }
}
