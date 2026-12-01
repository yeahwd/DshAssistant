import SwiftUI
import UniformTypeIdentifiers

struct WorkplaceScreen: View {
    @ObservedObject var store: WorkplaceStore
    var enableNotifications: () -> Void
    @State private var origin = ""
    @State private var user = ""
    @State private var key = ""
    @State private var choosingFile = false
    @State private var confirming = false

    var body: some View {
        NavigationStack {
            Form {
                if let account = store.account {
                    Section("account") {
                        Text(verbatim: account.org + " / " + account.user)
                        Text(verbatim: account.origin).font(.footnote).foregroundStyle(.secondary)
                        Button("sign-out", role: .destructive) { Task { await store.logout() } }
                    }
                    if store.verified {
                        Section("new-task") {
                            TextField("task-title", text: $store.title)
                            Button("choose-file") { choosingFile = true }
                            if let file = store.attachment { Text(verbatim: file.name) }
                            Button("review-task") { confirming = true }
                                .disabled(store.busy || store.attachment == nil || store.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.title.count > 200)
                        }
                        Section("task-history") {
                            if store.jobs.isEmpty { Text("empty-history").foregroundStyle(.secondary) }
                            ForEach(store.jobs) { job in
                                Button {
                                    Task { await store.open(job.id, share: false) }
                                } label: {
                                    VStack(alignment: .leading) {
                                        Text(verbatim: job.title)
                                        Text(verbatim: job.filename)
                                            .font(.caption).foregroundStyle(.secondary)
                                        Text(LocalizedStringKey("job-" + job.state))
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                        if let result = store.result {
                            Section("result") {
                                Text(verbatim: String(decoding: result.bytes, as: UTF8.self)).textSelection(.enabled)
                                Button("share-result") { Task { await store.open(result.id, share: true) } }
                            }
                        }
                        Section("notifications") {
                            Button("enable-notifications", action: enableNotifications)
                            if !store.pushStatus.isEmpty { Text(LocalizedStringKey(store.pushStatus)) }
                        }
                    }
                    Button("refresh") { Task { await store.refresh() } }
                } else {
                    Section("sign-in") {
                        TextField("workspace-address", text: $origin)
                        TextField("account-name", text: $user)
                        SecureField("account-key", text: $key)
                        Button("sign-in") {
                            let secret = key
                            key = ""
                            Task { await store.login(origin: origin, user: user, key: secret) }
                        }.disabled(store.busy || key.isEmpty || user.isEmpty || origin.isEmpty)
                    }
                }
                if !store.status.isEmpty {
                    Text(LocalizedStringKey(store.status)).accessibilityAddTraits(.isStaticText)
                }
            }
            #if os(iOS)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
            .navigationTitle("workplace")
            .refreshable { await store.refresh() }
            .fileImporter(isPresented: $choosingFile, allowedContentTypes: [.plainText, UTType(filenameExtension: "md") ?? .plainText,
                                                                            UTType(filenameExtension: "markdown") ?? .plainText]) { answer in
                do { store.attachment = try Attachment(file: answer.get()) }
                catch let error as CocoaError where error.code == .userCancelled { return }
                catch { store.status = "invalid-file" }
            }
            .sheet(isPresented: $confirming) {
                NavigationStack {
                    Form {
                        if let account = store.account, let file = store.attachment, store.verified {
                            Text("confirm-execution")
                            LabeledContent("account", value: account.org + " / " + account.user)
                            LabeledContent("task-title", value: store.title)
                            LabeledContent("file", value: file.name)
                            LabeledContent("bytes", value: String(file.bytes.count))
                            Button("approve") {
                                confirming = false
                                Task { await store.submit() }
                            }
                        }
                        Button("cancel", role: .cancel) { confirming = false }
                    }.navigationTitle("review-task")
                }
            }
        }
    }
}
