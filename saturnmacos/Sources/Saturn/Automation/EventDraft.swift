import Foundation

/// Будущее событие календаря Artifact: из даты в заметке или договорённости на встрече.
struct EventDraft: Identifiable {
    let id = UUID()
    var title: String
    var start: Date
    var end: Date?
    var hasTime: Bool
    /// Текст вокруг даты — по нему модель называет событие и собирает задачи.
    var context: String
    /// Страница, на которую событие ссылается.
    var page: String
    /// Блок редактора с датой: задачи встают сразу после него.
    var blockId = ""
    /// Задачи, которые уже известны (из саммари встречи), — модели их собирать не нужно.
    var todos: [String] = []
}

/// Что человек подтвердил в листе «Добавить в календарь».
struct EventResult {
    var title: String
    var start: Date
    var end: Date
    var allDay: Bool
    var todos: [String]
    /// Вставить задачи чек-листом на страницу после абзаца с датой.
    var insertTodos: Bool
    var target: CalendarTarget?
}

/// Автоматизации на локальной модели: название события и задачи из контекста.
enum Automation {
    struct Suggestion { var title: String; var todos: [String] }

    static func draft(_ d: EventDraft, pageTitle: String) async throws -> Suggestion {
        let when = d.start.formatted(.dateTime.weekday(.wide).day().month(.wide).year()) + (d.hasTime ? " в " + d.start.formatted(.dateTime.hour().minute()) : "")
        let r = try await LocalLLM.shared.json(
            system: "Ты помогаешь вести календарь и задачи на русском. Тебе дан фрагмент заметки «\(pageTitle)» и дата, которая в нём названа: \(when). "
                + "title — короткое название события на эту дату, 2–6 слов, без даты и времени. "
                + "todos — что нужно сделать к этому событию или в этот срок: только то, что прямо сказано в абзаце с датой "
                + "(соседние абзацы — лишь фон, задачи из них не бери), 0–5 пунктов, "
                + "каждый с глагола, 3–10 слов. Если делать нечего — пустой список. Ничего не выдумывай.",
            user: d.context,
            schema: ["type": "object", "required": ["title", "todos"],
                     "properties": ["title": ["type": "string"], "todos": ["type": "array", "items": ["type": "string"]]]],
            maxTokens: 300)
        let todos = (r["todos"] as? [Any] ?? []).compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }.map { $0.prefix(1).uppercased() + $0.dropFirst() }
        return Suggestion(title: (r["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), todos: Array(todos.prefix(6)))
    }

    /// Создаёт событие Artifact и, если выбран календарь интеграции, отправляет его туда. Возвращает id события.
    @MainActor
    @discardableResult
    static func commit(_ r: EventResult, page: String, calendars: CalendarCenter) async throws -> String {
        let notes = r.todos.map { "☐ " + $0 }.joined(separator: "\n")
        let id = calendars.addLocal(title: r.title, start: r.start, end: r.end, allDay: r.allDay, notes: notes, page: page)
        if let target = r.target { try await calendars.push(id, to: target) }
        return id
    }

    /// Короткое название из самого текста — пока (или если) модель не ответила.
    static func fallbackTitle(_ context: String, match: String) -> String {
        let line = context.split(separator: "\n").first { $0.contains(match) }.map(String.init) ?? context
        // До первого тире или двоеточия — обычно там и сказано, что это: «Созвон с дизайнерами 30 октября — …».
        let head = line.replacingOccurrences(of: match, with: " ")
            .components(separatedBy: CharacterSet(charactersIn: "—–:;.")).map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? ""
        var t = head.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
            .replacingOccurrences(of: "  ", with: " ")
        if t.count > 60 { t = String(t.prefix(60)).trimmingCharacters(in: .whitespaces) + "…" }
        return t.isEmpty ? "Событие" : t.prefix(1).uppercased() + t.dropFirst()
    }
}
