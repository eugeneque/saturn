import AppKit
import CoreAudio

/// Сервис видеовстреч, который Artifact узнаёт: по приложению (bundle id, имя процесса) или по вкладке браузера.
struct MeetingApp: Hashable {
    let id: String
    let title: String
    let bundles: [String]
    let names: [String]
    /// Подстроки адреса вкладки (хост + путь) для веб-версии.
    let urls: [String]

    static let catalog = [
        MeetingApp(id: "telemost", title: "Телемост", bundles: ["ru.yandex.telemost", "com.yandex.telemost", "ru.yandex.desktop.telemost"],
                   names: ["Телемост", "Telemost"], urls: ["telemost.yandex", "telemost.360.yandex"]),
        MeetingApp(id: "zoom", title: "Zoom", bundles: ["us.zoom"], names: ["zoom.us"], urls: ["zoom.us/wc", "zoom.us/j/", "zoom.com/wc"]),
        MeetingApp(id: "discord", title: "Discord", bundles: ["com.hnc.Discord"], names: ["Discord"], urls: ["discord.com/channels"]),
        MeetingApp(id: "compass", title: "Compass", bundles: ["com.getcompass"], names: ["Compass"], urls: ["getcompass"]),
        MeetingApp(id: "element", title: "Element", bundles: ["im.riot"], names: ["Element"], urls: ["app.element.io", "call.element.io", "element."]),
    ]

    /// Ручная запись без распознанного сервиса.
    static let generic = MeetingApp(id: "generic", title: "Встреча", bundles: [], names: [], urls: [])
}

struct DetectedMeeting: Equatable {
    let app: MeetingApp
    /// Приложение, в котором идёт звонок (сам сервис или браузер) — для значка.
    let host: String
    /// Префикс bundle id, по которому собираем процессы для записи звука собеседников.
    let audioPrefixes: [String]

    var icon: NSImage? {
        guard !host.isEmpty else { return nil }
        let apps = NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier?.hasPrefix(host) == true }
        return (apps.first { $0.activationPolicy == .regular } ?? apps.first)?.icon
    }

    /// Процессы, звук которых пишем; пусто — пишем всю систему.
    func audioProcesses() -> [AudioObjectID] {
        guard !audioPrefixes.isEmpty else { return [] }
        return AudioProcess.all().filter { p in audioPrefixes.contains { p.bundle.hasPrefix($0) } }.map(\.object)
    }
}

/// Встреча = процесс сервиса держит микрофон. Для браузера дополнительно смотрим адреса вкладок (AppleScript).
@MainActor
final class MeetingDetector {
    private struct Browser {
        let bundles: [String]
        /// Приложение, которому отправляем AppleScript.
        let app: String
    }

    private static let browsers = [
        Browser(bundles: ["com.google.Chrome"], app: "com.google.Chrome"),
        Browser(bundles: ["ru.yandex.desktop.yandex-browser"], app: "ru.yandex.desktop.yandex-browser"),
        Browser(bundles: ["company.thebrowser.Browser"], app: "company.thebrowser.Browser"),
        Browser(bundles: ["com.microsoft.edgemac"], app: "com.microsoft.edgemac"),
        Browser(bundles: ["com.brave.Browser"], app: "com.brave.Browser"),
        Browser(bundles: ["com.vivaldi.Vivaldi"], app: "com.vivaldi.Vivaldi"),
        // Safari пишет микрофон из процесса WebKit.GPU.
        Browser(bundles: ["com.apple.Safari", "com.apple.WebKit"], app: "com.apple.Safari"),
    ]

    private var tabs: [String: (at: Date, urls: [String])] = [:]
    private var asking: Set<String> = []
    private let scripts = DispatchQueue(label: "saturn.meeting.tabs")

    func poll() -> DetectedMeeting? {
        let own = getpid()
        let capturing = AudioProcess.all().filter { $0.input && $0.pid != own }
        for p in capturing {
            let name = NSRunningApplication(processIdentifier: p.pid)?.localizedName ?? ""
            if let app = MeetingApp.catalog.first(where: { app in
                app.bundles.contains { p.bundle.hasPrefix($0) } || app.names.contains { name.localizedCaseInsensitiveContains($0) }
            }) {
                let prefix = app.bundles.first { p.bundle.hasPrefix($0) } ?? p.bundle
                return DetectedMeeting(app: app, host: prefix, audioPrefixes: prefix.isEmpty ? [] : [prefix])
            }
        }
        for p in capturing {
            guard let browser = Self.browsers.first(where: { b in b.bundles.contains { p.bundle.hasPrefix($0) } }) else { continue }
            let urls = tabURLs(browser.app)
            if let app = MeetingApp.catalog.first(where: { app in
                urls.contains { url in app.urls.contains { url.localizedCaseInsensitiveContains($0) } }
            }) {
                return DetectedMeeting(app: app, host: browser.app, audioPrefixes: browser.bundles)
            }
        }
        return nil
    }

    /// Адреса вкладок браузера из кэша; устаревший кэш обновляется в фоне — ответ придёт к следующему опросу.
    private func tabURLs(_ app: String) -> [String] {
        let cached = tabs[app]
        if (cached.map { Date().timeIntervalSince($0.at) > 8 } ?? true), !asking.contains(app),
           NSRunningApplication.runningApplications(withBundleIdentifier: app).isEmpty == false {
            asking.insert(app)
            scripts.async { [weak self] in
                let urls = Self.askTabs(app)
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        self?.tabs[app] = (Date(), urls)
                        self?.asking.remove(app)
                    }
                }
            }
        }
        return cached?.urls ?? []
    }

    /// Chromium-браузеры и Safari одинаково отдают `URL of tabs of windows`. Первый раз macOS спросит разрешение.
    private nonisolated static func askTabs(_ app: String) -> [String] {
        let source = """
        tell application id "\(app)"
            set out to ""
            repeat with w in windows
                repeat with t in tabs of w
                    set out to out & (URL of t) & linefeed
                end repeat
            end repeat
            return out
        end tell
        """
        var error: NSDictionary?
        let result = NSAppleScript(source: source)?.executeAndReturnError(&error)
        return (result?.stringValue ?? "").split(separator: "\n").map(String.init)
    }
}
