import AppKit
import Foundation

/// Artifact Wiki — базы знаний проекта или пространства (как в вебе, saturnweb/src/wiki.js; сервер — saturnadmin/src/wiki.ts).
/// Вики не входит в синхронизацию профиля (сервер её там пропускает): приложение читает её из `/v1/w/bootstrap`
/// и сохраняет каждую правку сразу на сервер через `/v1/w/records` — пачкой через 600 мс после последнего изменения.
struct Wiki: Identifiable, Hashable {
    let id: String
    var spaceId: String
    var projectId: String?
    var name: String
    var description: String
    var icon: String
    var updated: Date?
    var sort: Double
    var readOnly: Bool

    init(_ o: [String: Any]) {
        id = o["id"] as? String ?? ""
        spaceId = o["spaceId"] as? String ?? ""
        projectId = (o["projectId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        name = o["name"] as? String ?? "Wiki"
        description = o["description"] as? String ?? ""
        icon = o["icon"] as? String ?? ""
        updated = (o["updated"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        sort = (o["sort"] as? NSNumber)?.doubleValue ?? 0
        readOnly = o["readOnly"] as? Bool ?? false
    }

    var data: [String: Any] { ["spaceId": spaceId, "projectId": projectId ?? NSNull(), "name": name, "description": description, "icon": icon] }
}

/// Блок статьи вики: текст, заголовки, списки, цитата, выноска, код, иллюстрация, разделитель, FAQ, карточки, таблица.
struct WikiBlock: Identifiable, Hashable {
    struct QA: Identifiable, Hashable { var id: String; var q: String; var a: String }
    var id: String
    var type: String
    var text = ""
    var items: [String] = []
    var faq: [QA] = []
    var tone = "info"
    var icon = ""
    var lang = ""
    var url = ""
    var caption = ""
    var alt = ""
    var size = "normal"
    var title = ""
    var pages: [String] = []
    var rows: [[String]] = []
    var header = true

    static let types: [(type: String, label: String, symbol: String)] = [
        ("text", "Текст", "text.alignleft"), ("h2", "Заголовок", "textformat.size.larger"), ("h3", "Подзаголовок", "textformat.size"),
        ("bullets", "Список", "list.bullet"), ("numbers", "Нумерованный список", "list.number"), ("quote", "Цитата", "text.quote"),
        ("callout", "Выноска", "info.circle"), ("code", "Код", "chevron.left.forwardslash.chevron.right"), ("image", "Иллюстрация", "photo"),
        ("faq", "FAQ — вопросы и ответы", "questionmark.bubble"), ("cards", "Карточки страниц", "square.grid.2x2"),
        ("table", "Таблица", "tablecells"), ("divider", "Разделитель", "minus"),
    ]
    static let tones: [(id: String, icon: String, title: String)] = [("info", "ℹ️", "Сведения"), ("tip", "💡", "Совет"), ("warning", "⚠️", "Внимание"), ("note", "📌", "Заметка")]

    init(type: String) {
        id = UUID().uuidString.lowercased(); self.type = type
        if type == "bullets" || type == "numbers" { items = [""] }
        if type == "faq" { title = "Частые вопросы"; faq = [QA(id: UUID().uuidString.lowercased(), q: "", a: "")] }
        if type == "table" { rows = Array(repeating: ["", "", ""], count: 3) }
    }

    init(_ o: [String: Any]) {
        id = o["id"] as? String ?? UUID().uuidString.lowercased()
        type = o["type"] as? String ?? "text"
        text = o["text"] as? String ?? ""
        if type == "faq" {
            faq = (o["items"] as? [[String: Any]] ?? []).map { QA(id: $0["id"] as? String ?? UUID().uuidString, q: $0["q"] as? String ?? "", a: $0["a"] as? String ?? "") }
        } else { items = o["items"] as? [String] ?? [] }
        tone = o["tone"] as? String ?? "info"
        icon = o["icon"] as? String ?? ""
        lang = o["lang"] as? String ?? ""
        url = o["url"] as? String ?? ""
        caption = o["caption"] as? String ?? ""
        alt = o["alt"] as? String ?? ""
        size = o["size"] as? String ?? "normal"
        title = o["title"] as? String ?? ""
        pages = o["pages"] as? [String] ?? []
        rows = o["rows"] as? [[String]] ?? []
        header = o["header"] as? Bool ?? true
    }

    var data: [String: Any] {
        var o: [String: Any] = ["id": id, "type": type]
        switch type {
        case "text", "quote", "h2", "h3": o["text"] = text
        case "bullets", "numbers": o["items"] = items
        case "callout": o["text"] = text; o["tone"] = tone; o["icon"] = icon
        case "code": o["text"] = text; o["lang"] = lang
        case "image": o["url"] = url; o["caption"] = caption; o["alt"] = alt; o["size"] = size
        case "faq": o["title"] = title; o["items"] = faq.map { ["id": $0.id, "q": $0.q, "a": $0.a] }
        case "cards": o["title"] = title; o["pages"] = pages
        case "table": o["rows"] = rows; o["header"] = header; o["caption"] = caption
        default: break
        }
        return o
    }

    /// Текст переносится между текстовыми блоками и списками.
    func converted(to type: String) -> WikiBlock {
        var n = WikiBlock(type: type)
        n.id = id
        let t = text.isEmpty ? items.joined(separator: "\n") : text
        if type == "bullets" || type == "numbers" { n.items = t.isEmpty ? [""] : t.components(separatedBy: "\n") }
        else { n.text = type == "h2" || type == "h3" ? t.replacingOccurrences(of: "\n", with: " ") : t }
        return n
    }
}

struct WikiPage: Identifiable, Hashable {
    let id: String
    var wikiId: String
    var spaceId: String
    var projectId: String?
    var parentId: String?
    var title: String
    var summary: String
    var icon: String
    var label: String
    var cover: String
    var tags: [String]
    var blocks: [WikiBlock]
    var sort: Double
    var updated: Date?
    var updatedBy: String

    init(_ o: [String: Any]) {
        id = o["id"] as? String ?? ""
        wikiId = o["wikiId"] as? String ?? ""
        spaceId = o["spaceId"] as? String ?? ""
        projectId = (o["projectId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        parentId = (o["parentId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        title = o["title"] as? String ?? ""
        summary = o["summary"] as? String ?? ""
        icon = o["icon"] as? String ?? ""
        label = o["label"] as? String ?? ""
        cover = o["cover"] as? String ?? ""
        tags = o["tags"] as? [String] ?? []
        blocks = (o["blocks"] as? [[String: Any]] ?? []).map(WikiBlock.init)
        sort = (o["sort"] as? NSNumber)?.doubleValue ?? 0
        updated = (o["updated"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        updatedBy = (o["updatedBy"] as? [String: Any])?["name"] as? String ?? ""
    }

    var displayTitle: String { title.isEmpty ? "Без названия" : title }

    var data: [String: Any] {
        ["wikiId": wikiId, "spaceId": spaceId, "projectId": projectId ?? NSNull(), "parentId": parentId ?? NSNull(), "title": title,
         "summary": summary, "icon": icon, "label": label, "cover": cover, "tags": tags, "blocks": blocks.map(\.data)]
    }

    /// Текст без разметки — для поиска и времени чтения.
    var plain: String {
        var parts = [title, summary]
        for b in blocks {
            parts += [b.text, b.caption, b.title] + b.items + b.faq.flatMap { [$0.q, $0.a] } + b.rows.flatMap { $0 }
        }
        return WikiText.plain(parts.filter { !$0.isEmpty }.joined(separator: " "))
    }
    var readMinutes: Int { max(1, Int((Double(plain.split(whereSeparator: \.isWhitespace).count) / 180).rounded())) }
    var thumb: String { cover.isEmpty ? blocks.first { $0.type == "image" && !$0.url.isEmpty }?.url ?? "" : cover }

    /// На какие страницы вики ссылается статья: [текст](wiki:id) и карточки.
    var links: Set<String> {
        var out = Set<String>()
        func scan(_ s: String) { for m in s.matches(of: WikiText.link) { if let r = m.output[1].substring { out.insert(String(r)) } } }
        for b in blocks {
            scan(b.text); scan(b.caption)
            b.items.forEach(scan); b.faq.forEach { scan($0.q); scan($0.a) }; b.rows.joined().forEach(scan)
            out.formUnion(b.pages)
        }
        out.remove(id)
        return out
    }
}

enum WikiText {
    static let link = try! Regex(#"\]\(wiki:([\w-]+)\)"#)
    static let markup = try! Regex(#"\[([^\]]+)\]\([^)]+\)"#)
    static func plain(_ s: String) -> String {
        s.replacing(markup) { $0.output[1].substring.map(String.init) ?? "" }.replacingOccurrences(of: "*", with: "").replacingOccurrences(of: "`", with: "")
    }
}

@MainActor
final class WikiStore: ObservableObject {
    static let shared = WikiStore()

    @Published private(set) var wikis: [Wiki] = []
    @Published private(set) var pages: [WikiPage] = []
    @Published private(set) var loaded = false
    @Published var error: String?

    var auth: () -> SyncCenter.Auth? = { nil }
    var me: () -> (id: String, name: String)? = { nil }
    private var timers: [String: Task<Void, Never>] = [:]
    private var lastLoad = Date.distantPast
    private var loading = false

    func wiki(_ id: String) -> Wiki? { wikis.first { $0.id == id } }
    func page(_ id: String) -> WikiPage? { pages.first { $0.id == id } }
    func wikis(space: String, project: String?) -> [Wiki] { wikis.filter { $0.spaceId == space && $0.projectId == project } }
    func pages(of wiki: String) -> [WikiPage] { pages.filter { $0.wikiId == wiki } }
    /// Дети страницы (parent = nil — верхний уровень вики).
    func children(of wiki: String, parent: String?) -> [WikiPage] { pages.filter { $0.wikiId == wiki && $0.parentId == parent } }
    func path(_ p: WikiPage) -> [WikiPage] {
        var out: [WikiPage] = [], x = p.parentId.flatMap(page), n = 0
        while let c = x, n < 50 { out.insert(c, at: 0); x = c.parentId.flatMap(page); n += 1 }
        return out
    }
    func descendants(_ p: WikiPage) -> Set<String> {
        var out: Set<String> = [p.id], grew = true
        while grew { grew = false; for x in pages(of: p.wikiId) where !out.contains(x.id) && out.contains(x.parentId ?? "") { out.insert(x.id); grew = true } }
        return out
    }
    func backlinks(_ p: WikiPage) -> [WikiPage] { pages(of: p.wikiId).filter { $0.id != p.id && $0.links.contains(p.id) } }

    // MARK: Загрузка

    /// Перечитать вики с сервера (не чаще раза в 20 с без force); несохранённые правки не затираются.
    func refresh(force: Bool = false) async {
        guard let a = auth(), !loading, force || Date().timeIntervalSince(lastLoad) > 20 else { return }
        loading = true
        defer { loading = false }
        do {
            let r = try await request("GET", "v1/w/bootstrap", nil, token: a.token)
            lastLoad = Date()
            let pending = Set(timers.keys)
            wikis = (r["wiki"] as? [[String: Any]] ?? []).map(Wiki.init).sorted { $0.sort < $1.sort }
            let fresh = (r["wikiPage"] as? [[String: Any]] ?? []).map(WikiPage.init)
            pages = fresh.map { p in pending.contains(p.id) ? page(p.id) ?? p : p }.sorted { $0.sort < $1.sort }
            loaded = true
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: Правка

    func createWiki(space: String, project: String?, name: String, description: String, icon: String, helpCenter: Bool) -> Wiki {
        let now = Date().timeIntervalSince1970 * 1000
        let w = Wiki(["id": UUID().uuidString.lowercased(), "spaceId": space, "projectId": project ?? NSNull(), "name": name, "description": description,
                      "icon": icon, "sort": now, "updated": now])
        wikis.append(w)
        save("wiki", id: w.id, data: w.data, sort: w.sort) { [weak self] in
            // Заготовка справочного центра создаётся после того, как сервер принял саму вики.
            if helpCenter { self?.seedHelpCenter(w.id) }
        }
        return w
    }

    func updateWiki(_ w: Wiki) {
        guard let i = wikis.firstIndex(where: { $0.id == w.id }) else { return }
        wikis[i] = w; wikis[i].updated = Date()
        save("wiki", id: w.id, data: w.data, sort: w.sort)
    }

    func deleteWiki(_ id: String) {
        wikis.removeAll { $0.id == id }
        pages.removeAll { $0.wikiId == id }
        remove("wiki", id: id)
    }

    @discardableResult
    func createPage(wiki wid: String, parent: String?, title: String = "", configure: (inout WikiPage) -> Void = { _ in }, now: Bool = true) -> WikiPage? {
        guard let w = wiki(wid) else { return nil }
        let stamp = Date().timeIntervalSince1970 * 1000
        var p = WikiPage(["id": UUID().uuidString.lowercased(), "wikiId": wid, "spaceId": w.spaceId, "projectId": w.projectId ?? NSNull(),
                          "parentId": parent ?? NSNull(), "title": title, "sort": stamp, "updated": stamp, "updatedBy": ["name": me()?.name ?? ""]])
        configure(&p)
        pages.append(p)
        save("wikiPage", id: p.id, data: p.data, sort: p.sort)
        return p
    }

    /// Правка страницы: на экране сразу, на сервер — через 600 мс после последнего изменения.
    func update(_ p: WikiPage, now: Bool = false) {
        guard let i = pages.firstIndex(where: { $0.id == p.id }) else { return }
        var p = p
        p.updated = Date(); p.updatedBy = me()?.name ?? p.updatedBy
        pages[i] = p
        timers[p.id]?.cancel()
        let id = p.id
        timers[id] = Task { [weak self] in
            if !now { try? await Task.sleep(nanoseconds: 600_000_000) }
            guard !Task.isCancelled, let self else { return }
            self.timers[id] = nil
            if let cur = self.page(id) { self.save("wikiPage", id: id, data: cur.data, sort: cur.sort) }
        }
    }

    func flush() { for (id, t) in timers { t.cancel(); timers[id] = nil; if let p = page(id) { save("wikiPage", id: id, data: p.data, sort: p.sort) } } }

    func move(_ p: WikiPage, parent: String?) {
        var p = p
        p.parentId = parent; p.sort = Date().timeIntervalSince1970 * 1000
        update(p, now: true)
        pages.sort { $0.sort < $1.sort }
    }

    func deletePage(_ p: WikiPage) {
        let gone = descendants(p)
        for id in gone { timers[id]?.cancel(); timers[id] = nil }
        pages.removeAll { gone.contains($0.id) }
        remove("wikiPage", id: p.id)
    }

    private func seedHelpCenter(_ wid: String) {
        let uid = { UUID().uuidString.lowercased() }
        guard let faq = createPage(wiki: wid, parent: nil, title: "Вопросы и ответы", configure: { p in
            p.icon = "💬"; p.label = "FAQ"; p.tags = ["Основы"]; p.summary = "Короткие ответы на частые вопросы."
        }), let start = createPage(wiki: wid, parent: nil, title: "Начало работы", configure: { p in
            p.icon = "🚀"; p.label = "Руководство"; p.tags = ["Основы"]; p.summary = "С чего начать: как устроена эта вики и где что искать."
            p.sort -= 1
        }) else { return }
        var s = start
        var text = WikiBlock(type: "text"); text.text = "Эта вики — база знаний команды: здесь живут руководства, правила и ответы на частые вопросы."
        var h = WikiBlock(type: "h2"); h.text = "Как устроена вики"
        var list = WikiBlock(type: "bullets"); list.items = ["Разделы слева — страницы верхнего уровня, внутри них — вложенные статьи.", "Теги помогают отфильтровать статьи на главной."]
        var tip = WikiBlock(type: "callout"); tip.tone = "tip"; tip.text = "Чтобы сослаться на другую страницу, нажмите «Ссылка на страницу» на панели правки."
        var cards = WikiBlock(type: "cards"); cards.title = "Что почитать дальше"; cards.pages = [faq.id]
        s.blocks = [text, h, list, tip, cards]
        update(s, now: true)
        var f = faq
        var qa = WikiBlock(type: "faq")
        qa.faq = [.init(id: uid(), q: "Чем вики отличается от документации проекта?", a: "Документация — рабочие страницы проекта с виджетами и обсуждениями, а вики — аккуратная база знаний для чтения."),
                  .init(id: uid(), q: "Кто может править вики?", a: "Участники с правом записи в проект (для вики пространства — участники без ограничений по проектам).")]
        var more = WikiBlock(type: "text"); more.text = "Не нашли ответ? Начните с раздела [Начало работы](wiki:\(start.id))."
        f.blocks = [qa, more]
        update(f, now: true)
    }

    // MARK: Сервер

    private var seq: [String: Int] = [:]

    private func save(_ kind: String, id: String, data: [String: Any], sort: Double, then: (() -> Void)? = nil) {
        guard let a = auth() else { error = "Войдите в аккаунт Artifact, чтобы править вики"; return }
        let n = (seq[id] ?? 0) + 1
        seq[id] = n
        Task {
            do {
                _ = try await request("POST", "v1/w/records", ["kind": kind, "id": id, "data": data, "sort": sort], token: a.token)
                error = nil
                then?()
            } catch {
                guard seq[id] == n else { return }
                self.error = "Не сохранено: " + error.localizedDescription
                await refresh(force: true)
            }
        }
    }

    private func remove(_ kind: String, id: String) {
        guard let a = auth() else { return }
        Task {
            do { _ = try await request("POST", "v1/w/records/delete", ["kind": kind, "id": id], token: a.token) }
            catch { self.error = "Не удалено: " + error.localizedDescription; await refresh(force: true) }
        }
    }

    /// Иллюстрация: файл уходит на сервер, в блок попадает ссылка /v1/f/<id>.
    func upload(_ url: URL) async -> String? {
        guard let a = auth(), let data = try? Data(contentsOf: url) else { return nil }
        guard data.count <= 20 * 1024 * 1024 else { error = "Картинка больше 20 МБ"; return nil }
        let name = url.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "image"
        guard let target = URL(string: "v1/w/files?name=\(name)", relativeTo: AccountAPI.server) else { return nil }
        var req = URLRequest(url: target, timeoutInterval: 120)
        req.httpMethod = "POST"
        req.setValue("Bearer \(a.token)", forHTTPHeaderField: "Authorization")
        req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
        let ext = url.pathExtension.lowercased()
        req.setValue(["png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "svg": "image/svg+xml", "heic": "image/heic"][ext] ?? "application/octet-stream",
                     forHTTPHeaderField: "Content-Type")
        req.httpBody = data
        do {
            let (body, response) = try await URLSession.shared.data(for: req)
            guard (200..<300).contains((response as? HTTPURLResponse)?.statusCode ?? 0),
                  let json = try JSONSerialization.jsonObject(with: body) as? [String: Any], let u = json["url"] as? String else {
                error = "Не удалось загрузить картинку"; return nil
            }
            return u
        } catch { self.error = "Не удалось загрузить картинку"; return nil }
    }

    /// Картинка вики: файлы Artifact (/v1/f/…) отдаются только с токеном.
    private var images: [String: NSImage] = [:]
    func image(_ src: String) async -> NSImage? {
        if let i = images[src] { return i }
        guard let url = URL(string: src, relativeTo: AccountAPI.server) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 60)
        if src.hasPrefix("/v1/"), let a = auth() { req.setValue("Bearer \(a.token)", forHTTPHeaderField: "Authorization") }
        guard let (data, _) = try? await URLSession.shared.data(for: req), let img = NSImage(data: data) else { return nil }
        images[src] = img
        return img
    }

    private func request(_ method: String, _ path: String, _ body: [String: Any]?, token: String) async throws -> [String: Any] {
        try await SaturnServer.json(method, path, body, token: token)
    }

    /// Для снимков и тестов: данные без сервера.
    func preview(wikis: [[String: Any]], pages: [[String: Any]]) {
        self.wikis = wikis.map(Wiki.init); self.pages = pages.map(WikiPage.init); loaded = true
    }
}

/// JSON-запрос к серверу Artifact с токеном аккаунта — для разделов, которые работают напрямую с сервером (вики, корзина).
enum SaturnServer {
    static func json(_ method: String, _ path: String, _ body: [String: Any]?, token: String) async throws -> [String: Any] {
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
        do { (data, response) = try await URLSession.shared.data(for: req) }
        catch { throw AccountAPI.Failure(message: "Нет связи с сервером Artifact", status: 0) }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(status) else { throw AccountAPI.Failure(message: json["error"] as? String ?? "Сервер ответил \(status)", status: status) }
        return json
    }
}
