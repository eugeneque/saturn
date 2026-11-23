import Foundation
import UniformTypeIdentifiers

/// Синхронизация базы профиля с сервером Artifact — тем же, где живут данные веб-версии (saturnadmin/src/workspace.ts):
/// пространства, папки, страницы, почтовые ящики, календари и модели.
///
/// Что поменялось здесь, отмечают триггеры в `sync_outbox` (`Schema.migrate`); раз в несколько секунд это уходит
/// на сервер (`POST /v1/w/sync`), а с сервера забирается всё, что изменилось с прошлого раза (`GET /v1/w/changes`).
/// Правки страниц объединяются относительно исходной версии; конфликт остаётся локально до восстановления. Пароли ящиков и ключи моделей уходят
/// на сервер (там они зашифрованы), а добавленные в вебе — забираются в Связку ключей (`/v1/w/secrets/reveal`).
/// Письма, события календаря, виджеты и настройки не синхронизируются: каждое устройство держит их само.
@MainActor
final class SyncCenter: ObservableObject {
    /// Таблицы, за которыми следят триггеры: вид записи на сервере, таблица, значимые колонки, фильтр строк.
    nonisolated static let tracked: [(kind: String, table: String, columns: String, filter: String?)] = [
        ("space", "spaces", "name, icon, sort, type, icon_image", nil),
        ("folder", "folders", "space_id, parent_id, name, sort, kind, code, icon, icon_image", nil),
        ("page", "pages", "title, icon, content, cover, space_id, folder_id, sort", nil),
        ("mailAccount", "mail_accounts", "email, name, provider, imap_host, imap_port, smtp_host, smtp_port, username, icon, color", nil),
        ("calAccount", "cal_accounts", "email, provider, server, username", nil),
        ("model", "integrations", "kind, config", "kind LIKE 'model:%'"),
        ("task", "tasks", "data, sort", nil),
    ]

    struct Auth { let token: String; let user: String }
    /// Что пришло с сервера — кому перечитать данные.
    struct Applied { var mail = false, calendars = false, models = false }

    @Published private(set) var lastSync: Date?
    @Published private(set) var error: String?
    @Published private(set) var pageErrors: [String: String] = [:]
    var onApplied: ((Applied) -> Void)?

    var transport: ((String, String, [String: Any]?) async throws -> [String: Any])?
    /// Бинарные запросы вынесены отдельно: тесты используют настоящий HTTP, не подменяя файловую логику.
    var fileTransport: ((String, String, Data?, String?) async throws -> (data: Data, mime: String))?
    private var library: Library?
    private var profileID = ""
    private var auth: () -> Auth? = { nil }
    private var timer: Timer?
    private var running = false
    private var lastPull = Date.distantPast

    func attach(library: Library, profile: String, auth: @escaping () -> Auth?, startAutomatically: Bool = true) {
        self.library = library
        library.db.exec("DELETE FROM sync_editor_pending")
        profileID = profile
        self.auth = auth
        lastPull = .distantPast
        lastSync = nil
        error = nil
        timer?.invalidate()
        guard startAutomatically else { return }
        // Свои правки уходят через несколько секунд, чужие забираются примерно раз в 4 секунды (и при возврате в Artifact).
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
        guard first || pending || force || Date().timeIntervalSince(lastPull) > 4 else { return }
        running = true
        Task {
            defer { running = false }
            do {
                if first {
                    try await firstSync(auth.token, scope: scope)
                } else {
                    if library.setting("sync.merge.scope") != scope {
                        let initial = try await request("GET", "v1/w/changes?since=0", nil, token: auth.token)
                        try await apply(initial, token: auth.token)
                        library.setSetting("sync.merge.scope", scope)
                    }
                    try await push(auth.token)
                    if force || Date().timeIntervalSince(lastPull) > 4 { try await pull(auth.token) }
                }
                error = nil
                lastSync = Date()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    // MARK: - Отправка

    func push(_ token: String) async throws {
        guard let db = library?.db else { return }
        // Пачками: страницы бывают большими, а сервер принимает до 8 МБ за раз.
        var skipped = Set<String>()
        for _ in 0..<20 {
            let rows = db.query("SELECT kind, id, seq FROM sync_outbox ORDER BY seq") { ($0.text(0), $0.text(1), $0.int(2)) }.filter { !skipped.contains($0.1) }
            if rows.isEmpty { return }
            if let first = rows.first, first.0 == "page", let op = payload("page", first.1), let data = op["data"] as? [String: Any] {
                if db.query("SELECT id FROM sync_editor_pending WHERE id = ?", [first.1], { $0.text(0) }).first != nil { skipped.insert(first.1); continue }
                do {
                    try await pushPage(first.1, seq: first.2, data: data, token: token)
                    pageErrors.removeValue(forKey: first.1)
                } catch let failure as AccountAPI.Failure where [400, 403, 404, 409].contains(failure.status) {
                    pageErrors[first.1] = failure.message
                    skipped.insert(first.1)
                }
                continue
            }
            var ops: [[String: Any]] = [], size = 0, sent: [(String, String, Int64)] = []
            for (kind, id, seq) in rows {
                if kind == "page", payload(kind, id) != nil { break }
                let op = payload(kind, id) ?? ["kind": kind, "id": id, "deleted": true]
                size += ((op["data"] as? [String: Any])?["content"] as? String)?.utf8.count ?? 0
                if !sent.isEmpty, size > 4_000_000 { break }
                ops.append(op)
                sent.append((kind, id, seq))
            }
            do {
                _ = try await request("POST", "v1/w/sync", ["ops": ops], token: token)
            } catch let failure as AccountAPI.Failure where [400, 403, 409].contains(failure.status) {
                // Сервер отклонил пачку целиком: отправляем по одной, чтобы одна запись не держала остальные.
                var rejected: [(String, String, Int64)] = []
                for (op, row) in zip(ops, sent) {
                    do { _ = try await request("POST", "v1/w/sync", ["ops": [op]], token: token) }
                    catch let f as AccountAPI.Failure where [400, 403, 409].contains(f.status) { rejected.append(row); error = f.message }
                }
                for (kind, id, seq) in rejected {
                    if kind == "task" {
                        // Правку задачи сервер не принял (переход не по пути, нет прав) — возвращаем серверную версию.
                        db.run("DELETE FROM sync_outbox WHERE kind = ? AND id = ? AND seq = ?", [kind, id, seq])
                        library?.setSetting("sync.projectConfig", "0")
                    } else { skipped.insert(id) }
                }
                sent.removeAll { r in rejected.contains { $0.1 == r.1 && $0.0 == r.0 } }
            }
            for (kind, id, _) in sent where kind == "mailAccount" || kind == "calAccount" || kind == "model" {
                try await pushSecret(kind, id, token: token)
            }
            // Если запись успели поменять, пока шёл запрос, её seq вырос — она уйдёт следующей пачкой.
            db.transaction {
                for (kind, id, seq) in sent {
                    db.run("DELETE FROM sync_outbox WHERE kind = ? AND id = ? AND seq = ?", [kind, id, seq])
                    if db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE kind = ? AND id = ?", [kind, id]) == 0 {
                        db.run("DELETE FROM sync_deleted WHERE kind = ? AND id = ?", [kind, id])
                    }
                }
            }
        }
    }

    private func saveBase(_ id: String, _ value: [String: Any]) {
        guard let db = library?.db, let bytes = try? JSONSerialization.data(withJSONObject: value) else { return }
        db.run("INSERT OR REPLACE INTO sync_page_base(id, data) VALUES(?, ?)", [id, String(decoding: bytes, as: UTF8.self)])
    }

    private static func pageStamp(_ page: [String: Any]) -> Double {
        (page["changed"] as? NSNumber)?.doubleValue ?? (page["updated"] as? NSNumber)?.doubleValue ?? 0
    }

    private struct FileRef { let name: String; let cover: Bool }

    private static func collectFiles(_ value: Any, into result: inout [String: FileRef]) {
        if let object = value as? [String: Any] {
            for (key, child) in object {
                if key == "file", let name = child as? String, !name.isEmpty, !name.contains("/"), !name.contains("\\"), name != "." && name != ".." {
                    result[name] = FileRef(name: name, cover: false)
                } else {
                    collectFiles(child, into: &result)
                }
            }
        } else if let array = value as? [Any] {
            for child in array { collectFiles(child, into: &result) }
        }
    }

    private func fileRefs(_ page: [String: Any]) -> [FileRef] {
        var result: [String: FileRef] = [:]
        if let content = page["content"] as? String, let data = content.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) {
            Self.collectFiles(json, into: &result)
        }
        if let name = Library.coverFile(page["cover"] as? String ?? "") { result[name] = FileRef(name: name, cover: true) }
        return result.values.sorted { $0.name < $1.name }
    }

    private func fileMIME(_ name: String) -> String {
        if let mime = UTType(filenameExtension: URL(fileURLWithPath: name).pathExtension)?.preferredMIMEType { return mime }
        let known = library?.db.query("SELECT mime FROM sync_files WHERE id = ?", [name]) { $0.text(0) }.first
        return known.flatMap { $0.isEmpty ? nil : $0 } ?? "application/octet-stream"
    }

    private func rememberFile(_ ref: FileRef, size: Int64, modified: Double, mime: String, uploaded: Bool) {
        library?.db.run("INSERT OR REPLACE INTO sync_files(id, size, modified, mime, uploaded) VALUES(?, ?, ?, ?, ?)",
                        [ref.name, size, modified, mime, uploaded ? 1 : 0])
    }

    private func uploadFiles(_ page: [String: Any], token: String) async throws {
        guard let library else { return }
        for ref in fileRefs(page) {
            let url = (ref.cover ? library.coversDirectory : library.mediaDirectory).appendingPathComponent(ref.name)
            guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]),
                  let size = values.fileSize, let modified = values.contentModificationDate else {
                throw AccountAPI.Failure(message: "Локальный файл \(ref.name) не найден", status: 0)
            }
            let mime = fileMIME(ref.name), stamp = modified.timeIntervalSince1970
            let known = library.db.query("SELECT size, modified, mime, uploaded FROM sync_files WHERE id = ?", [ref.name]) {
                (size: $0.int(0), modified: $0.double(1), mime: $0.text(2), uploaded: $0.int(3) == 1)
            }.first
            if let known, known.uploaded, known.size == Int64(size), known.modified == stamp, known.mime == mime { continue }
            let data = try Data(contentsOf: url)
            var query = "v1/w/files?id=\(ref.name)&name=\(ref.name)"
            if let escaped = ref.name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                query = "v1/w/files?id=\(escaped)&name=\(escaped)"
            }
            _ = try await binaryRequest("POST", query, data: data, mime: mime, token: token)
            rememberFile(ref, size: Int64(data.count), modified: stamp, mime: mime, uploaded: true)
        }
    }

    private func downloadFiles(_ page: [String: Any], token: String) async throws {
        guard let library else { return }
        for ref in fileRefs(page) {
            let directory = ref.cover ? library.coversDirectory : library.mediaDirectory
            let url = directory.appendingPathComponent(ref.name)
            if let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]), let size = values.fileSize {
                let stamp = values.contentModificationDate?.timeIntervalSince1970 ?? 0
                rememberFile(ref, size: Int64(size), modified: stamp, mime: fileMIME(ref.name), uploaded: true)
                continue
            }
            let result = try await binaryRequest("GET", "v1/f/\(ref.name)", data: nil, mime: nil, token: token)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try result.data.write(to: url, options: .atomic)
            let stamp = Date().timeIntervalSince1970
            let mime = result.mime.isEmpty ? fileMIME(ref.name) : result.mime
            rememberFile(ref, size: Int64(result.data.count), modified: stamp, mime: mime, uploaded: true)
        }
    }

    private func pushPage(_ id: String, seq: Int64, data: [String: Any], token: String) async throws {
        guard let db = library?.db else { return }
        try await uploadFiles(data, token: token)
        let raw = db.query("SELECT data FROM sync_page_base WHERE id = ?", [id]) { $0.text(0) }.first
        var base = raw.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        if base == nil {
            do {
                _ = try await request("GET", "v1/w/pages/\(id)", nil, token: token)
                throw AccountAPI.Failure(message: "Для страницы нет исходной версии. Локальные правки сохранены; скопируйте их перед синхронизацией.", status: 409)
            } catch let e as AccountAPI.Failure where e.status == 404 {
                _ = try await request("POST", "v1/w/sync", ["ops": [["kind": "page", "id": id, "data": data]]], token: token)
                base = data
            }
        }
        guard let original = base else { return }
        let fields = ["content", "title", "icon", "cover", "spaceId", "folderId", "sort"]
        let patch = data.filter { fields.contains($0.key) }
        var response: [String: Any]
        do {
            response = try await request("POST", "v1/w/pages/\(id)/merge", ["base": original, "patch": patch], token: token)
        } catch let failure as AccountAPI.Failure where failure.status == 404 {
            // delete/edit: страница удалена на сервере, пока здесь шла локальная правка. Восстанавливаем тот же id.
            response = try await request("POST", "v1/w/pages/\(id)", data, token: token)
            response["content"] = data["content"]
        }
        // Если пользователь продолжил ввод, его текущая версия основана на отправленной, а не на ответе сервера.
        let same = db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE kind = 'page' AND id = ? AND seq = ?", [id, seq]) > 0
        db.run("DELETE FROM sync_deleted WHERE kind = 'page' AND id = ?", [id])
        if same {
            db.run("DELETE FROM sync_outbox WHERE kind = 'page' AND id = ? AND seq = ?", [id, seq])
            saveBase(id, data)
            try await apply(["pages": [response]], token: token)
        } else {
            saveBase(id, data)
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
            return db.query("SELECT name, icon, sort, type, icon_image FROM spaces WHERE id = ?", [id]) {
                var data: [String: Any] = ["name": $0.text(0), "icon": $0.text(1), "iconImage": $0.text(4)]
                if !$0.text(3).isEmpty { data["type"] = $0.text(3) }
                return op(data, sort: $0.double(2))
            }.first
        case "folder":
            return db.query("SELECT space_id, parent_id, name, sort, kind, code, icon, icon_image FROM folders WHERE id = ?", [id]) {
                var data: [String: Any] = ["spaceId": $0.text(0), "parentId": $0.optText(1) ?? NSNull(), "name": $0.text(2)]
                // Тип и код — только у проектов: сервер дополняет запись, а не заменяет, и проект не превратится в папку.
                if $0.text(4) == "project" { data["type"] = "project"; data["code"] = $0.text(5); data["icon"] = $0.text(6); data["iconImage"] = $0.text(7) }
                return op(data, sort: $0.double(3))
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
        case "task":
            return db.query("SELECT data, sort FROM tasks WHERE id = ?", [id]) {
                var data = (try? JSONSerialization.jsonObject(with: Data($0.text(0).utf8))) as? [String: Any] ?? [:]
                data.removeValue(forKey: "number")
                return op(data, sort: $0.double(1))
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
        // Настройки проектов (типы, статусы, пути) появились в приложении позже: один раз перечитываем всё с начала.
        let refetch = library.setting("sync.projectConfig") != "1"
        let since = refetch ? "0" : library.setting("sync.cursor") ?? "0"
        let r = try await request("GET", "v1/w/changes?since=\(since)", nil, token: token)
        lastPull = Date()
        try await apply(r, token: token)
        if let now = r["now"] as? Double { library.setSetting("sync.cursor", String(Int64(now))) }
        if refetch { library.setSetting("sync.projectConfig", "1") }
    }

    /// Применяет изменения с сервера, не будя триггеры. Возвращает «вид/id» всего, что пришло.
    @discardableResult
    func apply(_ r: [String: Any], token: String) async throws -> Set<String> {
        guard let library else { return [] }
        let db = library.db
        let records = r["records"] as? [[String: Any]] ?? []
        var incoming = Dictionary(uniqueKeysWithValues: db.query("SELECT id, data FROM sync_page_remote") { ($0.text(0), $0.text(1)) }.compactMap { id, raw -> (String, [String: Any])? in
            guard let p = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] else { return nil }
            return (id, p)
        })
        for p in r["pages"] as? [[String: Any]] ?? [] {
            guard let id = p["id"] as? String else { continue }
            if let old = incoming[id], Self.pageStamp(old) > Self.pageStamp(p) { continue }
            incoming[id] = p
        }
        let pages = Array(incoming.values)
        // Не показываем страницу с битыми ссылками: сначала получаем все её локальные вложения.
        for page in pages { try await downloadFiles(page, token: token) }
        var locked = Set<String>(), deferred = Set<String>()
        for p in pages {
            guard let id = p["id"] as? String, let prepare = library.prepareRemoteEditors[id] else { continue }
            if await prepare() { locked.insert(id) } else { deferred.insert(id) }
        }
        defer { for id in locked { library.finishRemoteEditors[id]?(false) } }
        var pendingDeleted = Dictionary(uniqueKeysWithValues: db.query("SELECT kind, id FROM sync_deleted") { ("\($0.text(0))/\($0.text(1))", (kind: $0.text(0), id: $0.text(1))) })
        for d in r["deleted"] as? [[String: Any]] ?? [] {
            guard let kind = d["kind"] as? String, let id = d["id"] as? String else { continue }
            pendingDeleted["\(kind)/\(id)"] = (kind, id)
        }
        let deleted = Array(pendingDeleted.values).map { ["kind": $0.kind, "id": $0.id] }
        // Командные пространства (кого-то пригласили) сервер присылает списком каждый раз: приглашение не меняет саму запись.
        if let team = r["team"] as? [String] {
            let value = team.sorted().joined(separator: ",")
            if library.setting("sync.team") != value { library.setSetting("sync.team", value) }
        }
        // Участники общих пространств — для исполнителей задач.
        if let members = r["members"], let json = try? JSONSerialization.data(withJSONObject: members, options: .sortedKeys) {
            let value = String(decoding: json, as: UTF8.self)
            if library.setting("sync.members") != value { library.setSetting("sync.members", value) }
        }
        guard !records.isEmpty || !pages.isEmpty || !deleted.isEmpty else { return [] }

        let outbox = Set(db.query("SELECT kind || '/' || id FROM sync_outbox") { $0.text(0) })
        var seen = Set<String>(), edited = Set<String>(), applied = Applied()
        var secrets: [(kind: String, id: String, at: String)] = []
        let sec = { (v: Any?) in Date(timeIntervalSince1970: ((v as? Double) ?? Date().timeIntervalSince1970 * 1000) / 1000) }

        db.transaction {
            db.run("INSERT INTO sync_mute(x) VALUES(1)")

            for d in deleted {
                guard let kind = d["kind"] as? String, let id = d["id"] as? String else { continue }
                if outbox.contains("\(kind)/\(id)") {
                    db.run("INSERT OR IGNORE INTO sync_deleted(kind, id) VALUES(?, ?)", [kind, id])
                    continue
                }
                switch kind {
                case "page":
                    db.run("DELETE FROM pages WHERE id = ?", [id]); db.run("DELETE FROM sync_page_base WHERE id = ?", [id])
                    db.run("DELETE FROM sync_page_remote WHERE id = ?", [id])
                case "space": db.run("DELETE FROM spaces WHERE id = ?", [id]); db.run("DELETE FROM settings WHERE key = ?", ["sync.shared.\(id)"])
                case "folder": db.run("DELETE FROM folders WHERE id = ?", [id])
                case "task": db.run("DELETE FROM tasks WHERE id = ?", [id])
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
                db.run("DELETE FROM sync_deleted WHERE kind = ? AND id = ?", [kind, id])
            }

            // Свои неотправленные правки записей важнее пришедших: они уйдут на сервер следующими.
            let byKind = Dictionary(grouping: records.filter { r in
                guard let kind = r["kind"] as? String, let id = r["id"] as? String else { return false }
                seen.insert("\(kind)/\(id)")
                return !outbox.contains("\(kind)/\(id)")
            }) { $0["kind"] as? String ?? "" }

            for s in byKind["space"] ?? [] {
                if let id = s["id"] as? String {
                    if s["shared"] as? Bool == true { library.setSetting("sync.shared.\(id)", "1") }
                    else { db.run("DELETE FROM settings WHERE key = ?", ["sync.shared.\(id)"]) }
                }
                db.run("""
                    INSERT INTO spaces(id, name, icon, sort, created, type, icon_image) VALUES(?,?,?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, sort = excluded.sort, type = excluded.type,
                        icon_image = excluded.icon_image
                    """, [s["id"] as? String, s["name"] as? String ?? "", s["icon"] as? String ?? "", s["sort"] as? Double ?? 0, Date(),
                          s["type"] as? String ?? "", s["iconImage"] as? String ?? ""])
                if let id = s["id"] as? String {
                    // Участнику открыта часть проектов — сайдбар не показывает корень пространства.
                    let limited = (s["projects"] as? [Any]) != nil
                    if limited { library.setSetting("sync.limited.\(id)", "1") } else { db.run("DELETE FROM settings WHERE key = ?", ["sync.limited.\(id)"]) }
                }
            }
            // Папки — от корня вглубь: вложенной нужна родительская.
            var folders = byKind["folder"] ?? []
            while !folders.isEmpty {
                let before = folders.count, waiting = Set(folders.compactMap { $0["id"] as? String })
                folders.removeAll { f in
                    let parent = f["parentId"] as? String
                    if let parent, waiting.contains(parent), db.scalar("SELECT COUNT(*) FROM folders WHERE id = ?", [parent]) == 0 { return false }
                    var extra = f
                    for k in ["id", "kind", "spaceId", "parentId", "name", "sort", "type", "code", "icon", "iconImage", "updated", "created"] { extra.removeValue(forKey: k) }
                    let config = extra.isEmpty ? "" : (try? JSONSerialization.data(withJSONObject: extra)).map { String(decoding: $0, as: UTF8.self) } ?? ""
                    db.run("""
                        INSERT INTO folders(id, space_id, parent_id, name, sort, created, kind, code, icon, icon_image, config) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                        ON CONFLICT(id) DO UPDATE SET space_id = excluded.space_id, parent_id = excluded.parent_id,
                            name = excluded.name, sort = excluded.sort, kind = excluded.kind, code = excluded.code,
                            icon = excluded.icon, icon_image = excluded.icon_image, config = excluded.config
                        """, [f["id"] as? String, f["spaceId"] as? String ?? "", parent, f["name"] as? String ?? "", f["sort"] as? Double ?? 0, Date(),
                              f["type"] as? String == "project" ? "project" : "folder", f["code"] as? String ?? "", f["icon"] as? String ?? "", f["iconImage"] as? String ?? "", config])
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
            for t in byKind["task"] ?? [] {
                guard let id = t["id"] as? String else { continue }
                var data = t
                for k in ["id", "kind", "sort", "updated"] { data.removeValue(forKey: k) }
                let json = (try? JSONSerialization.data(withJSONObject: data)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
                db.run("INSERT INTO tasks(id, data, sort) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, sort = excluded.sort",
                       [id, json, t["sort"] as? Double ?? 0])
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
                if let raw = db.query("SELECT data FROM sync_page_base WHERE id = ?", [id], { $0.text(0) }).first,
                   let base = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
                   Self.pageStamp(base) > Self.pageStamp(p) {
                    // Ответ старого запроса не должен откатить более новую подтверждённую версию.
                    db.run("DELETE FROM sync_page_remote WHERE id = ?", [id])
                    continue
                }
                let updated = sec(p["updated"])
                let local = db.query("SELECT title, icon, cover, content, space_id, folder_id, sort, updated FROM pages WHERE id = ?", [id]) {
                    (title: $0.text(0), icon: $0.text(1), cover: $0.text(2), content: $0.text(3), space: $0.text(4), folder: $0.optText(5),
                     sort: $0.double(6), updated: $0.date(7))
                }.first
                if deferred.contains(id) || outbox.contains("page/\(id)") {
                    if let bytes = try? JSONSerialization.data(withJSONObject: p) {
                        db.run("INSERT OR REPLACE INTO sync_page_remote(id, data) VALUES(?, ?)", [id, String(decoding: bytes, as: UTF8.self)])
                    }
                    continue
                }
                db.run("DELETE FROM sync_page_remote WHERE id = ?", [id])
                saveBase(id, p)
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

        for id in locked {
            library.finishRemoteEditors[id]?(edited.contains(id))
        }
        locked.removeAll()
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
        // Снимок делается до применения ответа: apply только откладывает конфликтующие операции, не восстанавливает очередь.
        let pending = db.query("SELECT kind, id, seq FROM sync_outbox") {
            (kind: $0.text(0), id: $0.text(1), seq: $0.int(2))
        }
        let pendingKeys = Set(pending.map { "\($0.kind)/\($0.id)" })
        db.run("DELETE FROM sync_page_base")
        let r = try await request("GET", "v1/w/changes?since=0", nil, token: token)
        lastPull = Date()
        let server = try await apply(r, token: token)
        // Локальная правка существующей страницы должна объединяться с серверной версией, а не с самой собой.
        for op in pending where op.kind == "page" {
            guard let raw = db.query("SELECT data FROM sync_page_remote WHERE id = ?", [op.id], { $0.text(0) }).first,
                  let remote = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] else { continue }
            saveBase(op.id, remote)
        }
        let fromServer = { (kind: String, id: String) in server.contains("\(kind)/\(id)") }
        let sharedSpaces = Set((r["records"] as? [[String: Any]] ?? []).compactMap { record -> String? in
            guard record["kind"] as? String == "space", record["shared"] as? Bool == true else { return nil }
            return record["id"] as? String
        })

        db.transaction {
            db.run("INSERT INTO sync_mute(x) VALUES(1)")
            db.run("DELETE FROM sync_outbox")

            // Пространства с тем же названием — одно и то же: содержимое своего переезжает в серверное.
            let spaces = db.query("SELECT id, name FROM spaces") { (id: $0.text(0), name: $0.text(1).lowercased()) }
            for local in spaces where !fromServer("space", local.id) && !pendingKeys.contains("space/\(local.id)") {
                guard let twin = spaces.first(where: { fromServer("space", $0.id) && !sharedSpaces.contains($0.id) && $0.name == local.name }) else { continue }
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
                for local in folders where !fromServer("folder", local.id) && !pendingKeys.contains("folder/\(local.id)") {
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
            for local in pages where !fromServer("page", local.id) && !pendingKeys.contains("page/\(local.id)") {
                guard pages.contains(where: {
                    fromServer("page", $0.id) && $0.space == local.space && $0.folder == local.folder && $0.title == local.title
                        && (local.untouched || $0.content == local.content)
                }) else { continue }
                db.run("DELETE FROM pages WHERE id = ?", [local.id])
            }
            // Тот же ящик (по адресу), подключённый и здесь, и в вебе: письма и пароль переходят к серверному.
            let mail = db.query("SELECT id, lower(email), last_sync, last_uid FROM mail_accounts") { ($0.text(0), $0.text(1), $0.double(2), $0.int(3)) }
            for local in mail where !fromServer("mailAccount", local.0) && !pendingKeys.contains("mailAccount/\(local.0)") {
                guard let twin = mail.first(where: { fromServer("mailAccount", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("UPDATE mail_messages SET account_id = ? WHERE account_id = ?", [twin.0, local.0])
                db.run("UPDATE mail_accounts SET last_sync = ?, last_uid = ? WHERE id = ?", [local.2, local.3, twin.0])
                db.run("DELETE FROM mail_accounts WHERE id = ?", [local.0])
                adoptSecret("mailAccount", from: local.0, to: twin.0)
            }
            let cals = db.query("SELECT id, lower(email) FROM cal_accounts") { ($0.text(0), $0.text(1)) }
            for local in cals where !fromServer("calAccount", local.0) && !pendingKeys.contains("calAccount/\(local.0)") {
                guard let twin = cals.first(where: { fromServer("calAccount", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("UPDATE local_events SET remote_account = ? WHERE remote_account = ?", [twin.0, local.0])
                db.run("DELETE FROM cal_accounts WHERE id = ?", [local.0])
                adoptSecret("calAccount", from: local.0, to: twin.0)
            }
            let models = db.query("SELECT id, kind, config FROM integrations WHERE kind LIKE 'model:%'") { ($0.text(0), $0.text(1) + $0.text(2)) }
            for local in models where !fromServer("model", local.0) && !pendingKeys.contains("model/\(local.0)") {
                guard let twin = models.first(where: { fromServer("model", $0.0) && $0.1 == local.1 }) else { continue }
                db.run("DELETE FROM integrations WHERE id = ?", [local.0])
                if library.setting("ai.default") == local.0 { db.run("UPDATE settings SET value = ? WHERE key = 'ai.default'", [twin.0]) }
                adoptSecret("model", from: local.0, to: twin.0)
            }

            // Восстанавливаем исходный снимок целиком, включая удаления без локального payload.
            for op in pending {
                db.run("INSERT OR REPLACE INTO sync_outbox(kind, id, seq) VALUES(?, ?, ?)", [op.kind, op.id, op.seq])
            }
            // Всё остальное своё — на сервер, не затирая сохранённые seq.
            for t in Self.tracked {
                let ids = db.query("SELECT id FROM \(t.table)" + (t.filter.map { " WHERE \($0)" } ?? "")) { $0.text(0) }
                for id in ids where !fromServer(t.kind, id) && !pendingKeys.contains("\(t.kind)/\(id)") {
                    db.run("INSERT OR REPLACE INTO sync_outbox(kind, id, seq) VALUES(?, ?, 0)", [t.kind, id])
                }
            }
            db.run("DELETE FROM sync_mute")
        }
        library.reload()
        onApplied?(Applied(mail: true, calendars: true, models: true))

        if let now = r["now"] as? Double { library.setSetting("sync.cursor", String(Int64(now))) }
        library.setSetting("sync.scope", scope)
        library.setSetting("sync.merge.scope", scope)
        try await push(token)
    }

    /// Свой пароль пригодится серверной копии, если на сервере его не оказалось.
    private func adoptSecret(_ kind: String, from local: String, to twin: String) {
        if Keychain.get(secretName(kind, twin)) == nil, let value = Keychain.get(secretName(kind, local)) {
            Keychain.set(value, for: secretName(kind, twin))
        }
        Keychain.delete(secretName(kind, local))
    }

    func recoverPage(_ id: String) async throws {
        guard let library, let auth = auth(), let local = payload("page", id)?["data"] as? [String: Any] else { return }
        let db = library.db
        guard db.scalar("SELECT COUNT(*) FROM sync_editor_pending WHERE id = ?", [id]) == 0 else { throw AccountAPI.Failure(message: "Дождитесь сохранения ввода", status: 409) }
        let seq = db.query("SELECT seq FROM sync_outbox WHERE kind = 'page' AND id = ?", [id]) { $0.int(0) }.first
        let key = "sync.recovery.\(id).\(seq ?? 0)"
        let recoveryID = library.setting(key) ?? UUID().uuidString
        library.setSetting(key, recoveryID)
        let result = try await request("POST", "v1/w/pages/\(id)/recover", ["recoveryId": recoveryID, "local": local], token: auth.token)
        if let seq { db.run("DELETE FROM sync_outbox WHERE kind = 'page' AND id = ? AND seq = ?", [id, seq]) }
        db.run("DELETE FROM sync_deleted WHERE kind = 'page' AND id = ?", [id])
        pageErrors.removeValue(forKey: id)
        let pages = [result["copy"], result["page"]].compactMap { $0 as? [String: Any] }
        try await apply(["pages": pages], token: auth.token)
    }

    // MARK: - Сеть

    private func binaryRequest(_ method: String, _ path: String, data: Data?, mime: String?, token: String) async throws -> (data: Data, mime: String) {
        if let fileTransport { return try await fileTransport(method, path, data, mime) }
        guard let url = URL(string: path, relativeTo: AccountAPI.server) else { throw AccountAPI.Failure(message: "Неверный адрес", status: 0) }
        var req = URLRequest(url: url, timeoutInterval: 120)
        req.httpMethod = method
        req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
        req.setValue(AccountAPI.appVersion, forHTTPHeaderField: "X-Saturn-Version")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpBody = data
        if let mime { req.setValue(mime, forHTTPHeaderField: "Content-Type") }
        let responseData: Data, response: URLResponse
        do {
            (responseData, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw AccountAPI.Failure(message: "Нет связи с сервером Artifact", status: 0)
        }
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let json = (try? JSONSerialization.jsonObject(with: responseData)) as? [String: Any] ?? [:]
            throw AccountAPI.Failure(message: json["error"] as? String ?? "Сервер ответил \(status)", status: status)
        }
        let contentType = http?.value(forHTTPHeaderField: "Content-Type")?.split(separator: ";").first?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (responseData, contentType)
    }

    private func request(_ method: String, _ path: String, _ body: [String: Any]?, token: String) async throws -> [String: Any] {
        if let transport { return try await transport(method, path, body) }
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
            throw AccountAPI.Failure(message: "Нет связи с сервером Artifact", status: 0)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(status) else {
            throw AccountAPI.Failure(message: json["error"] as? String ?? "Сервер ответил \(status)", status: status)
        }
        return json
    }
}
