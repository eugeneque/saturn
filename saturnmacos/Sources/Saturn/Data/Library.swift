import Combine
import Foundation

struct Space: Identifiable, Hashable {
    let id: String
    var name: String
    var icon: String
    /// personal — только вы, team — общее (участники и доступы), meetings — служебное хранилище записей встреч.
    var type: String = ""
    /// Своя иконка-SVG (data-URI), как в вебе; поверх эмодзи.
    var iconImage: String = ""
}

/// Папка или проект. Проект — корневая папка пространства со своей структурой и кодом задач (SYNT-12).
struct Folder: Identifiable, Hashable {
    let id: String
    let spaceId: String
    var parentId: String?
    var name: String
    var kind: String = "folder"
    var code: String = ""
    var icon: String = ""
    var iconImage: String = ""
    /// Настройки проекта из веба (типы, статусы, пути, роли…) — JSON записи папки без основных полей; только для чтения.
    var config: String = ""

    var isProject: Bool { kind == "project" && parentId == nil }
    var work: WorkItems.Project { WorkItems.Project(config) }
}

/// Задача проекта — как в вебе (saturnweb/src/tasks.js): статус, исполнитель, срок, приоритет, теги, подзадачи.
/// Ключ — код проекта и номер от сервера (SYNT-12). Хранится JSON-ом, как запись `task` на сервере.
struct TaskItem: Identifiable, Hashable {
    struct Subtask: Hashable { var title: String; var done: Bool }
    struct Relation: Hashable { var type: String; var to: String }
    /// Событие пути задачи. Историю ведёт сервер (создание, статусы, комментарии, файлы) — приложение её только показывает.
    struct Event: Hashable, Identifiable {
        var id: String
        var type: String
        var at: Date?
        var by: String
        var from: String?
        var to: String?
        var text: String?
        var name: String?
        var byId: String?
        /// Событие «field»: какое поле и подписи значений «было → стало» (считаются при показе).
        var field: String?
        var rawFrom: String?
        var rawTo: String?
    }
    let id: String
    var title: String
    var notes = ""
    var status = "todo"
    /// Тип элемента: task, defect, epic… или собственный тип проекта.
    var type = "task"
    /// Родитель в иерархии (сборник → история → задача → подзадача).
    var parentId: String?
    var start: Date?
    var relations: [Relation] = []
    /// Версия и категория проекта, шаблон задачи.
    var versionId: String?
    var categoryId: String?
    var templateId: String?
    /// Значения собственных полей проекта (id поля → значение) — JSON, как на сервере.
    var fieldsRaw = "{}"
    var fields: [String: Any] {
        get { (try? JSONSerialization.jsonObject(with: Data(fieldsRaw.utf8))) as? [String: Any] ?? [:] }
        set { fieldsRaw = Self.encode(newValue) ?? "{}" }
    }

    static func encode(_ v: Any?) -> String? {
        guard let v, !(v is NSNull) else { return nil }
        return (try? JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed, .sortedKeys])).map { String(decoding: $0, as: UTF8.self) }
    }
    static func decode(_ s: String?) -> Any? { s.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8), options: .fragmentsAllowed) } }
    /// Категория статуса (queue, active, done, closed) — по настройкам проекта, считает Library.
    var category = "queue"
    /// Все поля записи с сервера: при сохранении известные поля накладываются поверх, остальные (поля проекта,
    /// версии, шаблон, вложения, комментарии…) уходят обратно как были.
    var raw = "{}"
    var spaceId: String?
    var projectId: String?
    var number: Int?
    var assignee: String?
    var due: Date?
    var priority = "none"
    var tags: [String] = []
    var subtasks: [Subtask] = []
    var created = Date()
    /// Когда задачу закрыли (перевели в «Готово») — для счётчика «закрыто сегодня».
    var closedAt: Date?
    var sort: Double = 0
    var history: [Event] = []

    var done: Bool { category == "done" }
    /// Закрыта: выполнена, не выполнена или отклонена (категории «Готово» и «Закрыто»).
    var closed: Bool { category == "done" || category == "closed" }
    var open: Bool { !closed }

    init(id: String, title: String) { self.id = id; self.title = title }

    init(id: String, json: [String: Any], sort: Double) {
        self.id = id
        title = json["title"] as? String ?? ""
        notes = json["notes"] as? String ?? ""
        raw = (try? JSONSerialization.data(withJSONObject: json)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        let s = json["status"] as? String ?? ""
        status = s.isEmpty ? ((json["done"] as? Bool) == true ? "done" : "todo") : s
        type = (json["type"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "task"
        parentId = json["parentId"] as? String
        start = (json["start"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        relations = (json["relations"] as? [[String: Any]] ?? []).compactMap { r in
            (r["to"] as? String).map { Relation(type: r["type"] as? String ?? "relates", to: $0) }
        }
        versionId = json["versionId"] as? String
        categoryId = json["categoryId"] as? String
        templateId = json["templateId"] as? String
        fieldsRaw = Self.encode(json["fields"] as? [String: Any] ?? [:]) ?? "{}"
        category = WorkItems.statusMeta(status, nil).cat
        spaceId = json["spaceId"] as? String
        projectId = json["projectId"] as? String
        number = (json["number"] as? NSNumber)?.intValue
        assignee = json["assignee"] as? String
        due = (json["due"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        priority = json["priority"] as? String ?? "none"
        tags = json["tags"] as? [String] ?? []
        subtasks = (json["subtasks"] as? [[String: Any]] ?? []).map { Subtask(title: $0["title"] as? String ?? "", done: $0["done"] as? Bool ?? false) }
        created = (json["created"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) } ?? Date()
        closedAt = (json["closedAt"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        history = (json["history"] as? [[String: Any]] ?? []).enumerated().map { i, e in
            Event(id: e["id"] as? String ?? "e\(i)", type: e["type"] as? String ?? "",
                  at: (e["at"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) },
                  by: (e["by"] as? [String: Any])?["name"] as? String ?? "",
                  from: e["from"] as? String, to: e["to"] as? String, text: e["text"] as? String, name: e["name"] as? String,
                  byId: (e["by"] as? [String: Any])?["id"] as? String, field: e["field"] as? String,
                  rawFrom: Self.encode(e["from"]), rawTo: Self.encode(e["to"]))
        }
        self.sort = sort
    }

    /// Поля для сервера; номер не отправляем — его назначает сервер.
    var json: [String: Any] {
        var o = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] ?? [:]
        for (k, v) in ["title": title, "notes": notes, "status": status, "done": done, "priority": priority, "tags": tags,
                                "subtasks": subtasks.map { ["title": $0.title, "done": $0.done] },
                                "spaceId": spaceId ?? NSNull(), "projectId": projectId ?? NSNull(), "assignee": assignee ?? NSNull(),
                                "due": due.map { ($0.timeIntervalSince1970 * 1000).rounded() } ?? NSNull(),
                                "created": (created.timeIntervalSince1970 * 1000).rounded(),
                                "closedAt": closedAt.map { ($0.timeIntervalSince1970 * 1000).rounded() } ?? NSNull(),
                                "type": type, "parentId": parentId ?? NSNull(),
                                "start": start.map { ($0.timeIntervalSince1970 * 1000).rounded() } ?? NSNull(),
                                "relations": relations.map { ["type": $0.type, "to": $0.to] },
                                "versionId": versionId ?? NSNull(), "categoryId": categoryId ?? NSNull(), "fields": fields] as [String: Any] { o[k] = v }
        if let number { o["number"] = number }
        // История ведёт сервер и от клиента не принимает; локально храним её, чтобы не пропадала до синхронизации.
        if !history.isEmpty {
            let rawHistory = Dictionary(((o["history"] as? [[String: Any]]) ?? []).compactMap { e in (e["id"] as? String).map { ($0, e) } }, uniquingKeysWith: { a, _ in a })
            o["history"] = history.map { e -> [String: Any] in
                if let r = rawHistory[e.id] { return r }
                var x: [String: Any] = ["id": e.id, "type": e.type, "by": ["name": e.by, "id": e.byId ?? ""] as [String: Any]]
                if let at = e.at { x["at"] = (at.timeIntervalSince1970 * 1000).rounded() }
                for (k, v) in [("from", e.from), ("to", e.to), ("text", e.text), ("name", e.name)] { if let v { x[k] = v } }
                return x
            }
        }
        return o
    }
}

/// Участник общего пространства — для исполнителей задач.
struct SpaceMember: Identifiable, Hashable { let id: String; let name: String; let email: String; var role = ""; var title: String { name.isEmpty ? email : name } }

/// Страница без содержимого — для списков и сайдбара.
struct PageInfo: Identifiable, Hashable {
    let id: String
    let spaceId: String
    var folderId: String?
    var title: String
    var icon: String
    let created: Date
    var updated: Date

    var displayTitle: String { title.isEmpty ? "Без названия" : title }
}

struct PageHit: Identifiable, Hashable {
    var id: String { page.id }
    let page: PageInfo
    let snippet: String
}

/// Схема базы профиля. Одна функция — её же вызывает MCP-сервер, открывая ту же базу из другого процесса.
enum Schema {
    static func migrate(_ db: SQLite) {
        db.exec("""
        CREATE TABLE IF NOT EXISTS spaces(
            id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '', sort REAL NOT NULL DEFAULT 0,
            created REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS folders(
            id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
            parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
            name TEXT NOT NULL, sort REAL NOT NULL DEFAULT 0, created REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS pages(
            id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
            folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
            title TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL DEFAULT '', plain TEXT NOT NULL DEFAULT '',
            created REAL NOT NULL DEFAULT 0, updated REAL NOT NULL DEFAULT 0, sort REAL NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS pages_updated ON pages(updated DESC);
        CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
            title, plain, content='pages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
        CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
            INSERT INTO pages_fts(rowid, title, plain) VALUES (new.rowid, new.title, new.plain); END;
        CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
            INSERT INTO pages_fts(pages_fts, rowid, title, plain) VALUES('delete', old.rowid, old.title, old.plain); END;
        CREATE TRIGGER IF NOT EXISTS pages_au AFTER UPDATE OF title, plain ON pages BEGIN
            INSERT INTO pages_fts(pages_fts, rowid, title, plain) VALUES('delete', old.rowid, old.title, old.plain);
            INSERT INTO pages_fts(rowid, title, plain) VALUES (new.rowid, new.title, new.plain); END;
        CREATE TABLE IF NOT EXISTS widgets(
            id TEXT PRIMARY KEY, kind TEXT NOT NULL, span INTEGER NOT NULL DEFAULT 1,
            config TEXT NOT NULL DEFAULT '', sort REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS mail_accounts(
            id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL,
            imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, smtp_host TEXT NOT NULL DEFAULT '',
            smtp_port INTEGER NOT NULL DEFAULT 465, username TEXT NOT NULL, created REAL NOT NULL DEFAULT 0,
            last_sync REAL NOT NULL DEFAULT 0, last_uid INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS mail_messages(
            id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
            uid INTEGER NOT NULL, from_name TEXT NOT NULL DEFAULT '', from_addr TEXT NOT NULL DEFAULT '',
            subject TEXT NOT NULL DEFAULT '', date REAL NOT NULL DEFAULT 0, snippet TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 0, UNIQUE(account_id, uid));
        CREATE INDEX IF NOT EXISTS mail_date ON mail_messages(date DESC);
        CREATE TABLE IF NOT EXISTS mail_folders(
            id TEXT PRIMARY KEY, name TEXT NOT NULL, sort REAL NOT NULL DEFAULT 0, created REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS cal_accounts(
            id TEXT PRIMARY KEY, email TEXT NOT NULL, provider TEXT NOT NULL, server TEXT NOT NULL,
            username TEXT NOT NULL, created REAL NOT NULL DEFAULT 0, last_sync REAL NOT NULL DEFAULT 0,
            error TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS cal_events(
            account_id TEXT NOT NULL REFERENCES cal_accounts(id) ON DELETE CASCADE, uid TEXT NOT NULL,
            calendar TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
            start REAL NOT NULL, end REAL NOT NULL, all_day INTEGER NOT NULL DEFAULT 0,
            location TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', UNIQUE(account_id, uid, start));
        CREATE INDEX IF NOT EXISTS cal_start ON cal_events(start);
        CREATE TABLE IF NOT EXISTS integrations(
            id TEXT PRIMARY KEY, kind TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}',
            enabled INTEGER NOT NULL DEFAULT 1, created REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS mcp_log(
            id INTEGER PRIMARY KEY, ts REAL NOT NULL, client TEXT NOT NULL DEFAULT '', tool TEXT NOT NULL,
            summary TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL DEFAULT 1);
        """)
        // Участники встреч — для подписей в саммари записанных встреч.
        db.exec("ALTER TABLE cal_events ADD COLUMN attendees TEXT NOT NULL DEFAULT ''")
        // Локальные папки писем появились позже: колонку добавляем отдельно, «уже есть» — не ошибка.
        db.exec("ALTER TABLE mail_messages ADD COLUMN folder_id TEXT REFERENCES mail_folders(id) ON DELETE SET NULL")
        db.exec("CREATE INDEX IF NOT EXISTS mail_folder ON mail_messages(folder_id)")
        // Оформление ящика: эмодзи и цветовая метка.
        db.exec("ALTER TABLE mail_accounts ADD COLUMN icon TEXT NOT NULL DEFAULT ''")
        db.exec("ALTER TABLE mail_accounts ADD COLUMN color TEXT NOT NULL DEFAULT ''")
        // Обложка страницы — JSON: градиент из галереи, ссылка или файл из папки covers профиля.
        db.exec("ALTER TABLE pages ADD COLUMN cover TEXT NOT NULL DEFAULT ''")
        // Проекты: корневые папки с кодом задач; тип пространства (личное, общее, хранилище встреч).
        db.exec("ALTER TABLE folders ADD COLUMN kind TEXT NOT NULL DEFAULT 'folder'")
        db.exec("ALTER TABLE folders ADD COLUMN code TEXT NOT NULL DEFAULT ''")
        db.exec("ALTER TABLE folders ADD COLUMN icon TEXT NOT NULL DEFAULT ''")
        db.exec("ALTER TABLE folders ADD COLUMN icon_image TEXT NOT NULL DEFAULT ''")
        // Настройки проекта из веба (типы, статусы, пути, роли) — не синхронизируются обратно, триггер их не видит.
        db.exec("ALTER TABLE folders ADD COLUMN config TEXT NOT NULL DEFAULT ''")
        db.exec("ALTER TABLE spaces ADD COLUMN type TEXT NOT NULL DEFAULT ''")
        db.exec("ALTER TABLE spaces ADD COLUMN icon_image TEXT NOT NULL DEFAULT ''")
        // Триггер синхронизации папок следит и за типом с кодом — пересоздаётся ниже с новым списком колонок.
        db.exec("DROP TRIGGER IF EXISTS sync_folders_u")
        db.exec("DROP TRIGGER IF EXISTS sync_spaces_u")
        // Задачи проектов: JSON записи `task` с сервера, синхронизируются как остальные записи.
        db.exec("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', sort REAL NOT NULL DEFAULT 0)")
        // Календарь Artifact: события из заметок и встреч (page_id — откуда), и куда каждое отправлено в интеграции.
        // cal_calendars — календари подключённых аккаунтов: в них можно записывать.
        db.exec("""
        CREATE TABLE IF NOT EXISTS local_events(
            id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', start REAL NOT NULL, end REAL NOT NULL,
            all_day INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', page_id TEXT NOT NULL DEFAULT '',
            created REAL NOT NULL DEFAULT 0, remote_account TEXT NOT NULL DEFAULT '', remote_calendar TEXT NOT NULL DEFAULT '',
            remote_href TEXT NOT NULL DEFAULT '');
        CREATE INDEX IF NOT EXISTS local_events_start ON local_events(start);
        CREATE TABLE IF NOT EXISTS cal_calendars(
            account_id TEXT NOT NULL REFERENCES cal_accounts(id) ON DELETE CASCADE, url TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', UNIQUE(account_id, url));
        """)
        // Синхронизация с сервером (Data/Sync.swift): триггеры отмечают изменённое в sync_outbox — и из приложения,
        // и из MCP-сервера в другом процессе. Пока применяется пришедшее с сервера, в sync_mute есть строка — триггеры молчат.
        db.exec("""
        CREATE TABLE IF NOT EXISTS sync_outbox(kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(kind, id));
        CREATE TABLE IF NOT EXISTS sync_page_remote(id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_page_base(id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_deleted(kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(kind, id));
        CREATE TABLE IF NOT EXISTS sync_files(id TEXT PRIMARY KEY, size INTEGER NOT NULL DEFAULT 0, modified REAL NOT NULL DEFAULT 0, mime TEXT NOT NULL DEFAULT '', uploaded INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS sync_editor_pending(id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS sync_mute(x INTEGER);
        """)
        for t in SyncCenter.tracked {
            for (event, row) in [("INSERT", "NEW"), ("UPDATE OF \(t.columns)", "NEW"), ("DELETE", "OLD")] {
                let filter = t.filter.map { " AND \(row).\($0)" } ?? ""
                db.exec("""
                CREATE TRIGGER IF NOT EXISTS sync_\(t.table)_\(event.prefix(1).lowercased()) AFTER \(event) ON \(t.table)
                WHEN NOT EXISTS (SELECT 1 FROM sync_mute)\(filter) BEGIN
                    INSERT OR REPLACE INTO sync_outbox(kind, id, seq)
                    VALUES('\(t.kind)', \(row).id, (SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_outbox)); END;
                """)
            }
        }
    }
}

/// Данные одного профиля: пространства, папки, страницы, виджеты. Живёт на главном потоке.
@MainActor
final class Library: ObservableObject {
    let db: SQLite
    let directory: URL

    @Published private(set) var spaces: [Space] = []
    @Published private(set) var folders: [Folder] = []
    @Published private(set) var pages: [PageInfo] = []
    @Published private(set) var widgets: [Widget] = []
    @Published private(set) var tasks: [TaskItem] = []
    /// Страницы, которые только что пришли с сервера изменёнными, — открытый редактор перечитывает их.
    var prepareRemoteEditors: [String: () async -> Bool] = [:]
    var finishRemoteEditors: [String: (Bool) -> Void] = [:]
    let remoteEdits = PassthroughSubject<Set<String>, Never>()

    init(directory: URL) throws {
        self.directory = directory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        db = try SQLite(path: directory.appendingPathComponent("saturn.sqlite").path)
        Schema.migrate(db)
        // Словаря имён больше нет — сохранённые в нём фамилии удаляем.
        db.run("DELETE FROM settings WHERE key = ?", ["meetings.glossary"])
        // Раздела «Новости» больше нет — его виджеты убираем.
        db.run("DELETE FROM widgets WHERE kind = ?", ["news"])
        if db.scalar("SELECT COUNT(*) FROM spaces") == 0 { seed() }
        reload()
    }

    func reload() {
        spaces = db.query("SELECT id, name, icon, type, icon_image FROM spaces ORDER BY sort, created") {
            Space(id: $0.text(0), name: $0.text(1), icon: $0.text(2), type: $0.text(3), iconImage: $0.text(4))
        }
        folders = db.query("SELECT id, space_id, parent_id, name, kind, code, icon, icon_image, config FROM folders ORDER BY sort, name COLLATE NOCASE") {
            Folder(id: $0.text(0), spaceId: $0.text(1), parentId: $0.optText(2), name: $0.text(3), kind: $0.text(4), code: $0.text(5), icon: $0.text(6), iconImage: $0.text(7), config: $0.text(8))
        }
        pages = db.query("SELECT id, space_id, folder_id, title, icon, created, updated FROM pages ORDER BY sort, created") {
            PageInfo(id: $0.text(0), spaceId: $0.text(1), folderId: $0.optText(2), title: $0.text(3), icon: $0.text(4),
                     created: $0.date(5), updated: $0.date(6))
        }
        tasks = db.query("SELECT id, data, sort FROM tasks ORDER BY sort") { row in
            TaskItem(id: row.text(0), json: (try? JSONSerialization.jsonObject(with: Data(row.text(1).utf8))) as? [String: Any] ?? [:], sort: row.double(2))
        }
        // Категория статуса зависит от собственных статусов проекта.
        let configs = Dictionary(folders.filter(\.isProject).map { ($0.id, $0.work) }, uniquingKeysWith: { a, _ in a })
        for i in tasks.indices { tasks[i].category = WorkItems.statusMeta(tasks[i].status, tasks[i].projectId.flatMap { configs[$0] }).cat }
        widgets = db.query("SELECT id, kind, span, config FROM widgets ORDER BY sort") {
            Widget(id: $0.text(0), kind: WidgetKind(rawValue: $0.text(1)) ?? .recent, span: Int($0.int(2)), config: $0.text(3))
        }
    }

    // MARK: - Поиск по дереву

    func space(_ id: String) -> Space? { spaces.first { $0.id == id } }
    func folder(_ id: String) -> Folder? { folders.first { $0.id == id } }
    func page(_ id: String) -> PageInfo? { pages.first { $0.id == id } }

    func folders(in space: String, parent: String?) -> [Folder] {
        folders.filter { $0.spaceId == space && $0.parentId == parent }
    }

    func pages(in space: String, folder: String?) -> [PageInfo] {
        pages.filter { $0.spaceId == space && $0.folderId == folder && !Self.isHomePage($0.id) }
    }

    // MARK: - Главная страница проекта

    /// Главная проекта — обычная страница в папке проекта с предсказуемым id: созданная на двух устройствах сразу,
    /// она остаётся одной страницей. В списках папки её не показываем — она открывается пунктом «Обзор».
    static func homePageID(_ project: String) -> String { "home-" + project }
    static func isHomePage(_ id: String) -> Bool { id.hasPrefix("home-") }

    /// Главная проекта; при первом открытии создаётся с сеткой виджетов: задачи, прогресс, сроки, отсчёт.
    func homePage(of project: Folder) -> String {
        let id = Self.homePageID(project.id)
        if page(id) != nil { return id }
        let polygon: [String: Any] = ["rows": 7, "widgets": [
            ["id": "w-tasks", "kind": "tasks", "x": 0, "y": 0, "w": 6, "h": 4],
            ["id": "w-progress", "kind": "progress", "x": 6, "y": 0, "w": 3, "h": 2],
            ["id": "w-countdown", "kind": "countdown", "x": 9, "y": 0, "w": 3, "h": 2],
            ["id": "w-deadlines", "kind": "deadlines", "x": 6, "y": 2, "w": 6, "h": 2],
            ["id": "w-folders", "kind": "folders", "x": 0, "y": 4, "w": 12, "h": 3],
        ]]
        let content = Blocks.json([
            ["id": "intro", "type": "paragraph", "data": ["text": "О проекте: цели, сроки, команда. Ниже — сетка виджетов, её можно двигать и дополнять через «/» → Widget Polygon."]],
            ["id": "grid", "type": "polygon", "data": polygon],
            ["id": "after", "type": "paragraph", "data": ["text": ""]],
        ])
        let now = Date()
        db.run("INSERT OR IGNORE INTO pages(id, space_id, folder_id, title, content, plain, created, updated, sort) VALUES(?,?,?,?,?,?,?,?,?)",
               [id, project.spaceId, project.id, project.name, content, Blocks.plain(content), now, now, now.timeIntervalSince1970])
        reload()
        return id
    }

    /// Все страницы внутри папки, включая вложенные.
    func pageCount(folder: String) -> Int {
        pages.filter { $0.folderId == folder }.count + folders.filter { $0.parentId == folder }.reduce(0) { $0 + pageCount(folder: $1.id) }
    }

    func path(of folder: String?) -> [Folder] {
        var out: [Folder] = []
        var id = folder
        while let f = id.flatMap({ self.folder($0) }) {
            out.insert(f, at: 0)
            id = f.parentId
        }
        return out
    }

    var recent: [PageInfo] { pages.sorted { $0.updated > $1.updated } }

    // MARK: - Задачи

    func task(_ id: String) -> TaskItem? { tasks.first { $0.id == id } }

    /// Ключ задачи: SYNT-12; без проекта с кодом или пока сервер не выдал номер — пусто.
    func key(of t: TaskItem) -> String {
        guard let p = t.projectId.flatMap(folder), !p.code.isEmpty, let n = t.number else { return "" }
        return "\(p.code)-\(n)"
    }

    func task(key: String) -> TaskItem? { tasks.first { self.key(of: $0) == key.uppercased() } }

    @discardableResult
    func createTask(_ t: TaskItem) -> TaskItem {
        var t = t
        t.sort = Date().timeIntervalSince1970 * 1000
        saveTask(t)
        return t
    }

    func saveTask(_ t: TaskItem) {
        var t = t
        t.category = WorkItems.statusMeta(t.status, work(of: t)).cat
        // Отметка закрытия ставится при переходе в «Готово»; у задач, закрытых до появления поля, её нет.
        if !t.closed { t.closedAt = nil } else if task(t.id)?.closed != true { t.closedAt = Date() }
        let data = (try? JSONSerialization.data(withJSONObject: t.json)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        // Не UPSERT: его ON CONFLICT подменяет «INSERT OR REPLACE» в триггере синхронизации, и повторная правка,
        // пока прошлая ещё не ушла на сервер, падала на UNIQUE в sync_outbox и не сохранялась.
        if db.run("UPDATE tasks SET data = ?, sort = ? WHERE id = ?", [data, t.sort, t.id]) == 0 {
            db.run("INSERT INTO tasks(id, data, sort) VALUES(?,?,?)", [t.id, data, t.sort])
        }
        reload()
    }

    /// Сохранённые фильтры задач проекта (listViews): запись проекта на сервере дополняется этим полем,
    /// остальные настройки проекта не трогаются; локальная копия обновляется сразу.
    func saveListViews(_ project: Folder, _ views: [[String: Any]], token: String) async throws {
        _ = try await SaturnServer.json("POST", "v1/w/sync", ["ops": [["kind": "folder", "id": project.id,
            "data": ["spaceId": project.spaceId, "type": "project", "listViews": views] as [String: Any]]]], token: token)
        var config = (try? JSONSerialization.jsonObject(with: Data((folder(project.id)?.config ?? "").utf8))) as? [String: Any] ?? [:]
        config["listViews"] = views
        let raw = (try? JSONSerialization.data(withJSONObject: config)).map { String(decoding: $0, as: UTF8.self) } ?? ""
        db.run("UPDATE folders SET config = ? WHERE id = ?", [raw, project.id])
        reload()
    }

    /// Записывает настройки проекта на сервер (он проверяет их и отвечает ошибкой, если схема неверна) и обновляет локальную копию.
    /// Остальные поля записи проекта не трогаются — сервер сливает присланное с сохранённым.
    func saveProjectConfig(_ project: Folder, _ patch: [String: Any], token: String) async throws {
        var data = patch
        data["spaceId"] = project.spaceId
        data["type"] = "project"
        _ = try await SaturnServer.json("POST", "v1/w/sync", ["ops": [["kind": "folder", "id": project.id, "data": data]]], token: token)
        var config = (try? JSONSerialization.jsonObject(with: Data((folder(project.id)?.config ?? "").utf8))) as? [String: Any] ?? [:]
        for (k, v) in patch { config[k] = v }
        let raw = (try? JSONSerialization.data(withJSONObject: config)).map { String(decoding: $0, as: UTF8.self) } ?? ""
        db.run("UPDATE folders SET config = ? WHERE id = ?", [raw, project.id])
        // Сервер приводит настройки к своему виду (чистит ссылки, раскладку) — при ближайшей синхронизации берём его версию.
        setSetting("sync.projectConfig", "0")
        reload()
    }

    /// Настройки проекта задачи (типы, статусы, пути).
    func work(of t: TaskItem) -> WorkItems.Project? { t.projectId.flatMap(folder).map(\.work) }

    /// Можно менять настройки и любые переходы: владелец пространства, Архитектор или Модератор.
    func isManager(space: String, me: String?) -> Bool {
        if setting("sync.shared.\(space)") != "1" { return true }
        return ["architect", "moderator"].contains(members(of: space).first { $0.id == me }?.role ?? "")
    }

    func deleteTask(_ id: String) { db.run("DELETE FROM tasks WHERE id = ?", [id]); reload() }

    /// Участники общих пространств — приходят с сервера при синхронизации.
    func members(of space: String) -> [SpaceMember] {
        guard let raw = setting("sync.members"), let all = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: [[String: Any]]] else { return [] }
        return (all[space] ?? []).map { SpaceMember(id: $0["id"] as? String ?? "", name: $0["name"] as? String ?? "", email: $0["email"] as? String ?? "", role: $0["role"] as? String ?? "") }
    }

    // MARK: - Проекты

    func projects(in space: String) -> [Folder] { folders.filter { $0.spaceId == space && $0.isProject } }

    /// Проект, в котором лежит папка (корень цепочки папок), или nil.
    func project(of folder: String?) -> Folder? {
        guard let root = path(of: folder).first, root.isProject else { return nil }
        return root
    }

    /// Папка со всеми вложенными: id для подсчёта того, что удалится вместе с ней.
    func folderTree(_ id: String) -> [String] {
        var ids = [id]
        var i = 0
        while i < ids.count { ids += folders.filter { $0.parentId == ids[i] }.map(\.id); i += 1 }
        return ids
    }

    @discardableResult
    func createProject(space: String, name: String, code: String) -> String {
        let id = UUID().uuidString
        db.run("INSERT INTO folders(id, space_id, parent_id, name, kind, code, created) VALUES(?,?,?,?,?,?,?)",
               [id, space, nil, name, "project", code.uppercased(), Date()])
        reload()
        return id
    }

    func setProjectAvatar(_ id: String, icon: String = "", image: String = "") {
        db.run("UPDATE folders SET icon = ?, icon_image = ? WHERE id = ? AND kind = 'project'", [icon, image, id])
        reload()
    }

    func setProjectCode(_ id: String, _ code: String) {
        db.run("UPDATE folders SET code = ? WHERE id = ? AND kind = 'project'", [code.uppercased(), id]); reload()
    }

    /// Перенос папки внутрь другой папки того же пространства; проект остаётся в корне, папка — не внутрь себя.
    func move(folder id: String, parent: String?) {
        guard let f = folder(id), !f.isProject else { return }
        if let parent, folderTree(id).contains(parent) { return }
        db.run("UPDATE folders SET parent_id = ? WHERE id = ?", [parent, id]); reload()
    }

    private static let translit: [Character: String] = [
        "а": "A", "б": "B", "в": "V", "г": "G", "д": "D", "е": "E", "ё": "E", "ж": "ZH", "з": "Z", "и": "I", "й": "Y", "к": "K",
        "л": "L", "м": "M", "н": "N", "о": "O", "п": "P", "р": "R", "с": "S", "т": "T", "у": "U", "ф": "F", "х": "KH", "ц": "TS",
        "ч": "CH", "ш": "SH", "щ": "SCH", "ъ": "", "ы": "Y", "ь": "", "э": "E", "ю": "YU", "я": "YA",
    ]

    /// Варианты кода задач по названию проекта — как в вебе (store.js suggestCodes): «Карат» → KART, KRT, KARA…
    func suggestCodes(_ name: String, space: String, except: String? = nil) -> [String] {
        let latin = name.lowercased().map { Self.translit[$0] ?? String($0).uppercased() }.joined()
            .map { $0.isASCII && ($0.isLetter || $0.isNumber) ? String($0) : " " }.joined()
        let words = latin.split(separator: " ").map(String.init)
        guard !words.isEmpty else { return [] }
        let all = words.joined()
        let vowels = Set("AEIOUY")
        let consonants = { (w: String) in String(w.prefix(1)) + w.dropFirst().filter { !vowels.contains($0) } }
        var out: [String] = []
        if words.count > 1 {
            out.append(String(words.map { $0.prefix(1) }.joined().prefix(5)))
            out.append(String((String(words[0].prefix(2)) + words.dropFirst().map { $0.prefix(1) }.joined()).prefix(5)))
        }
        out.append(String(all.prefix(3)) + String(all.dropFirst(3).filter { !vowels.contains($0) }.prefix(1)))
        out += [String(consonants(all).prefix(4)), String(all.prefix(4)), String(consonants(all).prefix(3)), String(all.prefix(5))]
        let taken = Set(projects(in: space).filter { $0.id != except }.map(\.code))
        var result: [String] = []
        for c in out where Self.validCode(c) && !taken.contains(c) && !result.contains(c) { result.append(c) }
        var n = 2
        while result.count < 3 && n < 10 {
            let c = String((String(consonants(all).prefix(3)) + "\(n)").prefix(5))
            if Self.validCode(c) && !taken.contains(c) && !result.contains(c) { result.append(c) }
            n += 1
        }
        return Array(result.prefix(4))
    }

    static func validCode(_ c: String) -> Bool {
        c.range(of: "^[A-Z][A-Z0-9]{1,4}$", options: .regularExpression) != nil
    }

    // MARK: - Пространства

    @discardableResult
    func createSpace(name: String, icon: String = "", type: String = "personal") -> String {
        let id = UUID().uuidString
        let sort = (db.query("SELECT MAX(sort) FROM spaces") { $0.double(0) }.first ?? 0) + 1
        db.run("INSERT INTO spaces(id, name, icon, sort, created, type) VALUES(?,?,?,?,?,?)", [id, name, icon, sort, Date(), type])
        reload()
        return id
    }

    func renameSpace(_ id: String, to name: String) {
        db.run("UPDATE spaces SET name = ? WHERE id = ?", [name, id]); reload()
    }

    func setSpaceIcon(_ id: String, _ icon: String) {
        db.run("UPDATE spaces SET icon = ?, icon_image = '' WHERE id = ?", [icon, id]); reload()
    }

    func setSpaceIconImage(_ id: String, _ dataURI: String) {
        db.run("UPDATE spaces SET icon_image = ? WHERE id = ?", [dataURI, id]); reload()
    }

    func setSpaceType(_ id: String, _ type: String) {
        db.run("UPDATE spaces SET type = ? WHERE id = ?", [type, id]); reload()
    }

    func deleteSpace(_ id: String) {
        guard setting("sync.shared.\(id)") != "1" else { return }
        db.run("DELETE FROM spaces WHERE id = ?", [id]); reload()
    }

    // MARK: - Папки

    @discardableResult
    func createFolder(space: String, parent: String?, name: String = "Новая папка") -> String {
        let id = UUID().uuidString
        db.run("INSERT INTO folders(id, space_id, parent_id, name, created) VALUES(?,?,?,?,?)", [id, space, parent, name, Date()])
        reload()
        return id
    }

    func renameFolder(_ id: String, to name: String) {
        db.run("UPDATE folders SET name = ? WHERE id = ?", [name, id]); reload()
    }

    func deleteFolder(_ id: String) {
        db.run("DELETE FROM folders WHERE id = ?", [id]); reload()
    }

    // MARK: - Страницы

    @discardableResult
    func createPage(space: String, folder: String?, title: String = "", content: String = "") -> String {
        let id = UUID().uuidString
        let now = Date()
        db.run("INSERT INTO pages(id, space_id, folder_id, title, content, plain, created, updated, sort) VALUES(?,?,?,?,?,?,?,?,?)",
               [id, space, folder, title, content, Blocks.plain(content), now, now, now.timeIntervalSince1970])
        reload()
        return id
    }

    func content(of page: String) -> String {
        db.query("SELECT content FROM pages WHERE id = ?", [page]) { $0.text(0) }.first ?? ""
    }

    func saveContent(_ page: String, _ content: String) {
        db.run("UPDATE pages SET content = ?, plain = ?, updated = ? WHERE id = ?", [content, Blocks.plain(content), Date(), page])
        touch(page)
    }

    func setTitle(_ page: String, _ title: String) {
        db.run("UPDATE pages SET title = ?, updated = ? WHERE id = ?", [title, Date(), page])
        touch(page)
    }

    /// Страницы записей встреч — в их тексте путь к папке «meetings/<id>». В дереве их нет: у встреч свой раздел.
    func meetingPageIDs() -> Set<String> {
        Set(db.query("SELECT id FROM pages WHERE plain LIKE '%/meetings/%'") { $0.text(0) })
    }

    /// Страница, в тексте которой встречается `text`.
    func page(containing text: String) -> String? {
        db.query("SELECT id FROM pages WHERE plain LIKE ?", ["%" + text + "%"]) { $0.text(0) }.first
    }

    func setIcon(_ page: String, _ icon: String) {
        db.run("UPDATE pages SET icon = ?, updated = ? WHERE id = ?", [icon, Date(), page])
        touch(page)
    }

    /// Своё изображение обложки лежит здесь; в базе — только имя файла.
    var coversDirectory: URL { directory.appendingPathComponent("covers", isDirectory: true) }
    /// Файлы блоков «Изображение», «Видео», «Аудио», «Файл» — в базе только имена.
    var mediaDirectory: URL { directory.appendingPathComponent("media", isDirectory: true) }

    func cover(of page: String) -> String {
        db.query("SELECT cover FROM pages WHERE id = ?", [page]) { $0.text(0) }.first ?? ""
    }

    func setCover(_ page: String, _ cover: String) {
        let old = Self.coverFile(self.cover(of: page))
        db.run("UPDATE pages SET cover = ?, updated = ? WHERE id = ?", [cover, Date(), page])
        touch(page)
        // Прежняя картинка больше никому не нужна.
        if let old, old != Self.coverFile(cover) {
            try? FileManager.default.removeItem(at: coversDirectory.appendingPathComponent(old))
        }
    }

    static func coverFile(_ cover: String) -> String? {
        guard let data = cover.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              obj["kind"] as? String == "image", let file = obj["file"] as? String, !file.contains("/") else { return nil }
        return file
    }

    func move(page: String, space: String, folder: String?) {
        db.run("UPDATE pages SET space_id = ?, folder_id = ? WHERE id = ?", [space, folder, page]); reload()
    }

    func deletePage(_ id: String) {
        if let file = Self.coverFile(cover(of: id)) { try? FileManager.default.removeItem(at: coversDirectory.appendingPathComponent(file)) }
        db.run("DELETE FROM pages WHERE id = ?", [id]); reload()
    }

    /// Обновляет одну страницу в памяти, не перечитывая всю базу на каждое нажатие клавиши.
    private func touch(_ id: String) {
        guard let i = pages.firstIndex(where: { $0.id == id }),
              let fresh = db.query("SELECT title, icon, updated FROM pages WHERE id = ?", [id], {
                  ($0.text(0), $0.text(1), $0.date(2))
              }).first else { return }
        pages[i].title = fresh.0
        pages[i].icon = fresh.1
        pages[i].updated = fresh.2
    }

    func search(_ text: String) -> [PageHit] {
        let terms = text.split(whereSeparator: \.isWhitespace).map { "\"\($0.replacingOccurrences(of: "\"", with: ""))\"*" }
        guard !terms.isEmpty else { return [] }
        let ids = db.query("""
            SELECT p.id, snippet(pages_fts, 1, '⟦', '⟧', '…', 14) FROM pages_fts
            JOIN pages p ON p.rowid = pages_fts.rowid
            WHERE pages_fts MATCH ? ORDER BY bm25(pages_fts, 4.0, 1.0) LIMIT 40
            """, [terms.joined(separator: " ")]) { ($0.text(0), $0.text(1)) }
        return ids.compactMap { id, snippet in page(id).map { PageHit(page: $0, snippet: snippet) } }
    }

    // MARK: - Настройки профиля (ключ-значение)

    func setting(_ key: String) -> String? {
        db.query("SELECT value FROM settings WHERE key = ?", [key]) { $0.text(0) }.first
    }

    func setSetting(_ key: String, _ value: String?) {
        if let value { db.run("INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)", [key, value]) } else {
            db.run("DELETE FROM settings WHERE key = ?", [key])
        }
        objectWillChange.send()
    }

    // MARK: - Виджеты

    func addWidget(_ kind: WidgetKind, size: WidgetSize? = nil, style: DashboardWidgetStyle = .color) {
        let sort = (db.query("SELECT MAX(sort) FROM widgets") { $0.double(0) }.first ?? 0) + 1
        db.run("INSERT INTO widgets(id, kind, span, config, sort) VALUES(?,?,?,?,?)",
               [UUID().uuidString, kind.rawValue, (size ?? kind.defaultSize).rawValue, style.rawValue, sort])
        reload()
    }

    func removeWidget(_ id: String) {
        db.run("DELETE FROM widgets WHERE id = ?", [id]); reload()
    }

    func setWidgetSize(_ id: String, _ size: WidgetSize) {
        db.run("UPDATE widgets SET span = ? WHERE id = ?", [size.rawValue, id]); reload()
    }

    /// У «Своей метрики» в config лежит JSON настроек — стиль меняется внутри него.
    private func styled(_ w: Widget, _ style: DashboardWidgetStyle) -> String {
        guard w.kind == .metric else { return style.rawValue }
        var c = MetricConfig(w.config)
        c.style = style.rawValue
        return c.json
    }

    func setWidgetStyle(_ id: String, _ style: DashboardWidgetStyle) {
        guard let w = widgets.first(where: { $0.id == id }) else { return }
        db.run("UPDATE widgets SET config = ? WHERE id = ?", [styled(w, style), id]); reload()
    }

    func setAllWidgetsStyle(_ style: DashboardWidgetStyle) {
        for w in widgets { db.run("UPDATE widgets SET config = ? WHERE id = ?", [styled(w, style), w.id]) }
        reload()
    }

    /// Новая «Своя метрика» или правка существующей (id) — настройки и размер.
    func saveMetric(_ id: String?, config: MetricConfig, size: WidgetSize) {
        if let id {
            db.run("UPDATE widgets SET config = ?, span = ? WHERE id = ?", [config.json, size.rawValue, id])
        } else {
            let sort = (db.query("SELECT MAX(sort) FROM widgets") { $0.double(0) }.first ?? 0) + 1
            db.run("INSERT INTO widgets(id, kind, span, config, sort) VALUES(?,?,?,?,?)", [UUID().uuidString, WidgetKind.metric.rawValue, size.rawValue, config.json, sort])
        }
        reload()
    }

    /// Порядок после перетаскивания в редакторе сетки.
    func reorderWidgets(_ ids: [String]) {
        let byID = Dictionary(uniqueKeysWithValues: widgets.map { ($0.id, $0) })
        let list = ids.compactMap { byID[$0] } + widgets.filter { !ids.contains($0.id) }
        saveWidgetOrder(list)
    }

    private func saveWidgetOrder(_ list: [Widget]) {
        db.transaction {
            for (index, widget) in list.enumerated() {
                db.run("UPDATE widgets SET sort = ? WHERE id = ?", [Double(index), widget.id])
            }
        }
        reload()
    }

    // MARK: - Первый запуск

    private func seed() {
        let space = createSpace(name: "Личное", icon: "🪐")
        let ideas = createFolder(space: space, parent: nil, name: "Идеи")
        createPage(space: space, folder: nil, title: "Добро пожаловать в Artifact", content: Blocks.welcome)
        createPage(space: space, folder: ideas, title: "Список чтения", content: Blocks.json([
            ["type": "list", "data": ["style": "checklist", "meta": [:], "items": [
                ["content": "Добавить первую книгу", "meta": ["checked": false], "items": []],
            ]]],
        ]))
        createSpace(name: "Работа", icon: "💼")
        for kind in WidgetKind.defaults { addWidget(kind, size: .standard, style: .color) }
        if let id = pages.first(where: { $0.title.hasPrefix("Добро") })?.id {
            db.run("UPDATE pages SET icon = '👋' WHERE id = ?", [id])
        }
        reload()
    }
}
