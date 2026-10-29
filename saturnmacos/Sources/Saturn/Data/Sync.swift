import Foundation

/// Синхронизация базы профиля с сервером Saturn — тем же, где живут данные веб-версии (saturnadmin/src/workspace.ts):
/// пространства, папки, страницы, почтовые ящики, календари и модели.
///
/// Что поменялось здесь, отмечают триггеры в `sync_outbox` (`Schema.migrate`); раз в несколько секунд это уходит
/// на сервер (`POST /v1/w/sync`), а с сервера забирается всё, что изменилось с прошлого раза (`GET /v1/w/changes`).
/// Страница, изменённая в двух местах, достаётся более поздней правке. Пароли ящиков и ключи моделей уходят
/// на сервер (там они зашифрованы), а добавленные в вебе — забираются в Связку ключей (`/v1/w/secrets/reveal`).
/// Письма, события календаря, виджеты и настройки не синхронизируются: каждое устройство держит их само.
@MainActor
final class SyncCenter: ObservableObject {
    /// Таблицы, за которыми следят триггеры: вид записи на сервере, таблица, значимые колонки, фильтр строк.
    nonisolated static let tracked: [(kind: String, table: String, columns: String, filter: String?)] = [
        ("space", "spaces", "name, icon, sort", nil),
        ("folder", "folders", "space_id, parent_id, name, sort", nil),
        ("page", "pages", "title, icon, content, cover, space_id, folder_id, sort", nil),
        ("mailAccount", "mail_accounts", "email, name, provider, imap_host, imap_port, smtp_host, smtp_port, username, icon, color", nil),
        ("calAccount", "cal_accounts", "email, provider, server, username", nil),
        ("model", "integrations", "kind, config", "kind LIKE 'model:%'"),
    ]

    struct Auth { let token: String; let user: String }
    /// Что пришло с сервера — кому перечитать данные.
    struct Applied { var mail = false, calendars = false, models = false }

    @Published private(set) var lastSync: Date?
    @Published private(set) var error: String?
    var onApplied: ((Applied) -> Void)?

    private var library: Library?
    private var profileID = ""
    private var auth: () -> Auth? = { nil }
    private var timer: Timer?
    private var running = false
    private var lastPull = Date.distantPast

    func attach(library: Library, profile: String, auth: @escaping () -> Auth?) {
        self.library = library
        profileID = profile
        self.auth = auth
        lastPull = .distantPast
        lastSync = nil
        error = nil
        timer?.invalidate()
        // Свои правки уходят через несколько секунд, чужие забираются раз в 20 секунд (и при возврате в Saturn).
        timer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        tick()
    }

    /// `force` — забрать изменения с сервера сейчас, не дожидаясь очереди.
    func tick(force: Bool = false) {
        guard !running, let library, let auth = auth() else { return }
        let scope = "\(AccountAPI.server.absoluteString)#\(auth.user)"
        let first = library.setting("sync.scope") != scope
        let pending = library.db.scalar("SELECT COUNT(*) FROM sync_outbox") > 0
        guard first || pending || force || Date().timeIntervalSince(lastPull) > 20 else { return }
        running = true
        Task {
            defer { running = false }
            do {
                if first {
                    try await firstSync(auth.token, scope: scope)
                } else {
                    try await push(auth.token)
                    if force || Date().timeIntervalSince(lastPull) > 20 { try await pull(auth.token) }
                }
                error = nil
                lastSync = Date()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    // MARK: - Отправка

    private func push(_ token: String) async throws {
        guard let db = library?.db else { return }
        // Пачками: страницы бывают большими, а сервер принимает до 8 МБ за раз.
        for _ in 0..<20 {
            let rows = db.query("SELECT kind, id, seq FROM sync_outbox ORDER BY seq LIMIT 100") { ($0.text(0), $0.text(1), $0.int(2)) }
            if rows.isEmpty { return }
            var ops: [[String: Any]] = [], size = 0, sent: [(String, String, Int64)] = []
            for (kind, id, seq) in rows {
                let op = payload(kind, id) ?? ["kind": kind, "id": id, "deleted": true]
                size += ((op["data"] as? [String: Any])?["content"] as? String)?.utf8.count ?? 0
                if !sent.isEmpty, size > 4_000_000 { break }
                ops.append(op)
                sent.append((kind, id, seq))
            }
            _ = try await request("POST", "v1/w/sync", ["ops": ops], token: token)
            for (kind, id, _) in sent where kind == "mailAccount" || kind == "calAccount" || kind == "model" {
                try await pushSecret(kind, id, token: token)
            }
            // Если запись успели поменять, пока шёл запрос, её seq вырос — она уйдёт следующей пачкой.
            db.transaction {
                for (kind, id, seq) in sent { db.run("DELETE FROM sync_outbox WHERE kind = ? AND id = ? AND seq = ?", [kind, id, seq]) }
            }
        }
    }

    /// Запись в том виде, в каком её хранит сервер; nil — её здесь больше нет.
    private func payload(_ kind: String, _ id: String) -> [String: Any]? {
        guard let db = library?.db else { return nil }
        let ms = { (d: Double) in (d * 1000).rounded() }
        func op(_ data: [String: Any], sort: Double? = nil) -> [String: Any] {
            var o: [String: Any] = ["kind": kind, "id": id, "data": data]
            if let sort { o["sort"] = sort }
            return o
        }
        switch kind {
        case "space":
            return db.query("SELECT name, icon, sort FROM spaces WHERE id = ?", [id]) {
                op(["name": $0.text(0), "icon": $0.text(1)], sort: $0.double(2))
            }.first
        case "folder":
            return db.query("SELECT space_id, parent_id, name, sort FROM folders WHERE id = ?", [id]) {
                op(["spaceId": $0.text(0), "parentId": $0.optText(1) ?? NSNull(), "name": $0.text(2)], sort: $0.double(3))
            }.first
        case "page":
            return db.query("SELECT space_id, folder_id, title, icon, cover, content, sort, created, updated FROM pages WHERE id = ?", [id]) {
                op(["spaceId": $0.text(0), "folderId": $0.optText(1) ?? NSNull(), "title": $0.text(2), "icon": $0.text(3),
                    "cover": $0.text(4), "content": $0.text(5), "sort": $0.double(6), "created": ms($0.double(7)), "updated": ms($0.double(8))])
            }.first
        case "mailAccount":
            return db.query("""
                SELECT email, name, provider, imap_host, imap_port, smtp_host, smtp_port, username, icon, color, created
                FROM mail_accounts WHERE id = ?
                """, [id]) {
                op(["email": $0.text(0), "name": $0.text(1), "provider": $0.text(2), "imapHost": $0.text(3), "imapPort": $0.int(4),
                    "smtpHost": $0.text(5), "smtpPort": $0.int(6), "username": $0.text(7), "icon": $0.text(8), "color": $0.text(9),
                    "created": ms($0.double(10))])
            }.first
        case "calAccount":
            return db.query("SELECT email, provider, server, username, created FROM cal_accounts WHERE id = ?", [id]) {
                op(["email": $0.text(0), "provider": $0.text(1), "server": $0.text(2), "username": $0.text(3), "created": ms($0.double(4))])
            }.first
        case "model":
            return db.query("SELECT kind, config, created FROM integrations WHERE id = ? AND kind LIKE 'model:%'", [id]) { row in
                let config = (try? JSONSerialization.jsonObject(with: Data(row.text(1).utf8))) as? [String: String] ?? [:]
                return op(["provider": String(row.text(0).dropFirst(6)), "model": config["model"] ?? "",
                           "baseURL": config["baseURL"] ?? "", "created": ms(row.double(2))])
            }.first
        default:
            return nil
        }
    }

    /// Ключи в Связке ключей у ящиков, календарей и моделей — как их называют MailCenter, CalendarCenter и Integrations.
    private func secretName(_ kind: String, _ id: String) -> String {
        let folder = ["mailAccount": "mail", "calAccount": "calendar", "model": "model"][kind] ?? kind
        return "\(profileID)/\(folder)/\(id)"
    }

    private func pushSecret(_ kind: String, _ id: String, token: String) async throws {
        guard let value = Keychain.get(secretName(kind, id)), !value.isEmpty, payload(kind, id) != nil else { return }
        let r = try await request("POST", "v1/w/secrets", ["key": "\(kind)/\(id)", "value": value], token: token)
        // Сервер отметил новый пароль — запоминаем отметку, чтобы не забирать свой же пароль обратно.
        if let at = r["secretAt"] as? Double { library?.setSetting("sync.secret.\(kind)/\(id)", String(Int64(at))) }
    }

    // MARK: - Получение

    private func pull(_ token: String) async throws {
        guard let library else { return }
        let since = library.setting("sync.cursor") ?? "0"
        let r = try await request("GET", "v1/w/changes?since=\(since)", nil, token: token)
        lastPull = Date()
        try await apply(r, token: token)
        if let now = r["now"] as? Double { library.setSetting("sync.cursor", String(Int64(now))) }
    }

    /// Применяет изменения с сервера, не будя триггеры. Возвращает «вид/id» всего, что пришло.
    @discardableResult
    private func apply(_ r: [String: Any], token: String) async throws -> Set<String> {
        guard let library else { return [] }
        let db = library.db
        let records = r["records"] as? [[String: Any]] ?? []
        let pages = r["pages"] as? [[String: Any]] ?? []
        let deleted = r["deleted"] as? [[String: Any]] ?? []
        guard !records.isEmpty || !pages.isEmpty || !deleted.isEmpty else { return [] }

        let outbox = Set(db.query("SELECT kind || '/' || id FROM sync_outbox") { $0.text(0) })
        var seen = Set<String>(), edited = Set<String>(), applied = Applied()
        var secrets: [(kind: String, id: String, at: String)] = []
        let sec = { (v: Any?) in Date(timeIntervalSince1970: ((v as? Double) ?? Date().timeIntervalSince1970 * 1000) / 1000) }

        db.transaction {
            db.run("INSERT INTO sync_mute(x) VALUES(1)")

            for d in deleted {
                guard let kind = d["kind"] as? String, let id = d["id"] as? String else { continue }
                switch kind {
                case "page": db.run("DELETE FROM pages WHERE id = ?", [id])
                case "space": db.run("DELETE FROM spaces WHERE id = ?", [id])
                case "folder": db.run("DELETE FROM folders WHERE id = ?", [id])
                case "mailAccount":
                    if db.run("DELETE FROM mail_accounts WHERE id = ?", [id]) > 0 { applied.mail = true }
                case "calAccount":
                    if db.run("DELETE FROM cal_accounts WHERE id = ?", [id]) > 0 { applied.calendars = true }
                case "model":
                    if db.run("DELETE FROM integrations WHERE id = ?", [id]) > 0 { applied.models = true }
                    if library.setting("ai.default") == id { db.run("DELETE FROM settings WHERE key = 'ai.default'") }
                default: continue
                }
                if ["mailAccount", "calAccount", "model"].contains(kind) { Keychain.delete(secretName(kind, id)) }
                db.run("DELETE FROM sync_outbox WHERE kind = ? AND id = ?", [kind, id])
            }

            // Свои неотправленные правки записей важнее пришедших: они уйдут на сервер следующими.
            let byKind = Dictionary(grouping: records.filter { r in
                guard let kind = r["kind"] as? String, let id = r["id"] as? String else { return false }
                seen.insert("\(kind)/\(id)")
                return !outbox.contains("\(kind)/\(id)")
            }) { $0["kind"] as? String ?? "" }

            for s in byKind["space"] ?? [] {
                db.run("""
                    INSERT INTO spaces(id, name, icon, sort, created) VALUES(?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, sort = excluded.sort
                    """, [s["id"] as? String, s["name"] as? String ?? "", s["icon"] as? String ?? "", s["sort"] as? Double ?? 0, Date()])
            }
            // Папки — от корня вглубь: вложенной нужна родительская.
            var folders = byKind["folder"] ?? []
            while !folders.isEmpty {
                let before = folders.count, waiting = Set(folders.compactMap { $0["id"] as? String })
                folders.removeAll { f in
                    let parent = f["parentId"] as? String
                    if let parent, waiting.contains(parent), db.scalar("SELECT COUNT(*) FROM folders WHERE id = ?", [parent]) == 0 { return false }
                    db.run("""
                        INSERT INTO folders(id, space_id, parent_id, name, sort, created) VALUES(?,?,?,?,?,?)
                        ON CONFLICT(id) DO UPDATE SET space_id = excluded.space_id, parent_id = excluded.parent_id,
                            name = excluded.name, sort = excluded.sort
                        """, [f["id"] as? String, f["spaceId"] as? String ?? "", parent, f["name"] as? String ?? "", f["sort"] as? Double ?? 0, Date()])
                    return true
                }
                if folders.count == before { break }
            }
            // Сервер трогает запись ящика при каждой проверке почты из веба — почту перечитываем, только если поменялись настройки.
            let mailSettings = { (id: String) in
                db.query("SELECT email, name, provider, imap_host, imap_port, username, icon, color FROM mail_accounts WHERE id = ?", [id]) {
                    row in (0..<8).map { row.text(Int32($0)) }.joined(separator: "\u{1}")
                }.first
            }
            for a in byKind["mailAccount"] ?? [] {
                guard let id = a["id"] as? String else { continue }
                let provider = MailProvider(rawValue: a["provider"] as? String ?? "") ?? .custom
                let before = mailSettings(id)
                db.run("""
                    INSERT INTO mail_accounts(id, email, name, provider, imap_host, imap_port, smtp_host, smtp_port, username, icon, color, created)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name, provider = excluded.provider,
                        imap_host = excluded.imap_host, imap_port = excluded.imap_port, smtp_host = excluded.smtp_host,
                        smtp_port = excluded.smtp_port, username = excluded.username, icon = excluded.icon, color = excluded.color
                    """, [id, a["email"] as? String ?? "", a["name"] as? String ?? "", provider.rawValue, a["imapHost"] as? String ?? "",
                          (a["imapPort"] as? Int) ?? 993, a["smtpHost"] as? String ?? provider.smtp.0, (a["smtpPort"] as? Int) ?? provider.smtp.1,
                          a["username"] as? String ?? "", a["icon"] as? String ?? "", a["color"] as? String ?? "", sec(a["created"])])
                if mailSettings(id) != before { applied.mail = true }
                secrets.append(("mailAccount", id, (a["secretAt"] as? Double).map { String(Int64($0)) } ?? ""))
            }
            let calSettings = { (id: String) in
                db.query("SELECT email, provider, server, username FROM cal_accounts WHERE id = ?", [id]) {
                    row in (0..<4).map { row.text(Int32($0)) }.joined(separator: "\u{1}")
                }.first
            }
            for a in byKind["calAccount"] ?? [] {
                guard let id = a["id"] as? String else { continue }
                let before = calSettings(id)
                db.run("""
                    INSERT INTO cal_accounts(id, email, provider, server, username, created) VALUES(?,?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET email = excluded.email, provider = excluded.provider,
                        server = excluded.server, username = excluded.username
                    """, [id, a["email"] as? String ?? "", a["provider"] as? String ?? "custom", a["server"] as? String ?? "",
                          a["username"] as? String ?? "", sec(a["created"])])
                if calSettings(id) != before { applied.calendars = true }
                secrets.append(("calAccount", id, (a["secretAt"] as? Double).map { String(Int64($0)) } ?? ""))
            }
            for m in byKind["model"] ?? [] {
                guard let id = m["id"] as? String, let provider = ModelProvider(rawValue: m["provider"] as? String ?? "") else { continue }
                let config = (try? JSONSerialization.data(withJSONObject: ["model": m["model"] as? String ?? "", "baseURL": m["baseURL"] as? String ?? ""]))
                    .map { String(decoding: $0, as: UTF8.self) } ?? "{}"
                db.run("""
                    INSERT INTO integrations(id, kind, config, created) VALUES(?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, config = excluded.config
                    """, [id, "model:" + provider.rawValue, config, sec(m["created"])])
                applied.models = true
                if provider.needsKey { secrets.append(("model", id, (m["secretAt"] as? Double).map { String(Int64($0)) } ?? "")) }
            }

            for p in pages {
                guard let id = p["id"] as? String else { continue }
                seen.insert("page/\(id)")
                let updated = sec(p["updated"])
                let local = db.query("SELECT title, icon, cover, content, space_id, folder_id, sort, updated FROM pages WHERE id = ?", [id]) {
                    (title: $0.text(0), icon: $0.text(1), cover: $0.text(2), content: $0.text(3), space: $0.text(4), folder: $0.optText(5),
                     sort: $0.double(6), updated: $0.date(7))
                }.first
                // Здесь правили позже, и правка ещё не ушла — оставляем свою.
                if let local, outbox.contains("page/\(id)"), local.updated >= updated { continue }
                let title = p["title"] as? String ?? "", icon = p["icon"] as? String ?? "", cover = p["cover"] as? String ?? ""
                let content = p["content"] as? String ?? "", space = p["spaceId"] as? String ?? "", folder = p["folderId"] as? String
                let sort = p["sort"] as? Double ?? 0
                if let local, local.title == title, local.icon == icon, local.cover == cover, local.content == content,
                   local.space == space, local.folder == folder, local.sort == sort { continue }
                db.run("""
                    INSERT INTO pages(id, space_id, folder_id, title, icon, cover, content, plain, created, updated, sort)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET space_id = excluded.space_id, folder_id = excluded.folder_id, title = excluded.title,
                        icon = excluded.icon, cover = excluded.cover, content = excluded.content, plain = excluded.plain,
                        updated = excluded.updated, sort = excluded.sort
                    """, [id, space, folder, title, icon, cover, content, Blocks.plain(content), sec(p["created"]), updated, sort])
                db.run("DELETE FROM sync_outbox WHERE kind = 'page' AND id = ?", [id])
                if local.map({ $0.content != content || $0.title != title || $0.icon != icon || $0.cover != cover }) ?? false { edited.insert(id) }
            }

            db.run("DELETE FROM sync_mute")
        }

        // Пароли ящиков и ключи моделей, добавленных или сменённых на другом устройстве.
        for s in secrets {
            let name = secretName(s.kind, s.id)
            let known = library.setting("sync.secret.\(s.kind)/\(s.id)")
            guard Keychain.get(name) == nil || (!s.at.isEmpty && s.at != known) else { continue }
            guard let value = try? await request("POST", "v1/w/secrets/reveal", ["key": "\(s.kind)/\(s.id)"], token: token)["value"] as? String,
                  !value.isEmpty else { continue }
            Keychain.set(value, for: name)
            library.setSetting("sync.secret.\(s.kind)/\(s.id)", s.at)
        }

        library.reload()
        if !edited.isEmpty { library.remoteEdits.send(edited) }
        if applied.mail || applied.calendars || applied.models { onApplied?(applied) }
        return seen
    }

    // MARK: - Первая синхронизация

    /// Первый раз (или другой аккаунт/сервер): забираем всё с сервера, склеиваем одинаковое — стартовые
    /// «Личное» и «Работа», приветствие, тот же ящик, — а остальное своё отправляем на сервер.
    private func firstSync(_ token: String, scope: String) async throws {
        guard let library else { return }
        let db = library.db
        let r = try await request("GET", "v1/w/changes?since=0", nil, token: token)
        lastPull = Date()
        let server = try await apply(r, token: token)
        let fromServer = { (kind: String, id: String) in server.contains("\(kind)/\(id)") }

        db.transaction {
            db.run("INSERT INTO sync_mute(x) VALUES(1)")
            db.run("DELETE FROM sync_outbox")

            // Пространства с тем же названием — одно и то же: содержимое своего переезжает в серверное.
            let spaces = db.query("SELECT id, name FROM spaces") { (id: $0.text(0), name: $0.text(1).lowercased()) }
            for local in spaces where !fromServer("space", local.id) {
                guard let twin = spaces.first(where: { fromServer("space", $0.id) && $0.name == local.name }) else { continue }
                db.run("UPDATE folders SET space_id = ? WHERE space_id = ?", [twin.id, local.id])
                db.run("UPDATE pages SET space_id = ? WHERE space_id = ?", [twin.id, local.id])
                db.run("DELETE FROM spaces WHERE id = ?", [local.id])
            }
            // Папки — так же, сверху вниз, пока находятся пары.
            var merged = true
            while merged {
                merged = false
                let folders = db.query("SELECT id, space_id, parent_id, name FROM folders") {
                    (id: $0.text(0), space: $0.text(1), parent: $0.optText(2), name: $0.text(3).lowercased())
                }
                for local in folders where !fromServer("folder", local.id) {
                    guard let twin = folders.first(where: {
                        fromServer("folder", $0.id) && $0.space == local.space && $0.parent == local.parent && $0.name == local.name
                    }) else { continue }
                    db.run("UPDATE folders SET parent_id = ? WHERE parent_id = ?", [twin.id, local.id])
                    db.run("UPDATE pages SET folder_id = ? WHERE folder_id = ?", [twin.id, local.id])
                    db.run("DELETE FROM folders WHERE id = ?", [local.id])
                    merged = true
                    break
                }
            }
            // Страница-близнец (то же место и название) уходит, если её здесь не трогали или текст тот же.
            let pages = db.query("SELECT id, space_id, folder_id, title, content, created, updated FROM pages") {
                (id: $0.text(0), space: $0.text(1), folder: $0.optText(2), title: $0.text(3), content: $0.text(4),
                 untouched: $0.double(6) - $0.double(5) < 2)
            }
            for local in pages where !fromServer("page", local.id) {
                guard pages.contains(where: {
                    fromServer("page", $0.id) && $0.space == local.space && $0.folder == local.folder && $0.title == local.title
                        && (local.untouched || $0.content == local.content)
                }) else { continue }
                db.run("DELETE FROM pages WHERE id = ?", [local.id])
            }
            // Тот же ящик (по адресу), подключённый и здесь, и в вебе: письма и пароль переходят к серверному.
            let mail = db.query("SELECT id, lower(email), last_sync, last_uid FROM mail_accounts") { ($0.text(0), $0.text(1), $0.double(2), $0.int(3)) }
            for local in mail where !fromServer("mailAccount", local.0) {
                guard let twin = mail.first(where: { fromServer("mailAccount", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("UPDATE mail_messages SET account_id = ? WHERE account_id = ?", [twin.0, local.0])
                db.run("UPDATE mail_accounts SET last_sync = ?, last_uid = ? WHERE id = ?", [local.2, local.3, twin.0])
                db.run("DELETE FROM mail_accounts WHERE id = ?", [local.0])
                adoptSecret("mailAccount", from: local.0, to: twin.0)
            }
            let cals = db.query("SELECT id, lower(email) FROM cal_accounts") { ($0.text(0), $0.text(1)) }
            for local in cals where !fromServer("calAccount", local.0) {
                guard let twin = cals.first(where: { fromServer("calAccount", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("UPDATE local_events SET remote_account = ? WHERE remote_account = ?", [twin.0, local.0])
                db.run("DELETE FROM cal_accounts WHERE id = ?", [local.0])
                adoptSecret("calAccount", from: local.0, to: twin.0)
            }
            let models = db.query("SELECT id, kind, config FROM integrations WHERE kind LIKE 'model:%'") { ($0.text(0), $0.text(1) + $0.text(2)) }
            for local in models where !fromServer("model", local.0) {
                guard let twin = models.first(where: { fromServer("model", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("DELETE FROM integrations WHERE id = ?", [local.0])
                if library.setting("ai.default") == local.0 { db.run("UPDATE settings SET value = ? WHERE key = 'ai.default'", [twin.0]) }
                adoptSecret("model", from: local.0, to: twin.0)
            }

            // Всё остальное своё — на сервер.
            for t in Self.tracked {
                let ids = db.query("SELECT id FROM \(t.table)" + (t.filter.map { " WHERE \($0)" } ?? "")) { $0.text(0) }
                for id in ids where !fromServer(t.kind, id) {
                    db.run("INSERT OR REPLACE INTO sync_outbox(kind, id, seq) VALUES(?, ?, 0)", [t.kind, id])
                }
            }
            db.run("DELETE FROM sync_mute")
        }
        library.reload()
        onApplied?(Applied(mail: true, calendars: true, models: true))

        if let now = r["now"] as? Double { library.setSetting("sync.cursor", String(Int64(now))) }
        library.setSetting("sync.scope", scope)
        try await push(token)
    }

    /// Свой пароль пригодится серверной копии, если на сервере его не оказалось.
    private func adoptSecret(_ kind: String, from local: String, to twin: String) {
        if Keychain.get(secretName(kind, twin)) == nil, let value = Keychain.get(secretName(kind, local)) {
            Keychain.set(value, for: secretName(kind, twin))
        }
        Keychain.delete(secretName(kind, local))
    }

    // MARK: - Сеть

    private func request(_ method: String, _ path: String, _ body: [String: Any]?, token: String) async throws -> [String: Any] {
        guard let url = URL(string: path, relativeTo: AccountAPI.server) else { throw AccountAPI.Failure(message: "Неверный адрес", status: 0) }
        var req = URLRequest(url: url, timeoutInterval: 60)
        req.httpMethod = method
        req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
        req.setValue(AccountAPI.appVersion, forHTTPHeaderField: "X-Saturn-Version")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw AccountAPI.Failure(message: "Нет связи с сервером Saturn", status: 0)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(status) else {
            throw AccountAPI.Failure(message: json["error"] as? String ?? "Сервер ответил \(status)", status: status)
        }
        return json
    }
}
