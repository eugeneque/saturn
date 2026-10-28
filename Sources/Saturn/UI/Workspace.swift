import Foundation

/// Что открыто во вкладке.
enum Route: Hashable, Codable {
    case dashboard
    case space(String)
    case folder(String)
    case page(String)
    case mail
    case news
    case apps
    case mcp
    case settings
    case pro
}

struct OpenTab: Identifiable, Hashable, Codable {
    var id = UUID()
    var route: Route
}

/// Открытые вкладки окна. Каждая страница, папка или раздел открывается своей вкладкой; повторное открытие — переключает.
@MainActor
final class Workspace: ObservableObject {
    @Published private(set) var tabs: [OpenTab] = []
    @Published var active: UUID?
    /// Раздел настроек, который открыть при переходе в «Настройки».
    @Published var settingsSection: SettingsSection = .general
    /// «Настройки» открываются отдельным окном поверх приложения, как карточки в «Приложениях», а не вкладкой.
    @Published var settingsOpen = false

    private var profileID = ""

    var activeRoute: Route? { tabs.first { $0.id == active }?.route }

    func load(profile: String) {
        profileID = profile
        tabs = []
        if let data = AppPaths.defaults.data(forKey: key), let saved = try? JSONDecoder().decode([OpenTab].self, from: data) {
            tabs = saved.filter { $0.route != .settings }
        }
        if tabs.isEmpty {
            tabs = [OpenTab(route: .dashboard)]
        }
        active = tabs.first?.id
    }

    func open(_ route: Route) {
        if route == .settings { settingsOpen = true; return }
        if let t = tabs.first(where: { $0.route == route }) {
            active = t.id
        } else {
            let t = OpenTab(route: route)
            // Новая вкладка — сразу справа от активной, как в браузере.
            let i = tabs.firstIndex { $0.id == active }.map { $0 + 1 } ?? tabs.count
            tabs.insert(t, at: i)
            active = t.id
        }
        persist()
    }

    /// Открывает в текущей вкладке, не плодя новые (⌥-клик и переходы внутри раздела).
    func replace(with route: Route) {
        if route == .settings { settingsOpen = true; return }
        if let i = tabs.firstIndex(where: { $0.id == active }) {
            if let existing = tabs.first(where: { $0.route == route }), existing.id != active { active = existing.id } else {
                tabs[i].route = route
            }
        } else {
            open(route)
        }
        persist()
    }

    func close(_ id: UUID) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs.remove(at: i)
        if tabs.isEmpty { tabs = [OpenTab(route: .dashboard)] }
        if active == id { active = tabs[min(i, tabs.count - 1)].id }
        persist()
    }

    func closeActive() { if let active { close(active) } }

    func closeOthers(_ id: UUID) {
        tabs.removeAll { $0.id != id }
        active = id
        persist()
    }

    /// Закрывает вкладки удалённых страниц и папок.
    func prune(_ exists: (Route) -> Bool) {
        let before = tabs.count
        tabs.removeAll { !exists($0.route) }
        if tabs.isEmpty { tabs = [OpenTab(route: .dashboard)] }
        if !tabs.contains(where: { $0.id == active }) { active = tabs.last?.id }
        if tabs.count != before { persist() }
    }

    func move(_ id: UUID, before target: UUID) {
        guard id != target, let from = tabs.firstIndex(where: { $0.id == id }) else { return }
        let tab = tabs.remove(at: from)
        let to = tabs.firstIndex { $0.id == target } ?? tabs.count
        tabs.insert(tab, at: to)
        persist()
    }

    func selectNext(_ delta: Int) {
        guard let i = tabs.firstIndex(where: { $0.id == active }), !tabs.isEmpty else { return }
        active = tabs[(i + delta + tabs.count) % tabs.count].id
    }

    private var key: String { "saturn.tabs.\(profileID)" }

    private func persist() {
        if let data = try? JSONEncoder().encode(tabs) { AppPaths.defaults.set(data, forKey: key) }
    }
}
