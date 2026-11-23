import SwiftUI

/// Раздел «Задачи» проекта (как в вебе, saturnweb/src/tasks.js и workitems.js): рабочие элементы разных типов
/// (сборник, история, задача, ошибка, требование… и собственные типы проекта), у каждого типа свой путь статусов.
/// Два вида: доска по категориям статусов и список-дерево (родитель → потомки) с фильтрами и сортировкой.
/// Ключи задач (SYNT-12) выдаёт сервер; переходы проверяются по пути типа и ролям, как на сервере.
struct TasksView: View {
    static let projectKey = "saturn.tasks.project"
    /// «all» — все задачи проекта, «mine» — только назначенные мне, пусто — по умолчанию (владельцу все, участнику свои).
    static let scopeKey = "saturn.tasks.scope"
    static let viewKey = "saturn.tasks.view"
    /// Задача, которую открыть (из упоминания на странице).
    static var pendingOpen: String?
    /// `--snapshot-tasks`: ImageRenderer не рисует ScrollView и NSView — рендерим без них.
    static var rendering = false

    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    @ObservedObject private var presence = SpacePresence.shared
    @AppStorage(Sidebar.activeSpaceKey, store: AppPaths.defaults) private var activeSpaceID = ""
    @AppStorage(projectKey, store: AppPaths.defaults) private var chosen = ""
    @AppStorage(scopeKey, store: AppPaths.defaults) private var scopeRaw = ""
    @AppStorage(viewKey, store: AppPaths.defaults) private var view = "board"
    @State private var draft = ""
    @State private var draftType = ""
    @State private var openID: String?
    @State private var over: String?
    @State private var newProject = false
    @State private var notice: String?
    @State private var filter = TaskFilter()
    @State private var trash = false
    @State private var settings = false
    @State private var defaultApplied = ""

    /// Статус: название, цвет и символ — по настройкам проекта.
    static func info(_ status: String, type: String = "task", project: WorkItems.Project? = nil) -> (title: String, color: Color, symbol: String) {
        let m = WorkItems.statusMeta(status, project)
        return (WorkItems.statusTitle(status, type: type, project), m.color, WorkItems.statusSymbol(status, project))
    }

    /// Колонки доски — по категориям статусов любых типов; «Ошибки» отдельно, «Закрыты» — без результата.
    static let columns: [(id: String, title: String, color: Color)] = [
        ("todo", "К выполнению", Theme.muted), ("progress", "В работе", Color(hex: 0xE0A21B)),
        ("error", "Ошибки", Color(hex: 0xFF6B5C)), ("done", "Выполнено", Color(hex: 0x30D158)),
        ("closed", "Закрыты", Color(hex: 0x8E8E93)),
    ]
    static func column(of status: String, _ p: WorkItems.Project?) -> String {
        if status == "error" { return "error" }
        return ["queue": "todo", "active": "progress", "done": "done", "closed": "closed"][WorkItems.statusMeta(status, p).cat] ?? "todo"
    }
    static let columnSymbol = ["todo": "circle.dashed", "progress": "circle.dotted.circle", "error": "exclamationmark.triangle", "done": "checkmark.circle", "closed": "xmark.circle"]

    /// Что видно на доске — общая логика для доски и счётчиков над ней.
    struct Board {
        let space: Space
        let project: Folder?
        let projects: [Folder]
        let team: Bool
        let owner: Bool
        let mine: Bool
        /// Задачи проекта с учётом «только мои», без фильтров.
        let tasks: [TaskItem]
        /// Задачи пространства без проекта (остались с тех пор, как доска была общей).
        let orphans: [TaskItem]

        @MainActor
        init?(library: Library, me: String?, spaceID: String, chosen: String, scope: String) {
            guard let s = library.spaces.first(where: { $0.id == spaceID && $0.type != "meetings" }) ?? library.spaces.first(where: { $0.type != "meetings" }) else { return nil }
            space = s
            projects = library.projects(in: s.id)
            project = projects.first { $0.id == chosen } ?? projects.first
            team = library.members(of: s.id).count > 1
            let owner = library.setting("sync.shared.\(s.id)") != "1"
            self.owner = owner
            let mine = team && me != nil && (scope == "mine" || (scope.isEmpty && !owner))
            self.mine = mine
            let pid = project?.id, sid = s.id
            tasks = library.tasks.filter { $0.spaceId == sid && $0.projectId != nil && $0.projectId == pid && (!mine || $0.assignee == me) }
            orphans = owner ? library.tasks.filter { $0.spaceId == sid && $0.projectId == nil } : []
        }
    }

    private var board: Board? { Board(library: library, me: account.user?.id, spaceID: activeSpaceID, chosen: chosen, scope: scopeRaw) }

    var body: some View {
        if let b = board {
            if let p = b.project { content(b, project: p) } else { noProjects(b) }
        } else {
            Text("Нет пространства").foregroundStyle(Theme.muted)
        }
    }

    /// Задачи — только внутри проектов: без проекта предлагаем его создать.
    private func noProjects(_ b: Board) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "checklist").font(.system(size: 30, weight: .light)).foregroundStyle(Theme.faint)
            Text("Задачи живут в проектах").font(Theme.text(16, weight: .semibold))
            Text(b.owner ? "Создайте проект — у него будет своя доска задач и ключи вида SYNT-12." : "В пространстве пока нет проектов, к которым у вас есть доступ.")
                .font(Theme.text(13)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).frame(maxWidth: 360)
            if b.owner { Button("Создать проект") { newProject = true }.buttonStyle(PrimaryButtonStyle()) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .sheet(isPresented: $newProject) { NewProjectSheet(space: b.space.id) { chosen = $0 } }
    }

    private func content(_ b: Board, project p: Folder) -> some View {
        let s = b.space
        let work = p.work
        let members = library.members(of: s.id)
        let online = presence.online[s.id] ?? []
        let me = account.user?.id
        let visible = filter.apply(b.tasks, project: work, me: me, key: library.key)
        return Scrolling {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        MonoLabel(p.code.isEmpty ? "Проект" : "Проект · \(p.code)")
                        SerifTitle("Задачи", italic: p.name, size: 34)
                    }
                    Spacer()
                    OnlineStack(people: online, ring: Theme.surface) { p in
                        let t = library.task(p.task)
                        return p.member.title + " — онлайн" + (t.map { " · открыта задача " + (library.key(of: $0).isEmpty ? "«\($0.title)»" : library.key(of: $0)) } ?? "")
                    }
                    .padding(.trailing, 6)
                    if b.team {
                        Picker("", selection: Binding(get: { b.mine ? "mine" : "all" }, set: { scopeRaw = $0 })) {
                            Text("Все задачи").tag("all")
                            Text("Только мои").tag("mine")
                        }
                        .pickerStyle(.segmented).labelsHidden().frame(width: 200)
                        .help("«Только мои» — задачи, где исполнитель вы")
                    }
                    Button { workspace.open(.planning(p.id)) } label: { Label("Планирование", systemImage: "chart.bar.doc.horizontal") }
                        .buttonStyle(QuietButtonStyle()).help("Диаграмма Ганта и прогноз закрытия задач")
                    Button { settings = true } label: { Image(systemName: "gearshape") }
                        .buttonStyle(IconButtonStyle()).help("Настройки проекта: типы, таскфлоу, роли, поля, версии")
                    Button { trash = true } label: { Image(systemName: "trash") }
                        .buttonStyle(IconButtonStyle()).help("Корзина проекта: удалённые задачи и страницы за 30 дней")
                    Picker("", selection: $view) {
                        Image(systemName: "rectangle.split.3x1").help("Доска").tag("board")
                        Image(systemName: "list.bullet.indent").help("Список").tag("list")
                    }
                    .pickerStyle(.segmented).labelsHidden().frame(width: 84)
                }
                if b.projects.count > 1 || b.owner {
                    HStack(spacing: 6) {
                        ForEach(b.projects) { q in chip(q.code.isEmpty ? q.name : "\(q.code) · \(q.name)", on: q.id == p.id) { chosen = q.id; filter = TaskFilter() } }
                        if b.owner { chip("+ Проект", on: false) { newProject = true } }
                    }
                }
                if !b.orphans.isEmpty {
                    HStack(spacing: 10) {
                        Image(systemName: "tray.and.arrow.down").foregroundStyle(Theme.muted)
                        Text("\(b.orphans.count) \(plural(b.orphans.count, "задача", "задачи", "задач")) пространства без проекта — задачи теперь живут в проектах.")
                            .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                        Spacer()
                        Button("Перенести в «\(p.name)»") {
                            for var t in b.orphans { t.projectId = p.id; t.number = nil; library.saveTask(t) }
                        }
                        .buttonStyle(QuietButtonStyle())
                    }
                    .padding(.horizontal, 12).frame(height: 40)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.hover.opacity(0.6)))
                }
                composer(s, project: p, work: work)
                HStack(spacing: 8) {
                    TaskToolbar(filter: $filter, project: work, members: members, tasks: b.tasks, me: me, list: view == "list")
                    SavedFilters(project: p, filter: $filter)
                }
                if filter.webOnly {
                    Label("Часть условий фильтра (свои поля, версии, автор…) проверяется только в веб-версии", systemImage: "info.circle")
                        .font(Theme.text(12)).foregroundStyle(Theme.muted)
                }
                if let notice {
                    HStack(spacing: 8) {
                        Image(systemName: "hand.raised").foregroundStyle(Color(hex: 0xE0A21B))
                        Text(notice).font(Theme.text(12.5))
                        Spacer()
                        Button { self.notice = nil } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20))
                    }
                    .padding(.horizontal, 12).frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(hex: 0xE0A21B).opacity(0.12)))
                }
                if view == "list" {
                    TaskList(tasks: visible, project: work, members: members, sort: filter.sort, key: library.key) { openID = $0 }
                } else {
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(Self.columns, id: \.id) { c in
                            column(c, tasks: visible.filter { Self.column(of: $0.status, work) == c.id }.sorted(by: c.id == "done" || c.id == "closed" ? byClosed : byDue),
                                   space: s, project: work, members: members, online: online)
                        }
                    }
                }
            }
            .padding(32)
            .padding(.top, 12)
            .frame(maxWidth: 1480, alignment: .leading)
        }
        .sheet(item: Binding(get: { openID.flatMap { library.task($0) } }, set: { openID = $0?.id })) { t in
            TaskDetail(taskID: t.id, space: s) { openID = $0 }
        }
        .sheet(isPresented: $newProject) { NewProjectSheet(space: s.id) { chosen = $0 } }
        .sheet(isPresented: $trash) { TrashSheet(project: p) }
        .sheet(isPresented: $settings) { ProjectSettingsSheet(project: p) }
        .onAppear {
            if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil }
            applyDefault(p)
        }
        .onChange(of: p.id) { applyDefault(p) }
        .onChange(of: openID) { _, id in presence.focus = id ?? "" }
        .onDisappear { presence.focus = "" }
        .onReceive(NotificationCenter.default.publisher(for: .saturnOpenTask)) { _ in
            if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil }
        }
    }

    /// Фильтр проекта «по умолчанию» применяется при открытии — один раз на проект и только если условий ещё нет.
    private func applyDefault(_ p: Folder) {
        guard defaultApplied != p.id else { return }
        defaultApplied = p.id
        if filter == TaskFilter(), let v = p.work.listViews.first(where: { $0["isDefault"] as? Bool == true }) {
            filter = TaskFilter(view: v, me: account.user?.id)
        }
    }

    private func byDue(_ a: TaskItem, _ b: TaskItem) -> Bool {
        (a.due ?? .distantFuture, a.created) < (b.due ?? .distantFuture, b.created)
    }

    private func byClosed(_ a: TaskItem, _ b: TaskItem) -> Bool {
        (a.closedAt ?? .distantPast) > (b.closedAt ?? .distantPast)
    }

    private func chip(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(Theme.text(12, weight: .medium)).foregroundStyle(on ? Theme.ink : Theme.muted)
                .padding(.horizontal, 10).frame(height: 26)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(on ? Theme.hover : Theme.surface))
                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(on ? Theme.muted.opacity(0.6) : Theme.line))
        }
        .buttonStyle(.plain)
    }

    /// Тип новой задачи: выбранный, иначе «Задача», если она включена в проекте.
    private func newType(_ work: WorkItems.Project) -> String {
        let types = WorkItems.enabledTypes(work)
        if types.contains(draftType) { return draftType }
        return types.contains("task") ? "task" : types.first ?? "task"
    }

    private func composer(_ s: Space, project: Folder, work: WorkItems.Project) -> some View {
        let type = newType(work)
        return HStack(spacing: 10) {
            Menu {
                ForEach(WorkItems.enabledTypes(work), id: \.self) { id in
                    Button { draftType = id } label: { Label(WorkItems.typeMeta(id, work).title, systemImage: WorkItems.symbol(WorkItems.typeMeta(id, work).icon)) }
                }
            } label: {
                HStack(spacing: 6) {
                    TypeBadge(type: type, project: work, size: 18)
                    Text(WorkItems.typeMeta(type, work).title).font(Theme.text(12.5, weight: .medium)).foregroundStyle(Theme.muted)
                }
            }
            .menuStyle(.borderlessButton).menuIndicator(.visible).fixedSize()
            .help("Тип нового элемента")
            TextField("Новый элемент в «\(project.name)»…", text: $draft).textFieldStyle(.plain).font(Theme.text(14)).onSubmit { add(s, project: project, work: work) }
            Button("Добавить") { add(s, project: project, work: work) }.buttonStyle(PrimaryButtonStyle()).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding(.horizontal, 14).frame(height: 46)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
    }

    private func add(_ s: Space, project: Folder, work: WorkItems.Project) {
        let title = draft.trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return }
        var t = TaskItem(id: UUID().uuidString, title: title)
        t.type = newType(work)
        t.status = WorkItems.initial(t.type, work)
        t.spaceId = s.id; t.projectId = project.id
        // В режиме «только мои» новая задача сразу на мне — иначе она исчезла бы с доски.
        if board?.mine == true { t.assignee = account.user?.id }
        library.createTask(t)
        draft = ""
    }

    private func column(_ c: (id: String, title: String, color: Color), tasks: [TaskItem], space: Space, project: WorkItems.Project, members: [SpaceMember], online: [SpacePresence.Online]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: Self.columnSymbol[c.id] ?? "circle")
                    .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(c.color)
                Text(c.title).font(Theme.text(12.5, weight: .semibold))
                Text("\(tasks.count)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.surface))
            }
            .padding(.leading, 8).padding(.trailing, 4).frame(height: 28)
            .background(Capsule().fill(c.color.opacity(0.13)))
            ForEach(tasks) { t in
                TaskCard(task: t, key: library.key(of: t), project: project, parent: t.parentId.flatMap { library.task($0) },
                         assignee: members.first { $0.id == t.assignee },
                         assigneeOnline: online.contains { $0.userId == t.assignee },
                         viewers: online.filter { $0.task == t.id && $0.userId != t.assignee },
                         mine: t.assignee != nil && t.assignee == account.user?.id,
                         parentKey: t.parentId.flatMap { library.task($0) }.map { library.key(of: $0) } ?? "")
                    .onTapGesture { openID = t.id }
                    .draggable("task:" + t.id)
            }
            if tasks.isEmpty {
                Text(c.id == "done" ? "Выполненных пока нет" : c.id == "closed" ? "Закрытых пока нет" : "Перетащите задачу сюда").font(Theme.text(12)).foregroundStyle(Theme.faint)
                    .frame(maxWidth: .infinity).frame(height: 70)
                    .background(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Theme.line, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .top)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.ink.opacity(over == c.id ? 0.07 : 0.03)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line.opacity(0.7)))
        .dropDestination(for: String.self) { items, _ in
            for i in items where i.hasPrefix("task:") {
                guard let t = library.task(String(i.dropFirst(5))), Self.column(of: t.status, project) != c.id else { continue }
                // Перенос — только по пути типа: из очереди сначала «Взять в работу».
                guard let to = WorkItems.transitions(t, project).first(where: { Self.column(of: $0.to, project) == c.id })?.to else {
                    notice = t.category == "queue" ? "Сначала возьмите задачу в работу"
                        : "Из статуса «\(WorkItems.statusTitle(t.status, type: t.type, project))» сюда перенести нельзя"
                    continue
                }
                if let why = TasksView.move(t, to: to, library: library, me: account.user?.id) { notice = why }
            }
            return true
        } isTargeted: { over = $0 ? c.id : (over == c.id ? nil : over) }
    }

    /// Перевод задачи по пути: проверка ролей перехода; на этапе с ролями исполнитель не из роли снимается —
    /// задача попадает в очередь роли (как в вебе). Возвращает причину отказа.
    @MainActor
    static func move(_ t: TaskItem, to: String, library: Library, me: String?) -> String? {
        let work = library.work(of: t)
        let why = WorkItems.moveBlock(t, to: to, work, me: me, manager: library.isManager(space: t.spaceId ?? "", me: me))
        if !why.isEmpty { return why }
        var t = t
        let roles = WorkItems.stageRoles(WorkItems.typeOf(t, work), status: to, work)
        if !roles.isEmpty, t.assignee != nil, !WorkItems.inRoles(roles, t.assignee) { t.assignee = nil }
        t.status = to
        library.saveTask(t)
        return nil
    }
}

// MARK: - Фильтры и список

/// Поиск, фильтры и сортировка задач — как панель над списком в вебе.
struct TaskFilter: Equatable {
    var query = ""
    var types: Set<String> = []
    var statuses: Set<String> = []
    var priorities: Set<String> = []
    /// nil — все, "none" — без исполнителя, "roles" — ждут мою роль, иначе id участника.
    var assignee: String?
    /// "", "open", "closed"
    var state = ""
    var sort = "new"
    /// Тег (без #) и период создания «yyyy-MM-dd» — из сохранённых в вебе фильтров.
    var tag = ""
    var from = ""
    var until = ""
    /// Условия, которых в приложении нет (свои поля, версия, автор…): JSON как в вебе; сохраняются как были.
    var extra = "{}"
    /// Каких полей фильтра в вебе показывать (filters.shown) — переносится без изменений.
    var shown = "[]"

    /// Условия из сохранённого фильтра (folder.listViews): { query, sort, filters: { types, statuses, priorities, tag, assignee, from, until, extra } }.
    init() {}
    init(view v: [String: Any], me: String?) {
        let f = v["filters"] as? [String: Any] ?? [:]
        query = v["query"] as? String ?? ""
        sort = Self.sorts.contains { $0.id == v["sort"] as? String } ? v["sort"] as! String : "new"
        types = Set(f["types"] as? [String] ?? [])
        statuses = Set(f["statuses"] as? [String] ?? [])
        priorities = Set(f["priorities"] as? [String] ?? [])
        tag = (f["tag"] as? String ?? "").replacingOccurrences(of: "#", with: "")
        let a = f["assignee"] as? String
        assignee = a == "me" ? me : a.flatMap { $0.isEmpty ? nil : $0 }
        from = f["from"] as? String ?? ""
        until = f["until"] as? String ?? ""
        var ex = f["extra"] as? [String: Any] ?? [:]
        if let d = ex.removeValue(forKey: "done") as? String { state = d == "closed" ? "closed" : d == "open" ? "open" : "" }
        extra = Self.encode(ex.filter { Self.has($0.value) }) ?? "{}"
        shown = Self.encode(f["shown"] as? [Any] ?? []) ?? "[]"
    }

    /// Условия для записи в фильтр — в формате веба.
    var conditions: [String: Any] {
        var ex = (try? JSONSerialization.jsonObject(with: Data(extra.utf8))) as? [String: Any] ?? [:]
        if !state.isEmpty { ex["done"] = state }
        return ["sort": sort, "query": query.trimmingCharacters(in: .whitespaces), "filters": [
            "types": types.sorted(), "statuses": statuses.sorted(), "priorities": priorities.sorted(), "tag": tag,
            "assignee": assignee ?? NSNull(), "from": from, "until": until, "extra": ex,
            "shown": (try? JSONSerialization.jsonObject(with: Data(shown.utf8))) ?? [],
        ] as [String: Any]]
    }

    /// Есть условия, которые приложение не проверяет.
    var webOnly: Bool { extra != "{}" }

    private static func has(_ v: Any) -> Bool {
        if let s = v as? String { return !s.isEmpty }
        if let a = v as? [Any] { return !a.isEmpty }
        if let o = v as? [String: Any] { return !((o["from"] as? String ?? "").isEmpty && (o["until"] as? String ?? "").isEmpty) }
        return !(v is NSNull)
    }
    private static func encode(_ v: Any) -> String? {
        (try? JSONSerialization.data(withJSONObject: v, options: .sortedKeys)).map { String(decoding: $0, as: UTF8.self) }
    }
    private static func day(_ s: String) -> Date? {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        return f.date(from: s)
    }

    static let sorts: [(id: String, title: String)] = [
        ("new", "Сначала новые"), ("old", "Сначала старые"), ("priority", "По приоритету"), ("due", "По сроку"), ("title", "По названию"),
    ]
    var active: Bool { !types.isEmpty || !statuses.isEmpty || !priorities.isEmpty || assignee != nil || !state.isEmpty || !tag.isEmpty || !from.isEmpty || !until.isEmpty || webOnly }

    func apply(_ tasks: [TaskItem], project p: WorkItems.Project, me: String?, key: (TaskItem) -> String) -> [TaskItem] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let rank = ["high": 0, "medium": 1, "low": 2]
        let start = Self.day(from), end = Self.day(until).flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) }
        return tasks.filter { t in
            (q.isEmpty || t.title.lowercased().contains(q) || key(t).lowercased().contains(q) || t.notes.lowercased().contains(q))
                && (types.isEmpty || types.contains(WorkItems.typeOf(t, p)))
                && (statuses.isEmpty || statuses.contains(t.status))
                && (priorities.isEmpty || priorities.contains(t.priority))
                && (state.isEmpty || (state == "open") == t.open)
                && (tag.isEmpty || t.tags.contains { $0.replacingOccurrences(of: "#", with: "") == tag })
                && (start.map { t.created >= $0 } ?? true) && (end.map { t.created < $0 } ?? true)
                && (assignee == nil || (assignee == "none" ? t.assignee == nil
                    : assignee == "roles" ? (t.open && WorkItems.inRoles(WorkItems.stageRoles(WorkItems.typeOf(t, p), status: t.status, p), me) && (t.assignee == nil || t.assignee == me))
                    : t.assignee == assignee))
        }
        .sorted { a, b in
            switch sort {
            case "old": return a.created < b.created
            case "priority": return (rank[a.priority] ?? 3, b.created) < (rank[b.priority] ?? 3, a.created)
            case "due": return (a.due ?? .distantFuture, b.created) < (b.due ?? .distantFuture, a.created)
            case "title": return a.title.localizedCompare(b.title) == .orderedAscending
            default: return a.created > b.created
            }
        }
    }
}

/// Сохранённые фильтры проекта (как в вебе): применить, сохранить текущие условия, переименовать, обновить,
/// назначить фильтром по умолчанию, удалить. Хранятся в проекте и видны всем его участникам.
private struct SavedFilters: View {
    let project: Folder
    @Binding var filter: TaskFilter
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @State private var editing: EditTarget?
    @State private var deleting: [String: Any]?
    @State private var note: String?

    struct EditTarget: Identifiable { let id: String; let view: [String: Any]? }

    private var views: [[String: Any]] { project.work.listViews }
    private func name(_ v: [String: Any]) -> String { v["name"] as? String ?? "Фильтр" }
    private func vid(_ v: [String: Any]) -> String { v["id"] as? String ?? "" }

    var body: some View {
        HStack(spacing: 6) {
            if !views.isEmpty {
                Menu {
                    ForEach(views.indices, id: \.self) { i in
                        let v = views[i]
                        Button((v["isDefault"] as? Bool == true ? "★ " : "") + name(v) + ((v["description"] as? String).map { $0.isEmpty ? "" : " — " + $0 } ?? "")) {
                            filter = TaskFilter(view: v, me: account.user?.id)
                        }
                    }
                    Divider()
                    ForEach(views.indices, id: \.self) { i in
                        let v = views[i]
                        Menu("Настроить «\(name(v))»") {
                            Button("Применить") { filter = TaskFilter(view: v, me: account.user?.id) }
                            Button("Изменить название и описание…") { editing = EditTarget(id: vid(v), view: v) }
                            Button("Обновить текущими условиями") {
                                write(views.map { vid($0) == vid(v) ? $0.merging(filter.conditions) { _, n in n } : $0 }, done: "Условия фильтра «\(name(v))» обновлены")
                            }
                            Button(v["isDefault"] as? Bool == true ? "Не применять при открытии" : "Применять при открытии") {
                                write(withDefault(views, v["isDefault"] as? Bool == true ? nil : vid(v)))
                            }
                            Divider()
                            Button("Удалить", role: .destructive) { deleting = v }
                        }
                    }
                } label: { Label("Фильтры · \(views.count)", systemImage: "bookmark") }
                .menuStyle(.borderlessButton).fixedSize()
                .padding(.horizontal, 10).frame(height: 30)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
            }
            if filter.active || !filter.query.trimmingCharacters(in: .whitespaces).isEmpty {
                Button { editing = EditTarget(id: "new", view: nil) } label: { Label("Сохранить фильтр", systemImage: "bookmark.badge.plus") }
                    .buttonStyle(QuietButtonStyle()).help("Сохранить текущие условия — фильтр увидят все участники проекта")
            }
            if let note { Text(note).font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(1) }
        }
        .sheet(item: $editing) { t in
            SaveFilterSheet(view: t.view) { name, description, isDefault in
                if let v = t.view {
                    let next = views.map { vid($0) == vid(v) ? $0.merging(["name": name, "description": description]) { _, n in n } : $0 }
                    write(isDefault ? withDefault(next, vid(v)) : next.map { vid($0) == vid(v) ? $0.merging(["isDefault": false]) { _, n in n } : $0 })
                } else {
                    let id = String(UUID().uuidString.lowercased().prefix(8))
                    let v = ["id": id, "name": name, "description": description, "isDefault": false].merging(filter.conditions) { a, _ in a }
                    write(isDefault ? withDefault(views + [v], id) : views + [v], done: "Фильтр сохранён — он виден всем участникам проекта")
                }
            }
        }
        .alert("Удалить фильтр?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button("Удалить", role: .destructive) { if let v = deleting { write(views.filter { vid($0) != vid(v) }) } }
            Button("Отмена", role: .cancel) {}
        } message: { Text("«\(deleting.map(name) ?? "")» исчезнет у всех участников проекта, а виджеты с ним перестанут его учитывать.") }
    }

    /// Фильтр по умолчанию у проекта один: назначение нового снимает флаг с остальных.
    private func withDefault(_ list: [[String: Any]], _ id: String?) -> [[String: Any]] {
        list.map { $0.merging(["isDefault": id != nil && vid($0) == id]) { _, n in n } }
    }

    private func write(_ next: [[String: Any]], done: String? = nil) {
        guard let a = account.syncAuth else { note = "Войдите в аккаунт Artifact, чтобы сохранять фильтры"; return }
        Task {
            do { try await library.saveListViews(project, next, token: a.token); note = done }
            catch { note = "Не сохранено: " + error.localizedDescription }
        }
    }
}

/// Сохранение и правка фильтра: название, описание, «применять при открытии».
private struct SaveFilterSheet: View {
    let view: [String: Any]?
    let save: (String, String, Bool) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var description = ""
    @State private var isDefault = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(view == nil ? "Сохранить фильтр" : "Настройки фильтра").font(Theme.text(16, weight: .semibold))
            TextField("Название, например «Мои открытые ошибки»", text: $name).textFieldStyle(.roundedBorder)
            TextField("Описание (необязательно)", text: $description, axis: .vertical).lineLimit(2...4).textFieldStyle(.roundedBorder)
            Toggle("Применять при открытии задач", isOn: $isDefault).toggleStyle(.checkbox)
            Text("Фильтр виден всем участникам проекта и доступен в настройках виджета «Своя метрика».").font(Theme.text(12)).foregroundStyle(Theme.muted)
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Сохранить") {
                    save(name.trimmingCharacters(in: .whitespaces), description.trimmingCharacters(in: .whitespacesAndNewlines), isDefault)
                    dismiss()
                }
                .buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(22).frame(width: 440)
        .onAppear {
            name = view?["name"] as? String ?? ""
            description = view?["description"] as? String ?? ""
            isDefault = view?["isDefault"] as? Bool ?? false
        }
    }
}

private struct TaskToolbar: View {
    @Binding var filter: TaskFilter
    let project: WorkItems.Project
    let members: [SpaceMember]
    let tasks: [TaskItem]
    let me: String?
    let list: Bool

    var body: some View {
        let types = WorkItems.enabledTypes(project)
        let statuses = Array(Set(types.flatMap { WorkItems.workflow($0, project).statuses } + tasks.map(\.status)))
            .sorted { (cat($0), WorkItems.statusMeta($0, project).title) < (cat($1), WorkItems.statusMeta($1, project).title) }
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Theme.faint)
                TextField("Поиск по названию, ключу, описанию", text: $filter.query).textFieldStyle(.plain).font(Theme.text(13))
            }
            .padding(.horizontal, 10).frame(width: 280, height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
            pick("Тип", selected: filter.types.map { WorkItems.typeMeta($0, project).title }) {
                ForEach(types, id: \.self) { id in toggle(WorkItems.typeMeta(id, project).title, on: filter.types.contains(id)) { filter.types.formSymmetricDifference([id]) } }
            }
            pick("Статус", selected: filter.statuses.map { WorkItems.statusMeta($0, project).title } + (filter.state.isEmpty ? [] : [filter.state == "open" ? "Открытые" : "Закрытые"])) {
                toggle("Только открытые", on: filter.state == "open") { filter.state = filter.state == "open" ? "" : "open" }
                toggle("Только закрытые", on: filter.state == "closed") { filter.state = filter.state == "closed" ? "" : "closed" }
                Divider()
                ForEach(statuses, id: \.self) { s in toggle(WorkItems.statusMeta(s, project).title, on: filter.statuses.contains(s)) { filter.statuses.formSymmetricDifference([s]) } }
            }
            pick("Приоритет", selected: filter.priorities.map { p in taskPriorities.first { $0.id == p }?.title ?? "Без приоритета" }) {
                ForEach(taskPriorities, id: \.id) { p in toggle(p.title, on: filter.priorities.contains(p.id)) { filter.priorities.formSymmetricDifference([p.id]) } }
                toggle("Без приоритета", on: filter.priorities.contains("none")) { filter.priorities.formSymmetricDifference(["none"]) }
            }
            pick("Исполнитель", selected: filter.assignee.map { a in [a == "none" ? "Без исполнителя" : a == "roles" ? "Моя роль" : members.first { $0.id == a }?.title ?? "Участник"] } ?? []) {
                toggle("Все исполнители", on: filter.assignee == nil) { filter.assignee = nil }
                toggle("Без исполнителя", on: filter.assignee == "none") { filter.assignee = "none" }
                if !project.roles.filter({ ($0["members"] as? [String] ?? []).contains(me ?? "") }).isEmpty {
                    toggle("Ждут мою роль", on: filter.assignee == "roles") { filter.assignee = "roles" }
                }
                if !members.isEmpty { Divider() }
                ForEach(members) { m in toggle(m.title, on: filter.assignee == m.id) { filter.assignee = m.id } }
            }
            if filter.active {
                Button("Сбросить") { let q = filter.query, s = filter.sort; filter = TaskFilter(); filter.query = q; filter.sort = s }.buttonStyle(QuietButtonStyle())
            }
            Spacer()
            if list {
                Picker("", selection: $filter.sort) { ForEach(TaskFilter.sorts, id: \.id) { Text($0.title).tag($0.id) } }
                    .labelsHidden().fixedSize()
            }
        }
    }

    private func cat(_ s: String) -> Int { ["queue": 0, "active": 1, "done": 2, "closed": 3][WorkItems.statusMeta(s, project).cat] ?? 0 }

    private func toggle(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { if on { Label(title, systemImage: "checkmark") } else { Text(title) } }
    }

    private func pick<C: View>(_ title: String, selected: [String], @ViewBuilder _ items: () -> C) -> some View {
        Menu { items() } label: {
            Text(selected.isEmpty ? title : "\(title): \(selected.sorted().joined(separator: ", "))")
                .font(Theme.text(12.5, weight: .medium)).foregroundStyle(selected.isEmpty ? Theme.muted : Theme.ink).lineLimit(1)
        }
        .menuStyle(.borderlessButton).menuIndicator(.visible).fixedSize()
        .padding(.horizontal, 10).frame(height: 30)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(selected.isEmpty ? Theme.surface : Theme.hover))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
    }
}

/// Список-дерево: родитель, под ним потомки с отступом; у каждого — тип, ключ, название, статус, исполнитель, приоритет, срок.
private struct TaskList: View {
    let tasks: [TaskItem]
    let project: WorkItems.Project
    let members: [SpaceMember]
    let sort: String
    let key: (TaskItem) -> String
    let open: (String) -> Void

    static func tree(_ tasks: [TaskItem]) -> [(t: TaskItem, depth: Int)] {
        let ids = Set(tasks.map(\.id))
        var kids: [String: [TaskItem]] = [:]
        for t in tasks { kids[t.parentId.flatMap { ids.contains($0) ? $0 : nil } ?? "", default: []].append(t) }
        var out: [(TaskItem, Int)] = []
        func walk(_ p: String, _ depth: Int) { for t in kids[p] ?? [] { out.append((t, depth)); if depth < 12 { walk(t.id, depth + 1) } } }
        walk("", 0)
        return out
    }

    var body: some View {
        let rows = Self.tree(tasks)
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("Элемент").frame(maxWidth: .infinity, alignment: .leading)
                Text("Статус").frame(width: 150, alignment: .leading)
                Text("Исполнитель").frame(width: 150, alignment: .leading)
                Text("Приоритет").frame(width: 90, alignment: .leading)
                Text("Срок").frame(width: 80, alignment: .leading)
            }
            .font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.muted)
            .padding(.horizontal, 14).frame(height: 32)
            Divider()
            if rows.isEmpty {
                Text("Ничего не найдено").font(Theme.text(13)).foregroundStyle(Theme.faint).frame(maxWidth: .infinity).frame(height: 80)
            }
            ForEach(rows, id: \.t.id) { r in
                Row(t: r.t, depth: r.depth, project: project, key: key(r.t), assignee: members.first { $0.id == r.t.assignee })
                    .contentShape(Rectangle()).onTapGesture { open(r.t.id) }
                Divider().opacity(0.6)
            }
        }
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
    }

    private struct Row: View {
        let t: TaskItem
        let depth: Int
        let project: WorkItems.Project
        let key: String
        let assignee: SpaceMember?
        @State private var hovering = false

        var body: some View {
            let s = TasksView.info(t.status, type: t.type, project: project)
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    if depth > 0 { Image(systemName: "arrow.turn.down.right").font(.system(size: 10)).foregroundStyle(Theme.faint) }
                    TypeBadge(type: WorkItems.typeOf(t, project), project: project)
                    if !key.isEmpty { Text(key).font(Theme.mono(11)).foregroundStyle(Theme.muted) }
                    Text(t.title).font(Theme.text(13, weight: .medium)).lineLimit(1).strikethrough(t.closed).foregroundStyle(t.closed ? Theme.muted : Theme.ink)
                }
                .padding(.leading, CGFloat(min(depth, 6)) * 20)
                .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 5) { Circle().fill(s.color).frame(width: 7, height: 7); Text(s.title).lineLimit(1) }
                    .font(Theme.text(12)).frame(width: 150, alignment: .leading)
                HStack(spacing: 6) {
                    if t.assignee != nil { MemberAvatar(member: assignee, size: 18) }
                    Text(assignee?.title ?? (t.assignee == nil ? "—" : "Участник")).lineLimit(1).foregroundStyle(t.assignee == nil ? Theme.faint : Theme.ink)
                }
                .font(Theme.text(12)).frame(width: 150, alignment: .leading)
                Group {
                    if let p = taskPriorities.first(where: { $0.id == t.priority }) { TaskChip(symbol: p.symbol, text: p.title, color: p.color) } else { Text("—").foregroundStyle(Theme.faint) }
                }
                .font(Theme.text(12)).frame(width: 90, alignment: .leading)
                Group {
                    if let d = t.due { let (txt, c) = dueLabel(d); Text(txt).foregroundStyle(t.closed ? Theme.muted : c) } else { Text("—").foregroundStyle(Theme.faint) }
                }
                .font(Theme.text(12)).frame(width: 80, alignment: .leading)
            }
            .padding(.horizontal, 14).frame(height: 38)
            .background(hovering ? Theme.hover.opacity(0.6) : .clear)
            .onHover { hovering = $0 }
        }
    }
}

extension Notification.Name {
    static let saturnOpenTask = Notification.Name("saturn.openTask")
}

// MARK: - Кто онлайн

/// Кто из участников пространства сейчас в Artifact. Приложение отмечается на сервере раз в 20 с, пока открыто,
/// и передаёт открытую задачу — так на карточке видно, кто ею сейчас занимается.
@MainActor
final class SpacePresence: ObservableObject {
    static let shared = SpacePresence()
    struct Online: Decodable, Identifiable, Hashable {
        let userId: String
        let name: String
        let email: String
        let task: String
        var id: String { userId }
        var member: SpaceMember { SpaceMember(id: userId, name: name, email: email) }
    }
    private struct Response: Decodable { let online: [Online] }

    @Published private(set) var online: [String: [Online]] = [:]
    /// Задача, открытая сейчас в карточке.
    @Published var focus = ""
    private let session = UUID().uuidString

    /// Только для `--snapshot-tasks`.
    func preview(space: String, _ people: [Online]) { online[space] = people }

    func beat(space: String, token: String) async {
        do {
            let r: Response = try await AccountAPI.call("POST", "v1/w/spaces/\(space)/presence", body: ["session": session, "task": focus], token: token)
            if online[space] != r.online { online[space] = r.online }
        } catch {
            if online[space]?.isEmpty == false { online[space] = [] }
        }
    }

    /// Пока окно открыто — отмечаемся в активном командном пространстве.
    func run(space: String, library: Library, account: AccountCenter) async {
        while !Task.isCancelled {
            if !space.isEmpty, library.members(of: space).count > 1, let auth = account.syncAuth {
                await beat(space: space, token: auth.token)
            }
            do { try await Task.sleep(for: .seconds(20)) } catch { break }
        }
    }
}

/// Наслаивающиеся аватары: кто онлайн. Пусто — ничего не рисуем.
struct OnlineStack: View {
    let people: [SpacePresence.Online]
    var size: CGFloat = 26
    var ring: Color = Theme.sidebar
    var label: (SpacePresence.Online) -> String = { $0.member.title }

    var body: some View {
        if !people.isEmpty {
            HStack(spacing: -size * 0.3) {
                ForEach(people.prefix(5)) { p in
                    MemberAvatar(member: p.member, size: size)
                        .overlay(Circle().strokeBorder(ring, lineWidth: 2))
                        .overlay(alignment: .bottomTrailing) {
                            Circle().fill(Color(hex: 0x30D158)).frame(width: size * 0.3, height: size * 0.3)
                                .overlay(Circle().strokeBorder(ring, lineWidth: 1.5))
                        }
                        .help(label(p))
                }
                if people.count > 5 {
                    Text("+\(people.count - 5)").font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(Theme.muted)
                        .frame(width: size, height: size).background(Circle().fill(Theme.hover)).overlay(Circle().strokeBorder(ring, lineWidth: 2))
                        .help(people.dropFirst(5).map(label).joined(separator: "\n"))
                }
            }
        }
    }
}

/// ScrollView, а в рендере для снимков — просто содержимое.
private struct Scrolling<Content: View>: View {
    var axis: Axis.Set = .vertical
    @ViewBuilder var content: Content
    var body: some View {
        if TasksView.rendering {
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        } else {
            ScrollView(axis, showsIndicators: axis == .vertical) { content }
        }
    }
}

/// Цвет и подпись срока: просрочено, сегодня, завтра, дата.
func dueLabel(_ d: Date) -> (String, Color) {
    let cal = Calendar.current
    let days = cal.dateComponents([.day], from: cal.startOfDay(for: Date()), to: cal.startOfDay(for: d)).day ?? 0
    let date = d.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "ru")))
    if days < 0 { return (date, Color(hex: 0xFF453A)) }
    if days == 0 { return ("Сегодня", Color(hex: 0x4DA8FF)) }
    if days == 1 { return ("Завтра", Color(hex: 0x8F80FF)) }
    return (date, Theme.muted)
}

let taskPriorities: [(id: String, title: String, color: Color, symbol: String)] = [
    ("high", "Высокий", Color(hex: 0xFF6B5C), "chevron.up"), ("medium", "Средний", Color(hex: 0xE0A21B), "equal"), ("low", "Низкий", Color(hex: 0x4DA8FF), "chevron.down"),
]

private struct DashedLine: Shape {
    func path(in r: CGRect) -> Path { Path { $0.move(to: CGPoint(x: 0, y: r.midY)); $0.addLine(to: CGPoint(x: r.maxX, y: r.midY)) } }
}

/// Карточка на доске: ключ и приоритет, название, описание, срок и теги; внизу — подзадачи и кто занимается задачей
/// (исполнитель с отметкой «онлайн» и коллеги, у которых она сейчас открыта).
private struct TaskCard: View {
    let task: TaskItem
    let key: String
    let project: WorkItems.Project
    let parent: TaskItem?
    let assignee: SpaceMember?
    let assigneeOnline: Bool
    let viewers: [SpacePresence.Online]
    let mine: Bool
    let parentKey: String
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 6) {
                TypeBadge(type: WorkItems.typeOf(task, project), project: project)
                if !key.isEmpty {
                    Text(key).font(Theme.mono(10)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 6).frame(height: 20)
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Theme.line))
                }
                if let p = taskPriorities.first(where: { $0.id == task.priority }) { TaskChip(symbol: p.symbol, text: p.title, color: p.color) }
                Spacer(minLength: 0)
                if task.done && ["done", "todo", "progress"].contains(task.status) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color(hex: 0x30D158))
                } else if !["todo", "progress"].contains(task.status) {
                    // Статус, который не читается по колонке (Черновик, На согласовании, Исправлен…), — подписью.
                    let i = TasksView.info(task.status, type: task.type, project: project)
                    TaskChip(symbol: i.symbol, text: i.title, color: i.color)
                } else if mine {
                    Text("Моя").font(Theme.text(10.5, weight: .medium)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.hover))
                }
            }
            if let parent {
                HStack(spacing: 4) {
                    Image(systemName: "arrow.turn.up.left").font(.system(size: 9, weight: .semibold))
                    Text(parentKey.isEmpty ? parent.title : "\(parentKey) · \(parent.title)").lineLimit(1)
                }
                .font(Theme.text(11)).foregroundStyle(Theme.faint)
            }
            Text(task.title).font(Theme.text(14, weight: .semibold)).lineLimit(3)
                .strikethrough(task.closed).foregroundStyle(task.closed ? Theme.muted : Theme.ink)
            if !task.notes.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Image(systemName: "arrow.turn.down.right").font(.system(size: 10, weight: .medium)).foregroundStyle(Theme.faint)
                    Text(task.notes).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(2)
                }
            }
            if task.due != nil || !task.tags.isEmpty {
                HStack(spacing: 5) {
                    if let due = task.due, !task.closed { let (t, c) = dueLabel(due); TaskChip(symbol: "calendar", text: t, color: c) }
                    ForEach(task.tags.prefix(3), id: \.self) { tag in
                        Text(tag).font(Theme.text(10.5, weight: .medium)).foregroundStyle(ProjectTile.color(tag))
                            .padding(.horizontal, 6).frame(height: 20)
                            .background(Capsule().fill(ProjectTile.color(tag).opacity(0.12)))
                    }
                    if task.tags.count > 3 { Text("+\(task.tags.count - 3)").font(Theme.text(10.5)).foregroundStyle(Theme.muted) }
                }
            }
            DashedLine().stroke(Theme.line, style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(height: 1).padding(.vertical, 1)
            HStack(spacing: 8) {
                if !task.subtasks.isEmpty {
                    let done = task.subtasks.filter(\.done).count
                    HStack(spacing: 4) {
                        ZStack {
                            Circle().stroke(Theme.line, lineWidth: 2)
                            Circle().trim(from: 0, to: Double(done) / Double(task.subtasks.count))
                                .stroke(Color(hex: 0x4DA8FF), style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
                        }
                        .frame(width: 12, height: 12)
                        Text("\(done)/\(task.subtasks.count)").font(Theme.text(11, weight: .medium)).foregroundStyle(Theme.muted).monospacedDigit()
                    }
                    .help("Подзадачи")
                }
                if task.closed, let at = task.closedAt {
                    Text("закрыта " + at.formatted(.relative(presentation: .named).locale(Locale(identifier: "ru"))))
                        .font(Theme.text(11)).foregroundStyle(Theme.faint).lineLimit(1)
                }
                Spacer(minLength: 0)
                worker
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(mine && !task.closed ? Theme.muted.opacity(0.45) : Theme.line))
        .shadow(color: .black.opacity(hovering ? 0.09 : 0.035), radius: hovering ? 8 : 2, y: hovering ? 3 : 1)
        .scaleEffect(hovering ? 1.01 : 1)
        .animation(.easeOut(duration: 0.12), value: hovering)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }

    /// Кто занимается: исполнитель (с именем и зелёной точкой, если онлайн) и те, у кого карточка открыта прямо сейчас.
    @ViewBuilder private var worker: some View {
        HStack(spacing: 6) {
            if let a = assignee {
                Text(task.category == "active" ? "\(a.title.split(separator: " ").first.map(String.init) ?? a.title) · в работе" : a.title.split(separator: " ").first.map(String.init) ?? a.title)
                    .font(Theme.text(11, weight: .medium)).foregroundStyle(task.category == "active" ? Color(hex: 0xE0A21B) : Theme.muted).lineLimit(1)
            } else if task.assignee == nil && !task.closed {
                Text("Не назначена").font(Theme.text(11)).foregroundStyle(Theme.faint)
            }
            HStack(spacing: -6) {
                if task.assignee != nil {
                    MemberAvatar(member: assignee, size: 22)
                        .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 1.5))
                        .overlay(alignment: .bottomTrailing) {
                            if assigneeOnline {
                                Circle().fill(Color(hex: 0x30D158)).frame(width: 7, height: 7).overlay(Circle().strokeBorder(Theme.surface, lineWidth: 1.5))
                            }
                        }
                        .help((assignee?.title ?? "Исполнитель") + (assigneeOnline ? " — онлайн" : ""))
                }
                ForEach(viewers.prefix(3)) { v in
                    MemberAvatar(member: v.member, size: 22)
                        .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 1.5))
                        .help("\(v.member.title) сейчас смотрит задачу")
                }
            }
            .padding(2)
            .background(Capsule().fill(viewers.isEmpty ? .clear : Theme.hover))
        }
    }
}

struct TaskChip: View {
    let symbol: String
    let text: String
    let color: Color
    var body: some View {
        HStack(spacing: 3) { Image(systemName: symbol).font(.system(size: 9, weight: .semibold)); Text(text).font(Theme.text(11, weight: .medium)) }
            .foregroundStyle(color).padding(.horizontal, 6).frame(height: 20)
            .background(Capsule().fill(color.opacity(0.12)))
    }
}

struct MemberAvatar: View {
    let member: SpaceMember?
    var size: CGFloat = 22
    var body: some View {
        Circle().fill(member.map { ProjectTile.color($0.id) } ?? Theme.hover).frame(width: size, height: size)
            .overlay {
                if let m = member {
                    Text(m.title.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
                        .font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(.white)
                } else {
                    Image(systemName: "person").font(.system(size: size * 0.5)).foregroundStyle(Theme.muted)
                }
            }
            .help(member?.title ?? "Исполнитель не назначен")
    }
}

/// Карточка задачи: тип, статус и переходы по пути типа, проект, родитель и потомки, исполнитель, начало и срок,
/// приоритет, теги, описание, чек-лист, связи с другими элементами; превратить в страницу, удалить.
struct TaskDetail: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    @Environment(\.dismiss) private var dismiss
    let taskID: String
    let space: Space
    var onOpen: (String) -> Void = { _ in }
    @State private var tagDraft = ""
    @State private var subDraft = ""
    @State private var confirmDelete = false
    @State private var notice: String?

    var body: some View {
        if let t = library.task(taskID) {
            Group { if TasksView.rendering { content(t) } else { ScrollView { content(t) } } }.frame(width: 640).frame(minHeight: 420, idealHeight: 780, maxHeight: 920)
        } else { Text("Задача удалена").padding(40) }
    }

    private func patch(_ change: (inout TaskItem) -> Void) {
        guard var t = library.task(taskID) else { return }
        change(&t)
        library.saveTask(t)
    }

    private func noon(_ days: Int) -> Date {
        Calendar.current.date(byAdding: .day, value: days, to: Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!)!
    }

    private func label(_ x: TaskItem) -> String {
        let k = library.key(of: x)
        return k.isEmpty ? x.title : "\(k) · \(x.title)"
    }

    private func content(_ t: TaskItem) -> some View {
        let members = library.members(of: space.id)
        let work = library.work(of: t)
        let type = WorkItems.typeOf(t, work)
        let me = account.user?.id
        let siblings = library.tasks.filter { $0.projectId == t.projectId && $0.spaceId == t.spaceId && $0.id != t.id }
        let children = siblings.filter { $0.parentId == t.id }
        let parent = t.parentId.flatMap { library.task($0) }
        let stage = WorkItems.stageRoles(type, status: t.status, work)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Menu {
                            ForEach(WorkItems.enabledTypes(work), id: \.self) { id in
                                Button { changeType(t, to: id, children: children, parent: parent) } label: {
                                    Label(WorkItems.typeMeta(id, work).title, systemImage: WorkItems.symbol(WorkItems.typeMeta(id, work).icon))
                                }
                            }
                        } label: {
                            HStack(spacing: 6) {
                                TypeBadge(type: type, project: work, size: 18)
                                Text(WorkItems.typeMeta(type, work).title).font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                            }
                        }
                        .menuStyle(.borderlessButton).menuIndicator(.visible).fixedSize().help("Сменить тип")
                        let key = library.key(of: t)
                        if !key.isEmpty {
                            Button { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(key, forType: .string) } label: {
                                Label(key, systemImage: "doc.on.doc").font(Theme.mono(11))
                            }
                            .buttonStyle(.plain).foregroundStyle(Theme.muted).help("Скопировать ключ — вставьте его на страницу")
                        }
                    }
                    if let parent {
                        Button { onOpen(parent.id) } label: {
                            HStack(spacing: 5) {
                                TypeBadge(type: WorkItems.typeOf(parent, work), project: work, size: 14)
                                Text(label(parent)).font(Theme.text(12)).lineLimit(1)
                            }
                        }
                        .buttonStyle(.plain).foregroundStyle(Theme.muted).help("Открыть родителя")
                    }
                    TextField("Название", text: Binding(get: { t.title }, set: { v in patch { $0.title = v } }), axis: .vertical)
                        .textFieldStyle(.plain).font(Theme.text(19, weight: .semibold))
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }
            row("Статус") {
                let i = TasksView.info(t.status, type: type, project: work)
                Label(i.title, systemImage: i.symbol).font(Theme.text(12, weight: .semibold)).foregroundStyle(i.color)
                    .padding(.horizontal, 9).frame(height: 24).background(Capsule().fill(i.color.opacity(0.14)))
                if !stage.isEmpty {
                    Text("Этап ролей: " + WorkItems.roleNames(stage)).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                }
            }
            let moves = WorkItems.transitions(t, work)
            if !moves.isEmpty || canTake(t, stage: stage, me: me) {
                HStack(spacing: 6) {
                    if canTake(t, stage: stage, me: me) {
                        Button("Взять себе") { patch { $0.assignee = me } }.buttonStyle(QuietButtonStyle())
                    }
                    ForEach(moves, id: \.to) { m in
                        let why = WorkItems.moveBlock(t, to: m.to, work, me: me, manager: library.isManager(space: space.id, me: me))
                        let go = { if let w = TasksView.move(t, to: m.to, library: library, me: me) { notice = w } }
                        Group {
                            if m.primary { Button(m.label, action: go).buttonStyle(PrimaryButtonStyle()) } else { Button(m.label, action: go).buttonStyle(QuietButtonStyle()) }
                        }
                        .disabled(!why.isEmpty).help(why.isEmpty ? "Перевести в «\(WorkItems.statusTitle(m.to, type: type, work))»" : why)
                    }
                }
                .padding(.leading, 96)
            }
            if let notice {
                Text(notice).font(Theme.text(12)).foregroundStyle(Color(hex: 0xE0A21B)).padding(.leading, 96)
            }
            row("Проект") {
                Picker("", selection: Binding(get: { t.projectId ?? "" }, set: { v in patch { $0.projectId = v.isEmpty ? nil : v; $0.number = nil; $0.parentId = nil } })) {
                    ForEach(library.projects(in: space.id)) { p in Text(p.code.isEmpty ? p.name : "\(p.name) · \(p.code)").tag(p.id) }
                }.labelsHidden()
            }
            row("Родитель") {
                let allowed = siblings.filter { x in
                    WorkItems.hierarchyError(parent: WorkItems.typeOf(x, work), child: type) == nil && !descends(x, from: t.id)
                }
                Picker("", selection: Binding(get: { t.parentId ?? "" }, set: { v in patch { $0.parentId = v.isEmpty ? nil : v } })) {
                    Text("Нет").tag("")
                    if let parent, !allowed.contains(where: { $0.id == parent.id }) { Text(label(parent)).tag(parent.id) }
                    ForEach(allowed) { Text(label($0)).tag($0.id) }
                }.labelsHidden().frame(maxWidth: 360)
            }
            workProps(t, work: work, type: type, members: members)
            row("Исполнитель") {
                Picker("", selection: Binding(get: { t.assignee ?? "" }, set: { v in patch { $0.assignee = v.isEmpty ? nil : v } })) {
                    Text("Никто").tag("")
                    ForEach(members) { Text($0.title).tag($0.id) }
                }.labelsHidden()
            }
            row("Начало") {
                HStack {
                    if let start = t.start {
                        DatePicker("", selection: Binding(get: { start }, set: { v in patch { $0.start = v } }), displayedComponents: .date).labelsHidden()
                        Button("Без даты") { patch { $0.start = nil } }.buttonStyle(QuietButtonStyle())
                    } else {
                        Button("Сегодня") { patch { $0.start = noon(0) } }.buttonStyle(QuietButtonStyle())
                    }
                }
            }
            row("Срок") {
                HStack {
                    if let due = t.due {
                        DatePicker("", selection: Binding(get: { due }, set: { v in patch { $0.due = v } }), displayedComponents: .date).labelsHidden()
                        Button("Без срока") { patch { $0.due = nil } }.buttonStyle(QuietButtonStyle())
                    } else {
                        Button("Сегодня") { patch { $0.due = noon(0) } }.buttonStyle(QuietButtonStyle())
                        Button("Завтра") { patch { $0.due = noon(1) } }.buttonStyle(QuietButtonStyle())
                        Button("Через неделю") { patch { $0.due = noon(7) } }.buttonStyle(QuietButtonStyle())
                    }
                }
            }
            row("Приоритет") {
                Picker("", selection: Binding(get: { t.priority }, set: { v in patch { $0.priority = v } })) {
                    Text("Без приоритета").tag("none")
                    ForEach(taskPriorities, id: \.id) { Text($0.title).tag($0.id) }
                }.labelsHidden()
            }
            row("Теги") {
                HStack(spacing: 4) {
                    ForEach(t.tags, id: \.self) { tag in
                        Button { patch { $0.tags.removeAll { $0 == tag } } } label: { Label(tag, systemImage: "xmark").font(Theme.text(11.5)) }
                            .buttonStyle(.plain).padding(.horizontal, 7).frame(height: 22).background(Capsule().fill(Theme.hover)).help("Убрать тег")
                    }
                    TextField(t.tags.isEmpty ? "Добавить тег…" : "Ещё тег…", text: $tagDraft).textFieldStyle(.plain).font(Theme.text(12.5))
                        .onSubmit { let v = tagDraft.trimmingCharacters(in: .whitespaces); if !v.isEmpty && !t.tags.contains(v) { patch { $0.tags.append(v) } }; tagDraft = "" }
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Описание")
                TextEditor(text: Binding(get: { t.notes }, set: { v in patch { $0.notes = v } }))
                    .font(Theme.text(13)).frame(height: 90).scrollContentBackground(.hidden).padding(6)
                    .background(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
            }
            if !children.isEmpty || WorkItems.tier(type) != "sub" {
                childrenPanel(t, children: children, work: work, type: type)
            }
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel(t.subtasks.isEmpty ? "Чек-лист" : "Чек-лист · \(t.subtasks.filter(\.done).count)/\(t.subtasks.count)")
                ForEach(Array(t.subtasks.enumerated()), id: \.offset) { i, sub in
                    HStack {
                        Toggle(isOn: Binding(get: { sub.done }, set: { v in patch { $0.subtasks[i].done = v } })) { Text(sub.title).strikethrough(sub.done) }
                            .toggleStyle(.checkbox)
                        Spacer()
                        Button { patch { $0.subtasks.remove(at: i) } } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20))
                    }
                }
                TextField("Добавить пункт…", text: $subDraft).textFieldStyle(.roundedBorder)
                    .onSubmit { let v = subDraft.trimmingCharacters(in: .whitespaces); if !v.isEmpty { patch { $0.subtasks.append(.init(title: v, done: false)) } }; subDraft = "" }
            }
            relationsPanel(t, siblings: siblings, work: work)
            TaskHistory(task: t, members: members, project: work)
            HStack {
                Button("Превратить в страницу") {
                    let content = t.notes.isEmpty ? "" : Blocks.json(Blocks.fromMarkdown(t.notes))
                    let id = library.createPage(space: space.id, folder: t.projectId, title: t.title, content: content)
                    library.deleteTask(t.id)
                    dismiss()
                    workspace.open(.page(id))
                }
                .buttonStyle(QuietButtonStyle())
                Spacer()
                Button("Удалить", role: .destructive) { confirmDelete = true }.buttonStyle(QuietButtonStyle())
            }
        }
        .padding(24)
        .alert("Удалить задачу?", isPresented: $confirmDelete) {
            Button("Удалить", role: .destructive) { library.deleteTask(t.id); dismiss() }
            Button("Отмена", role: .cancel) {}
        } message: { Text("«\(t.title)» попадёт в корзину проекта: вернуть её можно в течение 30 дней.") }
    }

    /// Версия, категория, шаблон и собственные поля проекта — как в вебе (WorkProps в workitems.js).
    @ViewBuilder
    private func workProps(_ t: TaskItem, work: WorkItems.Project?, type: String, members: [SpaceMember]) -> some View {
        let req = WorkItems.required(work, type: type)
        if !(work?.versions.isEmpty ?? true) || t.versionId != nil {
            row("Версия" + (req.contains("versionId") ? " *" : "")) {
                Picker("", selection: Binding(get: { t.versionId ?? "" }, set: { v in patch { $0.versionId = v.isEmpty ? nil : v } })) {
                    Text("Не указана").tag("")
                    ForEach(Array((work?.versions ?? []).enumerated()), id: \.offset) { _, v in
                        let id = v["id"] as? String ?? ""
                        // В закрытую версию новые элементы не добавляются — её видно, только если она уже выбрана.
                        if v["status"] as? String != "closed" || id == t.versionId {
                            Text((v["name"] as? String ?? "Версия") + ((v["date"] as? NSNumber).map { " · " + WorkItems.shortDate($0.doubleValue) } ?? "")
                                 + (v["status"] as? String == "locked" ? " · заблокирована" : v["status"] as? String == "closed" ? " · закрыта" : "")).tag(id)
                        }
                    }
                }
                .labelsHidden().frame(maxWidth: 320)
            }
        }
        if !(work?.categories.isEmpty ?? true) || t.categoryId != nil {
            row("Категория" + (req.contains("categoryId") ? " *" : "")) {
                Picker("", selection: Binding(get: { t.categoryId ?? "" }, set: { v in patch { $0.categoryId = v.isEmpty ? nil : v } })) {
                    Text("Нет").tag("")
                    ForEach(Array((work?.categories ?? []).enumerated()), id: \.offset) { _, c in Text(c["name"] as? String ?? "Категория").tag(c["id"] as? String ?? "") }
                }
                .labelsHidden().frame(maxWidth: 320)
            }
        }
        if let tpl = WorkItems.template(work, t.templateId) {
            row("Шаблон") { Text(tpl["name"] as? String ?? "Шаблон").font(Theme.text(13)) }
        }
        ForEach(WorkItems.fields(work, type: type, template: t.templateId)) { f in
            row(f.name + (f.required ? " *" : "")) { FieldEditor(field: f, value: t.fields[f.id], members: members) { v in patch { if let v { $0.fields[f.id] = v } else { $0.fields.removeValue(forKey: f.id) } } } }
        }
    }

    /// Можно ли взять задачу себе: этап с ролями, я в роли и ещё не исполнитель.
    private func canTake(_ t: TaskItem, stage: [[String: Any]], me: String?) -> Bool {
        !stage.isEmpty && WorkItems.inRoles(stage, me) && t.assignee != me && t.open
    }

    /// x — потомок задачи id (нельзя сделать его родителем: получится цикл).
    private func descends(_ x: TaskItem, from id: String) -> Bool {
        var cur: TaskItem? = x, n = 0
        while let c = cur, n < 20 { if c.id == id { return true }; cur = c.parentId.flatMap { library.task($0) }; n += 1 }
        return false
    }

    private func changeType(_ t: TaskItem, to id: String, children: [TaskItem], parent: TaskItem?) {
        let work = library.work(of: t)
        if let e = children.lazy.compactMap({ WorkItems.hierarchyError(parent: id, child: WorkItems.typeOf($0, work)) }).first { notice = e; return }
        if let parent, let e = WorkItems.hierarchyError(parent: WorkItems.typeOf(parent, work), child: id) { notice = e; return }
        notice = nil
        // Смена типа: статус переводится в начальный нового цикла, если его нет в новом пути.
        patch { x in
            x.type = id
            if !WorkItems.workflow(id, work).statuses.contains(x.status) { x.status = WorkItems.initial(id, work) }
        }
    }

    /// Дочерние элементы: список с переходом и создание нового элемента под этим.
    private func childrenPanel(_ t: TaskItem, children: [TaskItem], work: WorkItems.Project?, type: String) -> some View {
        let childType = WorkItems.tier(type) == "epic" ? "story" : WorkItems.tier(type) == "story" ? "task" : "subtask"
        let canAdd = WorkItems.enabledTypes(work).contains(childType) && WorkItems.hierarchyError(parent: type, child: childType) == nil
        return VStack(alignment: .leading, spacing: 6) {
            MonoLabel(children.isEmpty ? "Дочерние элементы" : "Дочерние элементы · \(children.filter(\.closed).count)/\(children.count)")
            ForEach(children) { c in
                Button { onOpen(c.id) } label: {
                    HStack(spacing: 8) {
                        TypeBadge(type: WorkItems.typeOf(c, work), project: work, size: 15)
                        Text(label(c)).font(Theme.text(12.5)).lineLimit(1).strikethrough(c.closed).foregroundStyle(c.closed ? Theme.muted : Theme.ink)
                        Spacer()
                        let s = TasksView.info(c.status, type: c.type, project: work)
                        Text(s.title).font(Theme.text(11.5)).foregroundStyle(s.color)
                    }
                    .padding(.horizontal, 10).frame(height: 30)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface))
                }
                .buttonStyle(.plain)
            }
            if canAdd {
                Button {
                    var c = TaskItem(id: UUID().uuidString, title: "")
                    c.type = childType; c.status = WorkItems.initial(childType, work)
                    c.spaceId = t.spaceId; c.projectId = t.projectId; c.parentId = t.id
                    c.title = WorkItems.typeMeta(childType, work).title
                    library.createTask(c)
                    onOpen(c.id)
                } label: { Label("Добавить: \(WorkItems.typeMeta(childType, work).title.lowercased())", systemImage: "plus") }
                .buttonStyle(QuietButtonStyle())
            }
        }
    }

    /// Связи: исходящие (хранятся в задаче) и входящие (из других задач) с обратной подписью.
    private func relationsPanel(_ t: TaskItem, siblings: [TaskItem], work: WorkItems.Project?) -> some View {
        let incoming = library.tasks.flatMap { x in x.relations.filter { $0.to == t.id }.map { (type: $0.type, from: x) } }
        let linked = Set(t.relations.map(\.to) + incoming.map(\.from.id))
        let candidates = siblings.filter { !linked.contains($0.id) }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                MonoLabel(t.relations.isEmpty && incoming.isEmpty ? "Связи" : "Связи · \(t.relations.count + incoming.count)")
                Spacer()
                if !candidates.isEmpty {
                    Menu {
                        ForEach(WorkItems.relations, id: \.id) { r in
                            Menu(r.title) {
                                ForEach(candidates) { x in Button(label(x)) { patch { $0.relations.append(.init(type: r.id, to: x.id)) } } }
                            }
                        }
                    } label: { Label("Связать", systemImage: "link") }
                    .menuStyle(.borderlessButton).fixedSize().font(Theme.text(12))
                }
            }
            ForEach(Array(t.relations.enumerated()), id: \.offset) { i, r in
                relationRow(WorkItems.relations.first { $0.id == r.type }?.title ?? "Связь", symbol: WorkItems.relations.first { $0.id == r.type }?.symbol ?? "link",
                            target: library.task(r.to), work: work) { patch { $0.relations.remove(at: i) } }
            }
            ForEach(Array(incoming.enumerated()), id: \.offset) { _, r in
                relationRow(WorkItems.relations.first { $0.id == r.type }?.back ?? "Связь", symbol: WorkItems.relations.first { $0.id == r.type }?.symbol ?? "link",
                            target: r.from, work: work, remove: nil)
            }
        }
    }

    private func relationRow(_ title: String, symbol: String, target: TaskItem?, work: WorkItems.Project?, remove: (() -> Void)?) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 11)).foregroundStyle(Theme.muted).frame(width: 16)
            Text(title).font(Theme.text(12)).foregroundStyle(Theme.muted).frame(width: 110, alignment: .leading)
            if let x = target {
                Button { onOpen(x.id) } label: {
                    HStack(spacing: 6) {
                        TypeBadge(type: WorkItems.typeOf(x, work), project: work, size: 14)
                        Text(label(x)).font(Theme.text(12.5)).lineLimit(1).strikethrough(x.closed)
                    }
                }
                .buttonStyle(.plain)
            } else {
                Text("Элемент недоступен").font(Theme.text(12.5)).foregroundStyle(Theme.faint)
            }
            Spacer()
            if let remove { Button(action: remove) { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20)).help("Убрать связь") }
        }
    }

    private func row<V: View>(_ title: String, @ViewBuilder _ content: () -> V) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(Theme.text(12.5)).foregroundStyle(Theme.muted).frame(width: 96, alignment: .leading)
            content()
            Spacer(minLength: 0)
        }
    }
}

/// Редактор значения собственного поля проекта; пустое значение — nil.
struct FieldEditor: View {
    let field: WorkItems.Field
    let value: Any?
    let members: [SpaceMember]
    let onChange: (Any?) -> Void
    @State private var draft = ""

    private var text: String { value.flatMap { $0 is NSNull ? nil : $0 }.map { "\($0)" } ?? "" }

    var body: some View {
        switch field.kind {
        case "list":
            Picker("", selection: Binding(get: { value as? String ?? "" }, set: { onChange($0.isEmpty ? nil : $0) })) {
                Text("—").tag("")
                ForEach(field.options, id: \.self) { Text($0).tag($0) }
            }
            .labelsHidden().frame(maxWidth: 320)
        case "multi":
            let list = value as? [String] ?? []
            Menu {
                ForEach(field.options, id: \.self) { o in
                    Button { onChange(list.contains(o) ? (list.count == 1 ? nil : list.filter { $0 != o }) : list + [o]) } label: {
                        if list.contains(o) { Label(o, systemImage: "checkmark") } else { Text(o) }
                    }
                }
            } label: { Text(list.isEmpty ? "—" : list.joined(separator: ", ")).lineLimit(1) }
            .menuStyle(.borderlessButton).fixedSize()
        case "user":
            Picker("", selection: Binding(get: { value as? String ?? "" }, set: { onChange($0.isEmpty ? nil : $0) })) {
                Text("—").tag("")
                ForEach(members) { Text($0.title).tag($0.id) }
            }
            .labelsHidden().frame(maxWidth: 320)
        case "date":
            HStack {
                if let ms = (value as? NSNumber)?.doubleValue {
                    DatePicker("", selection: Binding(get: { Date(timeIntervalSince1970: ms / 1000) }, set: {
                        onChange((Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: $0)!.timeIntervalSince1970 * 1000).rounded())
                    }), displayedComponents: .date).labelsHidden()
                    Button("Очистить") { onChange(nil) }.buttonStyle(QuietButtonStyle())
                } else {
                    Button("Указать дату") { onChange((Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!.timeIntervalSince1970 * 1000).rounded()) }
                        .buttonStyle(QuietButtonStyle())
                }
            }
        default:
            // Текст и число сохраняются по Enter или при уходе из поля, как в вебе.
            TextField(field.kind == "number" ? "Число" : "—", text: $draft)
                .textFieldStyle(.roundedBorder).frame(maxWidth: 320)
                .onAppear { draft = text }
                .onChange(of: text) { _, v in draft = v }
                .onSubmit(commit)
                .onDisappear(perform: commit)
        }
    }

    private func commit() {
        let raw = draft.trimmingCharacters(in: .whitespaces)
        if raw == text { return }
        if raw.isEmpty { onChange(nil); return }
        if field.kind == "number" {
            guard let n = Double(raw.replacingOccurrences(of: ",", with: ".")) else { draft = text; return }
            onChange(n)
        } else { onChange(raw) }
    }
}

/// «Подробности задачи»: путь задачи от создания — статусы, комментарии, файлы. Новые события сверху.
struct TaskHistory: View {
    let task: TaskItem
    let members: [SpaceMember]
    var project: WorkItems.Project? = nil

    private var events: [TaskItem.Event] {
        var list = task.history
        if !list.contains(where: { $0.type == "created" }) {
            list.insert(.init(id: "created", type: "created", at: task.created, by: ""), at: 0)
        }
        return list.reversed()
    }

    static func describe(_ e: TaskItem.Event, members: [SpaceMember], project: WorkItems.Project? = nil, type: String = "task") -> (title: String, symbol: String, color: Color) {
        switch e.type {
        case "created": return ("Создан элемент", "plus", Color(hex: 0x4D7CDB))
        case "status":
            let to = e.to ?? "todo", i = TasksView.info(to, type: type, project: project)
            let from = WorkItems.statusMeta(e.from ?? "", project).cat
            let title: String
            switch to {
            case "progress": title = "Взято в работу"
            case "error": title = type == "testrun" ? "Провален" : "Найдены ошибки"
            case "todo": title = from == "done" || from == "closed" ? "Задача переоткрыта" : "Возвращено в очередь"
            default: title = i.title
            }
            return (title, i.symbol, i.color)
        case "comment": return ("Добавлен комментарий", "text.bubble", Color(hex: 0x4D7CDB))
        case "file": return ("Добавлен файл", "paperclip", Color(hex: 0x1F8A8A))
        case "file.removed": return ("Удалён файл «\(e.name ?? "")»", "paperclip", Theme.faint)
        case "assignee":
            guard let id = e.to else { return ("Исполнитель снят", "person", Color(hex: 0x8F80FF)) }
            return ("Назначен исполнитель: \(members.first { $0.id == id }?.title ?? "участник")", "person", Color(hex: 0x8F80FF))
        case "project": return ("Перенесено в другой проект", "folder", Theme.muted)
        case "due": return (e.to == nil ? "Срок снят" : "Изменён срок", "calendar", Theme.muted)
        case "type": return ("Сменён тип: \(WorkItems.typeMeta(e.to ?? "task", project).title)", "square.on.square", Theme.muted)
        case "parent": return (e.to == nil ? "Убран родитель" : "Изменён родитель", "arrow.turn.up.left", Theme.muted)
        case "relation", "link": return ("Добавлена связь", "link", Theme.muted)
        case "unlink", "relation.removed": return ("Убрана связь", "link", Theme.faint)
        case "automation": return ("Сработала автоматизация", "bolt", Color(hex: 0x8F80FF))
        case "field":
            let f = WorkItems.fieldEvent(field: e.field ?? "", from: TaskItem.decode(e.rawFrom), to: TaskItem.decode(e.rawTo), project, members: members)
            let change = f.from.isEmpty && f.to.isEmpty ? "" : ": " + (f.from.isEmpty ? "—" : f.from) + " → " + (f.to.isEmpty ? "—" : f.to)
            return ("«\(f.name)»" + change, "pencil", Theme.muted)
        case "priority": return ("Изменён приоритет", "flag", Theme.muted)
        case "title": return ("Изменено название", "pencil", Theme.muted)
        default: return ("Изменение", "circle", Theme.faint)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MonoLabel("Подробности задачи").padding(.bottom, 10)
            let list = events
            ForEach(Array(list.enumerated()), id: \.element.id) { n, e in
                let d = Self.describe(e, members: members, project: project, type: task.type)
                HStack(alignment: .top, spacing: 12) {
                    VStack(spacing: 0) {
                        Image(systemName: d.symbol).font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
                            .frame(width: 22, height: 22).background(Circle().fill(d.color))
                        if n < list.count - 1 { Rectangle().fill(Theme.line).frame(width: 2).frame(maxHeight: .infinity) }
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(d.title).font(Theme.text(13))
                        HStack(spacing: 4) {
                            Text(e.at.map { $0.formatted(.relative(presentation: .named).locale(Locale(identifier: "ru"))) } ?? "Дата неизвестна")
                            if !e.by.isEmpty { Text("·"); Text(e.by).foregroundStyle(Theme.ink) }
                        }
                        .font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        if e.type == "comment", let text = e.text {
                            Text(text).font(Theme.text(12.5)).textSelection(.enabled).padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface))
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
                        }
                        if e.type == "file", let name = e.name {
                            Label(name, systemImage: "paperclip").font(Theme.text(12)).foregroundStyle(Theme.muted)
                        }
                    }
                    .padding(.bottom, 14)
                }
            }
        }
    }
}
