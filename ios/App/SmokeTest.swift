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

    /// Runs in the page as an async function body. `persisted` is what a
    /// PREVIOUS launch left in localStorage (CI launches the app twice:
    /// progress has to survive the app being killed). `sync` is one
    /// read-only request to the sync server with a throwaway key — it
    /// proves the app's origin (app://localhost) gets through CORS with
    /// an Authorization header, which is all cloud sync needs.
    private static let probe = """
      var storage = false, persisted = null;
      try {
        persisted = localStorage.getItem('quizmill.smoke.persist');
        localStorage.setItem('quizmill.smoke.persist', persisted || String(Date.now()));
        storage = localStorage.getItem('quizmill.smoke.persist') !== null;
      } catch (e) {}
      var sync = null;
      if (syncUrl) {
        try {
          var res = await fetch(syncUrl + '/v1/rows?pack=ios-smoke', {
            headers: { authorization: 'Bearer QM-SMOKE-' + Math.random().toString(36).slice(2, 7).toUpperCase() + '-TESTS-IOSAP' }
          });
          var rows = await res.json();
          sync = { status: res.status, tables: Object.keys(rows).sort() };
        } catch (e) { sync = { error: String(e && e.message || e) }; }
      }
      var marker = null;
      try {
        var m = await fetch('/ota-marker.txt');
        if (m.ok) marker = (await m.text()).trim();
      } catch (e) {}
      return JSON.stringify({
        otaMarker: marker,
        href: location.href,
        title: document.title,
        h1: (document.querySelector('h1') || {}).textContent || '',
        textLength: document.body.innerText.length,
        text: document.body.innerText.slice(0, 400),
        secureContext: window.isSecureContext,
        subtle: !!(window.crypto && window.crypto.subtle),
        localStorage: storage,
        persisted: persisted,
        sync: sync,
        serviceWorker: 'serviceWorker' in navigator,
        speechSynthesis: 'speechSynthesis' in window,
        share: !!navigator.share,
        standalone: navigator.standalone === true,
        nativeStyle: !!document.querySelector('style[data-quizmill-native]'),
        hydrated: Array.prototype.some.call(document.querySelectorAll('button,a'), function (el) { return Object.keys(el).some(function (k) { return k.indexOf('__react') === 0; }); }),
        errors: window.__QUIZMILL_ERRORS__ || []
      });
    """

    static func pageDidFinish(_ webView: WKWebView) {
        if !started {
            guard !remaining.isEmpty else { return }
            started = true
        }
        // Only the first page asks the sync server; one request a run.
        let syncUrl = results.isEmpty ? (ProcessInfo.processInfo.environment["QUIZMILL_SMOKE_SYNC"] ?? "") : ""
        // Give the page time to hydrate and settle before looking at it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            webView.callAsyncJavaScript(probe, arguments: ["syncUrl": syncUrl], in: nil, in: .page) { result in
                if case .success(let value) = result, let json = value as? String,
                   var object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] {
                    // Which web build is being served, and what the updater last did.
                    object["webBuild"] = WebFiles.shared.build
                    object["updater"] = Updater.shared.status
                    results.append(object)
                } else {
                    results.append(["error": String(describing: result)])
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
