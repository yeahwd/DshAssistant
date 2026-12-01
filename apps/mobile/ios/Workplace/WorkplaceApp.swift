#if os(iOS)
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import UserNotifications

private struct ShareResult: UIViewControllerRepresentable {
    let file: FileResult
    func makeUIViewController(context: Context) -> UIActivityViewController {
        let item = NSItemProvider()
        item.suggestedName = file.name
        item.registerDataRepresentation(forTypeIdentifier: UTType.plainText.identifier, visibility: .all) { send in
            send(file.bytes, nil)
            return nil
        }
        return UIActivityViewController(activityItemsConfiguration: UIActivityItemsConfiguration(itemProviders: [item]))
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private final class Notifications: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, ObservableObject {
    @Published var token: String?
    @Published var task: UUID?
    @Published var failure = 0

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    @MainActor func register(request: Bool = false) async {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: break
        case .notDetermined where request:
            do {
                guard try await center.requestAuthorization(options: [.alert, .sound]) else { failure += 1; return }
            } catch { failure += 1; return }
        default:
            if request { failure += 1 }
            return
        }
        UIApplication.shared.registerForRemoteNotifications()
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        failure += 1
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier, let raw = info["taskId"] as? String,
           let id = TaskLink.uuid(raw) { DispatchQueue.main.async { self.task = id } }
        completionHandler()
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner])
    }
}

@main struct WorkplaceApp: App {
    @UIApplicationDelegateAdaptor(Notifications.self) private var notifications
    @StateObject private var store = WorkplaceStore()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            WorkplaceScreen(store: store) {
                Task {
                    await notifications.register(request: true)
                    if let token = notifications.token { await store.registerPush(token, force: true) }
                }
            }
            .sheet(item: $store.sharing) { ShareResult(file: $0) }
            .overlay {
                if phase != .active { Color(uiColor: .systemBackground).ignoresSafeArea().accessibilityHidden(true) }
            }
            .onChange(of: phase, initial: true) { _, phase in
                if phase == .background { store.conceal() }
                if phase == .active {
                    Task {
                        await store.activate()
                        if store.verified {
                            await notifications.register()
                            if let token = notifications.token { await store.registerPush(token) }
                        }
                    }
                }
            }
            .task(id: phase == .active && store.account != nil) {
                guard phase == .active, store.account != nil else { return }
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(10)) } catch { return }
                    if !store.busy { await store.refresh() }
                }
            }
            .onChange(of: store.verified) { _, ready in
                guard ready else { return }
                Task {
                    await notifications.register()
                    if let token = notifications.token { await store.registerPush(token) }
                }
            }
            .onChange(of: notifications.token) { _, token in
                if let token { Task { await store.registerPush(token) } }
            }
            .onChange(of: notifications.failure) { _, _ in store.pushStatus = "notifications-unavailable" }
            .onChange(of: notifications.task, initial: true) { _, id in
                if let id { notifications.task = nil; Task { await store.follow(id) } }
            }
            .onOpenURL { url in
                if let id = TaskLink.read(url) { Task { await store.follow(id) } }
                else if url.isFileURL {
                    guard store.account != nil else { store.status = "sign-in-before-import"; return }
                    do { store.attachment = try Attachment(file: url) }
                    catch { store.status = "invalid-file" }
                }
            }
        }
    }
}
#endif
