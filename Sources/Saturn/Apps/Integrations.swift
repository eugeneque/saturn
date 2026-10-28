import AppKit
import Foundation

enum ModelProvider: String, CaseIterable, Identifiable {
    case anthropic, openai, ollama

    var id: String { rawValue }

    var title: String {
        switch self {
        case .anthropic: return "Claude"
        case .openai: return "OpenAI"
        case .ollama: return "Ollama"
        }
    }

    var subtitle: String {
        switch self {
        case .anthropic: return "Anthropic API · ключ из console.anthropic.com"
        case .openai: return "OpenAI API · ключ из platform.openai.com"
        case .ollama: return "Локальные модели · данные не покидают Mac"
        }
    }

    var symbol: String {
        switch self {
        case .anthropic: return "asterisk"
        case .openai: return "circle.hexagongrid"
        case .ollama: return "desktopcomputer"
        }
    }

    /// Варианты на выбор; поле модели всё равно можно заполнить вручную.
    var models: [String] {
        switch self {
        case .anthropic: return ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]
        case .openai, .ollama: return []
        }
    }

    var needsKey: Bool { self != .ollama }
}

struct ConnectedModel: Identifiable, Hashable {
    let id: String
    let provider: ModelProvider
    let model: String
    let baseURL: String

    var title: String {
        switch model {
        case "claude-opus-5-5": return "Claude Opus 5.5"
        case "claude-sonnet-5-5": return "Claude Sonnet 5.5"
        case "claude-haiku-5-5": return "Claude Haiku 5.5"
        default: return model
        }
    }
}

/// Что можно сделать со страницей с помощью модели.
enum AIAction: String, CaseIterable, Identifiable {
    case summarize, improve, tasks, questions

    var id: String { rawValue }

    var title: String {
        switch self {
        case .summarize: return "Кратко пересказать"
        case .improve: return "Улучшить текст"
        case .tasks: return "Выписать задачи"
        case .questions: return "Вопросы для повторения"
        }
    }

    var symbol: String {
        switch self {
        case .summarize: return "text.badge.minus"
        case .improve: return "wand.and.stars"
        case .tasks: return "checklist"
        case .questions: return "questionmark.bubble"
        }
    }

    /// Описание для списка разрешений коннектора.
    var detail: String {
        switch self {
        case .summarize: return "Читает страницу и дописывает в конец краткий пересказ в 3–6 пунктах."
        case .improve: return "Переписывает текст яснее и короче; результат добавляется под страницей."
        case .tasks: return "Находит задачи и договорённости и добавляет их чек-листом."
        case .questions: return "Составляет 5 вопросов для самопроверки с краткими ответами."
        }
    }

    var system: String {
        let base = "Ты помогаешь вести личную базу знаний. Отвечай на языке страницы. Пиши Markdown без вступлений и без заключений."
        switch self {
        case .summarize: return base + " Перескажи страницу в 3–6 пунктах, сохранив факты и цифры."
        case .improve: return base + " Перепиши текст страницы яснее и короче, сохранив смысл и структуру заголовков."
        case .tasks: return base + " Выпиши из страницы все задачи и договорённости чек-листом «- [ ] …». Если задач нет, напиши одну строку: «Задач не найдено»."
        case .questions: return base + " Составь 5 вопросов для самопроверки по странице, под каждым — краткий ответ."
        }
    }
}

/// Разрешение на действие модели: выключено, спрашивать перед запуском, запускать сразу.
enum ToolPermission: String, CaseIterable, Identifiable {
    case off, ask, allow

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Отключить"
        case .ask: return "Всегда спрашивать"
        case .allow: return "Разрешить"
        }
    }
}

struct ModelError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Подключённые модели профиля и вызов выбранной модели для обработки страниц.
@MainActor
final class Integrations: ObservableObject {
    @Published private(set) var models: [ConnectedModel] = []
    @Published private(set) var defaultID: String?

    private var library: Library?
    private var profileID = ""

    var defaultModel: ConnectedModel? { models.first { $0.id == defaultID } ?? models.first }

    func attach(library: Library, profile: String) {
        self.library = library
        profileID = profile
        reload()
    }

    func reload() {
        guard let library else { return }
        models = library.db.query("SELECT id, kind, config FROM integrations WHERE kind LIKE 'model:%' ORDER BY created") { row in
            let config = (try? JSONSerialization.jsonObject(with: Data(row.text(2).utf8))) as? [String: String] ?? [:]
            return ConnectedModel(id: row.text(0), provider: ModelProvider(rawValue: String(row.text(1).dropFirst(6))) ?? .anthropic,
                                  model: config["model"] ?? "", baseURL: config["baseURL"] ?? "")
        }
        defaultID = library.setting("ai.default")
    }

    private func keyName(_ id: String) -> String { "\(profileID)/model/\(id)" }

    /// Проверяет ключ (запрос списка моделей) и сохраняет подключение.
    func add(provider: ModelProvider, model: String, key: String, baseURL: String) async throws {
        try await Self.validate(provider: provider, key: key, baseURL: baseURL)
        guard let library else { return }
        let id = UUID().uuidString
        let config = try JSONSerialization.data(withJSONObject: ["model": model, "baseURL": baseURL])
        library.db.run("INSERT INTO integrations(id, kind, config, created) VALUES(?,?,?,?)",
                       [id, "model:" + provider.rawValue, String(decoding: config, as: UTF8.self), Date()])
        if !key.isEmpty { Keychain.set(key, for: keyName(id)) }
        if defaultID == nil { library.setSetting("ai.default", id) }
        reload()
    }

    func remove(_ id: String) {
        library?.db.run("DELETE FROM integrations WHERE id = ?", [id])
        Keychain.delete(keyName(id))
        if defaultID == id { library?.setSetting("ai.default", nil) }
        reload()
    }

    func setDefault(_ id: String) {
        library?.setSetting("ai.default", id)
        reload()
    }

    /// Отключает все модели провайдера.
    func remove(provider: ModelProvider) {
        for m in models where m.provider == provider { remove(m.id) }
    }

    // MARK: - Разрешения

    private func permissionKey(_ action: AIAction, _ provider: ModelProvider) -> String {
        "connector.\(provider.rawValue).tool.\(action.rawValue)"
    }

    func permission(_ action: AIAction, for provider: ModelProvider) -> ToolPermission {
        library?.setting(permissionKey(action, provider)).flatMap(ToolPermission.init(rawValue:)) ?? .allow
    }

    func setPermission(_ value: ToolPermission, for action: AIAction, provider: ModelProvider) {
        objectWillChange.send()
        library?.setSetting(permissionKey(action, provider), value == .allow ? nil : value.rawValue)
    }

    // MARK: - Сеть

    static func validate(provider: ModelProvider, key: String, baseURL: String) async throws {
        var req: URLRequest
        switch provider {
        case .anthropic:
            req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/models")!)
            req.setValue(key, forHTTPHeaderField: "x-api-key")
            req.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
        case .openai:
            req = URLRequest(url: URL(string: "https://api.openai.com/v1/models")!)
            req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        case .ollama:
            guard let url = URL(string: ollamaBase(baseURL) + "/api/tags") else { throw ModelError(message: "Неверный адрес Ollama") }
            req = URLRequest(url: url)
        }
        req.timeoutInterval = 15
        _ = try await send(req)
    }

    static func ollamaModels(baseURL: String) async -> [String] {
        guard let url = URL(string: ollamaBase(baseURL) + "/api/tags"), let json = try? await send(URLRequest(url: url)) else { return [] }
        return (json["models"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String }
    }

    private static func ollamaBase(_ s: String) -> String {
        (s.isEmpty ? "http://localhost:11434" : s).trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
    }

    func complete(model: ConnectedModel, system: String, prompt: String) async throws -> String {
        let key = Keychain.get(keyName(model.id)) ?? ""
        var req: URLRequest
        var body: [String: Any]
        switch model.provider {
        case .anthropic:
            req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
            req.setValue(key, forHTTPHeaderField: "x-api-key")
            req.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
            body = ["model": model.model, "max_tokens": 16000, "system": system,
                    "messages": [["role": "user", "content": prompt]]]
            // Если классификатор отклонит запрос, сервер сам повторит его на подходящей модели (у Haiku такого режима нет).
            if !model.model.contains("haiku") {
                req.setValue("server-side-fallback-2026-07-01", forHTTPHeaderField: "anthropic-beta")
                body["fallbacks"] = "default"
            }
        case .openai:
            req = URLRequest(url: URL(string: "https://api.openai.com/v1/chat/completions")!)
            req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            body = ["model": model.model, "messages": [["role": "system", "content": system], ["role": "user", "content": prompt]]]
        case .ollama:
            req = URLRequest(url: URL(string: Self.ollamaBase(model.baseURL) + "/api/chat")!)
            body = ["model": model.model, "stream": false,
                    "messages": [["role": "system", "content": system], ["role": "user", "content": prompt]]]
        }
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 300
        let json = try await Self.send(req)

        switch model.provider {
        case .anthropic:
            if json["stop_reason"] as? String == "refusal" { throw ModelError(message: "Модель отказалась обрабатывать эту страницу.") }
            let blocks = json["content"] as? [[String: Any]] ?? []
            let text = blocks.filter { $0["type"] as? String == "text" }.compactMap { $0["text"] as? String }.joined(separator: "\n")
            guard !text.isEmpty else { throw ModelError(message: "Пустой ответ модели") }
            return text
        case .openai:
            let choice = (json["choices"] as? [[String: Any]])?.first
            guard let text = (choice?["message"] as? [String: Any])?["content"] as? String else { throw ModelError(message: "Пустой ответ модели") }
            return text
        case .ollama:
            guard let text = (json["message"] as? [String: Any])?["content"] as? String else { throw ModelError(message: "Пустой ответ модели") }
            return text
        }
    }

    private static func send(_ req: URLRequest) async throws -> [String: Any] {
        let data: Data, response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw ModelError(message: "Нет связи: \(error.localizedDescription)")
        }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = ((json["error"] as? [String: Any])?["message"] as? String) ?? (json["error"] as? String) ?? "HTTP \(status)"
            throw ModelError(message: status == 401 ? "Ключ не подошёл (401)" : message)
        }
        return json
    }
}

/// Импорт папки с Markdown (в т.ч. хранилища Obsidian) в новое пространство с той же структурой папок.
@MainActor
enum MarkdownImport {
    static func run(into library: Library) -> String? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Импортировать"
        panel.message = "Выберите папку с .md файлами или хранилище Obsidian"
        guard panel.runModal() == .OK, let root = panel.url else { return nil }

        let space = library.createSpace(name: root.lastPathComponent, icon: "📥")
        var folders: [String: String] = [:]
        let fm = FileManager.default
        guard let en = fm.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) else { return space }
        for case let url as URL in en {
            let rel = url.path.dropFirst(root.path.count + 1)
            let parentRel = (rel as NSString).deletingLastPathComponent
            if (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
                folders[String(rel)] = library.createFolder(space: space, parent: folders[parentRel], name: url.lastPathComponent)
            } else if ["md", "markdown", "txt"].contains(url.pathExtension.lowercased()),
                      let text = try? String(contentsOf: url, encoding: .utf8) {
                // Obsidian: [[ссылки]] превращаем в обычный текст, фронтматтер отбрасываем.
                var body = text.replacingOccurrences(of: "\\A---\\n[\\s\\S]*?\\n---\\n", with: "", options: .regularExpression)
                body = body.replacingOccurrences(of: "\\[\\[([^\\]|]+)\\|?([^\\]]*)\\]\\]", with: "$1", options: .regularExpression)
                library.createPage(space: space, folder: folders[parentRel], title: url.deletingPathExtension().lastPathComponent,
                                   content: Blocks.json(Blocks.fromMarkdown(body)))
            }
        }
        return space
    }
}
