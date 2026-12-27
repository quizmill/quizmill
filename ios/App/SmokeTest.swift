#if DEBUG
import Foundation
import WebKit

/// Simulator smoke test (debug builds only, and only when launched with
/// QUIZMILL_SMOKE set): walk a list of routes with real page loads and
/// write what each one looked like to Documents/smoke.json, where CI reads
/// it back with `simctl get_app_container`. The questions it answers are
/// the ones a web view can get wrong and a browser cannot: does a route
/// load its OWN page, did any script or asset fail, is storage there.
enum SmokeTest {
    private static var remaining: [String] = {
        guard let list = ProcessInfo.processInfo.environment["QUIZMILL_SMOKE"], !list.isEmpty else { return [] }
        return list.split(separator: ",").map(String.init)
    }()
    private static var started = false
    private static var results: [[String: Any]] = []

    private static let probe = """
    (function () {
      var storage = false;
      try { localStorage.setItem('quizmill.smoke', '1'); storage = localStorage.getItem('quizmill.smoke') === '1'; } catch (e) {}
      return JSON.stringify({
        href: location.href,
        title: document.title,
        h1: (document.querySelector('h1') || {}).textContent || '',
        textLength: document.body.innerText.length,
        text: document.body.innerText.slice(0, 400),
        secureContext: window.isSecureContext,
        subtle: !!(window.crypto && window.crypto.subtle),
        localStorage: storage,
        indexedDB: !!window.indexedDB,
        serviceWorker: 'serviceWorker' in navigator,
        speechSynthesis: 'speechSynthesis' in window,
        share: !!navigator.share,
        standalone: navigator.standalone === true,
        hydrated: !!document.querySelector('[data-smoke-hydrated]') || Object.keys(document.body).some(function (k) { return k.indexOf('__react') === 0; }) || Array.prototype.some.call(document.querySelectorAll('button,a'), function (el) { return Object.keys(el).some(function (k) { return k.indexOf('__react') === 0; }); }),
        errors: window.__QUIZMILL_ERRORS__ || []
      });
    })()
    """

    static func pageDidFinish(_ webView: WKWebView) {
        if !started {
            guard !remaining.isEmpty else { return }
            started = true
        }
        // Give the page time to hydrate and settle before looking at it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            webView.evaluateJavaScript(probe) { value, error in
                if let json = value as? String,
                   let object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] {
                    results.append(object)
                } else {
                    results.append(["error": String(describing: error)])
                }
                write(done: false)
                next(webView)
            }
        }
    }

    private static func next(_ webView: WKWebView) {
        guard !remaining.isEmpty else {
            write(done: true)
            return
        }
        let path = remaining.removeFirst()
        if path == "/" && results.count == 1 {
            // The launch page was the first result; don't load it twice.
            next(webView)
            return
        }
        webView.load(URLRequest(url: URL(string: AssetSchemeHandler.origin + path)!))
    }

    private static func write(done: Bool) {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let payload: [String: Any] = ["done": done, "pages": results]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: documents.appendingPathComponent("smoke.json"))
        }
    }
}
#endif
