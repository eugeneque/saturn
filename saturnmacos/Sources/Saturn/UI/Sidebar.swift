import SwiftUI

/// Сайдбар: поиск, панель главных разделов (активный разъезжается с подписью), ближайшие события, пространства —
/// как в Notion: «Командные» (кого-то пригласили) и «Личные» (доступ только у вас), инструменты,
/// внизу — обновление, «Что нового?» и настройки. Пользователь — в правом верхнем углу окна (UserMenu.swift).
/// Любой раздел и группу можно спрятать (правый клик или «Настроить сайдбар») — выбор хранится в `SidebarPrefs`.
struct Sidebar: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var updater: Updater
    @AppStorage(SidebarPrefs.hiddenKey, store: AppPaths.defaults) private var hiddenRaw = ""
    @AppStorage(SidebarPrefs.foldedKey, store: AppPaths.defaults) private var foldedRaw = ""
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seenRelease = ""
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @AppStorage(AppShell.sidebarHiddenKey, store: AppPaths.defaults) private var sidebarHidden = false

    @State private var query = ""
    @State private var collapsed: Set<String> = []
    @State private var renaming: String?
    @State private var draft = ""
    @State private var pendingDelete: Deletion?
    @State private var connectingCalendar = false
    @State private var hoveringTop = false
    @Namespace private var dock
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
            brand.padding(.leading, 78).padding(.trailing, 10).frame(height: 40)
            searchField.padding(.horizontal, 10).padding(.top, 6)
            if query.trimmingCharacters(in: .whitespaces).isEmpty { sectionDock.padding(.horizontal, 10).padding(.top, 10) }

            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    if query.trimmingCharacters(in: .whitespaces).isEmpty {
                        if prefs.shows(.events) { upcomingEvents }
                        if prefs.shows(.team) && !teamSpaces.isEmpty { teamTree }
                        if prefs.shows(.spaces) { spacesTree }
                        sections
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
        .onHover { h in withAnimation(.easeOut(duration: 0.2)) { hoveringTop = h } }
        .sheet(isPresented: $connectingCalendar) { ConnectCalendarSheet() }
    }

    // MARK: - Шапка, поиск и панель разделов

    /// Справа от светофора — кнопка «скрыть сайдбар», видна по наведению на сайдбар.
    private var brand: some View {
        HStack(spacing: 6) {
            SaturnBrandMark(size: 22)
            Text("saturn").font(.system(size: 17, weight: .medium)).tracking(-1.1).foregroundStyle(Theme.ink)
            Spacer()
            Button { withAnimation(.spring(response: 0.38, dampingFraction: 0.88)) { sidebarHidden = true } } label: {
                Image(systemName: "sidebar.left")
            }
            .buttonStyle(IconButtonStyle())
            .help("Скрыть сайдбар (⌘\\)")
            .opacity(hoveringTop ? 1 : 0)
        }
    }

    /// Главные разделы значками в ряд; активный разъезжается в «пилюлю» с подписью, подложка переезжает за ним.
    private var sectionDock: some View {
        let items = SidebarItem.group(.main).filter(prefs.shows)
        // Ни один раздел не открыт (вкладка проекта, страницы) — значки делят ширину поровну, а не жмутся влево.
        let spread = !items.contains { $0.route == workspace.activeRoute }
        return HStack(spacing: 2) {
            ForEach(items) { item in
                DockButton(item: item, selected: item.route == workspace.activeRoute, spread: spread,
                           unread: item == .mail ? mail.unread : 0, namespace: dock) {
                    withAnimation(.spring(response: 0.42, dampingFraction: 0.8)) { if let r = item.route { workspace.open(r) } }
                }
                .contextMenu { hideMenu([item]) }
            }
        }
        .padding(3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Theme.ink.opacity(0.04)))
        .animation(.spring(response: 0.42, dampingFraction: 0.8), value: workspace.activeRoute)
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
            let tools = SidebarItem.group(.tools).filter(prefs.shows)
            if !tools.isEmpty {
                GroupHeader(title: SidebarGroup.tools.title, folded: prefs.folded(.tools), fold: { fold(.tools) },
                            hide: { hide(tools) }, customize: customize)
                if !prefs.folded(.tools) {
                    ForEach(tools) { row($0) }.transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
        }
    }

    @ViewBuilder
    private func row(_ item: SidebarItem) -> some View {
        if let route = item.route {
            SidebarRow(symbol: item.symbol, title: item.title, count: item == .mail && mail.unread > 0 ? mail.unread : nil,
                       selected: workspace.activeRoute == route || (item == .meetings && workspace.activeRoute?.isMeetings == true)) { workspace.open(route) }
                .contextMenu { hideMenu([item]) }
        }
    }

    @ViewBuilder
    private func hideMenu(_ items: [SidebarItem]) -> some View {
        Button(items.count == 1 ? "Скрыть «\(items[0].title)»" : "Скрыть группу") { hide(items) }
        Button("Настроить сайдбар…", action: customize)
    }

    // MARK: - Пространства

    // MARK: - Ближайшие события

    /// Как «Upcoming events» в Notion: без календаря — приглашение подключить, иначе три ближайшие встречи.
    private var upcomingEvents: some View {
        VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.events.title, folded: prefs.folded(.events), fold: { fold(.events) },
                        hide: { hide([.events]) }, customize: customize)
            if !prefs.folded(.events) {
                Group {
                    if calendars.accounts.isEmpty {
                        SidebarRow(symbol: "plus", title: "Подключить календарь", selected: false) { connectingCalendar = true }
                    } else {
                        let soon = calendars.upcoming(limit: 3)
                        if soon.isEmpty {
                            Text("Ближайших событий нет").font(Theme.text(12)).foregroundStyle(Theme.faint)
                                .padding(.leading, 9).frame(height: 24)
                        }
                        ForEach(soon) { e in EventRow(event: e) { workspace.open(.calendar) } }
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    // MARK: - Пространства

    /// Пространства, где кроме вас есть люди или приглашения (приходит с сервера при синхронизации), и чужие, куда пригласили вас.
    private var teamIDs: Set<String> {
        Set((library.setting("sync.team") ?? "").split(separator: ",").map(String.init))
    }
    private func isTeam(_ space: Space) -> Bool { teamIDs.contains(space.id) || library.setting("sync.shared.\(space.id)") == "1" }
    private var teamSpaces: [Space] { visibleSpaces.filter(isTeam) }
    private var privateSpaces: [Space] { visibleSpaces.filter { !isTeam($0) } }

    private var teamTree: some View {
        VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.team.title, folded: prefs.folded(.team), fold: { fold(.team) },
                        hide: { hide([.team]) }, customize: customize)
            if !prefs.folded(.team) { ForEach(teamSpaces) { spaceRow($0, team: true) }.transition(.opacity) }
        }
    }

    private var spacesTree: some View {
        VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.spaces.title, folded: prefs.folded(.spaces), fold: { fold(.spaces) },
                        hide: { hide([.spaces]) }, customize: customize) {
                Button { startRename(library.createSpace(name: "Новое пространство")) } label: { Image(systemName: "plus") }
                    .buttonStyle(IconButtonStyle(size: 20))
                    .help("Новое пространство")
            }
            if !prefs.folded(.spaces) {
                ForEach(privateSpaces) { spaceRow($0, team: false) }.transition(.opacity)
                if privateSpaces.isEmpty {
                    AddRow(title: "Новое пространство", indent: 0) { startRename(library.createSpace(name: "Новое пространство")) }
                }
            }
        }
    }

    @ViewBuilder
    private func spaceRow(_ space: Space, team: Bool) -> some View {
        TreeRow(depth: 0, expandable: true, expanded: !collapsed.contains(space.id),
                selected: workspace.activeRoute == .space(space.id),
                toggle: { toggle(space.id) }, open: { workspace.open(.space(space.id)) }) {
            if team { TeamTile(emoji: space.icon) } else { icon(space.icon, fallback: "square.stack") }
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
            if library.setting("sync.shared.\(space.id)") != "1" { Button("Удалить", role: .destructive) { pendingDelete = .space(space) } }
        }
        .dropDestination(for: String.self) { items, _ in drop(items, space: space.id, folder: nil) }

        if !collapsed.contains(space.id) {
            VStack(alignment: .leading, spacing: 1) {
                children(space: space.id, folder: nil, depth: 1)
                if team { AddRow(title: "Добавить", indent: 40) { newPage(space: space.id, folder: nil) } }
            }
            .transition(.opacity.combined(with: .move(edge: .top)))
        }
    }

    /// Записи встреч в дереве не показываем — у них свой раздел; пространство только из записей прячем целиком.
    private var meetingPages: Set<String> { library.meetingPageIDs() }

    private var visibleSpaces: [Space] {
        let hidden = meetingPages
        return library.spaces.filter { sp in
            let pages = library.pages.filter { $0.spaceId == sp.id }
            return pages.isEmpty || !pages.allSatisfy { hidden.contains($0.id) } || !library.folders(in: sp.id, parent: nil).isEmpty
        }
    }

    private func pages(in space: String, folder: String?) -> [PageInfo] {
        let hidden = meetingPages
        return library.pages(in: space, folder: folder).filter { !hidden.contains($0.id) }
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
                if open {
                    children(space: space, folder: f.id, depth: depth + 1)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            ForEach(pages(in: space, folder: folder)) { p in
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
            if library.folders(in: space, parent: folder).isEmpty && pages(in: space, folder: folder).isEmpty {
                Text("Внутри пока пусто").font(Theme.text(12)).foregroundStyle(Theme.faint)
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
            FirstStepsCard { connectingCalendar = true }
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
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { hiddenRaw = prefs.hiding(items).hiddenRaw }
    }

    private func fold(_ group: SidebarGroup) {
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { foldedRaw = prefs.toggling(group).foldedRaw }
    }

    // MARK: - Действия

    private func toggle(_ id: String) {
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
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
                    .animation(.spring(response: 0.3, dampingFraction: 0.75), value: expanded)
                    .frame(width: 14, height: 20)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .opacity(expandable ? 1 : 0)
            .disabled(!expandable)
            HStack(spacing: 7) { label }
                .offset(x: hovering && !selected ? 1 : 0)
            Spacer(minLength: 2)
            trailing.opacity(hovering ? 1 : 0).foregroundStyle(Theme.muted)
        }
        .padding(.leading, 2).padding(.trailing, 6)
        .frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 7, style: .continuous)
            .fill(selected ? Theme.selected : hovering ? Theme.hover : .clear))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .onHover { h in withAnimation(.easeOut(duration: 0.14)) { hovering = h } }
        .animation(.easeOut(duration: 0.18), value: selected)
    }
}

/// Кнопка панели разделов: значок, у активной — подпись и общая подложка (matchedGeometryEffect), которая переезжает.
private struct DockButton: View {
    let item: SidebarItem
    let selected: Bool
    let spread: Bool
    let unread: Int
    let namespace: Namespace.ID
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: item.symbol)
                    .font(.system(size: 13.5, weight: selected ? .semibold : .medium))
                    .scaleEffect(selected ? 1.06 : 1)
                    .overlay(alignment: .topTrailing) {
                        if unread > 0 && !selected {
                            Circle().fill(Color(hex: 0x1F8A8A)).frame(width: 6, height: 6)
                                .overlay(Circle().strokeBorder(Theme.sidebar, lineWidth: 1.5))
                                .offset(x: 4, y: -3)
                                .transition(.scale)
                        }
                    }
                if selected {
                    Text(item.title).font(Theme.text(13, weight: .semibold)).lineLimit(1).fixedSize()
                        .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .leading)).animation(.easeOut(duration: 0.22).delay(0.06)),
                                                removal: .opacity.animation(.easeOut(duration: 0.1))))
                    if unread > 0 {
                        Text(unread > 999 ? "999+" : "\(unread)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                            .lineLimit(1).fixedSize()
                    }
                }
            }
            .foregroundStyle(selected || hovering ? Theme.ink : Theme.muted)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .frame(maxWidth: selected || spread ? .infinity : nil)
            .layoutPriority(selected ? 1 : 0)
            .background {
                if selected {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.surface)
                        .shadow(color: .black.opacity(0.08), radius: 1.5, y: 1)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.line.opacity(0.8)))
                        .matchedGeometryEffect(id: "pill", in: namespace)
                } else if hovering {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.ink.opacity(0.05))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(scale: 0.94))
        .help(item.title)
        .onHover { h in withAnimation(.easeOut(duration: 0.15)) { hovering = h } }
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
