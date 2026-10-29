import SwiftUI

/// Сайдбар: профиль, поиск, разделы, дерево пространств, внизу — обновление, «Что нового?» и настройки.
/// Любой раздел и группу можно спрятать (правый клик или «Настроить сайдбар») — выбор хранится в `SidebarPrefs`.
struct Sidebar: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var updater: Updater
    @AppStorage(SidebarPrefs.hiddenKey, store: AppPaths.defaults) private var hiddenRaw = ""
    @AppStorage(SidebarPrefs.foldedKey, store: AppPaths.defaults) private var foldedRaw = ""
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seenRelease = ""
    @AppStorage(Paint.planetKey) private var planet = Paint.sky

    @State private var query = ""
    @State private var collapsed: Set<String> = []
    @State private var renaming: String?
    @State private var draft = ""
    @State private var pendingDelete: Deletion?
    @State private var newProfile = false
    /// Версия, плашку которой закрыли до следующего запуска.
    @State private var dismissedUpdate: String?
    @FocusState private var renameFocus: Bool
    @FocusState private var searchFocus: Bool

    private enum Deletion: Identifiable {
        case space(Space), folder(Folder), page(PageInfo)
        var id: String {
            switch self {
            case .space(let s): return s.id
            case .folder(let f): return f.id
            case .page(let p): return p.id
            }
        }
        var title: String {
            switch self {
            case .space(let s): return "Удалить пространство «\(s.name)»?"
            case .folder(let f): return "Удалить папку «\(f.name)»?"
            case .page(let p): return "Удалить страницу «\(p.displayTitle)»?"
            }
        }
    }

    private var prefs: SidebarPrefs { SidebarPrefs(hidden: hiddenRaw, folded: foldedRaw) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.frame(height: 40)
            profileSwitcher.padding(.horizontal, 10)
            searchField.padding(.horizontal, 10).padding(.top, 8)

            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    if query.trimmingCharacters(in: .whitespaces).isEmpty {
                        sections
                        if prefs.shows(.spaces) { spacesTree }
                    } else {
                        searchResults
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 10)
            }

            footer
        }
        .alert(pendingDelete?.title ?? "", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button("Удалить", role: .destructive) { confirmDelete() }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Всё содержимое будет удалено без возможности восстановления.")
        }
        .sheet(isPresented: $newProfile) { NewProfileSheet() }
    }

    // MARK: - Профиль и поиск

    @State private var profileMenu = false

    private var profileSwitcher: some View {
        Button { profileMenu.toggle() } label: {
            HStack(spacing: 9) {
                ProfileAvatar(profile: profiles.current, size: 26)
                VStack(alignment: .leading, spacing: 0) {
                    Text(profiles.current.name).font(Theme.text(13.5, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(profiles.current.plan == .pro ? "Saturn Pro" : "Бесплатный план")
                        .font(Theme.text(11)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.faint)
            }
            .padding(.horizontal, 6).padding(.vertical, 5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .popover(isPresented: $profileMenu, arrowEdge: .bottom) {
            ProfileMenu(close: { profileMenu = false }, newProfile: { newProfile = true })
        }
    }

    /// Поиск в духе панели команд: тихая плашка с подсказкой ⌘K, по ⌘K — фокус сюда.
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
            TextField("Поиск", text: $query)
                .textFieldStyle(.plain)
                .font(Theme.text(13))
                .focused($searchFocus)
                .onExitCommand { query = ""; searchFocus = false }
            if query.isEmpty {
                Text("⌘K").font(Theme.text(10.5, weight: .medium)).foregroundStyle(Theme.faint)
                    .padding(.horizontal, 5).frame(height: 18)
                    .background(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(Theme.line))
            } else {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).foregroundStyle(Theme.faint)
            }
        }
        .padding(.leading, 10).padding(.trailing, 6)
        .frame(height: 30)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface.opacity(0.7)))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
        .background {
            Button("") { searchFocus = true }.keyboardShortcut("k", modifiers: .command).opacity(0).allowsHitTesting(false)
        }
    }

    // MARK: - Разделы

    private var sections: some View {
        VStack(alignment: .leading, spacing: 1) {
            ForEach(SidebarItem.group(.main).filter(prefs.shows)) { row($0) }
            let tools = SidebarItem.group(.tools).filter(prefs.shows)
            if !tools.isEmpty {
                GroupHeader(title: SidebarGroup.tools.title, folded: prefs.folded(.tools), fold: { fold(.tools) },
                            hide: { hide(tools) }, customize: customize)
                if !prefs.folded(.tools) { ForEach(tools) { row($0) } }
            }
        }
    }

    @ViewBuilder
    private func row(_ item: SidebarItem) -> some View {
        if let route = item.route {
            SidebarRow(symbol: item.symbol, title: item.title, count: item == .mail && mail.unread > 0 ? mail.unread : nil,
                       selected: workspace.activeRoute == route) { workspace.open(route) }
                .contextMenu { hideMenu([item]) }
        }
    }

    @ViewBuilder
    private func hideMenu(_ items: [SidebarItem]) -> some View {
        Button(items.count == 1 ? "Скрыть «\(items[0].title)»" : "Скрыть группу") { hide(items) }
        Button("Настроить сайдбар…", action: customize)
    }

    // MARK: - Пространства

    private var spacesTree: some View {
        VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.spaces.title, folded: prefs.folded(.spaces), fold: { fold(.spaces) },
                        hide: { hide([.spaces]) }, customize: customize) {
                Button { startRename(library.createSpace(name: "Новое пространство")) } label: { Image(systemName: "plus") }
                    .buttonStyle(IconButtonStyle(size: 20))
                    .help("Новое пространство")
            }

            if !prefs.folded(.spaces) { ForEach(library.spaces) { space in
                TreeRow(depth: 0, expandable: true, expanded: !collapsed.contains(space.id),
                        selected: workspace.activeRoute == .space(space.id),
                        toggle: { toggle(space.id) }, open: { workspace.open(.space(space.id)) }) {
                    icon(space.icon, fallback: "square.stack")
                    title(space.id, space.name) { library.renameSpace(space.id, to: $0) }
                } trailing: {
                    addMenu(space: space.id, folder: nil)
                }
                .contextMenu {
                    Button("Новая страница") { newPage(space: space.id, folder: nil) }
                    Button("Новая база данных") { newDatabase(space: space.id, folder: nil) }
                    Button("Новая папка") { newFolder(space: space.id, parent: nil) }
                    Divider()
                    Button("Переименовать") { startRename(space.id, space.name) }
                    Button("Удалить", role: .destructive) { pendingDelete = .space(space) }
                }
                .dropDestination(for: String.self) { items, _ in drop(items, space: space.id, folder: nil) }

                if !collapsed.contains(space.id) {
                    children(space: space.id, folder: nil, depth: 1)
                }
            } }
        }
    }

    private func children(space: String, folder: String?, depth: Int) -> AnyView {
        AnyView(VStack(alignment: .leading, spacing: 1) {
            ForEach(library.folders(in: space, parent: folder)) { f in
                let open = !collapsed.contains(f.id)
                TreeRow(depth: depth, expandable: true, expanded: open, selected: workspace.activeRoute == .folder(f.id),
                        toggle: { toggle(f.id) }, open: { workspace.open(.folder(f.id)) }) {
                    Image(systemName: open ? "folder" : "folder.fill")
                        .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.muted).frame(width: 18)
                    title(f.id, f.name) { library.renameFolder(f.id, to: $0) }
                } trailing: {
                    addMenu(space: space, folder: f.id)
                }
                .contextMenu {
                    Button("Новая страница") { newPage(space: space, folder: f.id) }
                    Button("Новая база данных") { newDatabase(space: space, folder: f.id) }
                    Button("Новая вложенная папка") { newFolder(space: space, parent: f.id) }
                    Divider()
                    Button("Переименовать") { startRename(f.id, f.name) }
                    Button("Удалить", role: .destructive) { pendingDelete = .folder(f) }
                }
                .dropDestination(for: String.self) { items, _ in drop(items, space: space, folder: f.id) }
                if open { children(space: space, folder: f.id, depth: depth + 1) }
            }
            ForEach(library.pages(in: space, folder: folder)) { p in
                TreeRow(depth: depth, expandable: false, expanded: false, selected: workspace.activeRoute == .page(p.id),
                        toggle: {}, open: { workspace.open(.page(p.id)) }) {
                    icon(p.icon, fallback: "doc.text")
                    Text(p.displayTitle).font(Theme.text(13.5)).foregroundStyle(Theme.ink.opacity(p.title.isEmpty ? 0.5 : 0.85)).lineLimit(1)
                } trailing: {
                    EmptyView()
                }
                .draggable("page:" + p.id)
                .contextMenu {
                    Button("Открыть") { workspace.open(.page(p.id)) }
                    Button("Удалить", role: .destructive) { pendingDelete = .page(p) }
                }
            }
            if library.folders(in: space, parent: folder).isEmpty && library.pages(in: space, folder: folder).isEmpty {
                Text("Нет страниц").font(Theme.text(12)).foregroundStyle(Theme.faint)
                    .padding(.leading, CGFloat(depth) * 16 + 24).frame(height: 24)
            }
        })
    }

    @ViewBuilder
    private func icon(_ emoji: String, fallback: String) -> some View {
        if emoji.isEmpty {
            Image(systemName: fallback).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.muted).frame(width: 18)
        } else {
            Text(emoji).font(.system(size: 13)).frame(width: 18)
        }
    }

    @ViewBuilder
    private func title(_ id: String, _ name: String, commit: @escaping (String) -> Void) -> some View {
        if renaming == id {
            TextField("Название", text: $draft)
                .textFieldStyle(.plain)
                .font(Theme.text(13.5))
                .focused($renameFocus)
                .onSubmit { finishRename(commit) }
                .onExitCommand { renaming = nil }
                .onChange(of: renameFocus) { if !renameFocus && renaming == id { finishRename(commit) } }
        } else {
            Text(name).font(Theme.text(13.5)).foregroundStyle(Theme.ink.opacity(0.85)).lineLimit(1)
        }
    }

    private func addMenu(space: String, folder: String?) -> some View {
        Menu {
            Button("Страница") { newPage(space: space, folder: folder) }
            Button("База данных") { newDatabase(space: space, folder: folder) }
            Button("Папка") { newFolder(space: space, parent: folder) }
        } label: {
            Image(systemName: "plus").font(.system(size: 11, weight: .semibold))
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Добавить")
    }

    // MARK: - Поиск

    private var searchResults: some View {
        let hits = library.search(query)
        return VStack(alignment: .leading, spacing: 2) {
            MonoLabel(hits.isEmpty ? "Ничего не нашлось" : "Найдено: \(hits.count)").padding(.horizontal, 9).padding(.bottom, 6)
            ForEach(hits) { hit in
                Button { workspace.open(.page(hit.page.id)) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            if !hit.page.icon.isEmpty { Text(hit.page.icon).font(.system(size: 12)) }
                            Text(hit.page.displayTitle).font(Theme.text(13, weight: .medium)).lineLimit(1)
                        }
                        if !hit.snippet.isEmpty {
                            Text(highlighted(hit.snippet)).font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 9).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 8).fill(workspace.activeRoute == .page(hit.page.id) ? Theme.selected : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: - Низ: обновление, Pro, «Что нового?», настройки

    private var footer: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let version = updater.available, version != dismissedUpdate {
                UpdateBanner(version: version, ready: updater.ready, accent: Theme.accent(planet), install: updater.install) {
                    withAnimation(.easeOut(duration: 0.2)) { dismissedUpdate = version }
                }
                .padding(.bottom, 8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if profiles.current.plan != .pro && prefs.shows(.pro) {
                proCard.padding(.bottom, 6).contextMenu { hideMenu([.pro]) }
            }
            if prefs.shows(.whatsNew) {
                SidebarRow(symbol: SidebarItem.whatsNew.symbol, title: SidebarItem.whatsNew.title,
                           dot: seenRelease == Changelog.latest.version ? nil : Theme.accent(planet),
                           selected: workspace.activeRoute == .whatsNew) { workspace.open(.whatsNew) }
                    .contextMenu { hideMenu([.whatsNew]) }
            }
            HStack(spacing: 2) {
                SidebarRow(symbol: "gearshape", title: "Настройки", selected: workspace.settingsOpen) {
                    workspace.open(.settings)
                }
                Button(action: customize) { Image(systemName: "slider.horizontal.3") }
                    .buttonStyle(IconButtonStyle(size: 30))
                    .help("Настроить сайдбар")
                    .popover(isPresented: $workspace.customizeSidebar, arrowEdge: .trailing) {
                        SidebarCustomizer(hiddenRaw: $hiddenRaw)
                    }
            }
        }
        .padding(.horizontal, 10).padding(.top, 8).padding(.bottom, 10)
        .animation(.easeOut(duration: 0.2), value: updater.available)
    }

    private var proCard: some View {
        Button { workspace.open(.pro) } label: {
            Moment(radius: 10) {
                HStack(spacing: 0) {
                    Text("Saturn ").font(Theme.display(15)).foregroundStyle(.white)
                    Text("Pro").font(Theme.display(15)).italic().foregroundStyle(.white)
                    Spacer()
                    Text("ИИ и синхронизация").font(Theme.text(11)).foregroundStyle(.white.opacity(0.6))
                    Image(systemName: "arrow.up.right").font(.system(size: 9.5, weight: .bold)).foregroundStyle(.white.opacity(0.6))
                        .padding(.leading, 5)
                }
                .padding(.horizontal, 12)
            }
            .frame(height: 38)
        }
        .buttonStyle(.plain)
    }

    // MARK: - Настройка сайдбара

    private func customize() { workspace.customizeSidebar = true }

    private func hide(_ items: [SidebarItem]) {
        withAnimation(.easeOut(duration: 0.18)) { hiddenRaw = prefs.hiding(items).hiddenRaw }
    }

    private func fold(_ group: SidebarGroup) {
        withAnimation(.easeOut(duration: 0.18)) { foldedRaw = prefs.toggling(group).foldedRaw }
    }

    // MARK: - Действия

    private func toggle(_ id: String) {
        withAnimation(.easeOut(duration: 0.15)) {
            if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
        }
    }

    private func newPage(space: String, folder: String?) {
        collapsed.remove(space)
        if let folder { collapsed.remove(folder) }
        workspace.open(.page(library.createPage(space: space, folder: folder)))
    }

    private func newDatabase(space: String, folder: String?) {
        collapsed.remove(space)
        if let folder { collapsed.remove(folder) }
        workspace.open(.page(library.createPage(space: space, folder: folder, title: "Новая база", content: Blocks.database)))
    }

    private func newFolder(space: String, parent: String?) {
        collapsed.remove(space)
        if let parent { collapsed.remove(parent) }
        let id = library.createFolder(space: space, parent: parent)
        startRename(id, "Новая папка")
    }

    private func startRename(_ id: String, _ current: String = "Новое пространство") {
        draft = current
        renaming = id
        DispatchQueue.main.async { renameFocus = true }
    }

    private func finishRename(_ commit: (String) -> Void) {
        let name = draft.trimmingCharacters(in: .whitespaces)
        if !name.isEmpty { commit(name) }
        renaming = nil
    }

    private func drop(_ items: [String], space: String, folder: String?) -> Bool {
        let ids = items.filter { $0.hasPrefix("page:") }.map { String($0.dropFirst(5)) }
        for id in ids { library.move(page: id, space: space, folder: folder) }
        if !ids.isEmpty { collapsed.remove(space); if let folder { collapsed.remove(folder) } }
        return !ids.isEmpty
    }

    private func confirmDelete() {
        switch pendingDelete {
        case .space(let s): library.deleteSpace(s.id)
        case .folder(let f): library.deleteFolder(f.id)
        case .page(let p): library.deletePage(p.id)
        case nil: break
        }
        pendingDelete = nil
        workspace.prune { route in
            switch route {
            case .space(let id): return library.space(id) != nil
            case .folder(let id): return library.folder(id) != nil
            case .page(let id): return library.page(id) != nil
            default: return true
            }
        }
    }
}

/// Строка дерева: отступ с направляющей, шеврон, содержимое, действия при наведении.
struct TreeRow<Label: View, Trailing: View>: View {
    let depth: Int
    let expandable: Bool
    let expanded: Bool
    let selected: Bool
    let toggle: () -> Void
    let open: () -> Void
    @ViewBuilder var label: Label
    @ViewBuilder var trailing: Trailing
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 4) {
            Color.clear.frame(width: CGFloat(depth) * 16)
            Button(action: toggle) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Theme.faint)
                    .rotationEffect(.degrees(expanded ? 90 : 0))
                    .frame(width: 14, height: 20)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .opacity(expandable ? 1 : 0)
            .disabled(!expandable)
            HStack(spacing: 7) { label }
            Spacer(minLength: 2)
            trailing.opacity(hovering ? 1 : 0).foregroundStyle(Theme.muted)
        }
        .padding(.leading, 2).padding(.trailing, 6)
        .frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 7, style: .continuous)
            .fill(selected ? Theme.selected : hovering ? Theme.hover : .clear))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .onHover { hovering = $0 }
    }
}

/// Аватар профиля: фото или инициалы на цвете профиля, у Pro — градиентное кольцо.
/// `image` подменяет сохранённое фото — для превью в онбординге и настройках.
struct ProfileAvatar: View {
    let profile: Profile
    var size: CGFloat = 28
    var image: NSImage?

    var body: some View {
        let paint = Paint(rawValue: profile.color) ?? .sky
        let c = Theme.accent(paint)
        ZStack {
            if let photo = image ?? AvatarCache.image(profile.avatarURL) {
                Image(nsImage: photo).resizable().scaledToFill().clipShape(Circle())
            } else {
                Circle().fill(LinearGradient(colors: [c, c.opacity(0.7)], startPoint: .topLeading, endPoint: .bottomTrailing))
                Text(profile.initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .padding(profile.plan == .pro ? 2 : 0)
        .overlay {
            if profile.plan == .pro {
                Circle().strokeBorder(AngularGradient(colors: [.pink, .orange, .yellow, .pink], center: .center), lineWidth: 1.6)
            }
        }
    }
}

/// Аватары читаются с диска один раз: имя файла меняется при замене, так что кэш по пути не устаревает.
@MainActor
enum AvatarCache {
    private static var images: [URL: NSImage] = [:]

    static func image(_ url: URL?) -> NSImage? {
        guard let url else { return nil }
        if let cached = images[url] { return cached }
        let img = NSImage(contentsOf: url)
        images[url] = img
        return img
    }
}

/// Меню профиля как в референсе: карточка с аватаром, профили, разделы аккаунта.
private struct ProfileMenu: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var workspace: Workspace
    let close: () -> Void
    let newProfile: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(profiles.current.name).font(Theme.text(15, weight: .semibold))
                    Text(profiles.current.email.isEmpty ? "Почта не указана" : profiles.current.email)
                        .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                }
                Spacer()
                ProfileAvatar(profile: profiles.current, size: 40)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
            .padding(.bottom, 6)

            ForEach(profiles.profiles.filter { $0.id != profiles.current.id }) { p in
                item("arrow.left.arrow.right", "Перейти: \(p.name)") { profiles.switchTo(p.id) }
            }
            item("person.badge.plus", "Новый профиль") { newProfile() }
            item("person.crop.circle", "Профиль и аккаунт") { workspace.settingsSection = .profile; workspace.open(.settings) }
            HStack {
                item("bolt.fill", "Подписка") { workspace.open(.pro) }
                Text(profiles.current.plan == .pro ? "PRO" : "FREE")
                    .font(.system(size: 10.5, weight: .heavy)).padding(.horizontal, 7).frame(height: 20)
                    .background(Capsule().fill(profiles.current.plan == .pro ? Color.green.opacity(0.25) : Theme.hover))
                    .padding(.trailing, 8)
            }
            item("gearshape", "Настройки") { workspace.settingsSection = .general; workspace.open(.settings) }
        }
        .padding(10)
        .frame(width: 280)
    }

    private func item(_ symbol: String, _ title: String, action: @escaping () -> Void) -> some View {
        SidebarRow(symbol: symbol, title: title, selected: false) { close(); action() }
    }
}
