import Combine
import Foundation

struct Space: Identifiable, Hashable {
    let id: String
    var name: String
    var icon: String
}

struct Folder: Identifiable, Hashable {
    let id: String
    let spaceId: String
    var parentId: String?
    var name: String
}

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
        // Календарь Saturn: события из заметок и встреч (page_id — откуда), и куда каждое отправлено в интеграции.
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
        if db.scalar("SELECT COUNT(*) FROM spaces") == 0 { seed() }
        reload()
    }

    func reload() {
        spaces = db.query("SELECT id, name, icon FROM spaces ORDER BY sort, created") {
            Space(id: $0.text(0), name: $0.text(1), icon: $0.text(2))
        }
        folders = db.query("SELECT id, space_id, parent_id, name FROM folders ORDER BY sort, name COLLATE NOCASE") {
            Folder(id: $0.text(0), spaceId: $0.text(1), parentId: $0.optText(2), name: $0.text(3))
        }
        pages = db.query("SELECT id, space_id, folder_id, title, icon, created, updated FROM pages ORDER BY sort, created") {
            PageInfo(id: $0.text(0), spaceId: $0.text(1), folderId: $0.optText(2), title: $0.text(3), icon: $0.text(4),
                     created: $0.date(5), updated: $0.date(6))
        }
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
        pages.filter { $0.spaceId == space && $0.folderId == folder }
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

    // MARK: - Пространства

    @discardableResult
    func createSpace(name: String, icon: String = "") -> String {
        let id = UUID().uuidString
        let sort = (db.query("SELECT MAX(sort) FROM spaces") { $0.double(0) }.first ?? 0) + 1
        db.run("INSERT INTO spaces(id, name, icon, sort, created) VALUES(?,?,?,?,?)", [id, name, icon, sort, Date()])
        reload()
        return id
    }

    func renameSpace(_ id: String, to name: String) {
        db.run("UPDATE spaces SET name = ? WHERE id = ?", [name, id]); reload()
    }

    func setSpaceIcon(_ id: String, _ icon: String) {
        db.run("UPDATE spaces SET icon = ? WHERE id = ?", [icon, id]); reload()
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

    func setWidgetStyle(_ id: String, _ style: DashboardWidgetStyle) {
        db.run("UPDATE widgets SET config = ? WHERE id = ?", [style.rawValue, id]); reload()
    }

    func setAllWidgetsStyle(_ style: DashboardWidgetStyle) {
        db.run("UPDATE widgets SET config = ?", [style.rawValue]); reload()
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
        createPage(space: space, folder: nil, title: "Добро пожаловать в Saturn", content: Blocks.welcome)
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
