import Foundation

/// `Artifact --mcp` — MCP-сервер по stdio (JSON-RPC построчно). Даёт агентам доступ к базе текущего профиля.
/// Запись разрешается отдельным переключателем на странице «Artifact MCP».
enum MCPServer {
    static let version = "0.2.0"

    static func run() {
        guard let id = AppPaths.currentProfileID ?? AppPaths.loadProfiles().first?.id,
              let db = try? SQLite(path: AppPaths.profileDirectory(id).appendingPathComponent("saturn.sqlite").path) else {
            FileHandle.standardError.write(Data("Artifact: профиль не найден — откройте приложение хотя бы раз.\n".utf8))
            exit(1)
        }
        Schema.migrate(db)
        var client = "agent"
        setvbuf(stdout, nil, _IOLBF, 0)

        while let line = readLine(strippingNewline: true) {
            guard !line.isEmpty, let msg = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }
            let method = msg["method"] as? String ?? ""
            let params = msg["params"] as? [String: Any] ?? [:]
            guard let rid = msg["id"] else { continue } // уведомления без ответа

            switch method {
            case "initialize":
                client = (params["clientInfo"] as? [String: Any])?["name"] as? String ?? client
                reply(rid, result: [
                    "protocolVersion": params["protocolVersion"] as? String ?? "2025-06-18",
                    "capabilities": ["tools": [String: Any]()],
                    "serverInfo": ["name": "artifact", "version": version],
                    "instructions": "Artifact — личная база знаний пользователя: пространства, папки и страницы. Ищите через search, читайте через read_page.",
                ])
            case "ping":
                reply(rid, result: [:])
            case "tools/list":
                reply(rid, result: ["tools": tools])
            case "tools/call":
                let name = params["name"] as? String ?? ""
                let args = params["arguments"] as? [String: Any] ?? [:]
                let (text, ok) = call(name, args, db: db)
                db.run("INSERT INTO mcp_log(ts, client, tool, summary, ok) VALUES(?,?,?,?,?)",
                       [Date(), client, name, summary(name, args), ok])
                db.run("DELETE FROM mcp_log WHERE id < (SELECT MAX(id) - 500 FROM mcp_log)")
                reply(rid, result: ["content": [["type": "text", "text": text]], "isError": !ok])
            default:
                reply(rid, error: ["code": -32601, "message": "Метод не поддерживается: \(method)"])
            }
        }
    }

    // MARK: - Инструменты

    private static let tools: [[String: Any]] = [
        tool("list_spaces", "Список пространств с папками и числом страниц.", [String: Any](), []),
        tool("list_pages", "Страницы пространства или папки (по названию или id). Без аргументов — недавние страницы.",
             ["space": str("Название или id пространства"), "folder": str("Название или id папки")], []),
        tool("search", "Полнотекстовый поиск по страницам. Возвращает id, заголовки и фрагменты.",
             ["query": str("Что искать"), "limit": ["type": "integer", "description": "Сколько результатов (по умолчанию 10)"]], ["query"]),
        tool("read_page", "Содержимое страницы в Markdown.", ["id": str("id страницы")], ["id"]),
        tool("create_page", "Создать страницу из Markdown. Требует разрешения на запись.",
             ["space": str("Название или id пространства"), "title": str("Заголовок"), "markdown": str("Текст в Markdown"),
              "folder": str("Название или id папки (необязательно)")], ["space", "title", "markdown"]),
        tool("append_to_page", "Дописать Markdown в конец страницы. Требует разрешения на запись.",
             ["id": str("id страницы"), "markdown": str("Текст в Markdown")], ["id", "markdown"]),
    ]

    private static func tool(_ name: String, _ description: String, _ props: [String: Any], _ required: [String]) -> [String: Any] {
        ["name": name, "description": description,
         "inputSchema": ["type": "object", "properties": props, "required": required, "additionalProperties": false]]
    }

    private static func str(_ d: String) -> [String: Any] { ["type": "string", "description": d] }

    private static func setting(_ db: SQLite, _ key: String) -> String? {
        db.query("SELECT value FROM settings WHERE key = ?", [key]) { $0.text(0) }.first
    }

    private static func call(_ name: String, _ a: [String: Any], db: SQLite) -> (String, Bool) {
        if setting(db, "mcp.enabled") == "0" { return ("Доступ агентов к Artifact выключен в приложении.", false) }
        let writes = ["create_page", "append_to_page"].contains(name)
        if writes && setting(db, "mcp.write") != "1" {
            return ("Запись запрещена. Пользователь может разрешить её в Artifact → Artifact MCP.", false)
        }
        switch name {
        case "list_spaces":
            let spaces = db.query("SELECT id, name FROM spaces ORDER BY sort") { ($0.text(0), $0.text(1)) }
            let lines = spaces.map { s -> String in
                let n = db.scalar("SELECT COUNT(*) FROM pages WHERE space_id = ?", [s.0])
                let folders = db.query("SELECT name FROM folders WHERE space_id = ? ORDER BY name", [s.0]) { $0.text(0) }
                return "- \(s.1) (id: \(s.0), страниц: \(n))" + (folders.isEmpty ? "" : "\n  папки: " + folders.joined(separator: ", "))
            }
            return (lines.isEmpty ? "Пространств нет." : lines.joined(separator: "\n"), true)

        case "list_pages":
            var sql = "SELECT id, title, updated FROM pages"
            var args: [Any?] = []
            if let f = a["folder"] as? String, let fid = resolve(db, "folders", f) {
                sql += " WHERE folder_id = ?"; args = [fid]
            } else if let s = a["space"] as? String {
                guard let sid = resolve(db, "spaces", s) else { return ("Пространство «\(s)» не найдено.", false) }
                sql += " WHERE space_id = ?"; args = [sid]
            }
            let rows = db.query(sql + " ORDER BY updated DESC LIMIT 50", args) {
                "- \($0.text(1).isEmpty ? "Без названия" : $0.text(1)) (id: \($0.text(0)), изменена \($0.date(2).formatted(.iso8601)))"
            }
            return (rows.isEmpty ? "Страниц нет." : rows.joined(separator: "\n"), true)

        case "search":
            let q = (a["query"] as? String ?? "").split(whereSeparator: \.isWhitespace)
                .map { "\"\($0.replacingOccurrences(of: "\"", with: ""))\"*" }.joined(separator: " ")
            guard !q.isEmpty else { return ("Пустой запрос.", false) }
            let limit = a["limit"] as? Int ?? 10
            let rows = db.query("""
                SELECT p.id, p.title, snippet(pages_fts, 1, '**', '**', '…', 20) FROM pages_fts
                JOIN pages p ON p.rowid = pages_fts.rowid WHERE pages_fts MATCH ? ORDER BY bm25(pages_fts, 4.0, 1.0) LIMIT ?
                """, [q, limit]) { "- \($0.text(1)) (id: \($0.text(0)))\n  \($0.text(2))" }
            return (rows.isEmpty ? "Ничего не найдено." : rows.joined(separator: "\n"), true)

        case "read_page":
            guard let id = a["id"] as? String,
                  let row = db.query("SELECT title, content FROM pages WHERE id = ?", [id], { ($0.text(0), $0.text(1)) }).first else {
                return ("Страница не найдена.", false)
            }
            return ("# \(row.0)\n\n" + Blocks.markdown(row.1), true)

        case "create_page":
            guard let s = a["space"] as? String, let sid = resolve(db, "spaces", s) else { return ("Пространство не найдено.", false) }
            let fid = (a["folder"] as? String).flatMap { resolve(db, "folders", $0) }
            let content = Blocks.json(Blocks.fromMarkdown(a["markdown"] as? String ?? ""))
            let id = UUID().uuidString, now = Date()
            db.run("INSERT INTO pages(id, space_id, folder_id, title, content, plain, created, updated, sort) VALUES(?,?,?,?,?,?,?,?,?)",
                   [id, sid, fid, a["title"] as? String ?? "", content, Blocks.plain(content), now, now, now.timeIntervalSince1970])
            return ("Страница создана, id: \(id)", true)

        case "append_to_page":
            guard let id = a["id"] as? String,
                  let content = db.query("SELECT content FROM pages WHERE id = ?", [id], { $0.text(0) }).first else {
                return ("Страница не найдена.", false)
            }
            let merged = Blocks.json(Blocks.blocks(content) + Blocks.fromMarkdown(a["markdown"] as? String ?? ""))
            db.run("UPDATE pages SET content = ?, plain = ?, updated = ? WHERE id = ?", [merged, Blocks.plain(merged), Date(), id])
            return ("Дописано.", true)

        default:
            return ("Неизвестный инструмент \(name)", false)
        }
    }

    /// id по id или по названию (без учёта регистра).
    private static func resolve(_ db: SQLite, _ table: String, _ key: String) -> String? {
        db.query("SELECT id FROM \(table) WHERE id = ? OR name = ? COLLATE NOCASE LIMIT 1", [key, key]) { $0.text(0) }.first
    }

    private static func summary(_ name: String, _ a: [String: Any]) -> String {
        switch name {
        case "search": return "«\(a["query"] as? String ?? "")»"
        case "create_page": return "«\(a["title"] as? String ?? "")»"
        case "read_page", "append_to_page": return a["id"] as? String ?? ""
        case "list_pages": return (a["folder"] ?? a["space"]) as? String ?? "недавние"
        default: return ""
        }
    }

    // MARK: - JSON-RPC

    private static func reply(_ id: Any, result: [String: Any]) {
        write(["jsonrpc": "2.0", "id": id, "result": result])
    }

    private static func reply(_ id: Any, error: [String: Any]) {
        write(["jsonrpc": "2.0", "id": id, "error": error])
    }

    private static func write(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }
}
