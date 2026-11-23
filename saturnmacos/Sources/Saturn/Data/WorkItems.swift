import SwiftUI

/// Рабочие элементы проекта — как в вебе (saturnweb/src/workitems.js) и на сервере (saturnadmin/src/workitems.ts):
/// типы (сборник, история, задача, ошибка…), статусы с категориями, жизненный цикл каждого типа, собственные типы,
/// статусы и пути статусов проекта, роли этапов и переходов, связи между элементами, правило вложенности.
/// Настройки проекта приходят с сервера в записи папки-проекта (`Folder.config`); приложение их только читает.
enum WorkItems {
    struct TypeMeta { let title: String; let plural: String; let icon: String; let color: Color }
    struct StatusMeta { let title: String; let color: Color; let cat: String }
    struct Move: Hashable { let to: String; let label: String; let primary: Bool }

    static let types: [(id: String, meta: TypeMeta)] = [
        ("epic", .init(title: "Сборник", plural: "Сборники", icon: "zap", color: Color(hex: 0x8F80FF))),
        ("story", .init(title: "История", plural: "Истории", icon: "bookmark", color: Color(hex: 0x30A46C))),
        ("task", .init(title: "Задача", plural: "Задачи", icon: "square-check", color: Color(hex: 0x1F8A8A))),
        ("defect", .init(title: "Ошибка", plural: "Ошибки", icon: "bug", color: Color(hex: 0xFF6B5C))),
        ("subtask", .init(title: "Подзадача", plural: "Подзадачи", icon: "blocks", color: Color(hex: 0x4DA8FF))),
        ("requirement", .init(title: "Требование", plural: "Требования", icon: "scroll", color: Color(hex: 0x4D7CDB))),
        ("clarification", .init(title: "Запрос уточнения", plural: "Запросы уточнения", icon: "message-circle-question", color: Color(hex: 0x8F80FF))),
        ("testrun", .init(title: "Тест-прогон", plural: "Тест-прогоны", icon: "badge-check", color: Color(hex: 0x30A46C))),
        ("release", .init(title: "Релиз", plural: "Релизы", icon: "package-open", color: Color(hex: 0xD9751B))),
    ]
    static let typeIDs = types.map(\.id)
    static let builtinType = Dictionary(uniqueKeysWithValues: types.map { ($0.id, $0.meta) })

    static let status: [String: StatusMeta] = [
        "todo": .init(title: "К выполнению", color: Theme.muted, cat: "queue"),
        "progress": .init(title: "В работе", color: Color(hex: 0xE0A21B), cat: "active"),
        "done": .init(title: "Выполнено", color: Color(hex: 0x30D158), cat: "done"),
        "error": .init(title: "Ошибки", color: Color(hex: 0xFF6B5C), cat: "active"),
        "failed": .init(title: "Не выполнено", color: Color(hex: 0x8E8E93), cat: "closed"),
        "rejected": .init(title: "Отклонено", color: Color(hex: 0x8E8E93), cat: "closed"),
        "draft": .init(title: "Черновик", color: Theme.muted, cat: "queue"),
        "review": .init(title: "На согласовании", color: Color(hex: 0x8F80FF), cat: "active"),
        "approved": .init(title: "Утверждено", color: Color(hex: 0x4DA8FF), cat: "active"),
        "implemented": .init(title: "Реализовано", color: Color(hex: 0xE0A21B), cat: "active"),
        "verified": .init(title: "Проверено", color: Color(hex: 0x30D158), cat: "done"),
        "open": .init(title: "Открыт", color: Theme.muted, cat: "queue"),
        "answered": .init(title: "Ответ дан", color: Color(hex: 0x4DA8FF), cat: "active"),
        "closed": .init(title: "Закрыт", color: Color(hex: 0x30D158), cat: "done"),
        "new": .init(title: "Новый", color: Theme.muted, cat: "queue"),
        "fixed": .init(title: "Исправлен", color: Color(hex: 0x4DA8FF), cat: "active"),
        "planned": .init(title: "Запланирован", color: Theme.muted, cat: "queue"),
        "running": .init(title: "Выполняется", color: Color(hex: 0xE0A21B), cat: "active"),
        "passed": .init(title: "Пройден", color: Color(hex: 0x30D158), cat: "done"),
        "released": .init(title: "Выпущен", color: Color(hex: 0x30D158), cat: "done"),
    ]
    static let categories: [(id: String, title: String)] = [("queue", "Очередь"), ("active", "В работе"), ("done", "Готово"), ("closed", "Закрыто без результата")]

    private static func T(_ to: String, _ label: String, _ primary: Bool = false) -> Move { Move(to: to, label: label, primary: primary) }
    /// Встроенные циклы: из каждого статуса — разрешённые переходы, первый — основной.
    static let workflows: [String: (initial: String, transitions: [String: [Move]])] = {
        let taskLike: [String: [Move]] = [
            "todo": [T("progress", "Взять в работу", true)],
            "progress": [T("done", "Выполнено", true), T("error", "Ошибки"), T("failed", "Не выполнено"), T("rejected", "Отклонено"), T("todo", "Вернуть в очередь")],
            "error": [T("progress", "Взять в работу", true)],
            "done": [T("todo", "Переоткрыть")], "failed": [T("todo", "Переоткрыть")], "rejected": [T("todo", "Переоткрыть")],
        ]
        return [
            "epic": ("planned", ["planned": [T("progress", "Взять в работу", true)],
                                 "progress": [T("done", "Выполнен", true), T("planned", "Вернуть в план")],
                                 "done": [T("progress", "Вернуть в работу")]]),
            "story": ("todo", ["todo": [T("progress", "Взять в работу", true)],
                               "progress": [T("done", "Выполнена", true), T("todo", "Вернуть в очередь")],
                               "done": [T("progress", "Переоткрыть")]]),
            "task": ("todo", taskLike),
            "subtask": ("todo", taskLike),
            "requirement": ("draft", ["draft": [T("review", "На согласование", true), T("rejected", "Отклонить")],
                                      "review": [T("approved", "Утвердить", true), T("draft", "Вернуть на доработку"), T("rejected", "Отклонить")],
                                      "approved": [T("implemented", "Реализовано", true), T("draft", "Вернуть в черновик")],
                                      "implemented": [T("verified", "Подтвердить проверку", true), T("approved", "Вернуть в утверждённые")],
                                      "verified": [T("approved", "Переоткрыть")], "rejected": [T("draft", "Вернуть в черновик")]]),
            "clarification": ("open", ["open": [T("answered", "Ответ дан", true), T("rejected", "Отклонить")],
                                       "answered": [T("closed", "Закрыть", true), T("open", "Переоткрыть")],
                                       "closed": [T("open", "Переоткрыть")], "rejected": [T("open", "Переоткрыть")]]),
            "defect": ("new", ["new": [T("progress", "Взять в работу", true), T("rejected", "Отклонить")],
                               "progress": [T("fixed", "Исправлено", true), T("new", "Вернуть в новые")],
                               "fixed": [T("verified", "Проверено", true), T("progress", "Не исправлено")],
                               "verified": [T("closed", "Закрыть", true), T("progress", "Вернуть в работу")],
                               "closed": [T("progress", "Переоткрыть")], "rejected": [T("new", "Вернуть в новые")]]),
            "testrun": ("planned", ["planned": [T("running", "Запустить", true)],
                                    "running": [T("passed", "Пройден", true), T("error", "Провален"), T("planned", "Вернуть в план")],
                                    "passed": [T("planned", "Повторить")], "error": [T("running", "Перезапустить", true)]]),
            "release": ("planned", ["planned": [T("progress", "Начать подготовку", true)],
                                    "progress": [T("released", "Выпустить", true), T("planned", "Вернуть в план")],
                                    "released": [T("progress", "Вернуть в подготовку")]]),
        ]
    }()

    static let relations: [(id: String, title: String, back: String, symbol: String)] = [
        ("relates", "Относится к", "Относится к", "link"),
        ("blocks", "Блокирует", "Заблокирован", "lock"),
        ("follows", "Следует за", "Предшествует", "arrow.up.right"),
        ("duplicates", "Дублирует", "Дублируется", "doc.on.doc"),
    ]

    // MARK: - Настройки проекта

    /// Разобранная запись проекта: собственные типы, статусы, пути, роли, включённые типы.
    struct Project {
        var customTypes: [[String: Any]] = []
        var statuses: [[String: Any]] = []
        var workflows: [[String: Any]] = []
        var roles: [[String: Any]] = []
        var types: [String] = []
        var typeConfig: [String: [String: Any]] = [:]
        /// Версии проекта: {id, name, date (мс), status}; с датой — вехи на диаграмме Ганта.
        var versions: [[String: Any]] = []
        /// Сохранённые фильтры задач проекта: видны всем участникам.
        var listViews: [[String: Any]] = []
        /// Собственные поля: {id, name, kind (text, number, date, list, multi, user), options, types, templates, required}.
        var fields: [[String: Any]] = []
        var categories: [[String: Any]] = []
        var templates: [[String: Any]] = []

        init(_ raw: String) {
            guard let o = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else { return }
            customTypes = o["customTypes"] as? [[String: Any]] ?? []
            statuses = o["statuses"] as? [[String: Any]] ?? []
            workflows = o["workflows"] as? [[String: Any]] ?? []
            roles = o["roles"] as? [[String: Any]] ?? []
            types = o["types"] as? [String] ?? []
            typeConfig = o["typeConfig"] as? [String: [String: Any]] ?? [:]
            versions = o["versions"] as? [[String: Any]] ?? []
            listViews = o["listViews"] as? [[String: Any]] ?? []
            fields = o["fields"] as? [[String: Any]] ?? []
            categories = o["categories"] as? [[String: Any]] ?? []
            templates = o["templates"] as? [[String: Any]] ?? []
        }
    }

    static func color(_ s: Any?) -> Color {
        guard var hex = s as? String, hex.hasPrefix("#") else { return Theme.muted }
        hex.removeFirst()
        if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
        guard hex.count == 6, let v = UInt32(hex, radix: 16) else { return Theme.muted }
        return Color(hex: v)
    }

    static func customType(_ id: String, _ p: Project?) -> [String: Any]? {
        builtinType[id] == nil ? p?.customTypes.first { $0["id"] as? String == id } : nil
    }

    static func typeMeta(_ id: String, _ p: Project?) -> TypeMeta {
        if let m = builtinType[id] { return m }
        if let c = customType(id, p) {
            let name = c["name"] as? String ?? "Тип"
            return TypeMeta(title: name, plural: name, icon: c["icon"] as? String ?? "circle", color: color(c["color"]))
        }
        return TypeMeta(title: "Тип удалён", plural: "Тип удалён", icon: "circle", color: Color(hex: 0x8E8E93))
    }

    static func statusMeta(_ s: String, _ p: Project?) -> StatusMeta {
        if let m = status[s] { return m }
        if let c = p?.statuses.first(where: { $0["id"] as? String == s }) {
            return StatusMeta(title: c["name"] as? String ?? s, color: color(c["color"]), cat: c["cat"] as? String ?? "queue")
        }
        return StatusMeta(title: s.isEmpty ? "—" : s, color: Theme.muted, cat: "queue")
    }

    static func known(status s: String, _ p: Project?) -> Bool { status[s] != nil || p?.statuses.contains { $0["id"] as? String == s } == true }

    static func statusTitle(_ s: String, type: String, _ p: Project?) -> String {
        type == "testrun" && s == "error" ? "Провален" : statusMeta(s, p).title
    }

    static func allTypes(_ p: Project?) -> [String] { typeIDs + (p?.customTypes.compactMap { $0["id"] as? String } ?? []) }

    /// Типы, включённые в проекте; пустой список — все.
    static func enabledTypes(_ p: Project?) -> [String] {
        let known = allTypes(p)
        let list = (p?.types ?? []).filter(known.contains)
        return list.isEmpty ? known : list
    }

    static func typeOf(_ t: TaskItem, _ p: Project?) -> String {
        builtinType[t.type] != nil || customType(t.type, p) != nil ? t.type : "task"
    }

    /// Путь статусов типа: шаблон, назначенный типу в проекте, иначе встроенный цикл.
    struct Workflow {
        var custom = false
        var initial: String
        var statuses: [String]
        var transitions: [String: [Move]]
        var stageRoles: [String: [String]] = [:]
        var transitionRoles: [String: [String: [String]]] = [:]
    }

    static func workflow(_ type: String, _ p: Project?) -> Workflow {
        let ref = p?.typeConfig[type]?["workflow"] as? String ?? customType(type, p)?["workflow"] as? String
        if let ref, let w = p?.workflows.first(where: { $0["id"] as? String == ref }) {
            let statuses = w["statuses"] as? [String] ?? []
            let arrows = w["transitions"] as? [String: [String]] ?? [:]
            let moves = Dictionary(uniqueKeysWithValues: statuses.map { from in
                (from, (arrows[from] ?? []).enumerated().map { i, to in Move(to: to, label: statusTitle(to, type: type, p), primary: i == 0) })
            })
            return Workflow(custom: true, initial: w["initial"] as? String ?? statuses.first ?? "todo", statuses: statuses, transitions: moves,
                            stageRoles: w["stageRoles"] as? [String: [String]] ?? [:],
                            transitionRoles: w["transitionRoles"] as? [String: [String: [String]]] ?? [:])
        }
        let b = workflows[type] ?? workflows["task"]!
        var order = [b.initial]
        for s in b.transitions.keys.sorted() where !order.contains(s) { order.append(s) }
        for m in b.transitions.values.flatMap({ $0 }) where !order.contains(m.to) { order.append(m.to) }
        return Workflow(initial: b.initial, statuses: order, transitions: b.transitions)
    }

    static func initial(_ type: String, _ p: Project?) -> String { workflow(type, p).initial }

    static func transitions(_ t: TaskItem, _ p: Project?) -> [Move] {
        let type = typeOf(t, p), w = workflow(type, p)
        // Статус вне пути (путь поменяли) — можно перейти в любой статус пути.
        if w.custom && !w.statuses.contains(t.status) {
            return w.statuses.enumerated().map { Move(to: $1, label: statusTitle($1, type: type, p), primary: $0 == 0) }
        }
        return w.transitions[t.status] ?? []
    }

    // MARK: - Роли

    static func roles(_ p: Project?, _ ids: [String]?) -> [[String: Any]] {
        let ids = ids ?? []
        return (p?.roles ?? []).filter { ids.contains($0["id"] as? String ?? "") }
    }
    static func inRoles(_ roles: [[String: Any]], _ user: String?) -> Bool {
        guard let user else { return false }
        return roles.contains { ($0["members"] as? [String] ?? []).contains(user) }
    }
    static func roleNames(_ roles: [[String: Any]]) -> String { roles.map { "«\($0["name"] as? String ?? "")»" }.joined(separator: ", ") }

    static func stageRoles(_ type: String, status: String, _ p: Project?) -> [[String: Any]] { roles(p, workflow(type, p).stageRoles[status]) }

    /// Роли, которым разрешён переход в `to` (как проверяет сервер).
    static func transitionRoles(_ t: TaskItem, to: String, _ p: Project?) -> [[String: Any]] {
        let w = workflow(typeOf(t, p), p)
        guard w.custom, w.statuses.contains(t.status) else { return [] }
        if (w.transitions[t.status] ?? []).contains(where: { $0.to == to }) { return roles(p, w.transitionRoles[t.status]?[to]) }
        return roles(p, Array(Set(w.transitionRoles.values.flatMap { $0[to] ?? [] })))
    }

    /// Почему переход недоступен мне (пусто — можно). Архитектору и Модераторам можно всё.
    static func moveBlock(_ t: TaskItem, to: String, _ p: Project?, me: String?, manager: Bool) -> String {
        let r = transitionRoles(t, to: to, p)
        if r.isEmpty || inRoles(r, me) || manager { return "" }
        return "Этот переход выполняют роли: \(roleNames(r))"
    }

    // MARK: - Поля, версии, категории

    struct Field: Identifiable {
        let id: String
        let name: String
        let kind: String
        let options: [String]
        let required: Bool
    }

    /// Поля элемента — как на сервере: общие, поля его типа и (если выбран шаблон) поля шаблона.
    static func fields(_ p: Project?, type: String, template: String?) -> [Field] {
        (p?.fields ?? []).filter { f in
            let types = f["types"] as? [String] ?? [], tpls = f["templates"] as? [String] ?? []
            return (types.isEmpty || types.contains(type)) && (tpls.isEmpty || (template.map(tpls.contains) ?? false))
        }.compactMap { f in
            guard let id = f["id"] as? String else { return nil }
            return Field(id: id, name: f["name"] as? String ?? "Поле", kind: f["kind"] as? String ?? "text",
                         options: f["options"] as? [String] ?? [], required: f["required"] as? Bool ?? false)
        }
    }

    /// Обязательные встроенные поля типа (notes, assignee, due, start, priority, versionId, categoryId, parentId).
    static func required(_ p: Project?, type: String) -> Set<String> { Set(p?.typeConfig[type]?["required"] as? [String] ?? []) }

    static func version(_ p: Project?, _ id: String?) -> [String: Any]? { id.flatMap { id in p?.versions.first { $0["id"] as? String == id } } }
    static func category(_ p: Project?, _ id: String?) -> [String: Any]? { id.flatMap { id in p?.categories.first { $0["id"] as? String == id } } }
    static func template(_ p: Project?, _ id: String?) -> [String: Any]? { id.flatMap { id in p?.templates.first { $0["id"] as? String == id } } }

    static let ru = Locale(identifier: "ru")
    static func shortDate(_ ms: Double) -> String { Date(timeIntervalSince1970: ms / 1000).formatted(.dateTime.day().month(.abbreviated).year().locale(ru)) }

    /// Значение поля в читаемом виде.
    static func fieldText(_ f: Field, _ v: Any?, members: [SpaceMember]) -> String {
        guard let v, !(v is NSNull) else { return "" }
        switch f.kind {
        case "date": return (v as? NSNumber).map { shortDate($0.doubleValue) } ?? ""
        case "multi": return (v as? [String] ?? []).joined(separator: ", ")
        case "user": return members.first { $0.id == v as? String }?.title ?? "Участник"
        case "number": return (v as? NSNumber).map { $0.doubleValue == $0.doubleValue.rounded() ? String(Int($0.doubleValue)) : String($0.doubleValue) } ?? "\(v)"
        default: return "\(v)"
        }
    }

    /// Событие истории «поле: было → стало» — подписи как в вебе.
    static func fieldEvent(field: String, from: Any?, to: Any?, _ p: Project?, members: [SpaceMember]) -> (name: String, from: String, to: String) {
        if field.hasPrefix("fields.") {
            let id = String(field.dropFirst(7))
            let def = (p?.fields ?? []).first { $0["id"] as? String == id }
            let f = Field(id: id, name: def?["name"] as? String ?? "Поле", kind: def?["kind"] as? String ?? "text", options: [], required: false)
            return (f.name, fieldText(f, from, members: members), fieldText(f, to, members: members))
        }
        func show(_ v: Any?) -> String {
            guard let v, !(v is NSNull) else { return "" }
            switch field {
            case "type": return typeMeta(v as? String ?? "", p).title
            case "priority": return ["high": "Высокий", "medium": "Средний", "low": "Низкий"][v as? String ?? ""] ?? "\(v)"
            case "start": return (v as? NSNumber).map { shortDate($0.doubleValue) } ?? ""
            case "versionId": return version(p, v as? String)?["name"] as? String ?? "версия удалена"
            case "categoryId": return category(p, v as? String)?["name"] as? String ?? "категория удалена"
            case "templateId": return template(p, v as? String)?["name"] as? String ?? "шаблон удалён"
            case "tags": return (v as? [String] ?? []).joined(separator: ", ")
            case "relations", "pageLinks", "parentId": return ""
            default: return "\(v)"
            }
        }
        let names = ["title": "Название", "notes": "Описание", "type": "Тип", "templateId": "Шаблон", "priority": "Приоритет", "tags": "Теги", "start": "Начало",
                     "parentId": "Родитель", "versionId": "Версия", "categoryId": "Категория", "relations": "Связи", "pageLinks": "Страницы"]
        return (names[field] ?? "Поле", show(from), show(to))
    }

    // MARK: - Иерархия

    static func tier(_ type: String) -> String { type == "epic" ? "epic" : type == "story" ? "story" : type == "subtask" ? "sub" : "standard" }

    /// Правило вложенности (зеркало серверного): текст ошибки или nil.
    static func hierarchyError(parent: String?, child: String) -> String? {
        let pt = tier(parent ?? "task"), ct = tier(child)
        if ct == "epic" { return "Сборник не входит в другие элементы" }
        if ct == "story" { return pt == "epic" ? nil : "История входит в сборник" }
        if ct == "sub" { return pt == "standard" ? nil : "Подзадача входит в задачу или ошибку" }
        if pt == "epic" { return "Сборник включает истории" }
        if pt == "sub" { return "Подзадача не включает другие элементы" }
        return nil
    }

    // MARK: - Значки

    /// Значок Lucide из веба → SF Symbol.
    static func symbol(_ lucide: String) -> String {
        [
            "zap": "bolt", "bookmark": "bookmark", "square-check": "checkmark.square", "bug": "ladybug", "blocks": "square.stack.3d.up",
            "scroll": "scroll", "message-circle-question": "questionmark.bubble", "badge-check": "checkmark.seal", "package-open": "shippingbox",
            "circle-check": "checkmark.circle", "flag": "flag", "star": "star", "code": "chevron.left.forwardslash.chevron.right", "cpu": "cpu",
            "database": "cylinder", "shield": "shield", "puzzle": "puzzlepiece", "sparkles": "sparkles", "triangle-alert": "exclamationmark.triangle",
            "user": "person", "timer": "timer", "layers": "square.3.layers.3d", "palette": "paintpalette", "list-checks": "checklist",
            "wand-sparkles": "wand.and.stars", "circle": "circle",
        ][lucide] ?? "circle"
    }

    static func statusSymbol(_ s: String, _ p: Project?) -> String {
        if s == "error" { return "exclamationmark.triangle" }
        switch statusMeta(s, p).cat {
        case "active": return "circle.dotted.circle"
        case "done": return "checkmark.circle"
        case "closed": return "xmark.circle"
        default: return "circle.dashed"
        }
    }
}

/// Значок типа элемента: цветной квадрат с символом.
struct TypeBadge: View {
    let type: String
    let project: WorkItems.Project?
    var size: CGFloat = 16
    var body: some View {
        let m = WorkItems.typeMeta(type, project)
        Image(systemName: WorkItems.symbol(m.icon)).font(.system(size: size * 0.6, weight: .semibold)).foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).fill(m.color))
            .help(m.title)
    }
}
