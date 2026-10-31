import Foundation

public struct NativeHTTPResult: @unchecked Sendable { public let response: HTTPURLResponse; public let data: Data; public let file: URL? }
private final class RequestCancellation: @unchecked Sendable {
    private let lock = NSLock(); private var task: URLSessionTask?; private var cancelled = false
    func install(_ value: URLSessionTask) { lock.lock(); task = value; let stop = cancelled; lock.unlock(); if stop { value.cancel() } }
    func cancel() { lock.lock(); cancelled = true; let value = task; lock.unlock(); value?.cancel() }
}
public final class NativeHTTP: NSObject, URLSessionDataDelegate, URLSessionDownloadDelegate, @unchecked Sendable {
    private final class Pending {
        let continuation: CheckedContinuation<NativeHTTPResult, Error>
        let limit: Int64
        let progress: (@Sendable (Int64, Int64?) -> Void)?
        var data = Data(); var response: HTTPURLResponse?; var file: URL?; var error: Error?; var lastProgress = Date.distantPast
        init(_ continuation: CheckedContinuation<NativeHTTPResult, Error>, limit: Int64, progress: (@Sendable (Int64, Int64?) -> Void)?) { self.continuation = continuation; self.limit = limit; self.progress = progress }
    }
    private let lock = NSLock(); private var pending: [Int: Pending] = [:]; private var activeTasks: [Int: URLSessionTask] = [:]
    private let staging: URL; private var session: URLSession!
    public init(staging: URL, configuration: URLSessionConfiguration = .ephemeral) throws {
        self.staging = staging
        configuration.httpCookieStorage = nil; configuration.httpShouldSetCookies = false; configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData; configuration.httpMaximumConnectionsPerHost = 4
        configuration.timeoutIntervalForRequest = 15; configuration.timeoutIntervalForResource = 300
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        for url in (try? FileManager.default.contentsOfDirectory(at: staging, includingPropertiesForKeys: nil)) ?? [] where url.pathExtension == "part" { try? FileManager.default.removeItem(at: url) }
        super.init(); let queue = OperationQueue(); queue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    }
    public func send(_ request: URLRequest, limit: Int64 = 12 * 1024 * 1024, download: Bool = false, progress: (@Sendable (Int64, Int64?) -> Void)? = nil) async throws -> NativeHTTPResult {
        try Task.checkCancellation(); let cancellation = RequestCancellation()
        return try await withTaskCancellationHandler(operation: {
            try await withCheckedThrowingContinuation { continuation in
                let task: URLSessionTask = download ? session.downloadTask(with: request) : session.dataTask(with: request)
                lock.lock(); pending[task.taskIdentifier] = Pending(continuation, limit: limit, progress: progress); activeTasks[task.taskIdentifier] = task; lock.unlock()
                cancellation.install(task); task.resume()
            }
        }, onCancel: { cancellation.cancel() })
    }
    public func cancelAll() { lock.lock(); let tasks = Array(activeTasks.values); lock.unlock(); tasks.forEach { $0.cancel() } }
    public func shutdown() { session.invalidateAndCancel() }
    private func item(_ task: URLSessionTask) -> Pending? { lock.lock(); defer { lock.unlock() }; return pending[task.taskIdentifier] }
    public func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let value = item(dataTask), let response = response as? HTTPURLResponse else { completionHandler(.cancel); return }
        value.response = response
        if response.expectedContentLength > value.limit { value.error = NativeError.invalidResponse; completionHandler(.cancel) } else { completionHandler(.allow) }
    }
    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let value = item(dataTask) else { return }
        guard Int64(value.data.count + data.count) <= value.limit else { value.error = NativeError.invalidResponse; dataTask.cancel(); return }; value.data.append(data)
    }
    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let value = item(downloadTask) else { return }
        if totalBytesWritten > value.limit || totalBytesExpectedToWrite > value.limit { value.error = NativeError.oversized; downloadTask.cancel(); return }
        if let response = downloadTask.response as? HTTPURLResponse {
            if [401,403].contains(response.statusCode) { value.error = NativeError.expired; downloadTask.cancel(); return }
            if response.statusCode != 200 { value.error = NativeError.invalidResponse; downloadTask.cancel(); return }
        }
        if Date().timeIntervalSince(value.lastProgress) >= 0.25 || totalBytesWritten == totalBytesExpectedToWrite { value.lastProgress = Date(); value.progress?(totalBytesWritten, totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : nil) }
    }
    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let value = item(downloadTask) else { return }; value.response = downloadTask.response as? HTTPURLResponse
        guard value.response?.statusCode == 200 else { value.error = [401,403].contains(value.response?.statusCode ?? 0) ? NativeError.expired : NativeError.invalidResponse; return }
        do {
            let size = Int64(try location.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0); guard size > 0, size <= value.limit else { throw NativeError.oversized }
            let target = staging.appendingPathComponent(UUID().uuidString + ".part"); try FileManager.default.moveItem(at: location, to: target); value.file = target
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: target.path)
            #endif
        } catch { value.error = error }
    }
    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock(); let value = pending.removeValue(forKey: task.taskIdentifier); activeTasks.removeValue(forKey: task.taskIdentifier); lock.unlock()
        guard let value = value else { return }
        if let error = value.error ?? error { if let file = value.file { try? FileManager.default.removeItem(at: file) }; value.continuation.resume(throwing: error) }
        else if let response = value.response { value.continuation.resume(returning: NativeHTTPResult(response: response, data: value.data, file: value.file)) }
        else { value.continuation.resume(throwing: NativeError.invalidResponse) }
    }
}
