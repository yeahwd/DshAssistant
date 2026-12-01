import Foundation
import CryptoKit

enum WorkplaceError: Error, Equatable {
    case endpoint, response, attachment, session, superseded, forbiddenFile
    case http(Int)
}

struct Identity: Codable, Equatable { let user, org: String }
struct LoginResponse: Decodable { let token, user, org: String }
struct StoredSession: Codable, Equatable { let origin, token, user, org: String }
struct Job: Decodable, Identifiable, Equatable {
    let id: UUID
    let title, filename, state: String
}
struct JobAcknowledgement: Decodable { let id: UUID }
private struct JobList: Decodable { let items: [Job] }

struct Attachment {
    let name: String
    let bytes: Data

    init(name: String, bytes: Data) throws {
        guard bytes.count <= 65_536, name.count <= 200,
              ["txt", "md", "markdown"].contains((name as NSString).pathExtension.lowercased()),
              !name.contains("/"), !name.contains("\\"), !name.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              !bytes.contains(0), String(data: bytes, encoding: .utf8) != nil
        else { throw WorkplaceError.attachment }
        self.name = name
        self.bytes = bytes
    }

    init(file: URL) throws {
        guard file.isFileURL else { throw WorkplaceError.forbiddenFile }
        let secure = file.startAccessingSecurityScopedResource()
        defer { if secure { file.stopAccessingSecurityScopedResource() } }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var data = Data()
        while data.count <= 65_536 {
            guard let part = try handle.read(upToCount: 65_537 - data.count), !part.isEmpty else { break }
            data.append(part)
        }
        try self.init(name: file.lastPathComponent, bytes: data)
    }
}

enum TaskLink {
    static func uuid(_ raw: String) -> UUID? {
        let value = raw.lowercased()
        guard let id = UUID(uuidString: value), value == id.uuidString.lowercased() else { return nil }
        let bytes = Array(value.utf8)
        guard bytes[14] == 52, [56, 57, 97, 98].contains(bytes[19]) else { return nil }
        return id
    }

    static func read(_ url: URL) -> UUID? {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false), c.scheme == "dsh-workplace",
              c.host == "task", c.user == nil, c.password == nil, c.port == nil, c.query == nil, c.fragment == nil,
              c.percentEncodedPath.hasPrefix("/") else { return nil }
        return uuid(String(c.percentEncodedPath.dropFirst()))
    }
}

/// The origin and credentials stay fixed for each request; the transport never follows redirects.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct WorkplaceAPI {
    let origin: String
    private let connection: URLSession

    init(_ raw: String, session: URLSession? = nil) throws {
        guard let c = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              c.scheme?.lowercased() == "https", let host = c.host, !host.isEmpty,
              c.user == nil, c.password == nil, c.query == nil, c.fragment == nil,
              c.port.map({ (1...65535).contains($0) }) ?? true,
              (c.percentEncodedPath.isEmpty || c.percentEncodedPath == "/"),
              var canonical = c.url.flatMap({ URLComponents(url: $0, resolvingAgainstBaseURL: false) })
        else { throw WorkplaceError.endpoint }
        canonical.scheme = "https"
        canonical.host = host.lowercased()
        canonical.path = ""
        if canonical.port == 443 { canonical.port = nil }
        guard let origin = canonical.string else { throw WorkplaceError.endpoint }
        self.origin = origin
        connection = session ?? Self.production
    }

    private static let production: URLSession = {
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.httpCookieStorage = nil
        settings.urlCredentialStorage = nil
        return URLSession(configuration: settings, delegate: NoRedirect(), delegateQueue: nil)
    }()

    private func request(_ path: String, _ method: String = "GET", token: String? = nil,
                         query: [URLQueryItem] = [], data: Data? = nil, type: String? = nil) async throws -> Data {
        guard var c = URLComponents(string: origin) else { throw WorkplaceError.endpoint }
        c.path = path
        c.queryItems = query.isEmpty ? nil : query
        c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = c.url else { throw WorkplaceError.endpoint }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpBody = data
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let type { request.setValue(type, forHTTPHeaderField: "Content-Type") }
        let (bytes, response) = try await connection.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw WorkplaceError.response }
        guard (200..<300).contains(http.statusCode) else { throw WorkplaceError.http(http.statusCode) }
        return bytes
    }

    func login(user: String, key: String) async throws -> StoredSession {
        let body = try JSONEncoder().encode(["user": user, "key": key])
        let bytes = try await request("/mobile/login", "POST", data: body, type: "application/json")
        let login = try JSONDecoder().decode(LoginResponse.self, from: bytes)
        guard login.user == user, !login.org.isEmpty, login.token.utf8.count == 64,
              login.token.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { throw WorkplaceError.response }
        return StoredSession(origin: origin, token: login.token, user: login.user, org: login.org)
    }

    func verify(_ record: StoredSession) async throws {
        guard record.origin == origin else { throw WorkplaceError.session }
        let bytes: Data
        do { bytes = try await request("/mobile/session", token: record.token) }
        catch WorkplaceError.http(403) { throw WorkplaceError.session }
        let account = try JSONDecoder().decode(Identity.self, from: bytes)
        guard account == Identity(user: record.user, org: record.org) else { throw WorkplaceError.session }
    }

    func jobs(_ token: String) async throws -> [Job] {
        try await JSONDecoder().decode(JobList.self, from: request("/mobile/jobs", token: token)).items
    }

    func submit(_ token: String, id: UUID, title: String, file: Attachment) async throws {
        let result = try await request("/mobile/jobs/" + id.uuidString.lowercased(), "PUT", token: token,
                                       query: [.init(name: "title", value: title), .init(name: "filename", value: file.name)],
                                       data: file.bytes, type: "application/octet-stream")
        guard try JSONDecoder().decode(JobAcknowledgement.self, from: result).id == id else { throw WorkplaceError.response }
    }

    func result(_ id: UUID, token: String) async throws -> Data {
        try await request("/jobs/\(id.uuidString.lowercased())/result", token: token)
    }

    func push(_ device: String, token: String, remove: Bool = false) async throws {
        let data = try JSONEncoder().encode(["platform": "ios", "token": device])
        _ = try await request("/mobile/push/device", remove ? "DELETE" : "PUT", token: token,
                              data: data, type: "application/json")
    }

    func logout(_ token: String) async throws { _ = try await request("/mobile/logout", "POST", token: token) }
}

/// Only the UUID and a digest of the reviewed request survive interrupted submissions.
struct RetryTicket: Codable {
    let id: UUID
    let fingerprint: String

    static func resolve(account: StoredSession, title: String, file: Attachment, previous: RetryTicket?) throws -> Self {
        let digest = Data(SHA256.hash(data: file.bytes)).base64EncodedString()
        let fields = try JSONEncoder().encode([account.origin, account.org, account.user, title, file.name, digest])
        let fingerprint = Data(SHA256.hash(data: fields)).base64EncodedString()
        if let previous, previous.fingerprint == fingerprint { return previous }
        return Self(id: UUID(), fingerprint: fingerprint)
    }
}
