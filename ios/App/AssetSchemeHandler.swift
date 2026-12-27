import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves the built quizmill app (the static export copied into the bundle
/// as `web/`) to the web view at `app://localhost/`.
///
/// It behaves like the static host the export is written for: a directory
/// URL answers with its `index.html`, a missing page with `404.html`. That
/// matters because the export is one HTML file per route — a shell that
/// answers every extension-less path with the ROOT index.html (the usual
/// single-page-app fallback) would hydrate Home under /practice/.
final class AssetSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "app"
    static let origin = "app://localhost"

    private let root: URL

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let (file, status) = resolve(path: url.path)
        guard let file, let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            respond(task, url: url, status: 404, type: "text/plain", body: Data("Not found".utf8))
            return
        }
        let type = Self.mimeType(for: file.pathExtension)

        // Byte ranges: media elements ask for them and stall without a 206.
        if status == 200,
           let header = task.request.value(forHTTPHeaderField: "Range"),
           let range = Self.byteRange(header, length: data.count) {
            respond(
                task, url: url, status: 206, type: type,
                body: data.subdata(in: range),
                extra: ["Content-Range": "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(data.count)"]
            )
            return
        }
        respond(task, url: url, status: status, type: type, body: data)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        // Every response is delivered synchronously inside `start`, so there
        // is never work in flight to cancel.
    }

    /// The file a request path maps to, and the status to send with it.
    func resolve(path: String) -> (URL?, Int) {
        // `URL.path` is already percent-decoded, so an encoded `..` shows up
        // here; nothing outside `web/` is ever served.
        if path.split(separator: "/").contains("..") { return (nil, 404) }

        var candidates: [String] = []
        if path.isEmpty || path.hasSuffix("/") {
            candidates.append(path + "index.html")
        } else if (path as NSString).pathExtension.isEmpty {
            candidates.append(path + "/index.html")
            candidates.append(path + ".html")
        } else {
            candidates.append(path)
        }
        for candidate in candidates {
            if let file = existingFile(candidate) { return (file, 200) }
        }
        return (existingFile("/404.html"), 404)
    }

    private func existingFile(_ path: String) -> URL? {
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/") else { return nil }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory),
              !isDirectory.boolValue else { return nil }
        return file
    }

    private func respond(
        _ task: WKURLSchemeTask, url: URL, status: Int, type: String, body: Data,
        extra: [String: String] = [:]
    ) {
        var headers = [
            "Content-Type": type,
            "Content-Length": String(body.count),
            "Accept-Ranges": "bytes",
            // The files only change when the app itself is updated, and a
            // fresh install replaces them all; never let WebKit hold a copy
            // from the previous version.
            "Cache-Control": "no-cache",
        ]
        headers.merge(extra) { _, new in new }
        guard let response = HTTPURLResponse(
            url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers
        ) else {
            task.didFailWithError(URLError(.cannotParseResponse))
            return
        }
        task.didReceive(response)
        if task.request.httpMethod != "HEAD" { task.didReceive(body) }
        task.didFinish()
    }

    /// `bytes=a-b`, `bytes=a-` or `bytes=-n` as a half-open range, or nil
    /// when the header is anything else (then the whole file is sent).
    static func byteRange(_ header: String, length: Int) -> Range<Int>? {
        guard length > 0, header.hasPrefix("bytes="), !header.contains(",") else { return nil }
        let parts = header.dropFirst("bytes=".count)
            .split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        let first = Int(parts[0]), last = Int(parts[1])
        if let first {
            guard first < length else { return nil }
            let end = min(last ?? (length - 1), length - 1)
            guard end >= first else { return nil }
            return first..<(end + 1)
        }
        guard let suffix = last, suffix > 0 else { return nil }
        return max(0, length - suffix)..<length
    }

    static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "map": return "application/json; charset=utf-8"
        // The export's per-route RSC payloads: the router only accepts
        // them as text/plain.
        case "txt": return "text/plain; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "webmanifest": return "application/manifest+json"
        case "wasm": return "application/wasm"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        default:
            return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        }
    }
}
