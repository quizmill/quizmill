import UIKit
import WebKit

/// The whole app: one full-screen web view showing the bundled quizmill
/// build. Everything a learner does is stored by the web app itself
/// (localStorage / IndexedDB in the web view's persistent data store), so
/// the shell's job is only what a browser tab gets for free and a bare
/// web view does not — dialogs, downloads, links that leave the app.
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private var downloads: [WKDownload: URL] = [:]

    private var startURL: URL { URL(string: AssetSchemeHandler.origin + "/")! }

    override func loadView() {
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)

        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            AssetSchemeHandler(root: webRoot), forURLScheme: AssetSchemeHandler.scheme
        )
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.userContentController.addUserScript(
            WKUserScript(source: Self.bootScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        // The bottom tab bar pads itself by env(safe-area-inset-bottom)
        // (viewport-fit=cover), so the scroll view must not inset it again.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        // Paint the launch colour until the first frame, not a white flash.
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif

        // The web view starts BELOW the status bar and runs to the bottom
        // edge. The web app pads its bottom for the home indicator but not
        // its top — in a browser or an installed web app the status bar is
        // never over the page — so a full-screen web view would put the
        // first row under the clock.
        let container = UIView()
        container.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        ])
        view = container
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.load(URLRequest(url: startURL))
    }

    /// Runs before any page script. `navigator.standalone` is how the web
    /// app recognises an installed copy (it hides "add to home screen" and
    /// treats unlock links as already inside the app); `__QUIZMILL_NATIVE__`
    /// names the shell for anything that wants to know. The error list is
    /// read back by the simulator smoke test.
    private static let bootScript = """
    (function () {
      try { Object.defineProperty(navigator, 'standalone', { get: function () { return true; } }); } catch (e) {}
      window.__QUIZMILL_NATIVE__ = { platform: 'ios' };
      window.__QUIZMILL_ERRORS__ = [];
      window.addEventListener('error', function (e) {
        window.__QUIZMILL_ERRORS__.push(String(e.message || e.type) + ' @ ' + (e.filename || (e.target && (e.target.src || e.target.href)) || ''));
      }, true);
      window.addEventListener('unhandledrejection', function (e) {
        window.__QUIZMILL_ERRORS__.push('unhandledrejection: ' + String(e.reason && e.reason.message || e.reason));
      });
    })();
    """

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
