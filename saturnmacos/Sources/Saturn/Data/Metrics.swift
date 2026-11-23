import Foundation

/// Источники данных виджета «Своя метрика» — те же, что в вебе (saturnweb/src/widgets/metrics.js): конструктор собирает SQL
/// из выбранной метрики и параметров, продвинутый режим принимает любой SELECT. Запрос выполняет сервер (saturnadmin/src/query.ts).
enum Metrics {
    typealias Params = [String: String]

    struct Def: Identifiable {
        let key: String
        let title: String
        let cat: String
        let display: String
        /// Параметры, которые метрика понимает: type, status, assignee, projectId, spaceId.
        let params: [String]
        /// Колонки таблицы по умолчанию.
        var columns: [String]?
        /// Запрос для вида «таблица» у счётчиков и диаграмм по задачам.
        var rows: ((Params, String) -> String)?
        let sql: (Params, String) -> String
        var id: String { key }
    }

    static func quote(_ v: String) -> String { "'" + v.replacingOccurrences(of: "'", with: "''") + "'" }

    static let categories: [(id: String, title: String)] = [("productivity", "Задачи и календарь"), ("knowledge", "Страницы и база"), ("team", "Команда")]
    static let displays: [(id: String, title: String)] = [("counter", "Счётчик"), ("progress", "Прогресс"), ("bars", "Столбики"), ("list", "Список"), ("table", "Таблица")]
    static let taskTypes: [(id: String, title: String)] = [("", "Все типы")] + WorkItems.types.map { ($0.id, $0.meta.title) }
    static let taskStatuses: [(id: String, title: String)] = [("", "Любой статус")] + WorkItems.status.keys.sorted().map { ($0, WorkItems.status[$0]!.title) }
    static let rowLimits = [3, 5, 7, 10, 15, 20, 50, 100]
    static let columnLabels: [String: String] = [
        "key": "Код задачи", "title": "Название", "type": "Тип задачи", "status": "Статус", "priority": "Приоритет", "due": "Дедлайн", "project": "Проект",
        "space": "Пространство", "updated": "Обновлено", "created": "Создано", "assignee_name": "Исполнитель", "creator_name": "Автор", "name": "Имя",
        "nickname": "Ник", "email": "Почта", "last_seen": "Был(а)", "joined": "В команде с", "label": "Период", "day": "День", "value": "Значение",
        "n": "Количество", "chars": "Символов", "start": "Начало", "end": "Конец", "all_day": "Весь день", "notes": "Заметки", "icon": "Значок",
    ]
    static let taskColumns = ["key", "title", "type", "status", "assignee_name", "priority", "creator_name", "created", "due", "start", "updated", "project"]
    static let defaultTaskColumns = ["key", "type", "assignee_name", "priority", "creator_name", "created"]

    static let schemaHint = """
    Доступные представления (только ваши данные):
    tasks(id, number, type, title, status, done, priority, due, start, assignee, creator, project_id, parent_id, space_id, page_id, tags, created, updated, data)
    pages(id, space_id, folder_id, title, icon, chars, sort, created, updated, changed)
    spaces(id, name, icon, type, updated, data)
    folders(id, space_id, parent_id, name, type, code, updated, data)
    projects — папки с type = 'project'
    members(id, name, nickname, email, last_seen, joined)
    events(id, title, start, end, all_day, notes, page_id, created, updated, data)
    meetings(id, page_id, space_id, updated, data)
    widgets(id, kind, span, updated, data) · settings(id, value, updated) · page_edits(page_id, user_id, at)

    Свободные поля объектов: json_extract(data, '$.поле'). Ключ задачи:
    (SELECT f.code FROM folders f WHERE f.id = t.project_id) || '-' || t.number
    Только SELECT, одна инструкция, не более 200 строк.
    """

    private static func filters(_ p: Params, _ me: String) -> [String] {
        var f: [String] = []
        if let v = p["type"], !v.isEmpty { f.append("t.type = \(quote(v))") }
        if p["assignee"] == "me" { f.append("t.assignee = \(quote(me))") } else if let v = p["assignee"], !v.isEmpty { f.append("t.assignee = \(quote(v))") }
        if let v = p["projectId"], !v.isEmpty { f.append("t.project_id = \(quote(v))") }
        if let v = p["spaceId"], !v.isEmpty { f.append("t.space_id = \(quote(v))") }
        return f
    }

    private static func taskWhere(_ p: Params, _ me: String, open: Bool = false) -> String {
        var f = filters(p, me)
        if let v = p["status"], !v.isEmpty { f.append("t.status = \(quote(v))") } else if open { f.append("t.done = 0") }
        return f.isEmpty ? "" : "WHERE " + f.joined(separator: " AND ")
    }

    private static let taskSelect = """
    SELECT (SELECT f.code FROM folders f WHERE f.id = t.project_id) || '-' || t.number AS key, t.title,
      (SELECT f.name FROM folders f WHERE f.id = t.project_id) AS project,
      COALESCE((SELECT m.name FROM members m WHERE m.id = t.assignee), '') AS assignee_name,
      COALESCE((SELECT m.name FROM members m WHERE m.id = t.creator), '') AS creator_name,
      t.type, t.status, t.priority, t.due, t.start, t.created, t.updated, t.id AS task_id FROM tasks t
    """

    private static func days(_ count: String) -> String {
        """
        WITH RECURSIVE days(d) AS (
          SELECT date('now','localtime','-13 days') UNION ALL SELECT date(d,'+1 day') FROM days WHERE d < date('now','localtime'))
          SELECT d AS day, \(count) AS value FROM days
        """
    }

    private static func dated(_ p: Params, _ me: String, until: Double) -> String {
        let f = ["t.done = 0", "t.due IS NOT NULL", "t.due < \(Int64(until))"] + filters(p, me)
        return "\(taskSelect) WHERE \(f.joined(separator: " AND ")) ORDER BY t.due"
    }

    static let all: [Def] = {
        let scope = ["assignee", "projectId", "spaceId"]
        func now(_ extra: Double = 0) -> Double { Date().timeIntervalSince1970 * 1000 + extra }
        return [
            Def(key: "tasks.open", title: "Открытые задачи", cat: "productivity", display: "counter", params: ["type", "status"] + scope,
                rows: { p, me in "\(taskSelect) \(taskWhere(p, me, open: true)) ORDER BY t.created DESC" },
                sql: { p, me in "SELECT count(*) AS n FROM tasks t \(taskWhere(p, me, open: true))" }),
            Def(key: "tasks.progress", title: "Доля выполненных задач", cat: "productivity", display: "progress", params: scope,
                rows: { p, me in "\(taskSelect) \(taskWhere(p, me)) ORDER BY t.created DESC" },
                sql: { p, me in "SELECT COALESCE(sum(t.done), 0) AS value, count(*) AS target FROM tasks t \(taskWhere(p, me))" }),
            Def(key: "tasks.byStatus", title: "Задачи по статусам", cat: "productivity", display: "bars", params: scope,
                rows: { p, me in "\(taskSelect) \(taskWhere(p, me, open: true)) ORDER BY t.created DESC" },
                sql: { p, me in "SELECT t.status AS label, count(*) AS value FROM tasks t \(taskWhere(p, me, open: true)) GROUP BY t.status ORDER BY value DESC" }),
            Def(key: "tasks.byType", title: "Открытые по типам", cat: "productivity", display: "bars", params: scope,
                rows: { p, me in "\(taskSelect) \(taskWhere(p, me, open: true)) ORDER BY t.created DESC" },
                sql: { p, me in "SELECT COALESCE(t.type, 'task') AS label, count(*) AS value FROM tasks t \(taskWhere(p, me, open: true)) GROUP BY t.type ORDER BY value DESC" }),
            Def(key: "tasks.byAssignee", title: "Открытые по исполнителям", cat: "productivity", display: "bars", params: ["projectId", "spaceId"],
                rows: { p, me in "\(taskSelect) \(taskWhere(p, me, open: true)) ORDER BY t.created DESC" },
                sql: { p, me in "SELECT COALESCE(m.name, 'Без исполнителя') AS label, count(*) AS value FROM tasks t LEFT JOIN members m ON m.id = t.assignee \(taskWhere(p, me, open: true)) GROUP BY t.assignee ORDER BY value DESC" }),
            Def(key: "tasks.overdue", title: "Просроченные задачи", cat: "productivity", display: "table", params: scope, columns: ["key", "title", "assignee_name", "due"],
                sql: { p, me in dated(p, me, until: now()) }),
            Def(key: "tasks.dueWeek", title: "Дедлайн на неделе", cat: "productivity", display: "table", params: scope, columns: ["key", "title", "assignee_name", "due"],
                sql: { p, me in dated(p, me, until: now(7 * 86_400_000)) }),
            Def(key: "tasks.list", title: "Задачи (таблица)", cat: "productivity", display: "table", params: ["type", "status"] + scope, columns: defaultTaskColumns,
                sql: { p, me in "\(taskSelect) \(taskWhere(p, me, open: true)) ORDER BY t.created DESC" }),
            Def(key: "tasks.createdPerDay", title: "Новые задачи за 14 дней", cat: "productivity", display: "bars", params: [],
                sql: { _, _ in "\(days("count(t.id)")) LEFT JOIN tasks t ON date(t.created/1000,'unixepoch','localtime') = days.d GROUP BY days.d ORDER BY days.d" }),
            Def(key: "pages.count", title: "Страниц в базе", cat: "knowledge", display: "counter", params: ["spaceId"],
                sql: { p, _ in "SELECT count(*) AS n FROM pages p " + (p["spaceId"].flatMap { $0.isEmpty ? nil : "WHERE p.space_id = \(quote($0))" } ?? "") }),
            Def(key: "pages.recent", title: "Недавние страницы", cat: "knowledge", display: "table", params: ["spaceId"], columns: ["title", "space", "updated"],
                sql: { p, _ in "SELECT p.title, COALESCE((SELECT s.name FROM spaces s WHERE s.id = p.space_id), '') AS space, p.updated FROM pages p "
                    + (p["spaceId"].flatMap { $0.isEmpty ? nil : "WHERE p.space_id = \(quote($0))" } ?? "") + " ORDER BY p.updated DESC" }),
            Def(key: "pages.editsPerDay", title: "Правки страниц за 14 дней", cat: "knowledge", display: "bars", params: [],
                sql: { _, _ in "\(days("count(e.page_id)")) LEFT JOIN page_edits e ON date(e.at/1000,'unixepoch','localtime') = days.d GROUP BY days.d ORDER BY days.d" }),
            Def(key: "spaces.count", title: "Пространств", cat: "knowledge", display: "counter", params: [], sql: { _, _ in "SELECT count(*) AS n FROM spaces" }),
            Def(key: "members.list", title: "Участники команды", cat: "team", display: "table", params: [], columns: ["name", "email", "last_seen"],
                sql: { _, _ in "SELECT name, email, last_seen FROM members ORDER BY name" }),
            Def(key: "events.today", title: "События сегодня", cat: "productivity", display: "list", params: [], columns: ["title", "start"],
                sql: { _, _ in "SELECT title, datetime(start/1000,'unixepoch','localtime') AS start FROM events WHERE date(start/1000,'unixepoch','localtime') = date('now','localtime') ORDER BY start" }),
        ]
    }()

    static func def(_ key: String) -> Def? { all.first { $0.key == key } }

    /// Какие форматы умеет метрика: счётчики и диаграммы по задачам заодно показываются таблицей задач.
    static func formats(_ m: Def?) -> [String] {
        guard let m else { return displays.map(\.id) }
        if m.display == "table" || m.display == "list" { return ["table", "list"] }
        return [m.display] + (m.rows != nil ? ["table"] : [])
    }

    /// Колонки таблицы: что можно выбрать и что показывается по умолчанию; nil — выбирать нечего.
    static func tableColumns(_ m: Def?) -> (available: [String], defaults: [String])? {
        guard let m else { return nil }
        if m.rows != nil || m.key == "tasks.list" { return (taskColumns, defaultTaskColumns) }
        if m.key == "tasks.overdue" || m.key == "tasks.dueWeek" { return (taskColumns, m.columns ?? defaultTaskColumns) }
        return m.columns.map { ($0, $0) }
    }
}

/// Настройки виджета «Своя метрика»: хранятся JSON-ом в `config` виджета, как в вебе.
struct MetricConfig: Equatable {
    var title = ""
    var mode = "builder"
    var metric = "tasks.open"
    var display = "counter"
    var params: Metrics.Params = [:]
    var columns: [String] = []
    var sql = "SELECT count(*) AS n FROM tasks"
    var rowLimit = 10
    var style = "color"

    init() {}

    init(_ raw: String) {
        guard let o = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else { return }
        title = o["title"] as? String ?? ""
        mode = o["mode"] as? String ?? "builder"
        metric = o["metric"] as? String ?? "tasks.open"
        display = o["display"] as? String ?? Metrics.def(metric)?.display ?? "counter"
        params = (o["params"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
        columns = o["columns"] as? [String] ?? []
        sql = o["sql"] as? String ?? sql
        rowLimit = (o["rowLimit"] as? NSNumber)?.intValue ?? 10
        style = o["style"] as? String ?? "color"
    }

    var json: String {
        var o: [String: Any] = ["title": title, "mode": mode, "metric": metric, "display": display, "params": params, "sql": sql, "style": style]
        if !columns.isEmpty { o["columns"] = columns }
        if display == "table" || display == "list" { o["rowLimit"] = rowLimit }
        return (try? JSONSerialization.data(withJSONObject: o)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    func query(me: String) -> String {
        if mode == "sql" { return sql.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard let m = Metrics.def(metric) else { return "" }
        let q = display == "table" ? (m.rows ?? m.sql) : m.sql
        return q(params, me).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
