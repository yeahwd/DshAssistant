import Foundation

private struct CheckError: Error { let message: String }
private func check(_ accepted: Bool, _ message: String) throws {
    if !accepted { throw CheckError(message: message) }
}
private func rejects(_ body: () throws -> Void) throws {
    do { try body() } catch { return }
    throw CheckError(message: "Expected rejection")
}
@main struct CoreChecks {
    static func main() throws {
        let id = UUID()
        let api = try WorkplaceAPI("https://Workplace.Example:443/")
        try check(api.origin == "https://workplace.example", "canonical origin")
        for raw in ["http://workplace.example", "https://user@workplace.example", "https://workplace.example/private",
                    "https://workplace.example?x=1", "https://workplace.example/#key", "https://workplace.example:65536"] {
            try rejects { _ = try WorkplaceAPI(raw) }
        }
        print("PASS workspace origin admission")
        guard let valid = URL(string: "dsh-workplace://task/" + id.uuidString) else { throw WorkplaceError.response }
        try check(TaskLink.read(valid) == id, "task deep link")
        for raw in ["dsh-workplace://task/not-a-uuid", valid.absoluteString + "?host=other", valid.absoluteString + "#name",
                    "dsh-workplace://other/" + id.uuidString, "https://task/" + id.uuidString,
                    "dsh-workplace://task/00000000-0000-0000-0000-000000000000"] {
            if let url = URL(string: raw) { try check(TaskLink.read(url) == nil, "invalid task deep link") }
        }
        print("PASS task links accept only scoped UUID v4 identifiers")
        let bytes = Data("议程\n".utf8)
        let file = try Attachment(name: "agenda.md", bytes: bytes)
        for name in ["agenda.pdf", "a/b.txt", "a\\b.md", "a\n.md"] { try rejects { _ = try Attachment(name: name, bytes: bytes) } }
        for data in [Data([255]), Data([0]), Data(repeating: 97, count: 65_537)] {
            try rejects { _ = try Attachment(name: "agenda.txt", bytes: data) }
        }
        let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
        try bytes.write(to: path)
        defer { try? FileManager.default.removeItem(at: path) }
        let selected = try Attachment(file: path)
        try check(selected.bytes == bytes, "actual file input")
        print("PASS original UTF-8 bytes, filename bounds and upload limit")
        let record = StoredSession(origin: api.origin, token: "fixture", user: "ada", org: "north")
        let a = try RetryTicket.resolve(account: record, title: "Agenda", file: file, previous: nil)
        let b = try RetryTicket.resolve(account: record, title: "Agenda", file: file, previous: a)
        let c = try RetryTicket.resolve(account: record, title: "Summary", file: file, previous: a)
        let other = StoredSession(origin: api.origin, token: "fixture2", user: "sam", org: "north")
        let d = try RetryTicket.resolve(account: other, title: "Agenda", file: file, previous: a)
        try check(a.id == b.id && a.id != c.id && a.id != d.id, "retry scope")
        let serialized = try JSONSerialization.jsonObject(with: JSONEncoder().encode(a)) as? [String: String]
        try check(Set(serialized?.keys.map { $0 } ?? []) == Set(["id", "fingerprint"]), "private retry data")
        print("PASS stable retry UUID bound to the account and reviewed task")
    }
}
