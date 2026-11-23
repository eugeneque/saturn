import AppKit
import Sparkle

/// Автообновление через Sparkle: при запуске и раз в час смотрит appcast.xml на сервере (SUFeedURL в Info.plist),
/// сам скачивает новую версию, проверяет подпись (SUPublicEDKey) и ставит её, когда Artifact закрывают, —
/// следующий запуск уже новый. Окнами работу не прерывает: о скачанной версии говорит плашка в сайдбаре,
/// по клику на неё Artifact ставит версию сразу и перезапускается.
/// Выпуск версии — scripts/release.sh. В `swift run` без собранного бандла адреса нет, и обновлятор спит.
/// `--preview-update 0.4.0` показывает плашку без сервера (для разработки).
@MainActor
final class Updater: NSObject, ObservableObject, SPUUpdaterDelegate, SPUStandardUserDriverDelegate {
    private var controller: SPUStandardUpdaterController?

    /// Версия, которую можно поставить; nil — Artifact свежий.
    @Published private(set) var available: String?
    /// Версия скачана и поставится при выходе; `install()` ставит её сразу.
    @Published private(set) var ready = false
    private var installNow: (() -> Void)?
    @Published private(set) var lastError: String?

    var enabled: Bool { controller != nil }

    func start() {
        if let i = CommandLine.arguments.firstIndex(of: "--preview-update"), i + 1 < CommandLine.arguments.count {
            available = CommandLine.arguments[i + 1]
        }
        guard controller == nil else { return }
        guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: self)
        // Тихо качать и ставить при выходе — без вопросов «Установить сейчас?».
        controller?.updater.automaticallyChecksForUpdates = true
        controller?.updater.automaticallyDownloadsUpdates = true
        // A long-running menu-bar app may not restart for days. Check on launch
        // as well as on Sparkle's hourly schedule; never interrupt with an install.
        controller?.updater.checkForUpdatesInBackground()
    }

    /// Кнопка на плашке: скачанную версию — поставить и перезапуститься, иначе — обычное окно Sparkle.
    func install() {
        if let installNow { installNow() } else { checkNow() }
    }

    func checkNow() {
        NSApp.activate()
        lastError = nil
        controller?.checkForUpdates(nil)
    }

    // MARK: SPUUpdaterDelegate

    nonisolated func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
        let version = item.displayVersionString
        DispatchQueue.main.async { self.available = version }
    }

    nonisolated func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        DispatchQueue.main.async { if !self.ready { self.available = nil } }
    }

    /// Версия скачана и поставится при выходе; сообщаем сами (плашкой), а Sparkle окно не показывает.
    nonisolated func updater(_ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem,
                             immediateInstallationBlock immediateInstallHandler: @escaping () -> Void) -> Bool {
        let version = item.displayVersionString
        DispatchQueue.main.async {
            self.available = version
            self.ready = true
            self.installNow = immediateInstallHandler
        }
        return true
    }

    nonisolated func updater(_ updater: SPUUpdater, didAbortWithError error: Error) {
        let message = error.localizedDescription
        NSLog("Artifact update failed: %@", message)
        DispatchQueue.main.async { self.lastError = message }
    }

    // MARK: SPUStandardUserDriverDelegate

    nonisolated var supportsGentleScheduledUpdateReminders: Bool { true }

    /// Фоновая проверка не открывает окно поверх работы — о версии говорит плашка в сайдбаре.
    nonisolated func standardUserDriverShouldHandleShowingScheduledUpdate(_ update: SUAppcastItem, andInImmediateFocus immediateFocus: Bool) -> Bool {
        false
    }

    // Artifact живёт в строке меню без иконки в Доке: окно обновления надо вывести вперёд самим,
    // иначе оно откроется за другими окнами и его не заметят.
    nonisolated func standardUserDriverWillHandleShowingUpdate(_ handleShowingUpdate: Bool, forUpdate update: SUAppcastItem, state: SPUUserUpdateState) {
        guard handleShowingUpdate else { return }
        DispatchQueue.main.async { NSApp.activate() }
    }
}
