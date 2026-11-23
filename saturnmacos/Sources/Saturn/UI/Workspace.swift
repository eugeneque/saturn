import Foundation

/// Что открыто во вкладке.
enum Route: Hashable, Codable {
    case dashboard
    case space(String)
    case folder(String)
    case page(String)
    case mail
    case calendar
    case tasks
    /// Планирование проекта: диаграмма Ганта и прогноз.
    case planning(String)
    /// Artifact Wiki: список вики проекта или пространства, главная вики и её страница.
    case wikis(String)
    case wiki(String)
    case wikiPage(String)
    case apps
    case mcp
    case settings
    case pro
    case whatsNew
    /// Записи встреч; с id страницы — открыта эта запись.
    case meetings(String?)

    var isMeetings: Bool { if case .meetings = self { return true } else { return false } }
    var isPlanning: Bool { if case .planning = self { return true } else { return false } }
    var isWiki: Bool {
        switch self {
        case .wikis, .wiki, .wikiPage: return true
        default: return false
        }
    }

    /// Вкладками открываются только страницы из пространств; разделы приложения показываются без вкладки.
    var isTabbable: Bool {
        switch self {
        case .space, .folder, .page: return true
        default: return false
        }
    }
}

struct OpenTab: Identifiable, Hashable, Codable {
    var id = UUID()
    var route: Route
}

/// Открытые вкладки окна. Каждая страница или папка пространства открывается своей вкладкой; повторное открытие — переключает.
/// Разделы (дашборд, почта, новости…) вкладок не создают: они показываются поверх, пока не выбрана вкладка.
@MainActor
final class Workspace: ObservableObject {
    @Published private(set) var tabs: [OpenTab] = []
    @Published var active: UUID?
    /// Открытый раздел вне вкладок; nil — показывается активная вкладка.
    @Published private(set) var section: Route? = .dashboard
    /// Раздел настроек, который открыть при переходе в «Настройки».
    @Published var settingsSection: SettingsSection = .general
    /// «Настройки» открываются отдельным окном поверх приложения, как карточки в «Приложениях», а не вкладкой.
    @Published var settingsOpen = false
    /// Открыть в сайдбаре окно «Настроить сайдбар» (из «Что нового?»).
    @Published var customizeSidebar = false
    /// Версия, к записи которой прокрутить «Что нового?» (saturn://whats-new/0.2.1).
    @Published var whatsNewFocus: String?

    private var profileID = ""
    private(set) var loaded = false

    var activeRoute: Route? { section ?? tabs.first { $0.id == active }?.route }

    /// Вкладка, выделенная в панели вкладок (нет, пока открыт раздел).
    var selectedTab: UUID? { section == nil ? active : nil }

    func load(profile: String) {
        profileID = profile
        tabs = []
        if let data = AppPaths.defaults.data(forKey: key), let saved = try? JSONDecoder().decode([OpenTab].self, from: data) {
            tabs = saved.filter { $0.route.isTabbable }
        }
        active = tabs.first?.id
        section = .dashboard
        loaded = true
    }

    func select(_ id: UUID) {
        active = id
        section = nil
    }

    func open(_ route: Route) {
        if route == .settings { settingsOpen = true; return }
        guard route.isTabbable else { section = route; return }
        section = nil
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
        guard route.isTabbable else { section = route; return }
        if section != nil { open(route); return }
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
        if tabs.isEmpty {
            active = nil
            section = .dashboard
        } else if active == id {
            active = tabs[min(i, tabs.count - 1)].id
        }
        persist()
    }

    func closeActive() { if let selectedTab { close(selectedTab) } }

    func closeOthers(_ id: UUID) {
        tabs.removeAll { $0.id != id }
        select(id)
        persist()
    }

    /// Закрывает вкладки удалённых страниц и папок.
    func prune(_ exists: (Route) -> Bool) {
        let before = tabs.count
        tabs.removeAll { !exists($0.route) }
        if !tabs.contains(where: { $0.id == active }) { active = tabs.last?.id }
        if active == nil { section = .dashboard }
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
        // Из раздела — сначала к текущей вкладке, дальше по кругу.
        if section != nil { select(tabs[i].id); return }
        select(tabs[(i + delta + tabs.count) % tabs.count].id)
    }

    private var key: String { "saturn.tabs.\(profileID)" }

    private func persist() {
        if let data = try? JSONEncoder().encode(tabs) { AppPaths.defaults.set(data, forKey: key) }
    }
}
