import SwiftUI

/// Раздел «Задачи» проекта (как в вебе, saturnweb/src/tasks.js): канбан «К выполнению / В работе / Готово»,
/// ключи задач (SYNT-12, номер выдаёт сервер), перетаскивание между колонками и карточка деталей.
/// Задачи живут в проектах: доска всегда показывает один проект, участник может оставить только свои задачи.
/// Над доской нет вкладок открытых страниц; в шапке — кто из команды онлайн.
struct TasksView: View {
    static let projectKey = "saturn.tasks.project"
    /// «all» — все задачи проекта, «mine» — только назначенные мне, пусто — по умолчанию (владельцу все, участнику свои).
    static let scopeKey = "saturn.tasks.scope"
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
    @State private var draft = ""
    @State private var openID: String?
    @State private var over: String?
    @State private var newProject = false

    /// Название, цвет и символ статуса — как в вебе.
    static let statusInfo: [String: (title: String, color: Color, symbol: String)] = [
        "todo": ("К выполнению", Theme.muted, "circle.dashed"),
        "progress": ("В работе", Color(hex: 0xE0A21B), "circle.dotted.circle"),
        "done": ("Выполнено", Color(hex: 0x30D158), "checkmark.circle"),
        "error": ("Ошибки", Color(hex: 0xFF6B5C), "exclamationmark.triangle"),
        "failed": ("Не выполнено", Color(hex: 0x8E8E93), "xmark.circle"),
        "rejected": ("Отклонено", Color(hex: 0x8E8E93), "hand.raised"),
    ]
    static func info(_ status: String) -> (title: String, color: Color, symbol: String) { statusInfo[status] ?? statusInfo["todo"]! }

    /// Колонки доски; «Закрыты» собирает невыполненные и отклонённые.
    static let columns: [(id: String, title: String, color: Color, statuses: [String])] = [
        ("todo", "К выполнению", Theme.muted, ["todo"]), ("progress", "В работе", Color(hex: 0xE0A21B), ["progress"]),
        ("error", "Ошибки", Color(hex: 0xFF6B5C), ["error"]), ("done", "Выполнено", Color(hex: 0x30D158), ["done"]),
        ("closed", "Закрыты", Color(hex: 0x8E8E93), ["failed", "rejected"]),
    ]

    /// Что видно на доске — общая логика для доски и счётчиков над ней.
    struct Board {
        let space: Space
        let project: Folder?
        let projects: [Folder]
        let team: Bool
        let owner: Bool
        let mine: Bool
        /// Задачи проекта с учётом «только мои», без фильтра счётчиков.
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
        let visible = b.tasks
        let members = library.members(of: s.id)
        let online = presence.online[s.id] ?? []
        return Scrolling {
            VStack(alignment: .leading, spacing: 18) {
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
                        .pickerStyle(.segmented).labelsHidden().frame(width: 220)
                        .help("«Только мои» — задачи, где исполнитель вы; счётчики сверху считают так же")
                    }
                }
                if b.projects.count > 1 || b.owner {
                    HStack(spacing: 6) {
                        ForEach(b.projects) { q in chip(q.code.isEmpty ? q.name : "\(q.code) · \(q.name)", on: q.id == p.id) { chosen = q.id } }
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
                composer(s, project: p)
                HStack(alignment: .top, spacing: 14) {
                    ForEach(Self.columns, id: \.id) { c in
                        column(c, tasks: visible.filter { c.statuses.contains($0.status) }.sorted(by: c.id == "done" || c.id == "closed" ? byClosed : byDue), space: s, members: members, online: online)
                    }
                }
            }
            .padding(32)
            .padding(.top, 12)
            .frame(maxWidth: 1480, alignment: .leading)
        }
        .sheet(item: Binding(get: { openID.flatMap { library.task($0) } }, set: { openID = $0?.id })) { t in
            TaskDetail(taskID: t.id, space: s)
        }
        .sheet(isPresented: $newProject) { NewProjectSheet(space: s.id) { chosen = $0 } }
        .onAppear { if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil } }
        .onChange(of: openID) { _, id in presence.focus = id ?? "" }
        .onDisappear { presence.focus = "" }
        .onReceive(NotificationCenter.default.publisher(for: .saturnOpenTask)) { _ in
            if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil }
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

    private func composer(_ s: Space, project: Folder) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "plus.circle").foregroundStyle(Theme.faint)
            TextField("Новая задача в «\(project.name)»…", text: $draft).textFieldStyle(.plain).font(Theme.text(14)).onSubmit { add(s, project: project) }
            Button("Добавить") { add(s, project: project) }.buttonStyle(PrimaryButtonStyle()).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding(.horizontal, 14).frame(height: 46)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
    }

    private func add(_ s: Space, project: Folder) {
        let title = draft.trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return }
        var t = TaskItem(id: UUID().uuidString, title: title)
        t.status = "todo"; t.spaceId = s.id; t.projectId = project.id
        // В режиме «только мои» новая задача сразу на мне — иначе она исчезла бы с доски.
        if board?.mine == true { t.assignee = account.user?.id }
        library.createTask(t)
        draft = ""
    }

    private func column(_ c: (id: String, title: String, color: Color, statuses: [String]), tasks: [TaskItem], space: Space, members: [SpaceMember], online: [SpacePresence.Online]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: Self.info(c.statuses[0]).symbol)
                    .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(c.color)
                Text(c.title).font(Theme.text(12.5, weight: .semibold))
                Text("\(tasks.count)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.surface))
            }
            .padding(.leading, 8).padding(.trailing, 4).frame(height: 28)
            .background(Capsule().fill(c.color.opacity(0.13)))
            ForEach(tasks) { t in
                TaskCard(task: t, key: library.key(of: t), assignee: members.first { $0.id == t.assignee },
                         assigneeOnline: online.contains { $0.userId == t.assignee },
                         viewers: online.filter { $0.task == t.id && $0.userId != t.assignee },
                         mine: t.assignee != nil && t.assignee == account.user?.id)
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
                // Перенос — только по пути задачи: из очереди сначала «Взять в работу».
                guard var t = library.task(String(i.dropFirst(5))), !c.statuses.contains(t.status),
                      let to = c.statuses.first(where: { TaskItem.canMove(t.status, to: $0) }) else { continue }
                t.status = to; library.saveTask(t)
            }
            return true
        } isTargeted: { over = $0 ? c.id : (over == c.id ? nil : over) }
    }
}

extension Notification.Name {
    static let saturnOpenTask = Notification.Name("saturn.openTask")
}

// MARK: - Кто онлайн

/// Кто из участников пространства сейчас в Saturn. Приложение отмечается на сервере раз в 20 с, пока открыто,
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

let taskPriorities: [(id: String, title: String, color: Color)] = [
    ("high", "Высокий", Color(hex: 0xFF6B5C)), ("medium", "Средний", Color(hex: 0xE0A21B)), ("low", "Низкий", Color(hex: 0x4DA8FF)),
]

private struct DashedLine: Shape {
    func path(in r: CGRect) -> Path { Path { $0.move(to: CGPoint(x: 0, y: r.midY)); $0.addLine(to: CGPoint(x: r.maxX, y: r.midY)) } }
}

/// Карточка на доске: ключ и приоритет, название, описание, срок и теги; внизу — подзадачи и кто занимается задачей
/// (исполнитель с отметкой «онлайн» и коллеги, у которых она сейчас открыта).
private struct TaskCard: View {
    let task: TaskItem
    let key: String
    let assignee: SpaceMember?
    let assigneeOnline: Bool
    let viewers: [SpacePresence.Online]
    let mine: Bool
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 6) {
                if !key.isEmpty {
                    Text(key).font(Theme.mono(10)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 6).frame(height: 20)
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Theme.line))
                }
                if let p = taskPriorities.first(where: { $0.id == task.priority }) { TaskChip(symbol: "flag", text: p.title, color: p.color) }
                Spacer(minLength: 0)
                if task.done {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color(hex: 0x30D158))
                } else if ["error", "failed", "rejected"].contains(task.status) {
                    let i = TasksView.info(task.status)
                    TaskChip(symbol: i.symbol, text: i.title, color: i.color)
                } else if mine {
                    Text("Моя").font(Theme.text(10.5, weight: .medium)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.hover))
                }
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
                Text(task.status == "progress" ? "\(a.title.split(separator: " ").first.map(String.init) ?? a.title) · в работе" : a.title.split(separator: " ").first.map(String.init) ?? a.title)
                    .font(Theme.text(11, weight: .medium)).foregroundStyle(task.status == "progress" ? Color(hex: 0xE0A21B) : Theme.muted).lineLimit(1)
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

/// Карточка задачи: статус, проект, исполнитель, срок, приоритет, теги, описание, подзадачи; превратить в страницу, удалить.
struct TaskDetail: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    let taskID: String
    let space: Space
    @State private var tagDraft = ""
    @State private var subDraft = ""
    @State private var confirmDelete = false

    var body: some View {
        if let t = library.task(taskID) {
            ScrollView { content(t) }.frame(width: 600).frame(minHeight: 420, idealHeight: 760, maxHeight: 900)
        } else { Text("Задача удалена").padding(40) }
    }

    private func patch(_ change: (inout TaskItem) -> Void) {
        guard var t = library.task(taskID) else { return }
        change(&t)
        library.saveTask(t)
    }

    private func content(_ t: TaskItem) -> some View {
        let members = library.members(of: space.id)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    let key = library.key(of: t)
                    if !key.isEmpty {
                        Button { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(key, forType: .string) } label: {
                            Label(key, systemImage: "doc.on.doc").font(Theme.mono(11))
                        }
                        .buttonStyle(.plain).foregroundStyle(Theme.muted).help("Скопировать ключ — вставьте его на страницу")
                    }
                    TextField("Название", text: Binding(get: { t.title }, set: { v in patch { $0.title = v } }), axis: .vertical)
                        .textFieldStyle(.plain).font(Theme.text(19, weight: .semibold))
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }
            row("Статус") {
                let i = TasksView.info(t.status)
                Label(i.title, systemImage: i.symbol).font(Theme.text(12, weight: .semibold)).foregroundStyle(i.color)
                    .padding(.horizontal, 9).frame(height: 24).background(Capsule().fill(i.color.opacity(0.14)))
            }
            HStack(spacing: 6) {
                    ForEach(Array((TaskItem.transitions[t.status] ?? []).enumerated()), id: \.offset) { n, m in
                        if n == 0 {
                            Button(m.label) { patch { $0.status = m.to } }.buttonStyle(PrimaryButtonStyle())
                        } else {
                            Button(m.label) { patch { $0.status = m.to } }.buttonStyle(QuietButtonStyle())
                        }
                    }
            }
            .padding(.leading, 96)
            row("Проект") {
                Picker("", selection: Binding(get: { t.projectId ?? "" }, set: { v in patch { $0.projectId = v.isEmpty ? nil : v; $0.number = nil } })) {
                    ForEach(library.projects(in: space.id)) { p in Text(p.code.isEmpty ? p.name : "\(p.name) · \(p.code)").tag(p.id) }
                }.labelsHidden()
            }
            row("Исполнитель") {
                Picker("", selection: Binding(get: { t.assignee ?? "" }, set: { v in patch { $0.assignee = v.isEmpty ? nil : v } })) {
                    Text("Никто").tag("")
                    ForEach(members) { Text($0.title).tag($0.id) }
                }.labelsHidden()
            }
            row("Срок") {
                HStack {
                    if let due = t.due {
                        DatePicker("", selection: Binding(get: { due }, set: { v in patch { $0.due = v } }), displayedComponents: .date).labelsHidden()
                        Button("Без срока") { patch { $0.due = nil } }.buttonStyle(QuietButtonStyle())
                    } else {
                        Button("Сегодня") { patch { $0.due = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date()) } }.buttonStyle(QuietButtonStyle())
                        Button("Завтра") { patch { $0.due = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!) } }.buttonStyle(QuietButtonStyle())
                        Button("Через неделю") { patch { $0.due = Calendar.current.date(byAdding: .day, value: 7, to: Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!) } }.buttonStyle(QuietButtonStyle())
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
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel(t.subtasks.isEmpty ? "Подзадачи" : "Подзадачи · \(t.subtasks.filter(\.done).count)/\(t.subtasks.count)")
                ForEach(Array(t.subtasks.enumerated()), id: \.offset) { i, sub in
                    HStack {
                        Toggle(isOn: Binding(get: { sub.done }, set: { v in patch { $0.subtasks[i].done = v } })) { Text(sub.title).strikethrough(sub.done) }
                            .toggleStyle(.checkbox)
                        Spacer()
                        Button { patch { $0.subtasks.remove(at: i) } } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20))
                    }
                }
                TextField("Добавить подзадачу…", text: $subDraft).textFieldStyle(.roundedBorder)
                    .onSubmit { let v = subDraft.trimmingCharacters(in: .whitespaces); if !v.isEmpty { patch { $0.subtasks.append(.init(title: v, done: false)) } }; subDraft = "" }
            }
            TaskHistory(task: t, members: members)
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
        } message: { Text("«\(t.title)» будет удалена без возможности восстановления.") }
    }

    private func row<V: View>(_ title: String, @ViewBuilder _ content: () -> V) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(Theme.text(12.5)).foregroundStyle(Theme.muted).frame(width: 96, alignment: .leading)
            content()
            Spacer(minLength: 0)
        }
    }
}

/// «Подробности задачи»: путь задачи от создания — статусы, комментарии, файлы. Новые события сверху.
struct TaskHistory: View {
    let task: TaskItem
    let members: [SpaceMember]

    private var events: [TaskItem.Event] {
        var list = task.history
        if !list.contains(where: { $0.type == "created" }) {
            list.insert(.init(id: "created", type: "created", at: task.created, by: ""), at: 0)
        }
        return list.reversed()
    }

    static func describe(_ e: TaskItem.Event, members: [SpaceMember]) -> (title: String, symbol: String, color: Color) {
        switch e.type {
        case "created": return ("Создана задача", "plus", Color(hex: 0x4D7CDB))
        case "status":
            let to = e.to ?? "todo", i = TasksView.info(to)
            let title: String
            switch to {
            case "progress": title = "Взято в работу"
            case "error": title = "Найдены ошибки"
            case "todo": title = TaskItem.closedStatuses.contains(e.from ?? "") ? "Задача переоткрыта" : "Возвращено в очередь"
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
        default: return (e.type, "circle", Theme.faint)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MonoLabel("Подробности задачи").padding(.bottom, 10)
            let list = events
            ForEach(Array(list.enumerated()), id: \.element.id) { n, e in
                let d = Self.describe(e, members: members)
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
