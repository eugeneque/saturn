import Foundation

/// Саммари встречи. Маленькая модель надёжно вытаскивает факты из короткого куска, а на сведении всей встречи начинает
/// додумывать — поэтому она разбирает каждые ~10 минут отдельно, списки склеивает код, а модель пишет только название и суть.
struct MeetingSummary: Codable {
    struct Task: Codable, Hashable { var who: String; var what: String; var due: String }
    struct Topic: Codable, Hashable { var time: String; var title: String }
    /// Договорённость на конкретный день: «when» — как сказано, date — когда это (считая от дня встречи).
    struct Agreed: Codable, Hashable {
        var when: String
        var what: String
        var date: Date?
        var hasTime: Bool?
    }

    var title: String
    var summary: String
    var decisions: [String]
    var tasks: [Task]
    var questions: [String]
    var topics: [Topic]
    /// Даты и сроки из разговора (в старых саммари их нет).
    var dates: [Agreed]?
}

/// Заметки модели о части встречи — из них собирается саммари и ищутся ответы на вопросы.
struct MeetingNotes: Codable {
    var from: TimeInterval
    var notes: String
    var decisions: [String]
    var tasks: [MeetingSummary.Task]
    var questions: [String]
    var topics: [MeetingSummary.Topic]
    var dates: [MeetingSummary.Agreed]?
}

enum MeetingSummarizer {
    private static let chunk: TimeInterval = 600

    private static let string: [String: Any] = ["type": "string"]
    private static func array(_ item: [String: Any]) -> [String: Any] { ["type": "array", "items": item] }
    private static func object(_ props: [String: [String: Any]]) -> [String: Any] {
        ["type": "object", "properties": props, "required": Array(props.keys)]
    }
    private static let task = object(["who": string, "what": string, "due": string])
    private static let topic = object(["time": string, "title": string])
    private static let agreed = object(["when": string, "what": string])

    static func stamp(_ t: TimeInterval) -> String {
        let s = Int(t)
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    /// Строки расшифровки для модели: «[3:12] Я: …».
    static func lines(_ phrases: [Phrase]) -> [String] {
        phrases.map { "[\(stamp($0.start))] \($0.speaker == .me ? "Я" : "Собеседники"): \($0.text)" }
    }

    /// Кто был на встрече — подсказка модели, чтобы подписывать задачи именами.
    static func people(owner: String, attendees: [String]) -> String {
        let me = owner.isEmpty ? "«Я» — автор записи" : "«Я» — автор записи (\(owner))"
        let others = attendees.filter { $0.caseInsensitiveCompare(owner) != .orderedSame }
        return others.isEmpty
            ? "Участники: \(me); остальных называй так, как к ним обращаются в разговоре, иначе — «Собеседник»."
            : "Участники: \(me); \(others.joined(separator: ", "))."
    }

    private static let note = "Расшифровка сделана автоматически, возможны ошибки распознавания — исправляй их по смыслу. "
        + "«Я» — автор записи, «Собеседники» — все остальные вместе; по обращениям и контексту определи, кто из участников говорит."

    static func summarize(_ phrases: [Phrase], owner: String, attendees: [String],
                          progress: @escaping (Double) -> Void) async throws -> (MeetingSummary, [MeetingNotes]) {
        let groups = Dictionary(grouping: phrases) { Int($0.start / chunk) }.sorted { $0.key < $1.key }
        let schema = object(["topics": array(topic), "decisions": array(string), "tasks": array(task),
                             "questions": array(string), "dates": array(agreed), "notes": string])
        var parts: [MeetingNotes] = []
        var lastError: Error?
        for (i, (key, group)) in groups.enumerated() {
            // Сбойный ответ на одном куске (обрыв по длине, мусор) не должен ронять всё саммари:
            // повторяем с запасом токенов, а если и так не вышло — пропускаем кусок.
            var reply: [String: Any]?
            for tokens in [2000, 3500] where reply == nil {
                do { reply = try await LocalLLM.shared.json(
                system: "Ты ведёшь протокол рабочей встречи на русском. \(note) \(people(owner: owner, attendees: attendees)) "
                    + "Выпиши из фрагмента: темы с таймкодом начала; "
                    + "решения — только то, о чём явно договорились (идеи и предложения — не решения); "
                    + "задачи — только то, что кто-то явно пообещал сделать или ему поручили: who — «Я» для автора записи, "
                    + "иначе имя участника, если оно звучит или есть в списке, иначе «Собеседник»; what — коротко, с глагола, 3–12 слов, "
                    + "без пояснений, кто это; due — срок как сказано или «без срока»; "
                    + "вопросы — только те, что на встрече прямо назвали открытыми или оставили без ответа; "
                    + "даты — только явно названные дни и сроки, о которых договорились (следующая встреча, дедлайн, демо, созвон): "
                    + "when — дата и время так, как сказано («в пятницу в 15:00», «30 октября»), what — что в этот срок, 3–10 слов; "
                    + "краткий пересказ. "
                    + "Поручение — это задача, а не решение. Ничего не выдумывай и не додумывай.",
                user: lines(group).joined(separator: "\n"), schema: schema, maxTokens: tokens) } catch { lastError = error }
            }
            progress(Double(i + 1) / Double(groups.count + 1))
            guard let r = reply else { continue }
            parts.append(MeetingNotes(from: TimeInterval(key) * chunk, notes: r["notes"] as? String ?? "",
                                      decisions: strings(r["decisions"]), tasks: decode(r["tasks"]),
                                      questions: strings(r["questions"]), topics: decode(r["topics"]), dates: decode(r["dates"])))
        }
        if parts.isEmpty { throw lastError ?? MeetingError("Модель не смогла разобрать встречу") }

        let head = try await LocalLLM.shared.json(
            system: "По заметкам о частях встречи напиши title — короткое название встречи (3–6 слов) и summary — суть встречи "
                + "в 3–4 предложениях: что обсуждали и к чему пришли. Только то, что есть в заметках.",
            user: String(decoding: try JSONSerialization.data(withJSONObject: parts.map { ["пересказ": $0.notes, "решения": $0.decisions] }),
                         as: UTF8.self),
            schema: object(["title": string, "summary": string]), maxTokens: 400)
        progress(1)

        let summary = MeetingSummary(title: head["title"] as? String ?? "", summary: head["summary"] as? String ?? "",
                                     decisions: unique(parts.flatMap(\.decisions)) { $0 },
                                     tasks: unique(parts.flatMap(\.tasks)) { $0.who + " " + $0.what },
                                     questions: unique(parts.flatMap(\.questions)) { $0 },
                                     topics: parts.flatMap(\.topics),
                                     dates: unique(parts.flatMap { $0.dates ?? [] }) { $0.when + " " + $0.what })
        return (summary, parts)
    }

    /// Вопрос о встрече: модели даём суть и самые подходящие куски расшифровки — вся часовая встреча в 4B не помещается.
    static func answer(_ question: String, phrases: [Phrase], summary: MeetingSummary?, owner: String, attendees: [String]) async throws -> String {
        let words = keywords(question)
        let groups = Dictionary(grouping: phrases) { Int($0.start / chunk) }.sorted { $0.key < $1.key }.map(\.value)
        let best = groups.enumerated()
            .map { i, g in (i, g.reduce(0) { $0 + keywords($1.text).intersection(words).count }) }
            .sorted { $0.1 > $1.1 }.prefix(2).map(\.0).sorted()
        var context = ""
        if let summary { context += "Суть встречи: \(summary.summary)\n\n" }
        for i in best { context += lines(groups[i]).joined(separator: "\n") + "\n\n" }
        return try await LocalLLM.shared.complete(
            system: "Ты отвечаешь на вопросы о прошедшей встрече по её расшифровке, на русском, коротко и по делу. \(note) "
                + "\(people(owner: owner, attendees: attendees)) Отвечай только по расшифровке и указывай таймкоды; "
                + "если ответа в ней нет — так и скажи.",
            user: "\(context)Вопрос: \(question)", maxTokens: 600)
    }

    private static func keywords(_ s: String) -> Set<String> {
        // Грубая основа слова: первые 5 букв — «сервер», «сервера», «серверу» совпадут.
        Set(s.lowercased().split { !$0.isLetter && !$0.isNumber }.filter { $0.count >= 4 }.map { String($0.prefix(5)) })
    }

    private static func strings(_ any: Any?) -> [String] {
        (any as? [Any] ?? []).compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    private static func decode<T: Decodable>(_ any: Any?) -> [T] {
        guard let any, let data = try? JSONSerialization.data(withJSONObject: any) else { return [] }
        return (try? JSONDecoder().decode([T].self, from: data)) ?? []
    }

    /// Повторы из соседних кусков: одинаковый набор значимых слов — один пункт.
    private static func unique<T>(_ items: [T], key: (T) -> String) -> [T] {
        var seen = Set<String>()
        return items.filter { seen.insert(keywords(key($0)).sorted().joined(separator: " ")).inserted }
    }
}
