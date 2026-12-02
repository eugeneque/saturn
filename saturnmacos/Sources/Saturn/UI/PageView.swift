import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// Где лежит редактор: в собранном приложении — Contents/Resources/editor, при `swift run` — папка Resources в репозитории.
enum EditorBundle {
    static var directory: URL {
        if let res = Bundle.main.resourceURL?.appendingPathComponent("editor"),
           FileManager.default.fileExists(atPath: res.appendingPathComponent("index.html").path) { return res }
        return URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Resources/editor")
    }
}

/// Владеет WKWebView с Editor.js и переводит его сообщения в изменения страницы.
@MainActor
final class EditorController: NSObject, ObservableObject, WKScriptMessageHandler, WKNavigationDelegate {
    let webView: WKWebView
    private weak var library: Library?
    private weak var integrations: Integrations?
    private var pageID = ""
    var activeBlock = ""
    private var remoteLoad = false
    private var ready = false
    private var pending: [String: Any]?
    private var sentIndex: [[String: String]] = []
    private var sentTasks: [[String: String]] = []
    private var sentFolders: [[String: String]] = []
    var onOpenFolder: ((String) -> Void)?
    var onOpenTask: ((String) -> Void)?
    /// Режим правки: страница открывается «запечённой» (только чтение), «Редактировать» включает правку.
    @Published private(set) var editing = false
    /// «Сохранить» в панели редактора: правка закончена; true — что-то меняли.
    var onSaved: ((Bool) -> Void)?
    private let media = MediaSchemeHandler()
    /// Открыть другую страницу (ссылка на страницу, строка базы данных).
    var onOpenPage: ((String) -> Void)?
    /// Даты в тексте сверяются с календарём; «Добавить в календарь» открывает лист в PageView.
    weak var calendars: CalendarCenter?
    var onDateAdd: ((EventDraft) -> Void)?
    var onOpenCalendar: (() -> Void)?
    var onOpenMail: (() -> Void)?
    var onPickDigestCity: (() -> Void)?
    /// Комментарий, к которому нужно перейти при открытии страницы (из «Входящих»).
    private static var pendingFocus: (page: String, comment: String)?
    static func focusComment(page: String, comment: String) {
        pendingFocus = (page, comment)
        NotificationCenter.default.post(name: .saturnFocusComment, object: nil)
    }
    private var focusObserver: NSObjectProtocol?

    /// Токен аккаунта для обсуждения страницы (`Resources/editor/discussion.js`); без входа — nil.
    var discussionToken: (() -> String?)?
    /// Автор комментариев к тексту (`Resources/editor/comments.js`): `{id, name}` аккаунта, без входа — пусто.
    var author: [String: String] = [:]

    override init() {
        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.setURLSchemeHandler(media, forURLScheme: MediaSchemeHandler.scheme)
        config.mediaTypesRequiringUserActionForPlayback = .all
        webView = WKWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        super.init()
        config.userContentController.add(WeakHandler(self), name: "saturn")
        webView.navigationDelegate = self
        // Страница уже открыта — переходим к комментарию сразу.
        focusObserver = NotificationCenter.default.addObserver(forName: .saturnFocusComment, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.ready, let f = Self.pendingFocus, f.page == self.pageID,
                      let data = try? JSONSerialization.data(withJSONObject: [f.comment]) else { return }
                Self.pendingFocus = nil
                self.webView.evaluateJavaScript("window.SaturnDiscussion && window.SaturnDiscussion.focus(\(String(decoding: data, as: UTF8.self).dropFirst().dropLast()))")
            }
        }
        let dir = EditorBundle.directory
        webView.loadFileURL(dir.appendingPathComponent("index.html"), allowingReadAccessTo: dir)
    }

    func open(_ page: String, library: Library, integrations: Integrations? = nil, accent: Color) {
        self.library = library
        library.prepareRemoteEditors[page] = { [weak self] in
            guard let self else { return true }
            guard self.ready else { return false }
            return (try? await self.webView.evaluateJavaScript("window.saturn.prepareRemote()")) as? Bool ?? false
        }
        library.finishRemoteEditors[page] = { [weak self, weak library] changed in
            guard let self, let library else { return }
            if changed {
                self.remoteLoad = true
                self.open(page, library: library, accent: accent)
                self.remoteLoad = false
            } else { self.webView.evaluateJavaScript("window.saturn.cancelRemote()") }
        }
        if let integrations { self.integrations = integrations }
        // Новая пустая страница сразу открывается на правку, остальные — для чтения.
        if page != pageID {
            let info = library.page(page)
            editing = (info?.title ?? "").isEmpty && Blocks.plain(library.content(of: page)).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        pageID = page
        media.directory = library.mediaDirectory
        media.mime = { [weak library] name in
            library?.db.query("SELECT mime FROM sync_files WHERE id = ? AND mime != ''", [name]) { $0.text(0) }.first
        }
        let info = library.page(page)
        sentIndex = pageIndex(library)
        let doc: [String: Any] = [
            "id": page,
            "title": info?.title ?? "",
            "icon": info?.icon ?? "",
            "meta": meta(info),
            "data": library.content(of: page),
            "accent": accent.hexString,
            "pages": sentIndex,
            "tasks": { sentTasks = taskIndex(library); return sentTasks }(),
            "folders": { sentFolders = folderIndex(library); return sentFolders }(),
            "cover": coverObject(library.cover(of: page)) ?? NSNull(),
            "dates": AIPolicy(library).dates,
            "readOnly": library.setting("page.\(page).locked") == "1",
            // Широкий вид — по умолчанию; «0» — пользователь выбрал узкий текст.
            "wide": library.setting("page.\(page).wide") != "0",
            "smallText": library.setting("page.\(page).smallText") == "1",
            "user": author,
            "editing": editing,
        ]
        if ready { send(doc) } else { pending = doc }
    }

    /// Перечитать содержимое из базы (после обработки моделью или MCP).
    func reload(accent: Color) {
        guard let library else { return }
        open(pageID, library: library, accent: accent)
    }

    func flushLocal() async throws {
        _ = try await webView.callAsyncJavaScript("await window.saturn.flushLocal()", arguments: [:], in: nil, contentWorld: .page)
    }

    func importXlsx() { webView.evaluateJavaScript("window.saturn.importXlsx()") }

    func pickIcon() { webView.evaluateJavaScript("window.saturn.pickIcon()") }

    func setEditing(_ on: Bool) { webView.evaluateJavaScript("window.saturn.setEditing(\(on))") }

    func notify(_ text: String) { js("window.saturn.notify", text) }

    func setMeta(_ text: String) { js("window.saturn.setMeta", text) }

    /// Подпись под заголовком: когда создана и изменена.
    var baseMeta: String { meta(library?.page(pageID)) }

    /// Были ли правки с прошлого опроса присутствия.
    func takeEdited() async -> Bool { ((try? await webView.evaluateJavaScript("window.saturn.takeEdited()")) as? Bool) ?? false }

    private func js(_ fn: String, _ arg: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [arg]) else { return }
        webView.evaluateJavaScript("\(fn)(...\(String(decoding: data, as: UTF8.self)))")
    }

    fileprivate func setPresence(_ participants: [PagePresence]) {
        guard let data = try? JSONEncoder().encode(participants) else { return }
        webView.evaluateJavaScript("window.saturn.setPresence(\(String(decoding: data, as: UTF8.self)))")
    }

    /// Календарь изменился — даты на странице перекрашиваются.
    func refreshDates() { if ready { webView.evaluateJavaScript("window.saturn.refreshDates()") } }

    func insertTodos(after block: String, _ items: [String]) { call("window.saturn.insertTodos", [block, items]) }

    /// Даты в полях страницы и что на них в календаре — ответ на запрос dates.js.
    private func dates(_ texts: [String], id: String) {
        guard let library, AIPolicy(library).dates else { return reply(id, []) }
        let ai = AIPolicy(library).draftTodos
        let hm = Date.FormatStyle().hour().minute()
        var out: [[String: Any]] = []
        for (i, text) in texts.enumerated() where !text.isEmpty {
            for m in DateDetector.detect(text) {
                let status = calendars?.status(of: m, page: pageID) ?? DateStatus(state: .free, events: [])
                guard status.state != .past else { continue }
                out.append([
                    "i": i, "from": m.range.location, "to": m.range.location + m.range.length, "text": m.text,
                    "start": m.start.timeIntervalSince1970 * 1000, "end": m.end.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull(),
                    "hasTime": m.hasTime, "label": m.label, "state": status.state.rawValue, "ai": ai,
                    "events": status.events.prefix(4).map { e in
                        ["title": e.title, "page": e.pageID,
                         "time": e.allDay ? "весь день" : e.start.formatted(hm)] as [String: Any]
                    },
                ])
            }
        }
        reply(id, out)
    }

    private func dateAdd(_ body: [String: Any]) {
        guard let start = (body["start"] as? Double).map({ Date(timeIntervalSince1970: $0 / 1000) }) else { return }
        let own = body["context"] as? String ?? ""
        let around = body["around"] as? String ?? ""
        let context = around.isEmpty ? own : "Абзац с датой:\n\(own)\n\nСоседние абзацы (только для понимания):\n\(around)"
        let text = body["text"] as? String ?? ""
        onDateAdd?(EventDraft(title: Automation.fallbackTitle(own, match: text), start: start,
                              end: (body["end"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) },
                              hasTime: body["hasTime"] as? Bool ?? false, context: context, page: pageID,
                              blockId: body["blockId"] as? String ?? ""))
    }

    /// Названия и значки страниц для ссылок «/» и строк баз — отправляем, только если что-то поменялось.
    func updatePages() {
        guard ready, let library else { return }
        let index = pageIndex(library)
        if index != sentIndex { sentIndex = index; call("window.saturn.setPages", [index]) }
        let tasks = taskIndex(library)
        if tasks != sentTasks { sentTasks = tasks; call("window.saturn.setTasks", [tasks]) }
        let folders = folderIndex(library)
        if folders != sentFolders { sentFolders = folders; call("window.saturn.setFolders", [folders]) }
    }

    /// Папки — для виджета «Папки проекта» в Widget Polygon: имя, родитель, число страниц внутри.
    private func folderIndex(_ library: Library) -> [[String: String]] {
        library.folders.map { f in
            ["id": f.id, "name": f.name, "parent": f.parentId ?? "", "space": f.spaceId, "spaceName": library.space(f.spaceId)?.name ?? "", "project": f.isProject ? "1" : "", "pages": String(library.pageCount(folder: f.id))]
        }
    }

    /// Своя запись встречи, упомянутая на странице пространства, открывается его участникам (чтение и комментарии) — как в вебе.
    private var granted: Set<String> = []
    private func grantMentionedMeetings(_ content: String) {
        guard let library, let space = library.page(pageID)?.spaceId, library.space(space)?.type != "meetings" else { return }
        let mine = library.meetingPageIDs()
        let regex = try? NSRegularExpression(pattern: "#page:([\\w-]+)")
        let ns = content as NSString
        for m in regex?.matches(in: content, range: NSRange(location: 0, length: ns.length)) ?? [] {
            let id = ns.substring(with: m.range(at: 1)), key = id + "/" + space
            guard mine.contains(id), !granted.contains(key), let token = discussionToken?() else { continue }
            granted.insert(key)
            Task { @MainActor in
                do { _ = try await SpaceAPI.call("v1/w/pages/\(id)/grant", ["spaceId": space], token: token) } catch { granted.remove(key) }
            }
        }
    }

    /// Задачи для упоминаний «/» → «Упомянуть задачу»: только с ключом (SYNT-12).
    private func taskIndex(_ library: Library) -> [[String: String]] {
        library.tasks.compactMap { t in
            let key = library.key(of: t)
            guard !key.isEmpty else { return nil }
            let who = t.spaceId.flatMap { s in library.members(of: s).first { $0.id == t.assignee } }
            return ["key": key, "title": t.title, "status": t.status, "project": t.projectId.flatMap { library.folder($0)?.name } ?? "", "assignee": who?.title ?? "",
                    "assigneeId": t.assignee ?? "", "projectId": t.projectId ?? "", "due": t.due.map { String(Int($0.timeIntervalSince1970 * 1000)) } ?? ""]
        }
    }

    private func pageIndex(_ library: Library) -> [[String: String]] {
        library.pages.map { p in
            let path = ([library.space(p.spaceId)?.name ?? ""] + library.path(of: p.folderId).map(\.name))
                .filter { !$0.isEmpty }.joined(separator: " / ")
            // project — для виджетов Widget Polygon: задачи и прогресс по умолчанию из проекта страницы.
            return ["id": p.id, "title": p.title, "icon": p.icon, "path": path, "project": library.project(of: p.folderId)?.id ?? "", "folder": p.folderId ?? ""]
        }
    }

    /// Обложка для редактора: своя картинка уходит data-URL — у WKWebView нет доступа к папке профиля.
    private func coverObject(_ json: String) -> [String: Any]? {
        guard let library, let data = json.data(using: .utf8),
              var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let file = Library.coverFile(json) {
            let url = library.coversDirectory.appendingPathComponent(file)
            guard let bytes = try? Data(contentsOf: url) else { return nil }
            let mime = url.pathExtension.lowercased() == "gif" ? "image/gif" : url.pathExtension.lowercased() == "png" ? "image/png" : "image/jpeg"
            obj["src"] = "data:\(mime);base64,\(bytes.base64EncodedString())"
        }
        return obj
    }

    /// Своя обложка: выбор файла, уменьшение до разумного размера, копия в папку профиля.
    private func pickCover(id: String) {
        guard let library else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.message = "Выберите картинку для обложки"
        panel.begin { [weak self] response in
            MainActor.assumeIsolated {
                guard let self else { return }
                guard response == .OK, let src = panel.url, let file = Self.importCover(src, into: library.coversDirectory) else {
                    self.reply(id, NSNull()); return
                }
                let json = #"{"kind":"image","file":"\#(file)","y":50}"#
                library.setCover(self.pageID, json)
                self.reply(id, self.coverObject(json) ?? NSNull())
            }
        }
    }

    nonisolated static func importCover(_ src: URL, into dir: URL) -> String? {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = UUID().uuidString
        // GIF копируем как есть — чтобы не потерять анимацию.
        if src.pathExtension.lowercased() == "gif" {
            let dst = dir.appendingPathComponent(name + ".gif")
            return (try? FileManager.default.copyItem(at: src, to: dst)) != nil ? dst.lastPathComponent : nil
        }
        guard let image = NSImage(contentsOf: src), let rep = image.representations.first else { return nil }
        let w = CGFloat(rep.pixelsWide > 0 ? rep.pixelsWide : Int(image.size.width))
        let h = CGFloat(rep.pixelsHigh > 0 ? rep.pixelsHigh : Int(image.size.height))
        guard w > 0, h > 0 else { return nil }
        let scale = min(1, 2400 / w)
        let size = NSSize(width: (w * scale).rounded(), height: (h * scale).rounded())
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
                                            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        image.draw(in: NSRect(origin: .zero, size: size), from: .zero, operation: .copy, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        guard let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.86]) else { return nil }
        let dst = dir.appendingPathComponent(name + ".jpg")
        return (try? jpeg.write(to: dst)) != nil ? dst.lastPathComponent : nil
    }

    /// Файл для блоков «Изображение», «Видео», «Аудио», «Файл»: копия ложится в папку профиля, редактор получает её имя.
    private func pickFile(kind: String, id: String) {
        guard let library else { return reply(id, NSNull()) }
        let panel = NSOpenPanel()
        switch kind {
        case "image": panel.allowedContentTypes = [.image]
        case "video": panel.allowedContentTypes = [.movie]
        case "audio": panel.allowedContentTypes = [.audio]
        default: break
        }
        panel.allowsMultipleSelection = false
        panel.message = ["image": "Выберите изображение", "video": "Выберите видео", "audio": "Выберите аудио"][kind] ?? "Выберите файл"
        panel.begin { [weak self] response in
            MainActor.assumeIsolated {
                guard let self else { return }
                guard response == .OK, let src = panel.url else { return self.reply(id, NSNull()) }
                let dir = library.mediaDirectory
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let name = UUID().uuidString + (src.pathExtension.isEmpty ? "" : "." + src.pathExtension.lowercased())
                guard (try? FileManager.default.copyItem(at: src, to: dir.appendingPathComponent(name))) != nil else { return self.reply(id, NSNull()) }
                let size = (try? src.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                self.reply(id, ["file": name, "name": src.lastPathComponent, "size": size])
            }
        }
    }

    /// XLSX читается локально; исходный файл не загружается на сервер.
    private func pickXlsx(id: String) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "xlsx") ?? .data]
        panel.allowsMultipleSelection = false
        panel.message = "Выберите таблицу Excel (.xlsx), до 10 МБ"
        panel.begin { [weak self] response in
            MainActor.assumeIsolated {
                guard let self else { return }
                guard response == .OK, let url = panel.url else { return self.reply(id, NSNull()) }
                guard url.pathExtension.lowercased() == "xlsx",
                      let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                      size <= 10 * 1024 * 1024 else {
                    return self.reply(id, ["error": "Выберите XLSX размером до 10 МБ."])
                }
                do {
                    let data = try Data(contentsOf: url)
                    self.reply(id, ["name": url.lastPathComponent, "base64": data.base64EncodedString()])
                } catch {
                    self.reply(id, ["error": "Не удалось прочитать файл."])
                }
            }
        }
    }

    /// Обсуждение в конце страницы: редактор просит адрес API, ответ — `{data}` или `{error}`.
    /// Пропускаем только адреса комментариев, чтобы страница не могла ходить в остальной API от имени аккаунта.
    private func discussion(_ body: [String: Any]) {
        let id = body["requestId"] as? String ?? ""
        let path = body["path"] as? String ?? ""
        let method = body["method"] as? String == "POST" ? "POST" : "GET"
        guard path.range(of: #"^(projects/[^/?#]+/activity(?:\?(?:types=[a-z.,]*&)?limit=(?:20|50|100))?|pages/[^/?#]+/comments|comments/[^/?#]+(/react|/delete)?)$"#, options: .regularExpression) != nil else {
            return reply(id, ["error": "Недопустимый запрос"])
        }
        guard let token = discussionToken?() else {
            return reply(id, ["error": "Войдите в аккаунт Artifact и включите синхронизацию, чтобы обсуждать страницы с участниками", "status": 401])
        }
        let payload = method == "POST" ? (body["body"] as? [String: Any] ?? [:]) : nil
        Task {
            var base = AccountAPI.server.absoluteString
            while base.hasSuffix("/") { base.removeLast() }
            do {
                let data = try await AccountAPI.json(method, "v1/w/" + path, body: payload, token: token)
                reply(id, ["data": data, "base": base])
            } catch {
                let failure = error as? AccountAPI.Failure
                reply(id, ["error": failure?.message ?? error.localizedDescription, "status": failure?.status ?? 0])
            }
        }
    }

    /// Graph View в Widget Polygon: ссылки из текста страниц — на страницы (#page:, блок pageLink) и задачи (#task:).
    private func graph(_ ids: [String], id: String) {
        guard let library else { return reply(id, ["error": "Нет данных"]) }
        let patterns = [#"#page:([\w-]+)"#, #""type"\s*:\s*"pageLink"\s*,\s*"data"\s*:\s*\{\s*"id"\s*:\s*"([\w-]+)""#, #"#task:([\w-]+)"#]
            .compactMap { try? NSRegularExpression(pattern: $0) }
        var links: [String: [String: [String]]] = [:]
        for page in ids.prefix(500) where library.page(page) != nil {
            let content = library.content(of: page), ns = content as NSString
            let found = patterns.map { re in
                re.matches(in: content, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range(at: 1)) }
            }
            links[page] = ["pages": Array(Set(found[0] + found[1])), "tasks": Array(Set(found[2].map { $0.uppercased() }))]
        }
        reply(id, ["links": links])
    }

    /// Ответ на запрос редактора (Bridge.request в ui.js).
    private func reply(_ id: String, _ value: Any) {
        call("window.saturn.reply", [id, value])
    }

    private func call(_ fn: String, _ args: [Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: args, options: [.fragmentsAllowed]) else { return }
        let list = String(decoding: data, as: UTF8.self).dropFirst().dropLast()
        webView.evaluateJavaScript("\(fn)(\(list))")
    }

    /// Новая страница рядом с текущей — из «/» → Ссылка на страницу или из строки базы данных.
    private func createPage(title: String, id: String) {
        guard let library, let here = library.page(pageID) else { return reply(id, NSNull()) }
        let new = library.createPage(space: here.spaceId, folder: here.folderId, title: title)
        // Сначала индекс — чтобы ссылка сразу нашла новую страницу.
        updatePages()
        reply(id, ["id": new, "title": title, "icon": ""])
    }

    private func meta(_ p: PageInfo?) -> String {
        guard let p else { return "" }
        let f = Date.FormatStyle().day().month(.wide).hour().minute()
        return "Создана \(p.created.formatted(f)) · изменена \(p.updated.formatted(.relative(presentation: .named)))"
    }

    private func send(_ doc: [String: Any]) {
        var doc = doc
        // Открыли из уведомления об ответе — обсуждение прокрутится к комментарию (discussion.js).
        if let f = Self.pendingFocus, f.page == doc["id"] as? String { doc["focusComment"] = f.comment; Self.pendingFocus = nil }
        guard let data = try? JSONSerialization.data(withJSONObject: doc) else { return }
        webView.evaluateJavaScript("window.saturn.\(remoteLoad ? "loadRemote" : "load")(\(String(decoding: data, as: UTF8.self)))")
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            let text = body["text"] as? String ?? ""
            let data = body["data"] as? String ?? ""
            defer { if let seq = body["editSeq"] as? Int { webView.evaluateJavaScript("window.saturn.ackLocal(\(seq))") } }
            switch type {
            case "ready":
                ready = true
                if let p = pending { send(p); pending = nil }
            case "dirty":
                if let db = library?.db {
                    db.run("INSERT OR REPLACE INTO sync_editor_pending(id) VALUES(?)", [pageID])
                    db.run("INSERT OR REPLACE INTO sync_outbox(kind, id, seq) VALUES('page', ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_outbox))", [pageID])
                }
            case "presence": activeBlock = body["block"] as? String ?? ""
            case "editing": editing = body["on"] as? Bool ?? false
            case "saved": onSaved?(body["edited"] as? Bool ?? false)
            case "change":
                library?.saveContent(pageID, data)
                library?.db.run("DELETE FROM sync_editor_pending WHERE id = ?", [pageID])
                grantMentionedMeetings(data)
            case "title": library?.setTitle(pageID, text)
            case "icon": library?.setIcon(pageID, text)
            case "ai": rewrite(text, action: body["action"] as? String ?? "", id: body["requestId"] as? String ?? "")
            case "unfurl": unfurl(body["url"] as? String ?? "", id: body["requestId"] as? String ?? "")
            case "openPage": if let id = body["id"] as? String, library?.page(id) != nil { onOpenPage?(id) }
            case "openTask": if let key = body["key"] as? String { onOpenTask?(key) }
            case "openFolder": if let id = body["id"] as? String, library?.folder(id) != nil { onOpenFolder?(id) }
            case "print":
                // Печать страницы из панели редактора: системное окно печати поверх окна Artifact.
                let info = NSPrintInfo.shared
                info.horizontalPagination = .fit
                info.isVerticallyCentered = false
                let op = webView.printOperation(with: info)
                op.view?.frame = webView.bounds
                if let window = webView.window { op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil) } else { op.run() }
            case "createPage": createPage(title: text.isEmpty ? (body["title"] as? String ?? "") : text, id: body["requestId"] as? String ?? "")
            case "renamePage": if let id = body["id"] as? String { library?.setTitle(id, body["title"] as? String ?? "") }
            case "cover": library?.setCover(pageID, data)
            case "pickCover": pickCover(id: body["requestId"] as? String ?? "")
            case "pickXlsx": pickXlsx(id: body["requestId"] as? String ?? "")
            case "pickFile": pickFile(kind: body["kind"] as? String ?? "file", id: body["requestId"] as? String ?? "")
            case "openFile":
                if let library, let file = body["file"] as? String, !file.contains("/") {
                    NSWorkspace.shared.open(library.mediaDirectory.appendingPathComponent(file))
                }
            case "dates": dates(body["texts"] as? [String] ?? [], id: body["requestId"] as? String ?? "")
            case "dateAdd": dateAdd(body)
            case "openCalendar": onOpenCalendar?()
            case "openMail": onOpenMail?()
            case "pickDigestCity": onPickDigestCity?()
            case "digest":
                let id = body["requestId"] as? String ?? ""
                let force = body["force"] as? Bool ?? false
                guard let library else { reply(id, ["error": "Локальные данные ещё не загружены"]); break }
                Task {
                    let result = await DigestCenter.shared.cards(library: library, force: force)
                    reply(id, result)
                }
            case "discussion": discussion(body)
            case "graph": graph(body["ids"] as? [String] ?? [], id: body["requestId"] as? String ?? "")
            case "jsError": NSLog("Artifact: editor \(text)")
            case "open": if let url = URL(string: body["url"] as? String ?? ""), url.scheme != "file" { NSWorkspace.shared.open(url) }
            default: break
            }
        }
    }

    /// Переписывает выделенный фрагмент моделью по умолчанию и возвращает результат в редактор.
    private func rewrite(_ text: String, action: String, id: String) {
        Task {
            var result: String?, error: String?
            if let integrations, let model = integrations.defaultModel {
                do {
                    result = try await integrations.complete(model: model, system: SnippetAction.system(action), prompt: text)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                } catch let e {
                    error = e.localizedDescription
                }
            } else {
                error = "Подключите модель в «Приложениях» — и Artifact сможет переписывать текст."
            }
            guard let data = try? JSONSerialization.data(withJSONObject: [id, result as Any? ?? NSNull(), error as Any? ?? NSNull()] as [Any]) else { return }
            let args = String(decoding: data, as: UTF8.self).dropFirst().dropLast()
            _ = try? await webView.evaluateJavaScript("window.saturn.aiResult(\(args))")
        }
    }

    /// Достаёт заголовок, картинку и значок ссылки для упоминания или закладки.
    private func unfurl(_ url: String, id: String) {
        Task {
            let meta = await LinkPreview.fetch(url)
            guard let data = try? JSONSerialization.data(withJSONObject: [id, meta] as [Any]) else { return }
            let args = String(decoding: data, as: UTF8.self).dropFirst().dropLast()
            _ = try? await webView.evaluateJavaScript("window.saturn.unfurlResult(\(args))")
        }
    }

    /// Редактор никуда не уходит со своей страницы: внешние ссылки открываются в браузере.
    /// Встраивания (YouTube, Figma, HTML-блок) живут в своих фреймах — им загружаться можно.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, url.scheme != "file", url.scheme != "about" else { return decisionHandler(.allow) }
        if let frame = action.targetFrame, !frame.isMainFrame { return decisionHandler(.allow) }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    /// WKUserContentController держит обработчик сильно — прокладка разрывает цикл.
    private final class WeakHandler: NSObject, WKScriptMessageHandler {
        weak var target: EditorController?
        init(_ target: EditorController) { self.target = target }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
            target?.userContentController(c, didReceive: m)
        }
    }
}

/// Отдаёт редактору файлы медиа-блоков из папки профиля: saturn-media://local/<имя>.
/// Видео и аудио WebKit читает кусками — поэтому поддержан заголовок Range.
final class MediaSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "saturn-media"
    var directory: URL?
    var mime: ((String) -> String?)?

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let dir = directory else { return task.didFailWithError(URLError(.badURL)) }
        let name = url.lastPathComponent
        let file = dir.appendingPathComponent(name)
        guard !name.contains("/"), !name.contains("\\"), name != ".", name != "..", let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        var body = data, status = 200
        var headers = [
            "Content-Type": UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? mime?(name) ?? "application/octet-stream",
            "Accept-Ranges": "bytes",
        ]
        if let range = task.request.value(forHTTPHeaderField: "Range"), let (lo, hi) = Self.bytes(range, count: data.count) {
            body = data.subdata(in: lo..<(hi + 1))
            status = 206
            headers["Content-Range"] = "bytes \(lo)-\(hi)/\(data.count)"
        }
        headers["Content-Length"] = String(body.count)
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else { return }
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    /// «bytes=a-b», «bytes=a-», «bytes=-n» → границы включительно.
    private static func bytes(_ header: String, count: Int) -> (Int, Int)? {
        guard count > 0, header.hasPrefix("bytes=") else { return nil }
        let parts = header.dropFirst(6).split(separator: ",").first?.split(separator: "-", omittingEmptySubsequences: false) ?? []
        guard parts.count == 2 else { return nil }
        let a = Int(parts[0].trimmingCharacters(in: .whitespaces)), b = Int(parts[1].trimmingCharacters(in: .whitespaces))
        let lo: Int, hi: Int
        switch (a, b) {
        case let (a?, b?): (lo, hi) = (a, min(b, count - 1))
        case let (a?, nil): (lo, hi) = (a, count - 1)
        case let (nil, n?): (lo, hi) = (max(0, count - n), count - 1)
        default: return nil
        }
        return lo <= hi && lo < count ? (lo, hi) : nil
    }
}

private struct EditorWebView: NSViewRepresentable {
    let controller: EditorController
    func makeNSView(context: Context) -> WKWebView { controller.webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

private struct PagePresence: Codable, Identifiable {
    let userId, name, block: String
    var editing: Bool? = nil
    var color: Int? = nil
    var id: String { userId }
}
/// Кто правил страницу: последняя правка и последнее «Сохранить» с соавторами сеанса.
private struct PageHistory: Decodable, Equatable {
    struct Person: Decodable, Equatable { let userId: String; let name: String }
    struct Edit: Decodable, Equatable { let userId: String; let name: String; let at: Double }
    struct Save: Decodable, Equatable { let userId: String; let name: String; let at: Double; let editors: [Person] }
    var lastEdit: Edit?
    var lastSave: Save?

    /// «Евгений», «Евгений и ещё 1» — кто последним менял страницу.
    var who: String? {
        if let s = lastSave, (lastEdit?.at ?? 0) <= s.at + 1000, !s.editors.isEmpty {
            return s.editors.count > 1 ? "@\(s.editors[0].name) и ещё \(s.editors.count - 1)" : "@\(s.editors[0].name)"
        }
        return lastEdit.map { "@\($0.name)" }
    }
}
private struct PagePresenceResponse: Decodable {
    let participants: [PagePresence]
    let lastEdit: PageHistory.Edit?
    let lastSave: PageHistory.Save?
}

struct PageView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var integrations: Integrations
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var sync: SyncCenter
    let pageID: String

    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @StateObject private var editor = EditorController()
    @State private var confirmDelete = false
    @State private var showActions = false
    @State private var showShare = false
    @State private var actionQuery = ""
    @State private var copiedLink = false
    @State private var processing: AIAction?
    @State private var aiError: String?
    @State private var confirmAction: AIAction?
    @State private var eventDraft: EventDraft?
    @State private var digestCityPicker = false
    @State private var participants: [PagePresence] = []
    @State private var presenceSession = UUID().uuidString
    @State private var history = PageHistory()
    /// Время последнего «Сохранить», которое мы уже видели: новое от соавтора — уведомление сверху.
    @State private var seenSave: Double?

    var body: some View {
        if let page = library.page(pageID) {
            VStack(spacing: 0) {
                // В правке сверху — панель форматирования редактора во всю ширину.
                if !editor.editing { toolbar(page) }
                if let error = sync.pageErrors[pageID] {
                    HStack {
                        Text(error).font(Theme.text(11.5))
                        Button("Сохранить отдельной страницей") {
                            Task { do { try await editor.flushLocal(); try await sync.recoverPage(pageID) } catch { aiError = error.localizedDescription } }
                        }
                    }.padding(8).foregroundStyle(Theme.danger)
                }
                if let error = sync.error {
                    HStack { Text(error).font(Theme.text(11.5)); Spacer() }.padding(8).foregroundStyle(Theme.danger)
                }
                editorArea
            }
            .onChange(of: meetings.touched) { _, t in
                if t.page == pageID { editor.reload(accent: Theme.accent(planet)) }
            }
            .onAppear {
                editor.onOpenPage = { [workspace] in workspace.open(.page($0)) }
                editor.onOpenFolder = { [workspace] in workspace.open(.folder($0)) }
                editor.onSaved = { edited in saved(edited) }
                editor.onOpenTask = { [workspace, library] key in
                    guard let t = library.task(key: key) else { return }
                    if let s = t.spaceId { AppPaths.defaults.set(s, forKey: Sidebar.activeSpaceKey) }
                    if let p = t.projectId { AppPaths.defaults.set(p, forKey: TasksView.projectKey) }
                    TasksView.pendingOpen = t.id
                    workspace.open(.tasks)
                    NotificationCenter.default.post(name: .saturnOpenTask, object: nil)
                }
                editor.calendars = calendars
                editor.onDateAdd = { eventDraft = $0 }
                editor.onOpenCalendar = { [workspace] in workspace.open(.calendar) }
                editor.onOpenMail = { [workspace] in workspace.open(.mail) }
                editor.onPickDigestCity = { digestCityPicker = true }
                editor.discussionToken = { [account] in account.syncAuth?.token }
                editor.author = ["id": account.user?.id ?? "", "name": account.user.map { $0.name.isEmpty ? $0.email : $0.name } ?? ""]
                editor.open(pageID, library: library, integrations: integrations, accent: Theme.accent(planet))
            }
            .task(id: pageID) {
                while !Task.isCancelled {
                    if let auth = account.syncAuth {
                        do {
                            let edited = await editor.takeEdited()
                            let result: PagePresenceResponse = try await AccountAPI.call("POST", "v1/w/pages/\(pageID)/presence", body: [
                                "session": presenceSession, "block": editor.editing ? editor.activeBlock : "",
                                "editing": editor.editing ? "true" : "false", "edited": edited ? "true" : "false",
                            ], token: auth.token)
                            if !Task.isCancelled {
                                participants = result.participants
                                editor.setPresence(result.participants)
                                apply(PageHistory(lastEdit: result.lastEdit, lastSave: result.lastSave))
                            }
                        } catch { participants = []; editor.setPresence([]) }
                    }
                    // Пока правим — чаще: флажки соавторов двигаются почти вживую.
                    do { try await Task.sleep(for: .seconds(editor.editing ? 2 : 5)) } catch { break }
                }
            }
            .onChange(of: library.pages) { editor.updatePages() }
            .onChange(of: library.tasks) { editor.updatePages() }

            .alert("Удалить страницу «\(page.displayTitle)»?", isPresented: $confirmDelete) {
                Button("Удалить", role: .destructive) {
                    library.deletePage(pageID)
                    workspace.prune { $0 != .page(pageID) }
                }
                Button("Отмена", role: .cancel) {}
            }
            .alert("Не удалось выполнить действие", isPresented: Binding(get: { aiError != nil }, set: { if !$0 { aiError = nil } })) {
                Button("Понятно", role: .cancel) {}
            } message: { Text(aiError ?? "") }
            .alert("\(confirmAction?.title ?? "")?", isPresented: Binding(get: { confirmAction != nil }, set: { if !$0 { confirmAction = nil } })) {
                Button("Запустить") { if let a = confirmAction { run(a) } }
                Button("Отмена", role: .cancel) {}
            } message: {
                Text("\(integrations.defaultModel?.title ?? "Модель") получит текст страницы и допишет ответ в конец.")
            }
        } else {
            VStack(spacing: 8) {
                SerifTitle("Страница", italic: "удалена", size: 26)
                Text("Её больше нет в базе.").foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var editorArea: some View {
        ZStack(alignment: .top) {
            EditorWebView(controller: editor)
            if let processing {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("\(integrations.defaultModel?.title ?? "Модель") · \(processing.title.lowercased())…")
                        .font(Theme.text(12.5))
                }
                .padding(.horizontal, 14).frame(height: 34)
                .background(Capsule().fill(Theme.surface))
                .overlay(Capsule().strokeBorder(Theme.line))
                .shadow(color: .black.opacity(0.08), radius: 10, y: 4)
                .padding(.top, 12)
            }
        }
        .overlay(alignment: .bottom) {
            if meetings.folder(of: pageID) != nil { MeetingAskBar(pageID: pageID) }
        }
        .overlay(alignment: .topTrailing) {
            if meetings.folder(of: pageID) != nil { MeetingDatesBar(pageID: pageID) { eventDraft = $0 } }
        }
        .sheet(item: $eventDraft) { d in
            AddEventSheet(draft: d, canInsert: !d.blockId.isEmpty) { r in
                if r.insertTodos, !r.todos.isEmpty { editor.insertTodos(after: d.blockId, r.todos) }
            }
        }
        .sheet(isPresented: $digestCityPicker) { CityPicker { digestCityPicker = false } }
        .onChange(of: calendars.events) { editor.refreshDates() }
    }

    private func preference(_ key: String) -> Bool {
        let v = library.setting("page.\(pageID).\(key)")
        return key == "wide" ? v != "0" : v == "1"
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        showActions = false
        Task { do { try await editor.flushLocal(); try await action() } catch { aiError = error.localizedDescription } }
    }

    private func togglePreference(_ key: String) {
        perform {
            library.setSetting("page.\(pageID).\(key)", preference(key) ? "0" : "1")
            if key != "favorite" { editor.reload(accent: Theme.accent(planet)) }
        }
    }

    /// Ссылка на страницу в веб-версии — открывается в браузере на любом устройстве.
    private var pageLink: String { AccountAPI.server.appendingPathComponent("app/").absoluteString + "#/page/\(pageID)" }
    private func copyLink() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(pageLink, forType: .string)
        copiedLink = true
    }

    private func shared(_ page: PageInfo) -> Bool {
        let ids = (library.setting("sync.team") ?? "").split(separator: ",").map(String.init)
        return ids.contains(page.spaceId) || library.setting("sync.shared.\(page.spaceId)") == "1"
    }

    /// Подпись «изменена … — @кто» и уведомление, когда страницу сохранил соавтор.
    private func apply(_ h: PageHistory) {
        if h != history { history = h; editor.setMeta(editor.baseMeta + (h.who.map { " — \($0)" } ?? "")) }
        guard let save = h.lastSave else { if seenSave == nil { seenSave = 0 }; return }
        defer { seenSave = max(seenSave ?? 0, save.at) }
        if let seen = seenSave, save.at > seen, save.userId != account.user?.id { editor.notify("@\(save.name) сохранил страницу") }
    }

    /// «Сохранить» в панели: сервер запоминает, кто правил в этом сеансе, — соавторы получают уведомление.
    private func saved(_ edited: Bool) {
        guard let auth = account.syncAuth else { return }
        Task {
            do {
                let h: PageHistory = try await AccountAPI.call("POST", "v1/w/pages/\(pageID)/saved", body: ["edited": edited ? "true" : "false"], token: auth.token)
                seenSave = max(seenSave ?? 0, h.lastSave?.at ?? 0)
                apply(h)
            } catch {}
        }
    }

    /// Соавторы в режиме правки — аватары с подписью «Редактирует».
    @ViewBuilder private var editorsBadge: some View {
        let editors = participants.filter { $0.editing == true }
        if !editors.isEmpty {
            HStack(spacing: 7) {
                HStack(spacing: -7) {
                    ForEach(editors.prefix(4)) { p in
                        Circle().fill(Self.presenceColor(p.color ?? 0)).frame(width: 24, height: 24)
                            .overlay(Text(p.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
                                .font(.system(size: 10, weight: .semibold)).foregroundStyle(.white))
                            .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 2))
                            .help("\(p.name) редактирует")
                    }
                }
                Text("Редактирует").font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
        }
    }

    /// Те же цвета, что у флажков в редакторе (bridge.js, PRESENCE_COLORS).
    static func presenceColor(_ i: Int) -> Color {
        let palette: [UInt32] = [0x7564DC, 0xE5484D, 0x12A594, 0xF76B15, 0x3E63DD, 0xD6409F, 0x46A758, 0xAD7F58, 0x0090FF, 0x8E4EC6]
        return Color(hex: palette[((i % palette.count) + palette.count) % palette.count])
    }

    /// Панель «запечённой» страницы: соавторы, «Редактировать», ссылка, доступ, избранное. В правке её место
    /// занимает панель форматирования редактора (со своим «Сохранить»), ссылку на редактируемую страницу не копируем.
    private func toolbar(_ page: PageInfo) -> some View {
        HStack(spacing: 10) {
            editorsBadge
            Spacer(minLength: 4)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 3) {
                    Text("Изменено")
                    Text(page.updated, format: .relative(presentation: .named))
                }.font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                EmptyView()
            }
            Button { copiedLink = false; showShare = true } label: {
                Label("Поделиться", systemImage: "lock").font(Theme.text(12.5))
            }.buttonStyle(.plain)
            .popover(isPresented: $showShare, arrowEdge: .bottom) { sharePanel(page) }
            Button(action: copyLink) { Image(systemName: copiedLink ? "checkmark" : "link") }
                .buttonStyle(.plain).help("Скопировать ссылку").accessibilityLabel("Скопировать ссылку")
            Button { togglePreference("favorite") } label: {
                Image(systemName: preference("favorite") ? "star.fill" : "star")
                    .foregroundStyle(preference("favorite") ? Theme.accent(planet) : Theme.muted)
            }.buttonStyle(.plain).help(preference("favorite") ? "Убрать из избранного" : "В избранное")
            Button { actionQuery = ""; showActions.toggle() } label: {
                Image(systemName: "ellipsis").frame(width: 24, height: 28).contentShape(Rectangle())
            }.buttonStyle(.plain).help("Действия с записью").accessibilityLabel("Действия с записью")
            .popover(isPresented: $showActions, arrowEdge: .bottom) { actionsPanel(page) }
            if !preference("locked") {
                Button { editor.setEditing(true) } label: { Label("Редактировать", systemImage: "pencil") }
                    .buttonStyle(PrimaryButtonStyle())
                    .help(participants.contains { $0.editing == true } ? "Присоединиться к правке" : "Включить правку страницы")
            }
        }
        .padding(.horizontal, 16).frame(height: 48)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
    }

    private func sharePanel(_ page: PageInfo) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(shared(page) ? "Доступ участникам пространства" : "Личная запись").font(Theme.text(14, weight: .semibold))
            Text((shared(page) ? "Эту запись могут открыть участники её пространства." : "Эту запись можете открыть только вы.") + " Ссылка не меняет права доступа.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            Text(pageLink).font(Theme.text(12)).textSelection(.enabled)
            Button(copiedLink ? "Ссылка скопирована" : "Скопировать ссылку", action: copyLink)
        }.padding(18).frame(width: 310)
    }

    private func matches(_ title: String) -> Bool {
        actionQuery.isEmpty || title.localizedCaseInsensitiveContains(actionQuery)
    }

    @ViewBuilder private func actionRow(_ title: String, _ symbol: String, danger: Bool = false, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        if matches(title) {
            Button { showActions = false; action() } label: {
                HStack(spacing: 12) {
                    Image(systemName: symbol).font(.system(size: 17)).frame(width: 22)
                    Text(title).font(Theme.text(13.5))
                    Spacer()
                }.padding(.horizontal, 8).frame(height: 34).contentShape(Rectangle())
            }.buttonStyle(.plain).foregroundStyle(danger ? Theme.danger : Theme.ink).disabled(disabled)
        }
    }

    private func duplicate(_ page: PageInfo) {
        perform {
            let id = library.createPage(space: page.spaceId, folder: page.folderId,
                                        title: page.displayTitle + " — копия", content: library.content(of: pageID))
            library.setIcon(id, page.icon)
            var cover = library.cover(of: pageID)
            // Local cover files belong to their page; give the copy its own file.
            if let file = Library.coverFile(cover),
               let data = cover.data(using: .utf8), var object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let newFile = UUID().uuidString + "." + URL(fileURLWithPath: file).pathExtension
                try FileManager.default.copyItem(at: library.coversDirectory.appendingPathComponent(file), to: library.coversDirectory.appendingPathComponent(newFile))
                object["file"] = newFile
                cover = String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
            }
            library.setCover(id, cover)
            workspace.open(.page(id))
        }
    }

    private func actionsPanel(_ page: PageInfo) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            TextField("Поиск действий…", text: $actionQuery).textFieldStyle(.roundedBorder).padding(6)
            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    actionRow("Скопировать ссылку", "link", action: copyLink)
                    actionRow("Скопировать содержимое", "doc.on.clipboard") {
                        perform {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString("# \(page.displayTitle)\n\n" + Blocks.markdown(library.content(of: pageID)), forType: .string)
                        }
                    }
                    actionRow("Импорт XLSX", "square.and.arrow.down", disabled: preference("locked")) { editor.importXlsx() }
                    actionRow("Дублировать", "plus.square.on.square") { duplicate(page) }
                    if matches("Переместить в") {
                        Menu {
                            ForEach(library.spaces) { space in
                                Button(space.name) { library.move(page: pageID, space: space.id, folder: nil); showActions = false }
                                ForEach(library.folders.filter { $0.spaceId == space.id }) { folder in
                                    Button("    " + library.path(of: folder.id).map(\.name).joined(separator: " / ")) {
                                        library.move(page: pageID, space: space.id, folder: folder.id); showActions = false
                                    }
                                }
                            }
                        } label: { Label("Переместить в", systemImage: "arrow.turn.up.right").font(Theme.text(13.5)).padding(8) }
                        .menuStyle(.borderlessButton)
                    }
                    if actionQuery.isEmpty { Divider().padding(.vertical, 5) }
                    if matches("Оформление и макет") {
                        Menu {
                            Button(preference("wide") ? "✓ На всю ширину" : "На всю ширину") { togglePreference("wide") }
                            Button(preference("smallText") ? "✓ Мелкий текст" : "Мелкий текст") { togglePreference("smallText") }
                            Button("Сменить значок") { showActions = false; editor.pickIcon() }.disabled(preference("locked"))
                        } label: { Label("Оформление и макет", systemImage: "textformat").font(Theme.text(13.5)).padding(8) }
                        .menuStyle(.borderlessButton)
                    }
                    if matches("Использовать ИИ") { aiMenu.padding(8).disabled(preference("locked")) }
                    actionRow(preference("favorite") ? "Убрать из избранного" : "В избранное", "star") { togglePreference("favorite") }
                    if actionQuery.isEmpty { Divider().padding(.vertical, 5) }
                    actionRow(preference("locked") ? "Разблокировать запись" : "Заблокировать запись", preference("locked") ? "lock.fill" : "lock.open") { togglePreference("locked") }
                    actionRow("Удалить страницу", "trash", danger: true) { confirmDelete = true }
                    if actionQuery.isEmpty {
                        Divider().padding(.vertical, 5)
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Последнее изменение")
                            Text(page.updated, format: .dateTime.day().month().year().hour().minute())
                        }.font(Theme.text(12)).foregroundStyle(Theme.muted).padding(8)
                    }
                }
            }.frame(maxHeight: 510)
        }.padding(8).frame(width: 310)
    }

    private func crumbs(_ page: PageInfo) -> some View {
        HStack(spacing: 4) {
            if let s = library.space(page.spaceId) {
                crumb(s.icon.isEmpty ? s.name : "\(s.icon) \(s.name)") { workspace.open(.space(s.id)) }
            }
            ForEach(library.path(of: page.folderId)) { f in
                Text("/").foregroundStyle(Theme.faint)
                crumb(f.name) { workspace.open(.folder(f.id)) }
            }
            Text("/").foregroundStyle(Theme.faint)
            Text(page.displayTitle).foregroundStyle(Theme.ink).lineLimit(1).padding(.horizontal, 6)
        }
        .font(Theme.text(12.5))
    }

    private func crumb(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).lineLimit(1).padding(.horizontal, 6).frame(height: 24)
                .background(RoundedRectangle(cornerRadius: 6).fill(Theme.hover.opacity(0.0001)))
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.muted)
    }

    private var aiMenu: some View {
        Menu {
            if let model = integrations.defaultModel {
                Section("Обработать — \(model.title)") {
                    // Разрешения из карточки коннектора: отключённые скрыты, «спрашивать» — через подтверждение.
                    ForEach(AIAction.allCases.filter { integrations.permission($0, for: model.provider) != .off }) { a in
                        Button {
                            if integrations.permission(a, for: model.provider) == .ask { confirmAction = a } else { run(a) }
                        } label: { Label(a.title, systemImage: a.symbol) }
                    }
                }
                Divider()
            }
            Button(integrations.defaultModel == nil ? "Подключить модель…" : "Модели…") { workspace.open(.apps) }
        } label: {
            Label("Использовать ИИ", systemImage: "sparkles").labelStyle(.titleAndIcon).font(Theme.text(12.5, weight: .medium))
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .disabled(processing != nil)
    }

    private func run(_ action: AIAction) {
        guard let model = integrations.defaultModel, let page = library.page(pageID) else { return }
        let source = "# \(page.displayTitle)\n\n" + Blocks.markdown(library.content(of: pageID))
        processing = action
        Task {
            defer { processing = nil }
            do {
                let answer = try await integrations.complete(model: model, system: action.system, prompt: source)
                var blocks = Blocks.blocks(library.content(of: pageID))
                blocks.append(["type": "delimiter", "data": [:]])
                blocks.append(["type": "header", "data": ["text": "\(action.title) · \(model.title)", "level": 3]])
                blocks += Blocks.fromMarkdown(answer)
                library.saveContent(pageID, Blocks.json(blocks))
                editor.reload(accent: Theme.accent(planet))
            } catch {
                aiError = error.localizedDescription
            }
        }
    }
}

extension Color {
    var hexString: String {
        let c = NSColor(self).usingColorSpace(.sRGB) ?? .systemTeal
        return String(format: "#%02X%02X%02X", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
    }
}

/// Что модель делает с выделенным фрагментом на панели форматирования.
enum SnippetAction {
    static func system(_ action: String) -> String {
        let base = "Ты редактируешь фрагмент заметки. Верни только итоговый текст фрагмента — без кавычек, пояснений и Markdown."
        switch action {
        case "shorter": return base + " Сократи фрагмент примерно вдвое, сохранив смысл."
        case "fix": return base + " Исправь орфографию, пунктуацию и грамматику, ничего больше не меняя."
        case "translate": return base + " Если фрагмент на русском — переведи на английский, иначе — на русский."
        default: return base + " Сделай фрагмент яснее и точнее, сохранив смысл, язык и примерную длину."
        }
    }
}

/// «Спросить о встрече» внизу страницы записанной встречи: отвечает встроенная модель по расшифровке.
private struct MeetingAskBar: View {
    @EnvironmentObject var meetings: MeetingRecorder
    let pageID: String
    @State private var question = ""
    @State private var asked = ""
    @State private var answer: String?
    @State private var thinking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if thinking || answer != nil {
                VStack(alignment: .leading, spacing: 8) {
                    Text(asked).font(Theme.text(12.5, weight: .semibold))
                    if let answer {
                        Text(answer).font(Theme.text(13)).textSelection(.enabled)
                        HStack(spacing: 14) {
                            Button("Добавить на страницу") {
                                meetings.keep(question: asked, answer: answer, page: pageID)
                                self.answer = nil
                            }
                            Button("Закрыть") { self.answer = nil }
                        }
                        .buttonStyle(.link).font(Theme.text(12))
                    } else {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("Ищу в расшифровке…").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                Image(systemName: "sparkles").foregroundStyle(Theme.muted)
                TextField("Спросить о встрече: что решили по…, кто обещал…", text: $question)
                    .textFieldStyle(.plain).font(Theme.text(13))
                    .onSubmit(ask)
                    .disabled(thinking)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: 640)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
        .padding(.horizontal, 24).padding(.bottom, 16)
    }

    private func ask() {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !thinking else { return }
        asked = q
        question = ""
        answer = nil
        thinking = true
        Task {
            do { answer = try await meetings.ask(q, page: pageID) } catch { answer = error.localizedDescription }
            thinking = false
        }
    }
}

/// Даты, о которых договорились на встрече: каждую можно внести в календарь — событие сошлётся на запись встречи.
private struct MeetingDatesBar: View {
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var library: Library
    let pageID: String
    let add: (EventDraft) -> Void
    @State private var hidden = false

    var body: some View {
        let items = pending
        if !hidden, AIPolicy(library).meetingDates, !items.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "calendar.badge.plus").foregroundStyle(Theme.muted)
                    Text("Даты из встречи").font(Theme.text(12.5, weight: .semibold))
                    Spacer()
                    Button { hidden = true } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .bold)) }
                        .buttonStyle(.plain).foregroundStyle(Theme.muted).help("Скрыть")
                }
                ForEach(items, id: \.0) { a, date in
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
                                 + (a.hasTime == true ? ", " + date.formatted(.dateTime.hour().minute()) : ""))
                                .font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.muted)
                            Text(a.what).font(Theme.text(12.5)).lineLimit(2)
                        }
                        Spacer(minLength: 6)
                        Button("В календарь") { add(draft(a, date)) }.buttonStyle(QuietButtonStyle()).controlSize(.small)
                    }
                }
            }
            .padding(12)
            .frame(width: 290)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
            .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
            .padding(.top, 12).padding(.trailing, 18)
        }
    }

    /// Будущие даты, которых ещё нет в календаре от этой записи.
    private var pending: [(MeetingSummary.Agreed, Date)] {
        guard let summary = meetings.summary(of: pageID) else { return [] }
        return (summary.dates ?? []).compactMap { a in
            guard let d = a.date else { return nil }
            let m = DateDetector.Match(range: NSRange(location: 0, length: 0), text: a.when, start: d, end: nil, hasTime: a.hasTime == true)
            let state = calendars.status(of: m, page: pageID).state
            return state == .linked || state == .past ? nil : (a, d)
        }
    }

    /// Задачи из саммари с тем же сроком сразу идут в событие — модели их собирать не нужно.
    private func draft(_ a: MeetingSummary.Agreed, _ date: Date) -> EventDraft {
        let tasks = (meetings.summary(of: pageID)?.tasks ?? []).filter { t in
            guard let due = DateDetector.parse(t.due, now: date) else { return false }
            return Calendar.current.isDate(due.start, inSameDayAs: date)
        }.map { "\($0.who) — \($0.what)" }
        let title = a.what.prefix(1).uppercased() + a.what.dropFirst()
        return EventDraft(title: title, start: date, end: nil, hasTime: a.hasTime == true,
                          context: "\(a.when): \(a.what)", page: pageID, todos: tasks)
    }
}
