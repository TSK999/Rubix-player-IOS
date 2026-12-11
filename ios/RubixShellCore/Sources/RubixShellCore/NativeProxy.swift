import Foundation

public struct NativeStream: @unchecked Sendable {
    public let url: URL
    public let cookies: [HTTPCookie]
    public init(url: URL, cookies: [HTTPCookie] = []) { self.url = url; self.cookies = cookies }
}
public protocol NativeAudioSource: Sendable {
    func stream(track: NativeTrack, quality: String) async throws -> NativeStream?
    func account() async throws -> String
    func audio(track: NativeTrack, quality: String, progress: @escaping @Sendable (Int64,Int64?) -> Void) async throws -> (URL,Bool)
}
public extension NativeAudioSource {
    // Existing local/offline test sources retain their file driver. Production overrides this.
    func stream(track: NativeTrack, quality: String) async throws -> NativeStream? { nil }
}
public actor NativeProxy: NativeAudioSource {
    public let cache: NativeCache
    public let downloads: NativeDownloads?
    private let vault: SessionVault
    private let http: NativeHTTP
    private var origin: String
    private var secret: SessionSecret?
    private var view = NativeSession()
    private var generation = UUID()
    private var sequence: Int64 = 0
    private var listener: (@Sendable (NativeSession) -> Void)?
    public init(origin: String, vault: SessionVault, http: NativeHTTP, cache: NativeCache, downloads: NativeDownloads? = nil) throws {
        self.origin = try PreferencesStore.validateEndpoint(origin); self.vault = vault; self.http = http; self.cache = cache; self.downloads = downloads
    }
    public func setListener(_ value: (@Sendable (NativeSession) -> Void)?) { listener = value }
    public func state() -> NativeSession { view }
    public func account() throws -> String {
        guard let secret = secret, view.available else { throw NativeError.signedOut }
        return NativeCache.account(origin: origin, namespace: secret.namespace)
    }
    public func configure(origin: String) throws {
        let next = try PreferencesStore.validateEndpoint(origin)
        generation = UUID(); http.cancelAll(); self.origin = next; secret = nil; view = NativeSession(); publish("signed-out")
    }
    private func publish(_ status: String, _ message: String? = nil) {
        sequence += 1; view.sequence = sequence; view.status = status; view.username = secret?.username; view.namespace = secret?.namespace; view.message = message; listener?(view)
    }
    private func valid(_ value: SessionSecret) -> Bool {
        value.origin == origin && !value.username.isEmpty && value.username.count <= 256 &&
        value.namespace.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil &&
        ((value.cookie.isEmpty && value.csrf.isEmpty) || [value.cookie,value.csrf].allSatisfy { $0.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil })
    }
    public func restore() async throws -> NativeSession {
        if origin.isEmpty { publish("signed-out"); return view }
        if secret == nil { secret = try vault.read(origin: origin) }
        guard let saved = secret, valid(saved) else { secret = nil; publish("signed-out"); return view }
        guard !saved.cookie.isEmpty else { publish("offline", NativeError.expired.localizedDescription); return view }
        let stamp = generation
        do {
            let response = try await request(path: "/api/auth/session", timeout: 4, retries: 1), object = try object(response.data)
            guard object["authenticated"] as? Bool == true, object["namespace"] as? String == saved.namespace,
                  let csrf = object["csrf"] as? String, csrf.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { try expire(stamp); return view }
            secret?.csrf = csrf
            _ = try await request(path: "/api/navidrome/ping", timeout: 4, retries: 1)
            guard stamp == generation else { throw CancellationError() }
            if let secret = secret { try vault.write(secret) }; publish("authenticated"); return view
        } catch {
            guard stamp == generation else { throw CancellationError() }
            if error as? NativeError == .expired { try expire(stamp) }
            else if error is CancellationError { throw error }
            else { publish("offline", NativeError.unreachable.localizedDescription) }; return view
        }
    }
    public func login(username: String, password: String) async throws -> NativeSession {
        let username = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !origin.isEmpty, !username.isEmpty, username.count <= 256, !password.isEmpty, password.count <= 2048 else { throw NativeError.invalidRequest }
        generation = UUID(); http.cancelAll(); try vault.remove(origin: origin); secret = nil; publish("signed-out")
        let stamp = generation, body = try JSONSerialization.data(withJSONObject: ["username":username,"password":password])
        let response: NativeHTTPResult
        do { response = try await request(path: "/api/auth/login", method: "POST", body: body, authenticated: false, timeout: 20) }
        catch NativeError.expired { throw NativeError.authentication }
        guard stamp == generation else { throw CancellationError() }
        let result = try object(response.data); var headers: [String:String] = [:]
        response.response.allHeaderFields.forEach { headers[String(describing: $0.key)] = String(describing: $0.value) }
        guard result["authenticated"] as? Bool == true, let namespace = result["namespace"] as? String, let csrf = result["csrf"] as? String,
              let serverURL = URL(string: origin), let cookie = HTTPCookie.cookies(withResponseHeaderFields: headers, for: serverURL).first(where: {
                  $0.name == "__Host-rubix" && $0.isSecure && $0.domain.lowercased() == serverURL.host?.lowercased() && $0.path == "/"
              }) else { throw NativeError.invalidResponse }
        let value = SessionSecret(origin: origin, username: username, namespace: namespace, cookie: cookie.value, csrf: csrf)
        guard valid(value), !value.cookie.isEmpty else { throw NativeError.invalidResponse }
        try vault.write(value); secret = value; publish("authenticated"); return view
    }
    public func logout() async throws {
        let previous = secret, address = origin
        generation = UUID(); http.cancelAll(); try vault.remove(origin: origin); secret = nil; publish("signed-out")
        if let previous = previous, !previous.cookie.isEmpty {
            var request = URLRequest(url: URL(string: address + "/api/auth/logout")!); request.httpMethod = "POST"; request.timeoutInterval = 4; request.httpShouldHandleCookies = false
            request.setValue(address, forHTTPHeaderField: "Origin"); request.setValue("1", forHTTPHeaderField: "X-Rubix-Client")
            request.setValue(previous.csrf, forHTTPHeaderField: "X-Rubix-CSRF"); request.setValue("__Host-rubix=" + previous.cookie, forHTTPHeaderField: "Cookie")
            _ = try? await http.send(request)
        }
    }
    private func expire(_ stamp: UUID) throws {
        guard stamp == generation else { return }
        if var value = secret { value.cookie = ""; value.csrf = ""; try vault.write(value); secret = value; publish("offline", NativeError.expired.localizedDescription) }
        else { publish("signed-out", NativeError.expired.localizedDescription) }
    }
    public func metadata(endpoint: String, params: [[String]]) async throws -> Data {
        try NativeRequestPolicy.validate(endpoint,params)
        let account = try account(), stamp = generation, key = endpoint + ":" + String(data: try JSONEncoder().encode(params), encoding: .utf8)!
        let mutation = NativeRequestPolicy.mutations.contains(endpoint)
        if view.status == "offline" {
            if !mutation, let cached = try await cache.data(account: account, key: key) { guard stamp == generation else { throw CancellationError() }; return cached }; throw NativeError.unreachable
        }
        let body = mutation ? try JSONSerialization.data(withJSONObject: ["params":params]) : nil
        do {
            let response = try await request(path: "/api/navidrome/" + endpoint, method: mutation ? "POST" : "GET", params: mutation ? [] : params, body: body, retries: mutation ? 0 : 1)
            guard stamp == generation else { throw CancellationError() }; _ = try object(response.data)
            if mutation { try await cache.clearMetadata(account: account) } else { _ = try await cache.store(response.data, account: account, key: key, kind: "metadata") }
            guard stamp == generation else { throw CancellationError() }; return response.data
        } catch {
            guard stamp == generation else { throw CancellationError() }
            if error as? NativeError == .expired { try expire(stamp) }
            else if error as? NativeError == .unreachable {
                publish("offline", NativeError.unreachable.localizedDescription)
                if !mutation, let cached = try await cache.data(account: account, key: key) { guard stamp == generation else { throw CancellationError() }; return cached }
            }; throw error
        }
    }
    public func artwork(id: String, size: Int) async throws -> URL {
        try NativeRequestPolicy.validateID(id); guard (32...1600).contains(size) else { throw NativeError.invalidRequest }
        let account = try account(), key = id + ":" + String(size), stamp = generation
        if let file = try await cache.file(account: account, key: key, kind: "artwork") { guard stamp == generation else { throw CancellationError() }; return file }
        guard view.status == "authenticated" else { throw NativeError.unreachable }
        let response = try await request(path: "/api/cover/" + encodedID(id), params: [["size",String(size)]], limit: Int64(NativeCache.maximumArtwork), retries: 1)
        guard stamp == generation, response.response.mimeType?.hasPrefix("image/") == true else { throw NativeError.invalidResponse }
        let file = try await cache.store(response.data, account: account, key: key, kind: "artwork"); guard stamp == generation else { throw CancellationError() }; return file
    }
    public func stream(track: NativeTrack, quality: String) async throws -> NativeStream? {
        try track.validate(); try NativeRequestPolicy.validateQuality(quality)
        let account = try account(), stamp = generation
        if let file = try await downloads?.file(account: account, id: track.id, quality: quality) { return NativeStream(url: file) }
        if let file = try await cache.file(account: account, key: track.id + ":" + quality, kind: "audio") {
            guard stamp == generation else { throw CancellationError() }
            return NativeStream(url: file)
        }
        guard stamp == generation, view.status == "authenticated", let secret = secret,
              !secret.cookie.isEmpty, let host = URL(string: origin)?.host else { throw NativeError.expired }
        var components = URLComponents(string: origin + "/api/stream/" + encodedID(track.id))!
        components.queryItems = [URLQueryItem(name: "quality", value: quality)]
        guard let cookie = HTTPCookie(properties: [.name: "__Host-rubix", .value: secret.cookie,
            .domain: host, .path: "/", .secure: "TRUE"]) else { throw NativeError.storage }
        // Cookie stays in native memory; AVFoundation handles Range, backpressure and decoding.
        return NativeStream(url: components.url!, cookies: [cookie])
    }
    public func audio(track: NativeTrack, quality: String, progress: @escaping @Sendable (Int64,Int64?) -> Void) async throws -> (URL,Bool) {
        try track.validate(); try NativeRequestPolicy.validateQuality(quality)
        let account = try account(), key = track.id + ":" + quality, stamp = generation
        if let file = try await cache.file(account: account, key: key, kind: "audio") { guard stamp == generation else { throw CancellationError() }; return (file,true) }
        guard view.status == "authenticated" else { throw NativeError.unreachable }
        do {
            let response = try await request(path: "/api/stream/" + encodedID(track.id), params: [["quality",quality]], timeout: 30, limit: NativeCache.maximumTrack, download: true, progress: progress)
            defer { if let file = response.file { try? FileManager.default.removeItem(at: file) } }; try Task.checkCancellation()
            guard stamp == generation, let file = response.file, response.response.mimeType?.hasPrefix("audio/") == true || response.response.mimeType == "application/octet-stream" else { throw NativeError.invalidResponse }
            let cached = try await cache.adopt(file, account: account, key: key); guard stamp == generation else { throw CancellationError() }; return (cached,false)
        } catch {
            if error as? NativeError == .expired { try expire(stamp) }
            else if stamp == generation, error as? NativeError == .unreachable { publish("offline", NativeError.unreachable.localizedDescription) }; throw error
        }
    }
    public func download(track: NativeTrack, quality: String, progress: @escaping @Sendable (Int64,Int64?) -> Void) async throws {
        let account = try account(), stamp = generation
        let (file,_) = try await audio(track: track, quality: quality, progress: progress)
        try Task.checkCancellation(); guard stamp == generation else { throw CancellationError() }
        guard let downloads = downloads else { throw NativeError.storage }
        try await downloads.save(source: file, account: account, track: track, quality: quality)
    }
    private func encodedID(_ id: String) -> String { id.addingPercentEncoding(withAllowedCharacters: .alphanumerics)! }
    private func object(_ data: Data) throws -> [String:Any] { guard let value = (try? JSONSerialization.jsonObject(with: data)) as? [String:Any] else { throw NativeError.invalidResponse }; return value }
    private func request(path: String, method: String = "GET", params: [[String]] = [], body: Data? = nil, authenticated: Bool = true, timeout: TimeInterval = 12, limit: Int64 = 12 * 1024 * 1024, retries: Int = 0, download: Bool = false, progress: (@Sendable (Int64,Int64?) -> Void)? = nil) async throws -> NativeHTTPResult {
        guard !origin.isEmpty, path.hasPrefix("/api/"), !path.hasPrefix("//") else { throw NativeError.invalidRequest }
        if authenticated && (secret?.cookie.isEmpty != false) { throw NativeError.signedOut }
        let stamp = generation; var url = URLComponents(string: origin + path)!; url.queryItems = params.isEmpty ? nil : params.map { URLQueryItem(name: $0[0], value: $0[1]) }
        var request = URLRequest(url: url.url!); request.httpMethod = method; request.httpBody = body; request.timeoutInterval = timeout; request.httpShouldHandleCookies = false
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if authenticated, let secret = secret { request.setValue("__Host-rubix=" + secret.cookie, forHTTPHeaderField: "Cookie") }
        if method == "POST" {
            request.setValue(origin, forHTTPHeaderField: "Origin"); request.setValue("1", forHTTPHeaderField: "X-Rubix-Client"); request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if authenticated { request.setValue(secret?.csrf, forHTTPHeaderField: "X-Rubix-CSRF") }
        }
        for attempt in 0...retries {
            guard stamp == generation else { throw CancellationError() }
            do {
                let response = try await http.send(request, limit: limit, download: download, progress: progress)
                guard stamp == generation else { if let file = response.file { try? FileManager.default.removeItem(at: file) }; throw CancellationError() }
                switch response.response.statusCode { case 200: return response; case 401,403: throw NativeError.expired; case 429: throw NativeError.rateLimited; case 500...599: throw NativeError.unreachable; default: throw NativeError.invalidResponse }
            } catch {
                guard stamp == generation else { throw CancellationError() }
                if error is CancellationError || ((error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCancelled) { throw CancellationError() }
                let native = error as? NativeError, retryable = (error as? NativeError) == .unreachable || (error as NSError).domain == NSURLErrorDomain
                if retryable && attempt < retries { try await Task.sleep(nanoseconds: 250_000_000); try Task.checkCancellation(); continue }; throw native ?? NativeError.unreachable
            }
        }; throw NativeError.unreachable
    }
}
