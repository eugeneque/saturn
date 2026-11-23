import SwiftUI

/// Черновик настроек проекта: правки копятся здесь и уходят на сервер одной записью по кнопке «Сохранить»,
/// как на странице настроек проекта в вебе (saturnweb/src/settingsdraft.js, workflows.js, workitems.js).
@MainActor
final class ProjectDraft: ObservableObject {
    static let keys = ["roles", "statuses", "workflows", "customTypes", "types", "templates", "fields", "typeConfig", "rules", "versions", "categories"]
    static let typeIcons = ["square-check", "bug", "circle-check", "flag", "star", "zap", "bookmark", "code", "cpu", "database", "shield", "puzzle", "sparkles",
                            "triangle-alert", "scroll", "package-open", "user", "timer", "layers", "palette", "list-checks", "wand-sparkles", "blocks"]
    static let colors = ["#1F8A8A", "#4D7CDB", "#8F80FF", "#FF6B5C", "#30A46C", "#D9751B", "#E0A21B", "#4DA8FF", "#D6409F", "#8E8E93"]
    static let builtinFields: [(id: String, title: String)] = [("notes", "Описание"), ("assignee", "Исполнитель"), ("due", "Срок"), ("start", "Начало"),
        ("priority", "Приоритет"), ("versionId", "Версия"), ("categoryId", "Категория"), ("parentId", "Родитель")]
    static let fieldKinds: [(id: String, title: String)] = [("text", "Текст"), ("number", "Число"), ("date", "Дата"), ("list", "Список"), ("multi", "Множественный выбор"), ("user", "Пользователь")]

    let project: Folder
    @Published var data: [String: Any]
    private let original: [String: Any]

    init(_ p: Folder) {
        let o = (try? JSONSerialization.jsonObject(with: Data(p.config.utf8))) as? [String: Any] ?? [:]
        project = p; data = o; original = o
    }

    private static func json(_ v: Any?) -> String {
        guard let v, !(v is NSNull), JSONSerialization.isValidJSONObject(["v": v]),
              let d = try? JSONSerialization.data(withJSONObject: ["v": v], options: [.sortedKeys]) else { return "null" }
        return String(decoding: d, as: UTF8.self)
    }

    /// Что изменено относительно сохранённого — уходит на сервер.
    var patch: [String: Any] {
        var out: [String: Any] = [:]
        for k in Self.keys where Self.json(data[k]) != Self.json(original[k]) { out[k] = data[k] ?? NSNull() }
        return out
    }
    var dirty: Bool { !patch.isEmpty }

    var work: WorkItems.Project {
        WorkItems.Project((try? JSONSerialization.data(withJSONObject: data)).map { String(decoding: $0, as: UTF8.self) } ?? "")
    }

    func list(_ k: String) -> [[String: Any]] { data[k] as? [[String: Any]] ?? [] }
    func item(_ k: String, _ id: String) -> [String: Any]? { list(k).first { $0["id"] as? String == id } }
    func append(_ k: String, _ v: [String: Any]) { data[k] = list(k) + [v] }
    func remove(_ k: String, _ id: String) { data[k] = list(k).filter { $0["id"] as? String != id } }
    func edit(_ k: String, _ id: String, _ f: (inout [String: Any]) -> Void) {
        var l = list(k)
        guard let i = l.firstIndex(where: { $0["id"] as? String == id }) else { return }
        f(&l[i]); data[k] = l
    }

    func uid(_ prefix: String) -> String { prefix + String((0..<8).map { _ in "abcdefghijklmnopqrstuvwxyz0123456789".randomElement()! }) }

    // Типы
    var rules: [String: Any] { data["rules"] as? [String: Any] ?? [:] }
    func rule(_ key: String) -> Bool { rules[key] as? Bool ?? false }
    func setRule(_ key: String, _ v: Bool) {
        var r: [String: Any] = ["statusOwnerOnly": false, "approveModerators": false, "editCreatorOnly": false, "restrictedTypes": [String]()]
        for (k, x) in rules { r[k] = x }
        r[key] = v; data["rules"] = r
    }
    var restrictedTypes: [String] { rules["restrictedTypes"] as? [String] ?? [] }
    func setRestricted(_ t: String, _ on: Bool) {
        var r = rules
        var l = restrictedTypes.filter { $0 != t }
        if on { l.append(t) }
        r["restrictedTypes"] = l
        for k in ["statusOwnerOnly", "approveModerators", "editCreatorOnly"] where r[k] == nil { r[k] = false }
        data["rules"] = r
    }
    var typeConfig: [String: [String: Any]] { data["typeConfig"] as? [String: [String: Any]] ?? [:] }
    func required(_ t: String) -> [String] { typeConfig[t]?["required"] as? [String] ?? [] }
    func setRequired(_ t: String, _ key: String) {
        var cfg = typeConfig
        var c = cfg[t] ?? [:]
        let cur = required(t)
        c["required"] = cur.contains(key) ? cur.filter { $0 != key } : cur + [key]
        cfg[t] = c; data["typeConfig"] = cfg
    }

    /// Новый путь на основе встроенного цикла типа.
    func workflowFrom(type: String, name: String) -> [String: Any] {
        let w = WorkItems.workflow(type, work)
        let transitions = Dictionary(uniqueKeysWithValues: w.statuses.map { s in (s, (w.transitions[s] ?? []).map(\.to)) })
        return ["id": uid("w"), "name": name, "initial": w.initial, "statuses": w.statuses, "transitions": transitions]
    }

    func workflowOf(type: String) -> String {
        if let c = item("customTypes", type) { return c["workflow"] as? String ?? "" }
        return typeConfig[type]?["workflow"] as? String ?? ""
    }
    func setWorkflow(type: String, _ wid: String) {
        if item("customTypes", type) != nil { edit("customTypes", type) { $0["workflow"] = wid }; return }
        var cfg = typeConfig
        var c: [String: Any] = ["required": required(type)]
        if !wid.isEmpty { c["workflow"] = wid }
        cfg[type] = c; data["typeConfig"] = cfg
    }

    func workflowUsers(_ wid: String) -> [String] {
        let p = work
        let built = typeConfig.filter { $0.value["workflow"] as? String == wid }.map { WorkItems.typeMeta($0.key, p).title }
        let custom = list("customTypes").filter { $0["workflow"] as? String == wid }.compactMap { $0["name"] as? String }
        return built + custom
    }

    /// Все статусы, из которых можно собирать путь: встроенные и свои.
    var allStatuses: [String] { WorkItems.status.keys.sorted() + list("statuses").compactMap { $0["id"] as? String } }
}

struct ProjectSettingsSheet: View {
    enum Tab: String, CaseIterable, Identifiable {
        case types = "Типы и правила", roles = "Роли", workflows = "Таскфлоу", templates = "Шаблоны", fields = "Поля", versions = "Версии и категории", invites = "Приглашения"
        var id: String { rawValue }
        var symbol: String {
            switch self {
            case .types: return "square.stack.3d.up"
            case .roles: return "person.2"
            case .workflows: return "point.topleft.down.to.point.bottomright.curvepath"
            case .templates: return "doc.badge.plus"
            case .fields: return "slider.horizontal.3"
            case .versions: return "bookmark"
            case .invites: return "link"
            }
        }
    }

    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var sync: SyncCenter
    @Environment(\.dismiss) private var dismiss
    let project: Folder
    @StateObject private var draft: ProjectDraft
    @State private var tab: Tab = .types
    @State private var error: String?
    @State private var saving = false
    @State private var confirmClose = false

    init(project: Folder, tab: Tab = .types) {
        self.project = project
        _draft = StateObject(wrappedValue: ProjectDraft(project))
        _tab = State(initialValue: tab)
    }

    private var me: String? { account.user?.id }
    private var can: Bool { library.isManager(space: project.spaceId, me: me) }
    private var team: Bool { library.setting("sync.shared.\(project.spaceId)") == "1" || library.setting("sync.team")?.split(separator: ",").contains(Substring(project.spaceId)) == true }
    private var tabs: [Tab] { Tab.allCases.filter { $0 != .invites || (team && canInvite) } }
    private var canInvite: Bool {
        library.setting("sync.shared.\(project.spaceId)") != "1" || library.members(of: project.spaceId).first { $0.id == me }?.role == "moderator"
    }
    private var members: [SpaceMember] { library.members(of: project.spaceId) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                ProjectTile(project: project, size: 26)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Настройки проекта").font(Theme.text(15, weight: .semibold))
                    Text(project.name).font(Theme.text(12)).foregroundStyle(Theme.muted)
                }
                Spacer()
                if !can { Text("Только просмотр: настройки меняют Архитектор и Модераторы").font(Theme.text(12)).foregroundStyle(Theme.faint) }
                if draft.dirty {
                    Button("Отменить") { draft.data = (try? JSONSerialization.jsonObject(with: Data(project.config.utf8))) as? [String: Any] ?? [:]; error = nil }
                        .buttonStyle(QuietButtonStyle())
                }
                Button { Task { await save() } } label: { Text(saving ? "Сохраняю…" : "Сохранить") }
                    .buttonStyle(PrimaryButtonStyle()).disabled(!draft.dirty || !can || saving)
                    .keyboardShortcut("s", modifiers: .command)
                Button { if draft.dirty { confirmClose = true } else { dismiss() } } label: { Image(systemName: "xmark") }
                    .buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20).padding(.vertical, 14)
            Rectangle().fill(Theme.line).frame(height: 1)
            HStack(alignment: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(tabs) { t in
                        Button { tab = t } label: {
                            HStack(spacing: 8) { Image(systemName: t.symbol).frame(width: 18); Text(t.rawValue); Spacer() }
                                .font(Theme.text(13)).padding(.horizontal, 10).frame(height: 30)
                                .background(RoundedRectangle(cornerRadius: 8).fill(tab == t ? Theme.surface : .clear))
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain).foregroundStyle(tab == t ? Theme.ink : Theme.muted)
                    }
                    Spacer()
                }
                .frame(width: 190).padding(10)
                Rectangle().fill(Theme.line).frame(width: 1)
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if let error { Text(error).font(Theme.text(12.5)).foregroundStyle(.red).textSelection(.enabled) }
                        switch tab {
                        case .types: TypesSection(d: draft, can: can)
                        case .roles: RolesSection(d: draft, can: can, members: members)
                        case .workflows: WorkflowsSection(d: draft, can: can)
                        case .templates: TemplatesSection(d: draft, can: can, members: members)
                        case .fields: FieldsSection(d: draft, can: can)
                        case .versions: VersionsSection(d: draft, can: can, project: project)
                        case .invites: InviteLinksView(spaceID: project.spaceId, projectID: project.id)
                        }
                    }
                    .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .frame(width: 900, height: 660)
        .alert("Закрыть без сохранения?", isPresented: $confirmClose) {
            Button("Закрыть", role: .destructive) { dismiss() }
            Button("Остаться", role: .cancel) {}
        } message: { Text("Несохранённые правки настроек проекта пропадут.") }
    }

    private func save() async {
        guard let token = account.syncAuth?.token else { error = "Войдите в аккаунт Artifact — настройки проекта хранятся на сервере."; return }
        saving = true; defer { saving = false }
        do {
            try await library.saveProjectConfig(project, draft.patch, token: token)
            error = nil
            sync.tick(force: true)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Общие элементы

private extension View {
    func settingsCard() -> some View {
        padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }
}

/// Поле, которое отдаёт значение по Enter или при уходе из него — чтобы каждая буква не меняла черновик.
struct CommitText: View {
    let text: String
    var placeholder = ""
    var width: CGFloat?
    var disabled = false
    let onCommit: (String) -> Void
    @State private var draft = ""
    @FocusState private var focus: Bool

    var body: some View {
        TextField(placeholder, text: $draft).textFieldStyle(.roundedBorder).focused($focus).disabled(disabled)
            .frame(width: width)
            .onAppear { draft = text }
            .onChange(of: text) { _, v in if !focus { draft = v } }
            .onChange(of: focus) { _, f in if !f { commit() } }
            .onSubmit(commit)
    }

    private func commit() {
        let v = draft.trimmingCharacters(in: .whitespaces)
        if v != text { onCommit(v) }
        if v.isEmpty { draft = text }
    }
}

private struct Swatches: View {
    let value: String
    let disabled: Bool
    let pick: (String) -> Void
    var body: some View {
        HStack(spacing: 5) {
            ForEach(ProjectDraft.colors, id: \.self) { c in
                Button { pick(c) } label: {
                    Circle().fill(WorkItems.color(c)).frame(width: 15, height: 15)
                        .overlay { if value.lowercased() == c.lowercased() { Circle().strokeBorder(Theme.ink, lineWidth: 2).padding(-3) } }
                }.buttonStyle(.plain).disabled(disabled).accessibilityLabel("Цвет \(c)")
            }
        }
    }
}

private struct SettingsHeader: View {
    let title: String
    let hint: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Theme.text(16, weight: .semibold))
            Text(hint).font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
    }
}

private func ask(_ title: String, _ message: String, ok: String = "Удалить") -> Bool {
    let a = NSAlert()
    a.messageText = title; a.informativeText = message
    a.addButton(withTitle: ok); a.addButton(withTitle: "Отмена")
    return a.runModal() == .alertFirstButtonReturn
}

private func prompt(_ title: String, placeholder: String, ok: String = "Создать") -> String? {
    let a = NSAlert()
    a.messageText = title
    a.addButton(withTitle: ok); a.addButton(withTitle: "Отмена")
    let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    f.placeholderString = placeholder
    a.accessoryView = f
    a.window.initialFirstResponder = f
    guard a.runModal() == .alertFirstButtonReturn else { return nil }
    let v = f.stringValue.trimmingCharacters(in: .whitespaces)
    return v.isEmpty ? nil : v
}


// MARK: - Типы и правила

private struct TypesSection: View {
    @EnvironmentObject var library: Library
    @ObservedObject var d: ProjectDraft
    let can: Bool

    var body: some View {
        let p = d.work
        let known = WorkItems.allTypes(p)
        let enabled = WorkItems.enabledTypes(p)
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Типы элементов и жизненный цикл",
                          hint: "Системные типы одинаковы во всех проектах, свои типы — пользовательские: им задают название, значок и цвет. Иерархия: Сборник → История → Задача/Ошибка → Подзадача. У каждого типа — свой таскфлоу: встроенный цикл или схема из блоков. Обязательные поля проверяются при создании элемента.")
            ForEach(known, id: \.self) { id in typeCard(id, p, enabled: enabled.contains(id), known: known, enabled: enabled) }
            if can { Button("Свой тип…") { addType() }.buttonStyle(QuietButtonStyle()) }
            MonoLabel("Правила проекта")
            ruleRow("Статус меняет только владелец элемента", "Исполнитель (а без него — автор), Архитектор или Модератор", "statusOwnerOnly")
            ruleRow("Подтверждают и закрывают элементы только Архитектор и Модераторы", "Не распространяется на обычные задачи", "approveModerators")
            ruleRow("Редактирует только автор элемента", "Остальные видят элемент, но не меняют; исключение — Архитектор и Модераторы", "editCreatorOnly")
        }
    }

    private func ruleRow(_ title: String, _ detail: String, _ key: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) { Text(title).font(Theme.text(13.5)); Text(detail).font(Theme.text(12)).foregroundStyle(Theme.muted) }
            Spacer()
            Toggle("", isOn: Binding(get: { d.rule(key) }, set: { d.setRule(key, $0) })).toggleStyle(.switch).labelsHidden().disabled(!can)
        }.settingsCard()
    }

    private func typeCard(_ id: String, _ p: WorkItems.Project, enabled on: Bool, known: [String], enabled: [String]) -> some View {
        let custom = d.item("customTypes", id)
        let meta = WorkItems.typeMeta(id, p)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Toggle("", isOn: Binding(get: { on }, set: { v in
                    let next = v ? enabled + [id] : enabled.filter { $0 != id }
                    if next.isEmpty { return }
                    d.data["types"] = known.filter(next.contains)
                })).toggleStyle(.checkbox).labelsHidden().disabled(!can).help("Тип включён в проекте")
                if custom != nil {
                    Menu {
                        ForEach(ProjectDraft.typeIcons, id: \.self) { icon in
                            Button { d.edit("customTypes", id) { $0["icon"] = icon } } label: { Label(icon, systemImage: WorkItems.symbol(icon)) }
                        }
                    } label: { TypeBadge(type: id, project: p, size: 22) }.menuStyle(.borderlessButton).fixedSize().disabled(!can).help("Сменить значок")
                    CommitText(text: custom?["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("customTypes", id) { $0["name"] = String(v.prefix(60)) } } }
                    Text("Пользовательский").font(Theme.text(11)).foregroundStyle(Theme.faint)
                    if can { Button { removeType(id, p) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить тип") }
                } else {
                    TypeBadge(type: id, project: p, size: 22)
                    Text(meta.title).font(Theme.text(13.5, weight: .medium))
                    Text("Системный").font(Theme.text(11)).foregroundStyle(Theme.faint)
                    Spacer()
                }
            }
            if custom != nil {
                Swatches(value: custom?["color"] as? String ?? "", disabled: !can) { c in d.edit("customTypes", id) { $0["color"] = c } }
            }
            let flow = WorkItems.workflow(id, p)
            HStack(spacing: 4) {
                ForEach(Array(flow.statuses.enumerated()), id: \.offset) { i, s in
                    if i > 0 { Text("→").foregroundStyle(Theme.faint) }
                    HStack(spacing: 4) { Circle().fill(WorkItems.statusMeta(s, p).color).frame(width: 7, height: 7); Text(WorkItems.statusTitle(s, type: id, p)) }
                        .font(Theme.text(12))
                }
            }
            HStack(spacing: 8) {
                Text("Таскфлоу:").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: Binding(get: { d.workflowOf(type: id) }, set: { d.setWorkflow(type: id, $0) })) {
                    if custom == nil { Text("Встроенный цикл").tag("") }
                    ForEach(d.list("workflows"), id: \.idKey) { w in Text(w["name"] as? String ?? "").tag(w["id"] as? String ?? "") }
                }.labelsHidden().fixedSize().disabled(!can)
                Spacer()
            }
            if on {
                let req = d.required(id)
                HStack(spacing: 8) {
                    Menu {
                        ForEach(ProjectDraft.builtinFields, id: \.id) { f in
                            Button { d.setRequired(id, f.id) } label: { if req.contains(f.id) { Label(f.title, systemImage: "checkmark") } else { Text(f.title) } }
                        }
                    } label: {
                        Text("Обязательные поля: " + (req.isEmpty ? "не заданы" : ProjectDraft.builtinFields.filter { req.contains($0.id) }.map(\.title).joined(separator: ", "))).lineLimit(1)
                    }.menuStyle(.borderlessButton).fixedSize().disabled(!can)
                    Spacer()
                    Toggle("Создают только Архитектор и Модераторы", isOn: Binding(get: { d.restrictedTypes.contains(id) }, set: { d.setRestricted(id, $0) }))
                        .toggleStyle(.checkbox).font(Theme.text(12)).disabled(!can)
                }
            }
        }.settingsCard().opacity(on ? 1 : 0.65)
    }

    private func addType() {
        guard let name = prompt("Новый тип элемента", placeholder: "Например, «Испытание» или «Заявка заказчика»") else { return }
        var wid = d.list("workflows").first?["id"] as? String
        if wid == nil {
            let w = d.workflowFrom(type: "task", name: "Таскфлоу «\(name)»")
            d.append("workflows", w); wid = w["id"] as? String
        }
        let n = d.list("customTypes").count
        let t = ProjectDraft.typeIcons
        let id = d.uid("t")
        d.append("customTypes", ["id": id, "name": String(name.prefix(60)), "icon": t[(n + 2) % t.count], "color": ProjectDraft.colors[n % ProjectDraft.colors.count], "workflow": wid ?? ""])
        if let types = d.data["types"] as? [String], !types.isEmpty { d.data["types"] = types + [id] }
    }

    private func removeType(_ id: String, _ p: WorkItems.Project) {
        let n = library.tasks.filter { $0.projectId == d.project.id && $0.type == id }.count
        if n > 0 { NSSound.beep(); return }
        guard ask("Удалить тип?", "Тип «\(d.item("customTypes", id)?["name"] as? String ?? "")» исчезнет из проекта вместе с его шаблонами.") else { return }
        d.remove("customTypes", id)
        d.data["types"] = (d.data["types"] as? [String] ?? []).filter { $0 != id }
        d.data["templates"] = d.list("templates").filter { $0["type"] as? String != id }
    }
}

extension Dictionary where Key == String, Value == Any {
    var idKey: String { self["id"] as? String ?? "" }
}

// MARK: - Роли

private struct RolesSection: View {
    @ObservedObject var d: ProjectDraft
    let can: Bool
    let members: [SpaceMember]
    private static let presets = ["Аналитики", "Разработчики", "Тестировщики", "Метрологи", "Конструкторы"]

    var body: some View {
        let roles = d.list("roles")
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Роли проекта", hint: "Роль — группа участников со своей зоной работы. В разделе «Таскфлоу» роли назначаются этапам (кто берёт задачу в работу) и переходам (кто может перевести задачу дальше). Архитектор и Модераторы не ограничены ролями.")
            if roles.isEmpty { Text("Ролей пока нет — этапы таскфлоу доступны любому участнику.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            ForEach(roles, id: \.idKey) { r in card(r) }
            if can {
                HStack(spacing: 6) {
                    Button("Новая роль…") { if let n = prompt("Новая роль", placeholder: "Например, «Тестировщики»") { add(n) } }.buttonStyle(QuietButtonStyle())
                    ForEach(Self.presets.filter { n in !roles.contains { $0["name"] as? String == n } }.prefix(4), id: \.self) { n in
                        Button("+ \(n)") { add(n) }.buttonStyle(QuietButtonStyle())
                    }
                }
            }
        }
    }

    private func add(_ name: String) {
        let n = d.list("roles").count
        d.append("roles", ["id": d.uid("r"), "name": String(name.prefix(60)), "color": ProjectDraft.colors[(n + 1) % ProjectDraft.colors.count], "members": [String]()])
    }

    private func card(_ r: [String: Any]) -> some View {
        let id = r.idKey
        let ids = r["members"] as? [String] ?? []
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "person.2").foregroundStyle(WorkItems.color(r["color"]))
                CommitText(text: r["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("roles", id) { $0["name"] = String(v.prefix(60)) } } }
                if can { Button { remove(r) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить роль") }
            }
            Swatches(value: r["color"] as? String ?? "", disabled: !can) { c in d.edit("roles", id) { $0["color"] = c } }
            MonoLabel("Участники · \(ids.count)")
            FlowLayout(spacing: 6) {
                ForEach(ids, id: \.self) { m in
                    HStack(spacing: 4) {
                        Text(members.first { $0.id == m }?.title ?? "Участник покинул пространство").font(Theme.text(12))
                        if can { Button { d.edit("roles", id) { $0["members"] = ids.filter { $0 != m } } } label: { Image(systemName: "xmark").font(.system(size: 9)) }.buttonStyle(.plain) }
                    }
                    .padding(.horizontal, 8).frame(height: 22).background(Capsule().strokeBorder(Theme.line))
                }
                if can {
                    Menu("+ Участник") {
                        let free = members.filter { !ids.contains($0.id) }
                        if free.isEmpty { Text("Все участники уже в роли") }
                        ForEach(free) { m in Button(m.title) { d.edit("roles", id) { $0["members"] = ids + [m.id] } } }
                    }.menuStyle(.borderlessButton).fixedSize()
                }
            }
            let used = usage(id)
            Text(used.isEmpty ? "Пока не включена в таскфлоу — назначьте её этапу или переходу в разделе «Таскфлоу»." : "В таскфлоу: " + used.joined(separator: "; "))
                .font(Theme.text(11.5)).foregroundStyle(Theme.muted)
        }.settingsCard()
    }

    private func usage(_ rid: String) -> [String] {
        let p = d.work
        var out: [String] = []
        for w in d.list("workflows") {
            let name = w["name"] as? String ?? "", sts = w["statuses"] as? [String] ?? []
            for (st, ids) in w["stageRoles"] as? [String: [String]] ?? [:] where ids.contains(rid) && sts.contains(st) { out.append("этап «\(WorkItems.statusMeta(st, p).title)» (\(name))") }
            for (from, m) in w["transitionRoles"] as? [String: [String: [String]]] ?? [:] {
                for (to, ids) in m where ids.contains(rid) { out.append("переход «\(WorkItems.statusMeta(from, p).title) → \(WorkItems.statusMeta(to, p).title)» (\(name))") }
            }
        }
        return out
    }

    private func remove(_ r: [String: Any]) {
        let id = r.idKey
        let used = usage(id)
        guard ask("Удалить роль?", used.isEmpty ? "Роль «\(r["name"] as? String ?? "")» будет удалена из проекта." : "Роль убирается из таскфлоу: \(used.joined(separator: "; ")). Эти этапы и переходы станут доступны всем.") else { return }
        d.remove("roles", id)
        d.data["workflows"] = d.list("workflows").map { w in
            var w = w
            w["stageRoles"] = (w["stageRoles"] as? [String: [String]] ?? [:]).mapValues { $0.filter { $0 != id } }
            w["transitionRoles"] = (w["transitionRoles"] as? [String: [String: [String]]] ?? [:]).mapValues { $0.mapValues { $0.filter { $0 != id } } }
            return w
        }
    }
}

/// Простая раскладка «в строку с переносом» для чипов.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 600
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for s in subviews {
            let z = s.sizeThatFits(.unspecified)
            if x + z.width > w, x > 0 { x = 0; y += row + spacing; row = 0 }
            x += z.width + spacing; row = max(row, z.height)
        }
        return CGSize(width: w, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let z = s.sizeThatFits(.unspecified)
            if x + z.width > bounds.maxX, x > bounds.minX { x = bounds.minX; y += row + spacing; row = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(z))
            x += z.width + spacing; row = max(row, z.height)
        }
    }
}

// MARK: - Таскфлоу и статусы

private struct WorkflowsSection: View {
    @ObservedObject var d: ProjectDraft
    let can: Bool
    @State private var open: Set<String> = []

    var body: some View {
        let p = d.work
        let flows = d.list("workflows")
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Таскфлоу", hint: "Таскфлоу — набор статусов и разрешённых переходов между ними. Один таскфлоу можно назначить нескольким типам (в разделе «Типы и правила»). Роли этапов и переходов выбираются здесь же. Условия «Если…» (автоматические правила) настраиваются в веб-версии; приложение их сохраняет.")
            if flows.isEmpty { Text("Своих таскфлоу пока нет — типы идут по встроенным циклам.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            ForEach(flows, id: \.idKey) { w in card(w, p) }
            if can {
                Menu("Новый таскфлоу") {
                    Button("Пустой…") {
                        if let n = prompt("Новый таскфлоу", placeholder: "Например, «Испытания изделия»") {
                            let id = d.uid("w")
                            d.append("workflows", ["id": id, "name": String(n.prefix(80)), "initial": "todo", "statuses": ["todo"], "transitions": [String: [String]]()]); open.insert(id)
                        }
                    }
                    Divider()
                    ForEach(WorkItems.allTypes(p), id: \.self) { t in
                        Button("Копия цикла «\(WorkItems.typeMeta(t, p).title)»") {
                            let w = d.workflowFrom(type: t, name: "Таскфлоу «\(WorkItems.typeMeta(t, p).title)»")
                            d.append("workflows", w); open.insert(w.idKey)
                        }
                    }
                }.menuStyle(.borderlessButton).fixedSize()
            }
            StatusesBlock(d: d, can: can)
        }
    }

    private func card(_ w: [String: Any], _ p: WorkItems.Project) -> some View {
        let id = w.idKey
        let sts = w["statuses"] as? [String] ?? []
        let users = d.workflowUsers(id)
        let edges = sts.reduce(0) { $0 + ((w["transitions"] as? [String: [String]] ?? [:])[$1] ?? []).filter(sts.contains).count }
        return DisclosureGroup(isExpanded: Binding(get: { open.contains(id) }, set: { if $0 { open.insert(id) } else { open.remove(id) } })) {
            editor(w, p).padding(.top, 8)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(w["name"] as? String ?? "").font(Theme.text(13.5, weight: .semibold))
                Text("\(sts.count) \(plural(sts.count, "статус", "статуса", "статусов")) · \(edges) \(plural(edges, "переход", "перехода", "переходов")) · " + (users.isEmpty ? "не назначен типам" : "используют: " + users.joined(separator: ", ")))
                    .font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            }
        }.settingsCard()
    }

    private func editor(_ w: [String: Any], _ p: WorkItems.Project) -> some View {
        let id = w.idKey
        let sts = w["statuses"] as? [String] ?? []
        let arrows = w["transitions"] as? [String: [String]] ?? [:]
        let stageRoles = w["stageRoles"] as? [String: [String]] ?? [:]
        let transitionRoles = w["transitionRoles"] as? [String: [String: [String]]] ?? [:]
        let roles = d.list("roles")
        func title(_ s: String) -> String { WorkItems.statusMeta(s, p).title }
        func roleMenu(_ current: [String], _ set: @escaping ([String]) -> Void) -> some View {
            Menu {
                if roles.isEmpty { Text("В проекте нет ролей") }
                ForEach(roles, id: \.idKey) { r in
                    let rid = r.idKey
                    Button { set(current.contains(rid) ? current.filter { $0 != rid } : current + [rid]) } label: {
                        if current.contains(rid) { Label(r["name"] as? String ?? "", systemImage: "checkmark") } else { Text(r["name"] as? String ?? "") }
                    }
                }
            } label: {
                Text(current.isEmpty ? "все" : roles.filter { current.contains($0.idKey) }.compactMap { $0["name"] as? String }.joined(separator: ", ")).lineLimit(1)
            }.menuStyle(.borderlessButton).fixedSize().disabled(!can)
        }
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                CommitText(text: w["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("workflows", id) { $0["name"] = String(v.prefix(80)) } } }
                if can {
                    Button { duplicate(w) } label: { Image(systemName: "plus.square.on.square") }.buttonStyle(IconButtonStyle()).help("Дублировать")
                    Button { remove(w) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить")
                }
            }
            HStack(spacing: 8) {
                Text("Начальный статус:").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: Binding(get: { w["initial"] as? String ?? sts.first ?? "" }, set: { v in d.edit("workflows", id) { $0["initial"] = v } })) {
                    ForEach(sts, id: \.self) { Text(title($0)).tag($0) }
                }.labelsHidden().fixedSize().disabled(!can)
                Spacer()
                if can {
                    Menu("+ Статус") {
                        let free = d.allStatuses.filter { !sts.contains($0) }
                        ForEach(free, id: \.self) { s in
                            Button(title(s)) { d.edit("workflows", id) { $0["statuses"] = sts + [s] } }
                        }
                    }.menuStyle(.borderlessButton).fixedSize()
                }
            }
            ForEach(sts, id: \.self) { s in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Circle().fill(WorkItems.statusMeta(s, p).color).frame(width: 8, height: 8)
                        Text(title(s)).font(Theme.text(13, weight: .medium))
                        if w["initial"] as? String == s { Text("начальный").font(Theme.text(10.5)).foregroundStyle(Theme.faint) }
                        Spacer()
                        Text("Роли этапа:").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        roleMenu(stageRoles[s] ?? []) { v in
                            d.edit("workflows", id) { w in var m = w["stageRoles"] as? [String: [String]] ?? [:]; if v.isEmpty { m[s] = nil } else { m[s] = v }; w["stageRoles"] = m }
                        }
                        if can && sts.count > 1 { Button { dropStatus(id, s) } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 22)).help("Убрать статус из таскфлоу") }
                    }
                    HStack(spacing: 6) {
                        Text("Можно перейти в:").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        ForEach(sts.filter { $0 != s }, id: \.self) { to in
                            let on = (arrows[s] ?? []).contains(to)
                            Button { toggleArrow(id, from: s, to: to) } label: {
                                Text(title(to)).font(Theme.text(11.5)).padding(.horizontal, 8).frame(height: 22)
                                    .background(Capsule().fill(on ? WorkItems.statusMeta(to, p).color.opacity(0.22) : .clear))
                                    .overlay(Capsule().strokeBorder(on ? WorkItems.statusMeta(to, p).color : Theme.line))
                            }.buttonStyle(.plain).disabled(!can)
                        }
                    }
                    ForEach((arrows[s] ?? []).filter(sts.contains), id: \.self) { to in
                        HStack(spacing: 6) {
                            Text("\(title(s)) → \(title(to)):").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                            Text("роли перехода").font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                            roleMenu(transitionRoles[s]?[to] ?? []) { v in
                                d.edit("workflows", id) { w in
                                    var m = w["transitionRoles"] as? [String: [String: [String]]] ?? [:]
                                    var row = m[s] ?? [:]
                                    if v.isEmpty { row[to] = nil } else { row[to] = v }
                                    m[s] = row.isEmpty ? nil : row; w["transitionRoles"] = m
                                }
                            }
                        }.padding(.leading, 14)
                    }
                }
                .padding(10).background(RoundedRectangle(cornerRadius: 10).fill(Theme.surface.opacity(0.6)))
            }
        }
    }

    private func toggleArrow(_ id: String, from: String, to: String) {
        d.edit("workflows", id) { w in
            var m = w["transitions"] as? [String: [String]] ?? [:]
            var l = m[from] ?? []
            if l.contains(to) {
                l.removeAll { $0 == to }
                var tr = w["transitionRoles"] as? [String: [String: [String]]] ?? [:]
                tr[from]?[to] = nil; if tr[from]?.isEmpty == true { tr[from] = nil }
                w["transitionRoles"] = tr
            } else { l.append(to) }
            m[from] = l.isEmpty ? nil : l
            w["transitions"] = m
        }
    }

    private func dropStatus(_ id: String, _ s: String) {
        d.edit("workflows", id) { w in
            var sts = w["statuses"] as? [String] ?? []
            sts.removeAll { $0 == s }
            w["statuses"] = sts
            if w["initial"] as? String == s { w["initial"] = sts.first ?? "todo" }
            var m = (w["transitions"] as? [String: [String]] ?? [:]).mapValues { $0.filter { $0 != s } }
            m[s] = nil; m = m.filter { !$0.value.isEmpty }
            w["transitions"] = m
            var sr = w["stageRoles"] as? [String: [String]] ?? [:]; sr[s] = nil; w["stageRoles"] = sr
            var tr = w["transitionRoles"] as? [String: [String: [String]]] ?? [:]
            tr[s] = nil
            for k in tr.keys { tr[k]?[s] = nil }
            w["transitionRoles"] = tr
            w["layout"] = nil
        }
    }

    private func duplicate(_ w: [String: Any]) {
        var c = w
        c["id"] = d.uid("w"); c["name"] = (w["name"] as? String ?? "") + " (копия)"
        d.append("workflows", c)
    }

    private func remove(_ w: [String: Any]) {
        let users = d.workflowUsers(w.idKey)
        if !users.isEmpty {
            let a = NSAlert(); a.messageText = "Таскфлоу назначен типам: \(users.joined(separator: ", "))"; a.informativeText = "Сначала выберите им другой таскфлоу."; a.runModal(); return
        }
        guard ask("Удалить таскфлоу?", "«\(w["name"] as? String ?? "")» будет удалён из проекта.") else { return }
        d.remove("workflows", w.idKey)
    }
}

/// Собственные статусы проекта: название, цвет и категория (очередь, в работе, готово, закрыто).
private struct StatusesBlock: View {
    @ObservedObject var d: ProjectDraft
    let can: Bool

    var body: some View {
        let list = d.list("statuses")
        VStack(alignment: .leading, spacing: 8) {
            MonoLabel("Собственные статусы")
            if list.isEmpty { Text("Своих статусов нет: в таскфлоу доступны только встроенные.").font(Theme.text(12)).foregroundStyle(Theme.muted) }
            ForEach(list, id: \.idKey) { s in
                let id = s.idKey
                HStack(spacing: 8) {
                    CommitText(text: s["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("statuses", id) { $0["name"] = String(v.prefix(60)) } } }
                    Picker("", selection: Binding(get: { s["cat"] as? String ?? "queue" }, set: { v in d.edit("statuses", id) { $0["cat"] = v } })) {
                        ForEach(WorkItems.categories, id: \.id) { Text($0.title).tag($0.id) }
                    }.labelsHidden().fixedSize().disabled(!can)
                    Swatches(value: s["color"] as? String ?? "", disabled: !can) { c in d.edit("statuses", id) { $0["color"] = c } }
                    if can { Button { remove(id) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()) }
                }
            }
            if can {
                Button("Новый статус…") {
                    if let n = prompt("Новый статус", placeholder: "Например, «Ревью»") {
                        d.append("statuses", ["id": d.uid("s"), "name": String(n.prefix(60)), "color": ProjectDraft.colors[d.list("statuses").count % ProjectDraft.colors.count], "cat": "active"])
                    }
                }.buttonStyle(QuietButtonStyle())
            }
        }.settingsCard()
    }

    private func remove(_ id: String) {
        let used = d.list("workflows").filter { ($0["statuses"] as? [String] ?? []).contains(id) }.compactMap { $0["name"] as? String }
        if !used.isEmpty {
            let a = NSAlert(); a.messageText = "Статус используется в таскфлоу: \(used.joined(separator: ", "))"; a.informativeText = "Сначала уберите его из таскфлоу."; a.runModal(); return
        }
        d.remove("statuses", id)
    }
}

// MARK: - Шаблоны

private struct TemplatesSection: View {
    @ObservedObject var d: ProjectDraft
    let can: Bool
    let members: [SpaceMember]
    @State private var editing: String?

    var body: some View {
        let p = d.work
        let tpls = d.list("templates")
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Шаблоны задач", hint: "Шаблон задаёт тип, текст и набор полей с готовыми значениями. Поля шаблона видны только у элементов, созданных по нему.")
            if tpls.isEmpty { Text("Шаблонов пока нет.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            ForEach(tpls, id: \.idKey) { t in
                let type = t["type"] as? String ?? "task"
                HStack(spacing: 10) {
                    TypeBadge(type: type, project: p)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t["name"] as? String ?? "").font(Theme.text(13.5, weight: .medium))
                        Text("\(WorkItems.typeMeta(type, p).title) · полей: \(WorkItems.fields(p, type: type, template: t.idKey).count)").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    if can {
                        Button("Изменить") { editing = t.idKey }.buttonStyle(QuietButtonStyle())
                        Button { duplicate(t) } label: { Image(systemName: "plus.square.on.square") }.buttonStyle(IconButtonStyle()).help("Дублировать")
                        Button { remove(t) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить")
                    }
                }.settingsCard()
            }
            if can {
                Button("Новый шаблон…") {
                    if let n = prompt("Новый шаблон задачи", placeholder: "Например, «Протокол испытаний»") {
                        let id = d.uid("tp")
                        d.append("templates", ["id": id, "name": String(n.prefix(80)), "type": WorkItems.enabledTypes(p).first ?? "task", "title": "", "notes": "", "priority": "none", "tags": [String](), "values": [String: Any]()])
                        editing = id
                    }
                }.buttonStyle(QuietButtonStyle())
            }
        }
        .sheet(item: Binding(get: { editing.map { Wrapped(id: $0) } }, set: { editing = $0?.id })) { w in TemplateSheet(d: d, id: w.id, members: members) }
    }

    private struct Wrapped: Identifiable { let id: String }

    private func duplicate(_ t: [String: Any]) {
        let id = d.uid("tp"), tid = t.idKey
        var map: [String: String] = [:]
        let copies: [[String: Any]] = d.list("fields").filter { ($0["templates"] as? [String]) == [tid] }.map { f in
            var f = f; let n = d.uid("f"); map[f.idKey] = n; f["id"] = n; f["templates"] = [id]; return f
        }
        var c = t
        c["id"] = id; c["name"] = (t["name"] as? String ?? "") + " (копия)"
        c["values"] = Dictionary(uniqueKeysWithValues: (t["values"] as? [String: Any] ?? [:]).map { (map[$0.key] ?? $0.key, $0.value) })
        d.append("templates", c)
        d.data["fields"] = d.list("fields") + copies
    }

    private func remove(_ t: [String: Any]) {
        guard ask("Удалить шаблон?", "Поля, созданные только для «\(t["name"] as? String ?? "")», тоже будут удалены.") else { return }
        let tid = t.idKey
        d.data["fields"] = d.list("fields").compactMap { f -> [String: Any]? in
            let tpls = f["templates"] as? [String] ?? []
            if !tpls.contains(tid) { return f }
            let rest = tpls.filter { $0 != tid }
            if rest.isEmpty { return nil }
            var f = f; f["templates"] = rest; return f
        }
        d.remove("templates", tid)
    }
}

private struct TemplateSheet: View {
    @ObservedObject var d: ProjectDraft
    let id: String
    let members: [SpaceMember]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let p = d.work
        let t = d.item("templates", id) ?? [:]
        let type = t["type"] as? String ?? "task"
        let fields = d.list("fields").filter { f in
            let types = f["types"] as? [String] ?? [], tpls = f["templates"] as? [String] ?? []
            return (types.isEmpty || types.contains(type)) && (tpls.isEmpty || tpls.contains(id))
        }
        let values = t["values"] as? [String: Any] ?? [:]
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Шаблон задачи").font(Theme.text(15, weight: .semibold))
                Spacer()
                Button("Готово") { dismiss() }.buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
            }.padding(18)
            Rectangle().fill(Theme.line).frame(height: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Правки шаблона применяются к настройкам проекта сразу; на сервер они уходят кнопкой «Сохранить» в окне настроек.").font(Theme.text(12)).foregroundStyle(Theme.muted)
                    labeled("Название шаблона") { CommitText(text: t["name"] as? String ?? "") { v in if !v.isEmpty { d.edit("templates", id) { $0["name"] = String(v.prefix(80)) } } } }
                    labeled("Тип элемента") {
                        Picker("", selection: Binding(get: { type }, set: { v in d.edit("templates", id) { $0["type"] = v } })) {
                            ForEach(WorkItems.enabledTypes(p), id: \.self) { Text(WorkItems.typeMeta($0, p).title).tag($0) }
                        }.labelsHidden().fixedSize()
                    }
                    labeled("Название элемента") {
                        CommitText(text: t["title"] as? String ?? "", placeholder: "Можно оставить пустым") { v in d.edit("templates", id) { $0["title"] = String(v.prefix(500)) } }
                    }
                    labeled("Описание") {
                        TextEditor(text: Binding(get: { t["notes"] as? String ?? "" }, set: { v in d.edit("templates", id) { $0["notes"] = v } }))
                            .font(Theme.text(13)).frame(height: 110).overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.line))
                    }
                    HStack(spacing: 12) {
                        labeled("Приоритет") {
                            Picker("", selection: Binding(get: { t["priority"] as? String ?? "none" }, set: { v in d.edit("templates", id) { $0["priority"] = v } })) {
                                Text("Без приоритета").tag("none"); Text("Высокий").tag("high"); Text("Средний").tag("medium"); Text("Низкий").tag("low")
                            }.labelsHidden().fixedSize()
                        }
                        labeled("Теги через запятую") {
                            CommitText(text: (t["tags"] as? [String] ?? []).joined(separator: ", ")) { v in
                                d.edit("templates", id) { $0["tags"] = Array(NSOrderedSet(array: v.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })) as? [String] ?? [] }
                            }
                        }
                    }
                    HStack {
                        MonoLabel("Поля · \(fields.count)")
                        Spacer()
                        Button("+ Поле шаблона…") {
                            if let n = prompt("Поле шаблона", placeholder: "Например, «Температура испытаний»", ok: "Добавить") {
                                d.append("fields", ["id": d.uid("f"), "name": String(n.prefix(80)), "kind": "text", "types": [String](), "templates": [id], "required": false])
                            }
                        }.buttonStyle(QuietButtonStyle())
                    }
                    if fields.isEmpty { Text("У типа нет полей. Добавьте поле шаблона — оно появится только у элементов, созданных по этому шаблону.").font(Theme.text(12)).foregroundStyle(Theme.muted) }
                    ForEach(fields, id: \.idKey) { f in
                        let own = !(f["templates"] as? [String] ?? []).isEmpty
                        let fid = f.idKey
                        let meta = WorkItems.Field(id: fid, name: f["name"] as? String ?? "", kind: f["kind"] as? String ?? "text", options: f["options"] as? [String] ?? [], required: f["required"] as? Bool ?? false)
                        VStack(alignment: .leading, spacing: 6) {
                            if own { FieldEditorRow(d: d, field: f, can: true, showTypes: false) } else {
                                Text("\(meta.name) · общее поле проекта").font(Theme.text(13, weight: .medium))
                            }
                            HStack {
                                Text("По умолчанию:").font(Theme.text(12)).foregroundStyle(Theme.muted)
                                FieldEditor(field: meta, value: values[fid], members: members) { v in
                                    d.edit("templates", id) { t in var m = t["values"] as? [String: Any] ?? [:]; m[fid] = v; if v == nil { m[fid] = nil }; t["values"] = m }
                                }
                            }
                        }.settingsCard()
                    }
                }.padding(18)
            }
        }
        .frame(width: 640, height: 640)
    }

    private func labeled<V: View>(_ title: String, @ViewBuilder _ content: () -> V) -> some View {
        VStack(alignment: .leading, spacing: 4) { Text(title).font(Theme.text(12)).foregroundStyle(Theme.muted); content() }
    }
}

// MARK: - Поля

/// Настройка одного собственного поля: название, вид, значения списка, типы, обязательность.
private struct FieldEditorRow: View {
    @ObservedObject var d: ProjectDraft
    let field: [String: Any]
    let can: Bool
    var showTypes = true

    var body: some View {
        let id = field.idKey
        let f = d.item("fields", id) ?? field
        let kind = f["kind"] as? String ?? "text"
        let types = f["types"] as? [String] ?? []
        let p = d.work
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                CommitText(text: f["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("fields", id) { $0["name"] = String(v.prefix(80)) } } }
                Picker("", selection: Binding(get: { kind }, set: { v in
                    d.edit("fields", id) { f in
                        f["kind"] = v
                        if ["list", "multi"].contains(v) { if (f["options"] as? [String] ?? []).isEmpty { f["options"] = ["Вариант 1"] } } else { f["options"] = nil }
                    }
                })) { ForEach(ProjectDraft.fieldKinds, id: \.id) { Text($0.title).tag($0.id) } }.labelsHidden().fixedSize().disabled(!can)
                if showTypes {
                    Menu {
                        Button { d.edit("fields", id) { $0["types"] = [String]() } } label: { if types.isEmpty { Label("Все типы", systemImage: "checkmark") } else { Text("Все типы") } }
                        Divider()
                        ForEach(WorkItems.allTypes(p), id: \.self) { t in
                            Button { d.edit("fields", id) { $0["types"] = types.contains(t) ? types.filter { $0 != t } : types + [t] } } label: {
                                if types.contains(t) { Label(WorkItems.typeMeta(t, p).title, systemImage: "checkmark") } else { Text(WorkItems.typeMeta(t, p).title) }
                            }
                        }
                    } label: { Text(types.isEmpty ? "Все типы" : types.map { WorkItems.typeMeta($0, p).title }.joined(separator: ", ")).lineLimit(1) }
                        .menuStyle(.borderlessButton).fixedSize().disabled(!can)
                }
                Toggle("Обязательное", isOn: Binding(get: { f["required"] as? Bool ?? false }, set: { v in d.edit("fields", id) { $0["required"] = v } }))
                    .toggleStyle(.checkbox).font(Theme.text(12)).disabled(!can)
                if can {
                    Button { remove(id, f) } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить поле")
                }
            }
            if ["list", "multi"].contains(kind) {
                CommitText(text: (f["options"] as? [String] ?? []).joined(separator: ", "), placeholder: "Значения через запятую", disabled: !can) { v in
                    let o = v.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                    if !o.isEmpty { d.edit("fields", id) { $0["options"] = o } }
                }
            }
            if let tpls = f["templates"] as? [String], !tpls.isEmpty, showTypes {
                Text("Поле шаблона: " + tpls.compactMap { d.item("templates", $0)?["name"] as? String }.joined(separator: ", ")).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            }
        }
    }

    private func remove(_ id: String, _ f: [String: Any]) {
        guard ask("Удалить поле?", "Значения поля «\(f["name"] as? String ?? "")» у элементов перестанут показываться.") else { return }
        d.remove("fields", id)
        d.data["templates"] = d.list("templates").map { t in
            var t = t; var v = t["values"] as? [String: Any] ?? [:]; v[id] = nil; t["values"] = v; return t
        }
    }
}

private struct FieldsSection: View {
    @ObservedObject var d: ProjectDraft
    let can: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Собственные поля", hint: "Текст, число, дата, список, множественный выбор или участник. Поле можно ограничить типами и сделать обязательным.")
            let list = d.list("fields")
            if list.isEmpty { Text("Полей пока нет.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            ForEach(list, id: \.idKey) { f in FieldEditorRow(d: d, field: f, can: can).settingsCard() }
            if can {
                Button("Добавить поле…") {
                    if let n = prompt("Новое поле", placeholder: "Например, «Внешний идентификатор»", ok: "Добавить") {
                        d.append("fields", ["id": d.uid("f"), "name": String(n.prefix(80)), "kind": "text", "types": [String](), "required": false])
                    }
                }.buttonStyle(QuietButtonStyle())
            }
        }
    }
}

// MARK: - Версии и категории

private struct VersionsSection: View {
    @EnvironmentObject var library: Library
    @ObservedObject var d: ProjectDraft
    let can: Bool
    let project: Folder

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SettingsHeader(title: "Версии и вехи", hint: "Требования и дефекты привязываются к версии ПО. Дата версии — веха на диаграмме Ганта. В закрытую версию новые элементы не добавляются.")
            let versions = d.list("versions")
            if versions.isEmpty { Text("Версий пока нет.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            ForEach(versions, id: \.idKey) { v in row(v) }
            if can {
                Button("Добавить версию…") {
                    if let n = prompt("Новая версия", placeholder: "Например, «ПО 2.1» или «Испытания»", ok: "Добавить") {
                        d.append("versions", ["id": d.uid("v"), "name": String(n.prefix(120)), "status": "open"])
                    }
                }.buttonStyle(QuietButtonStyle())
            }
            Rectangle().fill(Theme.line).frame(height: 1)
            SettingsHeader(title: "Категории", hint: "Группировка элементов по функциональным областям.")
            ForEach(d.list("categories"), id: \.idKey) { c in
                HStack {
                    CommitText(text: c["name"] as? String ?? "", disabled: !can) { v in if !v.isEmpty { d.edit("categories", c.idKey) { $0["name"] = String(v.prefix(120)) } } }
                    if can {
                        Button { if ask("Удалить категорию?", "У элементов категории «\(c["name"] as? String ?? "")» она будет снята.") { d.remove("categories", c.idKey) } } label: { Image(systemName: "trash") }
                            .buttonStyle(IconButtonStyle())
                    }
                }
            }
            if d.list("categories").isEmpty { Text("Категорий нет.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
            if can {
                Button("Добавить категорию…") {
                    if let n = prompt("Новая категория", placeholder: "Функциональная область, например «Метрология»", ok: "Добавить") { d.append("categories", ["id": d.uid("c"), "name": String(n.prefix(120))]) }
                }.buttonStyle(QuietButtonStyle())
            }
        }
    }

    private func row(_ v: [String: Any]) -> some View {
        let id = v.idKey
        let ms = (v["date"] as? NSNumber)?.doubleValue
        let used = library.tasks.filter { $0.projectId == project.id && $0.versionId == id }.count
        return HStack(spacing: 8) {
            CommitText(text: v["name"] as? String ?? "", disabled: !can) { x in if !x.isEmpty { d.edit("versions", id) { $0["name"] = String(x.prefix(120)) } } }
            if let ms {
                DatePicker("", selection: Binding(get: { Date(timeIntervalSince1970: ms / 1000) }, set: { x in
                    d.edit("versions", id) { $0["date"] = (Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: x)!.timeIntervalSince1970 * 1000).rounded() }
                }), displayedComponents: .date).labelsHidden().disabled(!can)
                if can { Button { d.edit("versions", id) { $0["date"] = nil } } label: { Image(systemName: "xmark.circle") }.buttonStyle(.plain).help("Убрать дату") }
            } else if can {
                Button("Указать дату") { d.edit("versions", id) { $0["date"] = (Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!.timeIntervalSince1970 * 1000).rounded() } }
                    .buttonStyle(QuietButtonStyle())
            }
            Picker("", selection: Binding(get: { v["status"] as? String ?? "open" }, set: { x in d.edit("versions", id) { $0["status"] = x } })) {
                Text("Открыта").tag("open"); Text("Заблокирована").tag("locked"); Text("Закрыта").tag("closed")
            }.labelsHidden().fixedSize().disabled(!can)
            Text("\(used) эл.").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            if can {
                Button {
                    if used > 0 { let a = NSAlert(); a.messageText = "Версия используется"; a.informativeText = "Сначала перенесите элементы или закройте версию."; a.runModal() } else { d.remove("versions", id) }
                } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle())
            }
        }.settingsCard()
    }
}
