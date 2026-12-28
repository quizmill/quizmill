import CryptoKit
import Foundation

/// The manifest of one web build (ios/manifest.mjs): every file's SHA-256.
struct WebManifest: Codable {
    let build: String
    let builtAt: Double
    let files: [String: String]

    static func read(_ url: URL) -> WebManifest? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(WebManifest.self, from: data)
    }
}

/// Which files the web view is served: the web build the app shipped with,
/// or a newer one fetched over the air and laid over it.
///
/// An over-the-air build is stored as an OVERLAY — only the files that
/// differ from the bundled build, plus its manifest. A path is served from
/// the overlay when it is there and from the bundle otherwise, and a path
/// the active manifest does not list does not exist. So a content update
/// that touches three files costs three files, on the wire and on disk.
final class WebFiles {
    static let shared = WebFiles()

    private let bundleRoot: URL
    private let bundled: WebManifest?
    private let store: URL
    private let lock = NSLock()
    private var overlay: (root: URL, manifest: WebManifest)?

    private static let activeKey = "quizmill.ota.active"

    private init() {
        bundleRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL
        bundled = WebManifest.read(bundleRoot.appendingPathComponent("ota.json"))
        store = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ota", isDirectory: true)
        try? FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
        activate(sweepPartials: true)
    }

    /// The build being served right now.
    var build: String {
        lock.lock(); defer { lock.unlock() }
        return overlay?.manifest.build ?? bundled?.build ?? "bundled"
    }

    var manifest: WebManifest? {
        lock.lock(); defer { lock.unlock() }
        return overlay?.manifest ?? bundled
    }

    var bundledManifest: WebManifest? { bundled }

    func directory(for build: String) -> URL { store.appendingPathComponent(build, isDirectory: true) }

    /// The file for a path relative to the web root ("practice/index.html"),
    /// or nil when the active build has no such file.
    func file(_ relative: String) -> URL? {
        lock.lock(); defer { lock.unlock() }
        if let overlay {
            guard overlay.manifest.files[relative] != nil else { return nil }
            let updated = overlay.root.appendingPathComponent(relative)
            if FileManager.default.fileExists(atPath: updated.path) { return updated }
        }
        let file = bundleRoot.appendingPathComponent(relative).standardizedFileURL
        guard file.path.hasPrefix(bundleRoot.path + "/") else { return nil }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory),
              !isDirectory.boolValue else { return nil }
        return file
    }

    /// Name a downloaded build as the one to serve from the next `activate`.
    func stage(_ build: String) {
        UserDefaults.standard.set(build, forKey: Self.activeKey)
    }

    /// Whether a downloaded build is waiting that is not being served yet.
    var hasStagedBuild: Bool {
        guard let staged = UserDefaults.standard.string(forKey: Self.activeKey) else { return false }
        return staged != build
    }

    /// Start serving the staged build, if it is intact and newer than the
    /// one the app shipped with; otherwise serve the bundle. An app update
    /// that carries newer content than the last download wins, and stale
    /// downloads are deleted either way. Returns whether the build changed.
    @discardableResult
    func activate(sweepPartials: Bool = false) -> Bool {
        lock.lock(); defer { lock.unlock() }
        let before = overlay?.manifest.build
        overlay = nil
        if let staged = UserDefaults.standard.string(forKey: Self.activeKey) {
            let root = directory(for: staged)
            if let manifest = WebManifest.read(root.appendingPathComponent("ota.json")),
               manifest.build == staged, manifest.builtAt > (bundled?.builtAt ?? 0),
               manifest.build != bundled?.build {
                overlay = (root, manifest)
            } else {
                UserDefaults.standard.removeObject(forKey: Self.activeKey)
            }
        }
        let keep = overlay?.root.lastPathComponent
        // A `.partial` may be a download in flight; only launch sweeps those.
        for entry in (try? FileManager.default.contentsOfDirectory(atPath: store.path)) ?? []
        where entry != keep && (sweepPartials || !entry.hasSuffix(".partial")) {
            try? FileManager.default.removeItem(at: store.appendingPathComponent(entry))
        }
        return overlay?.manifest.build != before
    }
}

/// Fetches a newer web build when the server has one. It only ever stages:
/// the build is switched to at the next launch (or a return from a long
/// spell in the background), never under a learner mid-question.
final class Updater {
    static let shared = Updater()

    /// Where the newest build lives — `QuizmillUpdateURL` in Info.plist,
    /// empty when the app was built without over-the-air updates.
    private let base: URL? = {
        #if DEBUG
        if let override = ProcessInfo.processInfo.environment["QUIZMILL_UPDATE_URL"], !override.isEmpty {
            return URL(string: override.hasSuffix("/") ? override : override + "/")
        }
        #endif
        guard let text = Bundle.main.object(forInfoDictionaryKey: "QuizmillUpdateURL") as? String,
              !text.isEmpty else { return nil }
        return URL(string: text.hasSuffix("/") ? text : text + "/")
    }()

    private var running = false
    private var lastCheck = Date.distantPast
    /// What the last check concluded, for the smoke test and for debugging.
    private(set) var status = "idle"

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        configuration.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: configuration)
    }()

    /// Look for a newer build. `force` skips the quarter-hour throttle
    /// (used at launch; returns to the foreground are throttled).
    func check(force: Bool = false) {
        guard let base, !running else { return }
        guard force || Date().timeIntervalSince(lastCheck) > 15 * 60 else { return }
        running = true
        lastCheck = Date()
        Task.detached(priority: .utility) { [self] in
            let outcome: String
            do {
                outcome = try await self.update(from: base)
            } catch {
                outcome = "failed: \(error.localizedDescription)"
            }
            await MainActor.run {
                self.status = outcome
                self.running = false
            }
        }
    }

    private struct Mismatch: LocalizedError {
        let path: String
        var errorDescription: String? { "hash mismatch for \(path)" }
    }

    /// One file of the new build into `directory`: copied from the build
    /// being replaced when that already holds it, downloaded otherwise —
    /// and only kept when its SHA-256 is the one the manifest promised.
    private func fetch(_ path: String, hash: String, from base: URL, into directory: URL, reusing: URL?) async throws {
        let target = directory.appendingPathComponent(path)
        try FileManager.default.createDirectory(
            at: target.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        if let reusing, (try? FileManager.default.copyItem(at: reusing, to: target)) != nil { return }
        let encoded = path.split(separator: "/")
            .map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }
            .joined(separator: "/")
        guard let url = URL(string: encoded, relativeTo: base) else { throw Mismatch(path: path) }
        let (body, response) = try await session.data(from: url)
        let digest = SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined()
        guard (response as? HTTPURLResponse)?.statusCode == 200, digest == hash else {
            throw Mismatch(path: path)
        }
        try body.write(to: target)
    }

    private func update(from base: URL) async throws -> String {
        let files = WebFiles.shared
        let (data, response) = try await session.data(from: base.appendingPathComponent("ota.json"))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return "no manifest" }
        let remote = try JSONDecoder().decode(WebManifest.self, from: data)
        guard let current = files.manifest else { return "no bundled manifest" }
        guard remote.build != current.build, remote.builtAt > current.builtAt else {
            return "up to date (\(current.build))"
        }

        let fileManager = FileManager.default
        let final = files.directory(for: remote.build)
        let partial = files.directory(for: remote.build + ".partial")
        try? fileManager.removeItem(at: partial)
        try fileManager.createDirectory(at: partial, withIntermediateDirectories: true)

        // Only what differs from the build inside the app is stored at all.
        let bundled = files.bundledManifest?.files ?? [:]
        let needed = remote.files.filter { bundled[$0.key] != $0.value }
        let previous = files.directory(for: current.build)

        // Six downloads at a time; the first failure abandons the lot.
        try await withThrowingTaskGroup(of: Void.self) { group in
            var pending = needed.makeIterator()
            var active = 0
            while true {
                while active < 6, let (path, hash) = pending.next() {
                    let reusable = current.files[path] == hash ? previous.appendingPathComponent(path) : nil
                    group.addTask {
                        try await self.fetch(path, hash: hash, from: base, into: partial, reusing: reusable)
                    }
                    active += 1
                }
                guard active > 0 else { break }
                _ = try await group.next()
                active -= 1
            }
        }

        try data.write(to: partial.appendingPathComponent("ota.json"))
        try? fileManager.removeItem(at: final)
        try fileManager.moveItem(at: partial, to: final)
        files.stage(remote.build)
        return "staged \(remote.build) (\(needed.count) files)"
    }
}
