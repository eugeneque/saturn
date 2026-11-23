import SwiftUI

/// Сайдбар в двух режимах, как в вебе (saturnweb/src/sidebar.js).
/// Пространство: плашка пространства (по клику — панель переключения, ⌃1…⌃9 — сразу), поиск, «Общее» (главная, почта,
/// календарь, настройки пространства; в «⋯» — встречи, приложения, Artifact MCP, «Что нового?»), проекты, страницы, события.
/// Проект: открыта страница проекта — плашка проекта (цветная буква, название, код) с выходом в пространство,
/// меню проекта и только его структура папок и страниц.
/// Любой пункт и группу можно спрятать (правый клик или «Настроить сайдбар») — выбор хранится в `SidebarPrefs`.
struct Sidebar: View {
    static let activeSpaceKey = "saturn.space.active"
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var updater: Updater
    @AppStorage(SidebarPrefs.hiddenKey, store: AppPaths.defaults) private var hiddenRaw = ""
    @AppStorage(SidebarPrefs.foldedKey, store: AppPaths.defaults) private var foldedRaw = ""
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @AppStorage(AppShell.sidebarHiddenKey, store: AppPaths.defaults) private var sidebarHidden = false
    @AppStorage(activeSpaceKey, store: AppPaths.defaults) private var activeSpaceID = ""
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seenRelease = ""
    @EnvironmentObject var mail: MailCenter
    @State private var switching = false
    @State private var settingsSpace: String?

    @State private var query = ""
    @State private var collapsed: Set<String> = []
    @State private var renaming: String?
    @State private var draft = ""
    @State private var pendingDelete: Deletion?
    @State private var connectingCalendar = false
    @State private var newProject = false
    @State private var avatarProject: Folder?
    @State private var trashProject: Folder?
    @State private var configProject: Folder?
    @State private var newSpace = false
    @State private var hoveringTop = false
    /// Версия, плашку которой закрыли до следующего запуска.
    @State private var dismissedUpdate: String?
    @FocusState private var renameFocus: Bool
    @FocusState private var searchFocus: Bool

    private enum Deletion: Identifiable {
        case folder(Folder), page(PageInfo)
        var id: String {
            switch self {
            case .folder(let f): return f.id
            case .page(let p): return p.id
            }
        }
    }

    private var prefs: SidebarPrefs { SidebarPrefs(hidden: hiddenRaw, folded: foldedRaw) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Светофор окна — над сайдбаром; справа от него по наведению — «скрыть сайдбар».
            HStack {
                Spacer()
                Button { withAnimation(.spring(response: 0.38, dampingFraction: 0.88)) { sidebarHidden = true } } label: {
                    Image(systemName: "sidebar.left")
                }
                .buttonStyle(IconButtonStyle())
                .help("Скрыть сайдбар (⌘\\)")
                .opacity(hoveringTop ? 1 : 0)
            }
            .padding(.horizontal, 10).frame(height: 38)
            Group {
                if let project = currentProject { projectHeader(project) } else { spaceHeader }
            }
            .padding(.horizontal, 10).padding(.bottom, 10)
            Rectangle().fill(Theme.line).frame(height: 1)
            searchField.padding(.horizontal, 10).padding(.top, 10)

            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    if !query.trimmingCharacters(in: .whitespaces).isEmpty {
                        searchResults
                    } else if let project = currentProject {
                        projectNav(project)
                    } else {
                        general
                        if let space = activeSpace {
                            if prefs.shows(.projects) { projectsList(space) }
                            if prefs.shows(.spaces) && !limited(space) { pagesTree(space) }
                        }
                        if prefs.shows(.events) { upcomingEvents }
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            }

            footer
        }
        .background { spaceHotkeys }
        .sheet(item: $trashProject) { TrashSheet(project: $0) }
        .sheet(item: $configProject) { ProjectSettingsSheet(project: $0) }
        .alert(deleteTitle, isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button(deleteButton, role: .destructive) { confirmDelete() }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text(deleteMessage)
        }
        .onHover { h in withAnimation(.easeOut(duration: 0.2)) { hoveringTop = h } }
        .sheet(isPresented: $connectingCalendar) { ConnectCalendarSheet() }
        .sheet(isPresented: $newProject) {
            if let space = activeSpace { NewProjectSheet(space: space.id) { workspace.open(.folder($0)) } }
        }
        .sheet(item: $avatarProject) { project in
            VStack { ProjectAvatarPicker(project: project); Button("Готово") { avatarProject = nil }.keyboardShortcut(.cancelAction) }.padding()
        }
        .sheet(isPresented: $newSpace) { NewSpaceSheet { pick($0) } }
        .sheet(item: Binding(get: { settingsSpace.map { SpaceRef(id: $0) } }, set: { settingsSpace = $0?.id })) { ref in
            SpaceSettingsView(spaceID: ref.id, tab: isShared(library.space(ref.id) ?? Space(id: "", name: "", icon: "")) ? .members : .general)
        }
        .onChange(of: routeSpace) { if let s = routeSpace, s != activeSpaceID, workSpaces.contains(where: { $0.id == s }) { activeSpaceID = s } }
    }

    // MARK: - Пространство

    /// Служебное хранилище записей встреч в переключателе не показываем: у встреч свой раздел.
    private var meetingPages: Set<String> { library.meetingPageIDs() }
    private func isMeetingsSpace(_ sp: Space) -> Bool {
        if sp.type == "meetings" { return true }
        guard sp.name == "Встречи", library.setting("sync.shared.\(sp.id)") != "1" else { return false }
        let pages = library.pages.filter { $0.spaceId == sp.id }
        return library.folders(in: sp.id, parent: nil).isEmpty && pages.allSatisfy { meetingPages.contains($0.id) }
    }
    private var workSpaces: [Space] { library.spaces.filter { !isMeetingsSpace($0) } }
    private var activeSpace: Space? { workSpaces.first { $0.id == activeSpaceID } ?? workSpaces.first }

    /// Пространства, где кроме вас есть люди (приходит с сервера), и чужие, куда пригласили вас.
    private var teamIDs: Set<String> { Set((library.setting("sync.team") ?? "").split(separator: ",").map(String.init)) }
    private func isShared(_ s: Space) -> Bool { library.setting("sync.shared.\(s.id)") == "1" }
    private func isTeam(_ s: Space) -> Bool { s.type == "team" || (s.type.isEmpty && (teamIDs.contains(s.id) || isShared(s))) }
    /// Участнику открыта только часть проектов — корня пространства он не видит.
    private func limited(_ s: Space) -> Bool { library.setting("sync.limited.\(s.id)") == "1" }

    private var routeSpace: String? {
        switch workspace.activeRoute {
        case .space(let id): return id
        case .folder(let id): return library.folder(id)?.spaceId
        case .page(let id): return library.page(id)?.spaceId
        default: return nil
        }
    }

    /// Проект, в котором открыта страница или папка.
    private var currentProject: Folder? {
        switch workspace.activeRoute {
        case .folder(let id): return library.project(of: id)
        case .page(let id): return library.project(of: library.page(id)?.folderId)
        // Доска задач принадлежит проекту — сайдбар остаётся в его меню.
        case .tasks: return AppPaths.defaults.string(forKey: TasksView.projectKey).flatMap { library.folder($0) }.flatMap { $0.isProject ? $0 : nil }
        case .planning(let id): return library.folder(id).flatMap { $0.isProject ? $0 : nil }
        case .wikis(let id): return library.folder(id).flatMap { $0.isProject ? $0 : nil }
        case .wiki(let id): return WikiStore.shared.wiki(id)?.projectId.flatMap { library.folder($0) }
        case .wikiPage(let id): return WikiStore.shared.page(id)?.projectId.flatMap { library.folder($0) }
        default: return nil
        }
    }

    private func pick(_ id: String) {
        activeSpaceID = id
        collapsed = []
        workspace.open(.space(id))
    }

    /// Порядок в панели пространств: сначала общие, потом личные — по нему же ⌃1…⌃9.
    private var orderedSpaces: [Space] { workSpaces.filter(isTeam) + workSpaces.filter { !isTeam($0) } }

    private func spaceSubtitle(_ s: Space) -> String {
        isTeam(s) ? "Общее пространство" : "Личное пространство"
    }

    /// Плашка пространства, как в Oripio: значок, название, тип и ⌃⌄ — по клику панель пространств.
    private var spaceHeader: some View {
        Button { switching = true } label: {
            HStack(spacing: 10) {
                SpaceBadge(space: activeSpace, team: activeSpace.map(isTeam) ?? false, size: 36)
                VStack(alignment: .leading, spacing: 1) {
                    if let s = activeSpace, renaming == s.id {
                        title(s.id, s.name) { library.renameSpace(s.id, to: $0) }
                    } else {
                        Text(activeSpace?.name ?? "Пространство").font(Theme.text(15, weight: .semibold)).lineLimit(1)
                    }
                    Text(activeSpace.map(spaceSubtitle) ?? "").font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(1)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .padding(6)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(switching ? Theme.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(scale: 0.98))
        .help("Переключить пространство (⌃1…⌃9)")
        .popover(isPresented: $switching, arrowEdge: .bottom) {
            SpaceSwitcher(spaces: orderedSpaces, active: activeSpace?.id, isTeam: isTeam, projects: { library.projects(in: $0).count },
                          pick: { switching = false; pick($0) },
                          settings: activeSpace.map { s in { switching = false; openWebSettings(s) } },
                          rename: activeSpace.flatMap { s in isShared(s) ? nil : { switching = false; startRename(s.id, s.name) } },
                          create: { switching = false; newSpace = true })
        }
    }

    /// ⌃1…⌃9 — сразу в пространство по порядку в панели.
    private var spaceHotkeys: some View {
        ZStack {
            ForEach(Array(orderedSpaces.prefix(9).enumerated()), id: \.element.id) { i, s in
                Button("") { pick(s.id) }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: .control)
            }
        }
        .opacity(0).allowsHitTesting(false)
    }

    /// Плашка проекта, как в Taskify: цветная буква, название с ⌄ (другие проекты и выход), код и пространство.
    private func projectHeader(_ p: Folder) -> some View {
        HStack(spacing: 8) {
            ProjectTile(project: p, size: 36)
            Menu {
                Section("Проекты пространства") {
                    ForEach(library.projects(in: p.spaceId)) { x in
                        Button { workspace.open(.folder(x.id)) } label: {
                            if x.id == p.id { Label(x.name, systemImage: "checkmark") } else { Text(x.code.isEmpty ? x.name : "\(x.name)  ·  \(x.code)") }
                        }
                    }
                }
                Divider()
                Button("Выйти в «\(library.space(p.spaceId)?.name ?? "пространство")»") { workspace.open(.space(p.spaceId)) }
            } label: {
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Text(p.name).font(Theme.text(15, weight: .semibold)).lineLimit(1)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.muted)
                    }
                    Text(["Проект", p.code, library.space(p.spaceId)?.name ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            Button { workspace.open(.space(p.spaceId)) } label: { Image(systemName: "arrow.left") }
                .buttonStyle(IconButtonStyle(size: 28)).help("Выйти в пространство")
        }
        .padding(.leading, 4).padding(.vertical, 4)
    }

    // MARK: - Общее

    @EnvironmentObject var account: AccountCenter
    private func myTasks(in project: String) -> Int {
        guard let me = account.user?.id else { return 0 }
        return library.tasks.filter { !$0.closed && $0.assignee == me && $0.projectId == project }.count
    }

    private var general: some View {
        let unseen = seenRelease != Changelog.latest.version
        return VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.general.title, folded: prefs.folded(.general), fold: { fold(.general) },
                        hide: {}, customize: customize) {
                Menu {
                    Button("Встречи") { workspace.open(.meetings(nil)) }
                    Button("Приложения") { workspace.open(.apps) }
                    Button("Artifact MCP") { workspace.open(.mcp) }
                    Divider()
                    Button(unseen ? "Что нового? •" : "Что нового?") { workspace.open(.whatsNew) }
                    Button("Настройки Artifact") { workspace.open(.settings) }
                    Button("Настроить сайдбар…", action: customize)
                } label: {
                    Image(systemName: "ellipsis").font(.system(size: 12, weight: .semibold))
                        .overlay(alignment: .topTrailing) { if unseen { Circle().fill(Theme.accent(planet)).frame(width: 5, height: 5).offset(x: 3, y: -2) } }
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .help("Ещё: встречи, приложения, Artifact MCP")
            }
            if !prefs.folded(.general) {
                Group {
                    NavRow(symbol: "house", title: "Главная", selected: workspace.activeRoute == .dashboard || workspace.activeRoute == nil) { workspace.open(.dashboard) }
                    if prefs.shows(.mail) {
                        NavRow(symbol: "envelope", title: "Почта", count: mail.unread, selected: workspace.activeRoute == .mail) { workspace.open(.mail) }
                            .contextMenu { hideMenu([.mail]) }
                    }
                    if prefs.shows(.calendar) {
                        NavRow(symbol: "calendar", title: "Календарь", selected: workspace.activeRoute == .calendar) { workspace.open(.calendar) }
                            .contextMenu { hideMenu([.calendar]) }
                    }
                    if workspace.activeRoute?.isMeetings == true {
                        NavRow(symbol: "waveform", title: "Встречи", selected: true) { workspace.open(.meetings(nil)) }
                    }
                    if let s = activeSpace {
                        NavRow(symbol: "books.vertical", title: "Wiki", selected: workspace.activeRoute == .wikis(s.id)) { workspace.open(.wikis(s.id)) }
                        NavRow(symbol: "person.2", title: isShared(s) ? "О пространстве" : "Настройки пространства", selected: false) { openWebSettings(s) }
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    /// Участники, доступы к проектам и запреты Artifact MCP настраиваются в веб-версии — там они видны всем участникам.
    private func openWebSettings(_ s: Space) { settingsSpace = s.id }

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

    // MARK: - Проекты

    private func projectsList(_ space: Space) -> some View {
        let list = library.projects(in: space.id)
        let owner = !isShared(space)
        return VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.projects.title, folded: prefs.folded(.projects), fold: { fold(.projects) },
                        hide: { hide([.projects]) }, customize: customize) {
                if owner {
                    Button { newProject = true } label: { Image(systemName: "plus") }
                        .buttonStyle(IconButtonStyle(size: 20)).help("Новый проект")
                }
            }
            if !prefs.folded(.projects) {
                ForEach(list) { p in
                    NavRow(symbol: "", title: p.name, selected: workspace.activeRoute == .folder(p.id), tile: p, code: p.code) { workspace.open(.folder(p.id)) }
                    .contextMenu {
                        Button("Открыть") { workspace.open(.folder(p.id)) }
                        Button("Настройки проекта…") { configProject = p }
                        if owner {
                            Divider()
                            Button("Изменить аватарку…") { avatarProject = p }
                            Button("Переименовать") { startRename(p.id, p.name) }
                            Button("Корзина проекта…") { trashProject = p }
                            Button("Удалить проект…", role: .destructive) { pendingDelete = .folder(p) }
                        }
                    }
                    .dropDestination(for: String.self) { items, _ in drop(items, space: space.id, folder: p.id) }
                }
                if list.isEmpty && owner { AddRow(title: "Создать проект", indent: 0) { newProject = true } }
            }
        }
    }

    /// Режим проекта: меню проекта «пилюлями» (как в Taskify) и только его структура папок и страниц.
    private func projectNav(_ p: Folder) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Меню проекта").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.faint).padding(.leading, 9).padding(.top, 8).padding(.bottom, 2)
            PillRow(symbol: "square.grid.2x2", title: "Обзор", selected: workspace.activeRoute == .folder(p.id)) { workspace.open(.folder(p.id)) }
            PillRow(symbol: "checklist", title: "Задачи", chevron: true, count: myTasks(in: p.id), selected: workspace.activeRoute == .tasks) {
                AppPaths.defaults.set(p.id, forKey: TasksView.projectKey); workspace.open(.tasks)
            }
            PillRow(symbol: "chart.bar.doc.horizontal", title: "Планирование", selected: workspace.activeRoute == .planning(p.id)) {
                workspace.open(.planning(p.id))
            }
            PillRow(symbol: "books.vertical", title: "Wiki", chevron: true, count: WikiStore.shared.wikis(space: p.spaceId, project: p.id).count,
                    selected: workspace.activeRoute?.isWiki == true) {
                workspace.open(.wikis(p.id))
            }
            Rectangle().fill(Theme.line).frame(height: 1).padding(.vertical, 10)
            HStack {
                Text("Структура").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.faint)
                Spacer()
                addMenu(space: p.spaceId, folder: p.id).foregroundStyle(Theme.muted)
            }
            .padding(.leading, 9).padding(.trailing, 4).frame(height: 24)
            children(space: p.spaceId, folder: p.id, depth: 0)
                .dropDestination(for: String.self) { items, _ in drop(items, space: p.spaceId, folder: p.id) }
        }
        .transition(.opacity.combined(with: .move(edge: .leading)))
    }

    // MARK: - Страницы пространства

    private func pagesTree(_ space: Space) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            GroupHeader(title: SidebarGroup.spaces.title, folded: prefs.folded(.spaces), fold: { fold(.spaces) },
                        hide: { hide([.spaces]) }, customize: customize) {
                addMenu(space: space.id, folder: nil)
            }
            if !prefs.folded(.spaces) {
                children(space: space.id, folder: nil, depth: 0, skipProjects: true)
                    .dropDestination(for: String.self) { items, _ in drop(items, space: space.id, folder: nil) }
                AddRow(title: "Добавить", indent: 0) { newPage(space: space.id, folder: nil) }
            }
        }
    }

    private func pages(in space: String, folder: String?) -> [PageInfo] {
        let hidden = meetingPages
        return library.pages(in: space, folder: folder).filter { !hidden.contains($0.id) }
    }

    private func children(space: String, folder: String?, depth: Int, skipProjects: Bool = false) -> AnyView {
        let folders = library.folders(in: space, parent: folder).filter { !(skipProjects && $0.isProject) }
        return AnyView(VStack(alignment: .leading, spacing: 1) {
            ForEach(folders) { f in
                let open = !collapsed.contains(f.id)
                TreeRow(depth: depth, expandable: true, expanded: open, selected: workspace.activeRoute == .folder(f.id),
                        toggle: { toggle(f.id) }, open: { workspace.open(.folder(f.id)) }) {
                    Image(systemName: open ? "folder" : "folder.fill")
                        .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.muted).frame(width: 18)
                    title(f.id, f.name) { library.renameFolder(f.id, to: $0) }
                } trailing: {
                    addMenu(space: space, folder: f.id)
                }
                .draggable("folder:" + f.id)
                .contextMenu {
                    Button("Новая страница") { newPage(space: space, folder: f.id) }
                    Button("Новая база данных") { newDatabase(space: space, folder: f.id) }
                    Button("Новая вложенная папка") { newFolder(space: space, parent: f.id) }
                    Divider()
                    Button("Переименовать") { startRename(f.id, f.name) }
                    moveMenu(space: space, folder: f)
                    Button("Удалить…", role: .destructive) { pendingDelete = .folder(f) }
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
                    moveMenu(space: space, page: p)
                    Button("Удалить", role: .destructive) { pendingDelete = .page(p) }
                }
            }
            if folders.isEmpty && pages(in: space, folder: folder).isEmpty {
                Text("Внутри пока пусто").font(Theme.text(12)).foregroundStyle(Theme.faint)
                    .padding(.leading, CGFloat(depth) * 16 + 24).frame(height: 24)
            }
        })
    }

    /// «Переместить в…»: корень пространства, проекты и папки того же пространства (папку — не внутрь неё самой).
    private func moveTargets(space: String, excluding folder: String? = nil) -> [(Folder, String)] {
        let inside = Set(folder.map { library.folderTree($0) } ?? [])
        return library.folders.filter { $0.spaceId == space && !inside.contains($0.id) }
            .map { f in (f, library.path(of: f.id).map(\.name).joined(separator: " / ")) }
            .sorted { $0.1.localizedCompare($1.1) == .orderedAscending }
    }

    @ViewBuilder
    private func moveMenu(space: String, page: PageInfo? = nil, folder: Folder? = nil) -> some View {
        let current = page?.folderId ?? folder?.parentId
        Menu("Переместить в") {
            if !(library.space(space).map(limited) ?? false) {
                Button { move(page: page, folder: folder, to: nil, space: space) } label: {
                    if current == nil { Label("Корень пространства", systemImage: "checkmark") } else { Text("Корень пространства") }
                }
            }
            ForEach(moveTargets(space: space, excluding: folder?.id), id: \.0.id) { target, path in
                Button { move(page: page, folder: folder, to: target.id, space: space) } label: {
                    if current == target.id { Label(path, systemImage: "checkmark") } else { Text(path) }
                }
            }
        }
    }

    private func move(page: PageInfo?, folder: Folder?, to target: String?, space: String) {
        if let page { library.move(page: page.id, space: space, folder: target) }
        if let folder { library.move(folder: folder.id, parent: target) }
        if let target { collapsed.remove(target) }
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
            if folder == nil, let s = library.space(space), !isShared(s) { Button("Проект") { newProject = true } }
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

    // MARK: - Низ: обновление, Pro, настройка сайдбара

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
            SidebarRow(symbol: "slider.horizontal.3", title: "Настроить сайдбар", selected: false, action: customize)
                .popover(isPresented: $workspace.customizeSidebar, arrowEdge: .trailing) {
                    SidebarCustomizer(hiddenRaw: $hiddenRaw)
                }
        }
        .padding(.horizontal, 10).padding(.top, 8).padding(.bottom, 10)
        .animation(.easeOut(duration: 0.2), value: updater.available)
    }

    private var proCard: some View {
        Button { workspace.open(.pro) } label: {
            Moment(radius: 10) {
                HStack(spacing: 0) {
                    Text("Artifact ").font(Theme.display(15)).foregroundStyle(.white)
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

    @ViewBuilder
    private func hideMenu(_ items: [SidebarItem]) -> some View {
        Button(items.count == 1 ? "Скрыть «\(items[0].title)»" : "Скрыть группу") { hide(items) }
        Button("Настроить сайдбар…", action: customize)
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
        if let folder { collapsed.remove(folder) }
        workspace.open(.page(library.createPage(space: space, folder: folder)))
    }

    private func newDatabase(space: String, folder: String?) {
        if let folder { collapsed.remove(folder) }
        workspace.open(.page(library.createPage(space: space, folder: folder, title: "Новая база", content: Blocks.database)))
    }

    private func newFolder(space: String, parent: String?) {
        if let parent { collapsed.remove(parent) }
        let id = library.createFolder(space: space, parent: parent)
        startRename(id, "Новая папка")
    }

    private func startRename(_ id: String, _ current: String) {
        draft = current
        renaming = id
        DispatchQueue.main.async { renameFocus = true }
    }

    private func finishRename(_ commit: (String) -> Void) {
        let name = draft.trimmingCharacters(in: .whitespaces)
        if !name.isEmpty { commit(name) }
        renaming = nil
    }

    /// Перетаскивание страниц и папок внутри одного пространства.
    private func drop(_ items: [String], space: String, folder: String?) -> Bool {
        var moved = false
        for item in items {
            if item.hasPrefix("page:"), let p = library.page(String(item.dropFirst(5))), p.spaceId == space {
                library.move(page: p.id, space: space, folder: folder); moved = true
            } else if item.hasPrefix("folder:"), let f = library.folder(String(item.dropFirst(7))), f.spaceId == space, f.id != folder {
                library.move(folder: f.id, parent: folder); moved = true
            }
        }
        if moved, let folder { collapsed.remove(folder) }
        return moved
    }

    // MARK: - Удаление с предупреждением

    private var deleteTitle: String {
        switch pendingDelete {
        case .folder(let f): return f.isProject ? "Удалить проект «\(f.name)»?" : "Удалить папку «\(f.name)»?"
        case .page(let p): return "Удалить страницу «\(p.displayTitle)»?"
        case nil: return ""
        }
    }

    /// Что пропадёт вместе с папкой: страницы и вложенные папки — человек видит это до удаления.
    private var deleteMessage: String {
        guard case .folder(let f) = pendingDelete else {
            // Страницы проекта сервер кладёт в корзину проекта на 30 дней.
            if case .page(let p) = pendingDelete, library.project(of: p.folderId) != nil { return "Страница попадёт в корзину проекта: вернуть её можно в течение 30 дней." }
            return "Страница будет удалена без возможности восстановления."
        }
        let ids = Set(library.folderTree(f.id))
        let pages = library.pages.filter { $0.folderId.map(ids.contains) ?? false }.count
        let folders = ids.count - 1
        var parts: [String] = []
        if pages > 0 { parts.append("\(pages) \(plural(pages, "страница", "страницы", "страниц"))") }
        if folders > 0 { parts.append("\(folders) \(plural(folders, "вложенная папка", "вложенные папки", "вложенных папок"))") }
        return parts.isEmpty ? "Папка пустая." : "Вместе с ней будут удалены: \(parts.joined(separator: ", ")). Восстановить их будет нельзя."
    }

    private var deleteButton: String {
        guard case .folder(let f) = pendingDelete else { return "Удалить" }
        let ids = Set(library.folderTree(f.id))
        return library.pages.contains { $0.folderId.map(ids.contains) ?? false } ? "Удалить вместе со страницами" : "Удалить"
    }

    private func plural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
        let m = n % 10, h = n % 100
        return m == 1 && h != 11 ? one : (2...4).contains(m) && !(12...14).contains(h) ? few : many
    }

    private func confirmDelete() {
        switch pendingDelete {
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

/// Значок пространства в выборе: эмодзи на плашке или замок/людей по типу.
struct SpaceBadge: View {
    /// SVG из data-URI: показывается картинкой, скрипты внутри не исполняются.
    static func image(_ uri: String) -> NSImage? {
        guard let comma = uri.firstIndex(of: ","), uri.hasPrefix("data:image/svg+xml;base64"),
              let data = Data(base64Encoded: String(uri[uri.index(after: comma)...])) else { return nil }
        return NSImage(data: data)
    }
    let space: Space?
    let team: Bool
    var size: CGFloat = 26

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(Theme.ink.opacity(0.07))
            .overlay(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).strokeBorder(Theme.line))
            .frame(width: size, height: size)
            .overlay {
                if let image = SpaceBadge.image(space?.iconImage ?? "") {
                    Image(nsImage: image).resizable().scaledToFit().padding(size * 0.14)
                } else if let icon = space?.icon, !icon.isEmpty { Text(icon).font(.system(size: size * 0.56)) }
                else { Image(systemName: team ? "person.2.fill" : "lock.fill").font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Theme.muted) }
            }
    }
}

/// Цветная буква проекта. Цвет — по id, тем же расчётом, что в вебе (sidebar.js tileColor).
struct ProjectTile: View {
    let project: Folder
    var size: CGFloat = 22
    private static let colors: [UInt32] = [0x8F80FF, 0xE06BA8, 0x2FA87A, 0xD9921B, 0x4D8DFF, 0xE5764A, 0x1F9AA8]

    static func color(_ id: String) -> Color {
        var h: UInt32 = 0
        for c in id.utf16 { h = h &* 31 &+ UInt32(c) }
        return Color(hex: colors[Int(h % UInt32(colors.count))])
    }

    var body: some View {
        let c = Self.color(project.id)
        RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
            .fill(c.opacity(0.16))
            .overlay(RoundedRectangle(cornerRadius: size * 0.3, style: .continuous).strokeBorder(c.opacity(0.25)))
            .frame(width: size, height: size)
            .overlay {
                if let image = SpaceBadge.image(project.iconImage) {
                    Image(nsImage: image).resizable().scaledToFit().padding(size * 0.12)
                } else if !project.icon.isEmpty {
                    Text(project.icon).font(.system(size: size * 0.56))
                } else {
                    Text(String(project.name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                        .font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(c)
                }
            }
    }
}

/// Пункт режима пространства (как в Oripio): активный — тонированный фон и полоса акцента слева.
struct NavRow: View {
    let symbol: String
    let title: String
    var count: Int = 0
    let selected: Bool
    var tile: Folder?
    var code = ""
    let action: () -> Void
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @State private var hovering = false

    var body: some View {
        let accent = Theme.accent(planet)
        Button(action: action) {
            HStack(spacing: 9) {
                if let tile {
                    Image(systemName: "line.3.horizontal").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.faint)
                        .frame(width: 10).opacity(hovering ? 1 : 0)
                    ProjectTile(project: tile, size: 20)
                } else {
                    Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                        .foregroundStyle(selected ? accent : Theme.muted).frame(width: 18)
                }
                Text(title).font(Theme.text(13.5, weight: selected ? .medium : .regular)).foregroundStyle(Theme.ink.opacity(selected ? 1 : 0.85)).lineLimit(1)
                Spacer(minLength: 4)
                if !code.isEmpty { CodeChip(code: code) }
                if count > 0 {
                    Text(count > 999 ? "999+" : "\(count)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 6).frame(height: 17).background(Capsule().fill(Theme.ink.opacity(0.06)))
                }
            }
            .padding(.leading, tile == nil ? 9 : 2).padding(.trailing, 8)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(selected ? accent.opacity(0.13) : hovering ? Theme.hover : .clear))
            .overlay(alignment: .leading) {
                if selected { UnevenRoundedRectangle(bottomTrailingRadius: 3, topTrailingRadius: 3).fill(accent).frame(width: 3, height: 18).offset(x: -10) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: 0.14)) { hovering = h } }
        .animation(.easeOut(duration: 0.18), value: selected)
    }
}

/// Пункт меню проекта (как в Taskify): активный — светлая «пилюля» с тенью.
struct PillRow: View {
    let symbol: String
    let title: String
    var chevron = false
    var count = 0
    let selected: Bool
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: symbol).font(.system(size: 13.5, weight: .medium)).foregroundStyle(selected ? Theme.ink : Theme.muted).frame(width: 18)
                Text(title).font(Theme.text(14, weight: selected ? .semibold : .regular))
                Spacer()
                if count > 0 { Text("\(count)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted).help("Открытые задачи на вас") }
                if chevron { Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.faint) }
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background {
                if selected {
                    Capsule().fill(Theme.surface).shadow(color: .black.opacity(0.07), radius: 2, y: 1)
                        .overlay(Capsule().strokeBorder(Theme.line))
                } else if hovering { Capsule().fill(Theme.hover) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// Панель переключения пространств: значок, тип, число проектов, ⌃1…⌃9; внизу — настройки и новое пространство.
struct SpaceSwitcher: View {
    let spaces: [Space]
    let active: String?
    let isTeam: (Space) -> Bool
    let projects: (String) -> Int
    let pick: (String) -> Void
    let settings: (() -> Void)?
    let rename: (() -> Void)?
    let create: () -> Void
    @State private var query = ""

    var body: some View {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        let list = needle.isEmpty ? spaces : spaces.filter { $0.name.lowercased().contains(needle) }
        VStack(alignment: .leading, spacing: 1) {
            if spaces.count > 5 {
                TextField("Найти пространство", text: $query).textFieldStyle(.roundedBorder).padding(.bottom, 6)
            }
            ForEach([("Общие", list.filter(isTeam)), ("Личные", list.filter { !isTeam($0) })], id: \.0) { title, items in
                if !items.isEmpty {
                    Text(title).font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.faint).padding(.horizontal, 8).padding(.top, 8).padding(.bottom, 3)
                    ForEach(items) { s in row(s, index: (spaces.firstIndex(of: s) ?? 99) + 1) }
                }
            }
            Rectangle().fill(Theme.line).frame(height: 1).padding(.vertical, 6)
            if let settings { action("gearshape", "Настройки пространства", settings) }
            if let rename { action("pencil", "Переименовать", rename) }
            action("plus", "Новое пространство", create)
        }
        .padding(8)
        .frame(width: 300)
    }

    private func row(_ s: Space, index: Int) -> some View {
        let on = s.id == active
        let n = projects(s.id)
        return Button { pick(s.id) } label: {
            HStack(spacing: 10) {
                SpaceBadge(space: s, team: isTeam(s), size: 30)
                VStack(alignment: .leading, spacing: 1) {
                    Text(s.name).font(Theme.text(13.5, weight: .medium)).lineLimit(1)
                    Text((isTeam(s) ? "Общее" : "Личное") + (n > 0 ? " · проектов: \(n)" : "")).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                }
                Spacer()
                if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.ink) }
                else if index <= 9 { Text("⌃\(index)").font(Theme.text(10.5, weight: .medium)).foregroundStyle(Theme.faint) }
            }
            .padding(.horizontal, 8).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? Theme.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func action(_ symbol: String, _ title: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 9) {
                Image(systemName: symbol).frame(width: 18)
                Text(title)
                Spacer()
            }
            .font(Theme.text(13)).foregroundStyle(Theme.muted)
            .padding(.horizontal, 8).frame(height: 30)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Код задач проекта: SYNT, KART.
struct CodeChip: View {
    let code: String
    var body: some View {
        Text(code).font(Theme.mono(9.5)).tracking(0.4).foregroundStyle(Theme.muted)
            .padding(.horizontal, 5).frame(height: 17)
            .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Theme.ink.opacity(0.06)))
            .fixedSize()
    }
}

// MARK: - Новый проект и новое пространство

/// Проект: название и код задач с вариантами по названию («Синетрон» → SINT, SNTR…), код уникален в пространстве.
struct NewProjectSheet: View {
    @EnvironmentObject var library: Library
    @Environment(\.dismiss) private var dismiss
    let space: String
    let onCreated: (String) -> Void
    @State private var name = ""
    @State private var code = ""
    @State private var touched = false

    private var value: String { touched ? code : library.suggestCodes(name, space: space).first ?? "" }
    private var taken: Bool { library.projects(in: space).contains { $0.code == value } }
    private var ok: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && Library.validCode(value) && !taken }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Новый проект").font(Theme.text(15, weight: .semibold))
                Text("Проект — своя структура папок и страниц, а у его задач — уникальные ключи.").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            }
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Название")
                TextField("Например, «Синетрон»", text: $name).textFieldStyle(.roundedBorder)
            }
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Код задач")
                HStack {
                    TextField("KOD", text: Binding(get: { value }, set: { v in
                        touched = true
                        code = String(v.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(5))
                    }))
                    .textFieldStyle(.roundedBorder).font(Theme.mono(13))
                    Text("\(value.isEmpty ? "KOD" : value)-1").font(Theme.mono(11)).foregroundStyle(Theme.faint)
                }
                let options = library.suggestCodes(name, space: space)
                if !options.isEmpty {
                    HStack(spacing: 6) {
                        Text("Варианты:").font(Theme.text(12)).foregroundStyle(Theme.faint)
                        ForEach(options, id: \.self) { c in
                            Button(c) { touched = true; code = c }.buttonStyle(QuietButtonStyle()).font(Theme.mono(11.5))
                        }
                    }
                }
                if !value.isEmpty && !Library.validCode(value) {
                    Text("2–5 латинских букв и цифр, начиная с буквы").font(Theme.text(12)).foregroundStyle(.red)
                } else if taken {
                    Text("Такой код уже есть в этом пространстве").font(Theme.text(12)).foregroundStyle(.red)
                }
            }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button("Создать проект") {
                    let id = library.createProject(space: space, name: name.trimmingCharacters(in: .whitespaces), code: value)
                    dismiss(); onCreated(id)
                }
                .buttonStyle(PrimaryButtonStyle()).disabled(!ok).keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 420)
    }
}

/// Пространство: личное (только вы) или общее (участники и доступы к проектам настраиваются в веб-версии).
struct NewSpaceSheet: View {
    @EnvironmentObject var library: Library
    @Environment(\.dismiss) private var dismiss
    let onCreated: (String) -> Void
    @State private var name = ""
    @State private var icon = "🪐"
    @State private var team = false
    private let icons = ["🪐", "💼", "🏠", "🚀", "📚", "🎯", "🌿", "🧪", "🎨", "🛠️"]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Новое пространство").font(Theme.text(15, weight: .semibold))
            HStack(spacing: 6) {
                ForEach(icons, id: \.self) { i in
                    Button { icon = i } label: {
                        Text(i).font(.system(size: 16)).frame(width: 32, height: 32)
                            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(icon == i ? Theme.ink.opacity(0.5) : Theme.line))
                    }
                    .buttonStyle(.plain)
                }
            }
            TextField(team ? "Например, «Команда продукта»" : "Например, «Личное»", text: $name).textFieldStyle(.roundedBorder)
            Picker("", selection: $team) {
                Text("Личное — только вы").tag(false)
                Text("Общее — с участниками").tag(true)
            }
            .pickerStyle(.radioGroup).labelsHidden()
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button("Создать") {
                    let id = library.createSpace(name: name.trimmingCharacters(in: .whitespaces), icon: icon, type: team ? "team" : "personal")
                    dismiss(); onCreated(id)
                }
                .buttonStyle(PrimaryButtonStyle()).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty).keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 420)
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

private struct SpaceRef: Identifiable { let id: String }
