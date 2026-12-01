import Foundation
import SwiftUI

struct FileResult: Identifiable {
    let id: UUID
    let bytes: Data
    var name: String { "result-" + id.uuidString.lowercased() + ".txt" }
}

@MainActor final class WorkplaceStore: ObservableObject {
    @Published private(set) var account: StoredSession?
    @Published private(set) var verified = false
    @Published private(set) var busy = false
    @Published private(set) var jobs: [Job] = []
    @Published var title = ""
    @Published var attachment: Attachment?
    @Published private(set) var result: FileResult?
    @Published var sharing: FileResult?
    @Published var status = ""
    @Published var pushStatus = ""
    private let vault = SessionVault()
    private let retryKey = "workplace.mobile.pending-digest"
    private var generation = 0
    private var refreshRequest = 0
    private var resultRequest = 0
    private var pendingLink: UUID?
    private var active = false
    private var registered: (String, String)?
    private var registering: (String, String)?

    func activate() async {
        active = true
        registered = nil
        if account == nil {
            do { account = try vault.read() }
            catch { status = "keychain-error"; return }
        }
        if account != nil { await refresh() }
    }

    func conceal() {
        active = false
        generation += 1
        busy = false
        clearVisible()
    }

    private func clearVisible() {
        resultRequest += 1
        verified = false
        jobs = []
        result = nil
        sharing = nil
    }

    private func forget() {
        clearVisible()
        account = nil
        pendingLink = nil
        registered = nil
        registering = nil
        pushStatus = ""
        title = ""
        attachment = nil
        UserDefaults.standard.removeObject(forKey: retryKey)
    }

    private func fail(_ error: Error) {
        switch error {
        case WorkplaceError.http(401), WorkplaceError.session:
            generation += 1
            busy = false
            forget()
            do { try vault.clear(); status = "session-ended" }
            catch { status = "keychain-error" }
        case WorkplaceError.http(403), WorkplaceError.http(404):
            result = nil; sharing = nil; status = "resource-unavailable"
        case WorkplaceError.attachment, WorkplaceError.forbiddenFile:
            status = "invalid-file"
        default:
            status = "request-failed"
        }
    }

    func login(origin: String, user: String, key: String) async {
        guard active, !busy, account == nil else { return }
        busy = true
        let version = generation
        defer { if version == generation { busy = false } }
        do {
            let api = try WorkplaceAPI(origin)
            let record = try await api.login(user: user, key: key)
            guard generation == version, active else { try? await api.logout(record.token); return }
            do { try vault.save(record) } catch {
                status = "keychain-error"
                try? await api.logout(record.token)
                return
            }
            account = record
            await refresh()
        } catch {
            guard generation == version else { return }
            status = error as? WorkplaceError == .endpoint ? "invalid-origin" : "login-failed"
        }
    }

    func refresh() async {
        guard active, let record = account else { return }
        refreshRequest += 1
        let request = refreshRequest
        let version = generation
        do {
            let api = try WorkplaceAPI(record.origin)
            try await api.verify(record)
            let history = try await api.jobs(record.token)
            guard version == generation, request == refreshRequest, account == record, active else { return }
            jobs = history
            if let result, !history.contains(where: { $0.id == result.id && $0.state == "succeeded" }) {
                self.result = nil
                self.sharing = nil
            }
            verified = true
            if let data = UserDefaults.standard.data(forKey: retryKey),
               let prior = try? JSONDecoder().decode(RetryTicket.self, from: data),
               history.contains(where: { $0.id == prior.id }) {
                if let attachment,
                   let current = try? RetryTicket.resolve(account: record, title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                                                         file: attachment, previous: prior),
                   current.id == prior.id {
                    self.title = ""
                    self.attachment = nil
                }
                UserDefaults.standard.removeObject(forKey: retryKey)
            }
            if let id = pendingLink {
                pendingLink = nil
                await open(id, share: false)
            }
        } catch {
            guard version == generation, request == refreshRequest else { return }
            clearVisible()
            fail(error)
        }
    }

    func follow(_ id: UUID) async {
        pendingLink = id
        if active, account != nil { await refresh() }
    }

    func submit() async {
        let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, active, verified, let account, let attachment, !clean.isEmpty, clean.count <= 200 else { return }
        let version = generation
        busy = true
        defer { if version == generation { busy = false } }
        do {
            let api = try WorkplaceAPI(account.origin)
            let prior = UserDefaults.standard.data(forKey: retryKey).flatMap { try? JSONDecoder().decode(RetryTicket.self, from: $0) }
            let ticket = try RetryTicket.resolve(account: account, title: clean, file: attachment, previous: prior)
            try await api.verify(account)
            guard generation == version, active else { return }
            UserDefaults.standard.set(try JSONEncoder().encode(ticket), forKey: retryKey)
            try await api.submit(account.token, id: ticket.id, title: clean, file: attachment)
            guard generation == version, active else { return }
            self.attachment = nil
            title = ""
            status = "submitted"
            await refresh()
        } catch {
            guard generation == version else { return }
            switch error {
            case WorkplaceError.http(401), WorkplaceError.session: fail(error)
            default: status = "check-history"
            }
        }
    }

    func open(_ id: UUID, share: Bool) async {
        guard active, let account else { return }
        resultRequest += 1
        let request = resultRequest
        let version = generation
        result = nil; sharing = nil
        do {
            let api = try WorkplaceAPI(account.origin)
            try await api.verify(account)
            guard let job = try await api.jobs(account.token).first(where: { $0.id == id }) else { throw WorkplaceError.http(404) }
            guard version == generation, request == resultRequest else { return }
            guard job.state == "succeeded" else { status = "result-pending"; return }
            let bytes = try await api.result(id, token: account.token)
            guard version == generation, request == resultRequest, active else { return }
            let file = FileResult(id: id, bytes: bytes)
            result = file
            if share { sharing = file }
        } catch { if generation == version && request == resultRequest { fail(error) } }
    }

    func registerPush(_ device: String, force: Bool = false) async {
        guard active, verified, let account else { return }
        if !force, let registered, registered == (account.token, device) { return }
        if let registering, registering == (account.token, device) { return }
        registering = (account.token, device)
        let version = generation
        defer { if registering?.0 == account.token && registering?.1 == device { registering = nil } }
        do {
            let api = try WorkplaceAPI(account.origin)
            try await api.push(device, token: account.token)
            guard version == generation, self.account == account else { return }
            registered = (account.token, device)
            pushStatus = "notifications-enabled"
        } catch {
            guard generation == version else { return }
            if case WorkplaceError.http(401) = error { fail(error) } else { pushStatus = "notifications-unavailable" }
        }
    }

    func logout() async {
        guard let record = account else { return }
        generation += 1
        let version = generation
        forget()
        busy = true
        defer { if generation == version { busy = false } }
        var stored = true
        do { try vault.clear() } catch { stored = false }
        var ended = false
        do {
            let api = try WorkplaceAPI(record.origin)
            try await api.logout(record.token)
            ended = true
        } catch WorkplaceError.http(401) { ended = true }
        catch { ended = false }
        guard generation == version else { return }
        status = stored ? (ended ? "signed-out" : "logout-unconfirmed") : "keychain-error"
    }
}
