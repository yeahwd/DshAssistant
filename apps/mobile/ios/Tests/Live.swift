import Foundation
import CryptoKit
import Security

/// Trust only the isolated loopback TLS fixture's certificate, for this test session.
private final class TestTrust: NSObject, URLSessionDelegate, URLSessionTaskDelegate {
    let certificate: SecCertificate
    init(pemFile: String) throws {
        let pem = try String(contentsOfFile: pemFile, encoding: .utf8)
            .replacingOccurrences(of: "-----BEGIN CERTIFICATE-----", with: "")
            .replacingOccurrences(of: "-----END CERTIFICATE-----", with: "")
        guard let bytes = Data(base64Encoded: pem, options: .ignoreUnknownCharacters),
              let ca = SecCertificateCreateWithData(nil, bytes as CFData) else { throw WorkplaceError.response }
        certificate = ca
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let p = challenge.protectionSpace
        guard p.authenticationMethod == NSURLAuthenticationMethodServerTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        var failure: CFError?
        guard p.host == "127.0.0.1", let trust = p.serverTrust,
              SecTrustSetAnchorCertificates(trust, [certificate] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess, SecTrustEvaluateWithError(trust, &failure)
        else {
            FileHandle.standardError.write(Data("Loopback fixture TLS verification failed: \(String(describing: failure))\n".utf8))
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}
@main struct Live {
    static func run() async throws {
        func env(_ key: String) throws -> String {
            guard let value = ProcessInfo.processInfo.environment[key], !value.isEmpty else { throw WorkplaceError.endpoint }
            return value
        }
        let origin = try env("S33_ORIGIN")
        guard URLComponents(string: origin)?.host == "127.0.0.1" else { throw WorkplaceError.endpoint }
        let trust = try TestTrust(pemFile: env("S33_CA_PEM"))
        let session = URLSession(configuration: .ephemeral, delegate: trust, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let api = try WorkplaceAPI(origin, session: session)
        let login = try await api.login(user: env("S33_USER"), key: env("S33_KEY"))
        do {
            try await api.verify(login)
            let bytes = Data("Review the agenda\nSend updates\n".utf8)
            let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            let id = UUID(), title = "Swift + remote task", filename = "agenda+notes.txt"
            let file = try Attachment(name: filename, bytes: bytes)
            try await api.submit(login.token, id: id, title: title, file: file)
            try await api.submit(login.token, id: id, title: title, file: file)
            var completed: Job?
            for _ in 0..<120 {
                let matches = try await api.jobs(login.token).filter { $0.id == id }
                guard matches.count == 1, matches[0].filename == filename, matches[0].title == title else { throw WorkplaceError.response }
                if matches[0].state == "succeeded" { completed = matches[0]; break }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            guard let completed, let link = URL(string: "dsh-workplace://task/" + id.uuidString),
                  TaskLink.read(link) == completed.id else { throw WorkplaceError.response }
            let result = try await api.result(id, token: login.token)
            let report = String(decoding: result, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            guard report == "\(bytes.count) 2 5 \(hash)" else { throw WorkplaceError.response }
            try await api.logout(login.token)
            do { _ = try await api.result(id, token: login.token); throw WorkplaceError.response }
            catch WorkplaceError.http(401) {}
            var adminRevoked = false
            if let folder = ProcessInfo.processInfo.environment["S33_REVOKE_DIR"] {
                let next = try await api.login(user: env("S33_USER"), key: env("S33_KEY"))
                try await api.verify(next)
                let sync = URL(fileURLWithPath: folder, isDirectory: true)
                try Data().write(to: sync.appendingPathComponent("request"), options: .atomic)
                let ack = sync.appendingPathComponent("ack").path
                for _ in 0..<100 where !FileManager.default.fileExists(atPath: ack) {
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                guard FileManager.default.fileExists(atPath: ack) else { throw WorkplaceError.response }
                do { _ = try await api.jobs(next.token); throw WorkplaceError.response }
                catch WorkplaceError.http(let status) where [401, 403].contains(status) {}
                do { _ = try await api.result(id, token: next.token); throw WorkplaceError.response }
                catch WorkplaceError.http(let status) where [401, 403].contains(status) {}
                adminRevoked = true
            }
            let receipt: [String: Any] = ["taskId": id.uuidString.lowercased(), "inputSha256": hash, "report": report,
                                           "adminRevoked": adminRevoked, "idempotentSubmissions": 2, "historyMatches": 1, "revokedResultStatus": 401,
                                           "platform": "Swift URLSession on macOS against the workplace TLS fixture"]
            print(String(decoding: try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]), as: UTF8.self))
        } catch {
            try? await api.logout(login.token)
            throw error
        }
    }
    static func main() async {
        do { try await run() }
        catch { FileHandle.standardError.write(Data("Swift live request failed: \(error)\n".utf8)); exit(1) }
    }
}
