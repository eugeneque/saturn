import SwiftUI

/// Раздел «Задачи» — как в вебе (saturnweb/src/tasks.js): канбан пространства «К выполнению / В работе / Готово»,
/// фильтр по проекту, ключи задач (SYNT-12, номер выдаёт сервер), перетаскивание между колонками и карточка деталей.
struct TasksView: View {
    static let projectKey = "saturn.tasks.project"
    /// Задача, которую открыть (из упоминания на странице).
    static var pendingOpen: String?

    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    @AppStorage(Sidebar.activeSpaceKey, store: AppPaths.defaults) private var activeSpaceID = ""
    @AppStorage(projectKey, store: AppPaths.defaults) private var chosen = ""
    @State private var draft = ""
    @State private var openID: String?
    @State private var over: String?
    @State private var newProject = false

    static let columns: [(id: String, title: String, color: Color)] = [
        ("todo", "К выполнению", Theme.muted), ("progress", "В работе", Color(hex: 0xE0A21B)), ("done", "Готово", Color(hex: 0x30D158)),
    ]

    private var space: Space? {
        library.spaces.first { $0.id == activeSpaceID && $0.type != "meetings" } ?? library.spaces.first { $0.type != "meetings" }
    }
    private func limited(_ s: Space) -> Bool { library.setting("sync.limited.\(s.id)") == "1" }
    private var owner: Bool { space.map { library.setting("sync.shared.\($0.id)") != "1" } ?? false }

    /// Выбранный проект, «все» или (участнику с доступом к части проектов) — первый доступный.
    private var filter: String? {
        guard let s = space else { return nil }
        let projects = library.projects(in: s.id)
        if projects.contains(where: { $0.id == chosen }) { return chosen }
        return limited(s) ? projects.first?.id : nil
    }

    var body: some View {
        if let s = space { board(s) } else { Text("Нет пространства").foregroundStyle(Theme.muted) }
    }

    private func board(_ s: Space) -> some View {
        let projects = library.projects(in: s.id)
        let tasks = library.tasks.filter { $0.spaceId == s.id && (filter == nil || $0.projectId == filter) }
        let me = account.user?.id
        return ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    MonoLabel(filter.flatMap { library.folder($0) }.map { "Проект · \($0.code)" } ?? "Задачи пространства")
                    SerifTitle("Задачи", italic: filter.flatMap { library.folder($0)?.name } ?? s.name, size: 34)
                    Text("Перетаскивайте карточки между колонками, назначайте исполнителей и сроки. Ключ задачи можно упомянуть на странице: «/» → «Упомянуть задачу».")
                        .font(Theme.text(13)).foregroundStyle(Theme.muted)
                    if let me, tasks.contains(where: { !$0.done && $0.assignee == me }) {
                        Text("На мне: \(tasks.filter { !$0.done && $0.assignee == me }.count)").font(Theme.text(12, weight: .medium))
                            .padding(.horizontal, 8).frame(height: 22).background(Capsule().fill(Theme.hover))
                    }
                }
                HStack(spacing: 6) {
                    if !limited(s) { chip("Все", on: filter == nil) { chosen = "all" } }
                    ForEach(projects) { p in chip(p.code.isEmpty ? p.name : "\(p.code) · \(p.name)", on: filter == p.id) { chosen = p.id } }
                    if owner { chip("+ Проект", on: false) { newProject = true } }
                }
                composer(s)
                HStack(alignment: .top, spacing: 14) {
                    ForEach(Self.columns, id: \.id) { c in column(c, tasks: tasks.filter { $0.status == c.id }.sorted(by: byDue), space: s) }
                }
            }
            .padding(32)
            .frame(maxWidth: 1100, alignment: .leading)
        }
        .sheet(item: Binding(get: { openID.flatMap { library.task($0) } }, set: { openID = $0?.id })) { t in
            TaskDetail(taskID: t.id, space: s)
        }
        .sheet(isPresented: $newProject) { NewProjectSheet(space: s.id) { chosen = $0 } }
        .onAppear { if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil } }
        .onReceive(NotificationCenter.default.publisher(for: .saturnOpenTask)) { _ in
            if let id = Self.pendingOpen { openID = id; Self.pendingOpen = nil }
        }
    }

    private func byDue(_ a: TaskItem, _ b: TaskItem) -> Bool {
        (a.due ?? .distantFuture, a.created) < (b.due ?? .distantFuture, b.created)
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

    private func composer(_ s: Space) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "plus.circle").foregroundStyle(Theme.faint)
            TextField("Новая задача…", text: $draft).textFieldStyle(.plain).font(Theme.text(14)).onSubmit { add(s, status: "todo") }
            Button("Добавить") { add(s, status: "todo") }.buttonStyle(PrimaryButtonStyle()).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding(.horizontal, 14).frame(height: 46)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
    }

    private func add(_ s: Space, status: String) {
        let title = draft.trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return }
        var t = TaskItem(id: UUID().uuidString, title: title)
        t.status = status; t.spaceId = s.id; t.projectId = filter
        library.createTask(t)
        draft = ""
    }

    private func column(_ c: (id: String, title: String, color: Color), tasks: [TaskItem], space: Space) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Circle().fill(c.color).frame(width: 7, height: 7)
                Text(c.title).font(Theme.text(13, weight: .semibold))
                Text("\(tasks.count)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                Spacer()
            }
            .padding(.horizontal, 4)
            ForEach(tasks) { t in
                TaskCard(task: t, key: library.key(of: t), assignee: library.members(of: space.id).first { $0.id == t.assignee }, mine: t.assignee == account.user?.id)
                    .onTapGesture { openID = t.id }
                    .draggable("task:" + t.id)
            }
            if tasks.isEmpty {
                Text(c.id == "done" ? "Готовых пока нет" : "Перетащите задачу сюда").font(Theme.text(12)).foregroundStyle(Theme.faint)
                    .frame(maxWidth: .infinity).frame(height: 60)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .top)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.ink.opacity(over == c.id ? 0.07 : 0.035)))
        .dropDestination(for: String.self) { items, _ in
            for i in items where i.hasPrefix("task:") {
                if var t = library.task(String(i.dropFirst(5))) { t.status = c.id; library.saveTask(t) }
            }
            return true
        } isTargeted: { over = $0 ? c.id : (over == c.id ? nil : over) }
    }
}

extension Notification.Name {
    static let saturnOpenTask = Notification.Name("saturn.openTask")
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

private struct TaskCard: View {
    let task: TaskItem
    let key: String
    let assignee: SpaceMember?
    let mine: Bool
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !task.tags.isEmpty {
                HStack(spacing: 4) { ForEach(task.tags, id: \.self) { Text($0).font(Theme.text(10.5, weight: .medium)).padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.hover)) } }
            }
            if !key.isEmpty { Text(key).font(Theme.mono(10)).foregroundStyle(Theme.muted) }
            Text(task.title).font(Theme.text(13.5, weight: .medium)).strikethrough(task.done).foregroundStyle(task.done ? Theme.muted : Theme.ink)
            if !task.notes.isEmpty { Text(task.notes).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(2) }
            HStack(spacing: 6) {
                MemberAvatar(member: assignee, size: 20)
                if let due = task.due { let (t, c) = dueLabel(due); TaskChip(symbol: "calendar", text: t, color: c) }
                if let p = taskPriorities.first(where: { $0.id == task.priority }) { TaskChip(symbol: "flag", text: p.title, color: p.color) }
                if !task.subtasks.isEmpty { TaskChip(symbol: "checklist", text: "\(task.subtasks.filter(\.done).count)/\(task.subtasks.count)", color: Theme.muted) }
                Spacer()
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(mine ? Theme.muted.opacity(0.5) : Theme.line))
        .shadow(color: .black.opacity(hovering ? 0.08 : 0.03), radius: hovering ? 6 : 2, y: 1)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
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
        if let t = library.task(taskID) { content(t) } else { Text("Задача удалена").padding(40) }
    }

    private func patch(_ change: (inout TaskItem) -> Void) {
        guard var t = library.task(taskID) else { return }
        change(&t)
        library.saveTask(t)
    }

    private func content(_ t: TaskItem) -> some View {
        let members = library.members(of: space.id)
        let limited = library.setting("sync.limited.\(space.id)") == "1"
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
                Picker("", selection: Binding(get: { t.status }, set: { v in patch { $0.status = v } })) {
                    ForEach(TasksView.columns, id: \.id) { Text($0.title).tag($0.id) }
                }.pickerStyle(.segmented).labelsHidden()
            }
            row("Проект") {
                Picker("", selection: Binding(get: { t.projectId ?? "" }, set: { v in patch { $0.projectId = v.isEmpty ? nil : v; $0.number = nil } })) {
                    if !limited { Text("Без проекта").tag("") }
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
        .frame(width: 520)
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
