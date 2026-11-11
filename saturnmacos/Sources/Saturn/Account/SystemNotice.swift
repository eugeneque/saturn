import Foundation
import UserNotifications

/// Системное уведомление macOS (Центр уведомлений) — например, об ответе на ваш комментарий.
/// Разрешение спрашивается при первом уведомлении. Без собранного .app (swift run, тесты) центр уведомлений
/// недоступен — тогда остаются только «Входящие».
enum SystemNotice {
    static func post(_ notice: (title: String, body: String)?) {
        guard let notice, Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil else { return }
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = notice.title
            content.body = notice.body
            content.sound = .default
            center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }
}
