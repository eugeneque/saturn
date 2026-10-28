import AppKit
import Sparkle

/// Автообновление через Sparkle: раз в день смотрит appcast.xml на сервере (SUFeedURL в Info.plist),
/// показывает «Доступна новая версия», скачивает, проверяет подпись (SUPublicEDKey) и перезапускает Saturn.
/// Выпуск версии — scripts/release.sh. В `swift run` без собранного бандла адреса нет, и обновлятор спит.
@MainActor
final class Updater: NSObject, SPUStandardUserDriverDelegate {
    private var controller: SPUStandardUpdaterController?

    var enabled: Bool { controller != nil }

    func start() {
        guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: self)
    }

    func checkNow() {
        NSApp.activate()
        controller?.checkForUpdates(nil)
    }

    // Saturn живёт в строке меню без иконки в Доке: окно обновления надо вывести вперёд самим,
    // иначе оно откроется за другими окнами и его не заметят.
    nonisolated var supportsGentleScheduledUpdateReminders: Bool { true }

    nonisolated func standardUserDriverShouldHandleShowingScheduledUpdate(_ update: SUAppcastItem, andInImmediateFocus immediateFocus: Bool) -> Bool {
        true
    }

    nonisolated func standardUserDriverWillHandleShowingUpdate(_ handleShowingUpdate: Bool, forUpdate update: SUAppcastItem, state: SPUUserUpdateState) {
        DispatchQueue.main.async { NSApp.activate() }
    }
}
