import Foundation

/// Саммари встречи — протокол: разделы по темам с фактами и цифрами, решения, поручения, открытые вопросы, сроки.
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
    /// Раздел протокола: тема, пункты (могут начинаться с метки «Статус: …») и вывод.
    struct Section: Codable, Hashable {
        var title: String
        var time: String
        var points: [String]
        var outcome: String
    }

    var title: String
    var summary: String
    var decisions: [String]
    var tasks: [Task]
    /// Открытые вопросы — то, что осталось нерешённым.
    var questions: [String]
    var topics: [Topic]
    /// Даты и сроки из разговора (в старых саммари их нет).
    var dates: [Agreed]?
    /// Разделы по темам (в старых саммари их нет — там только темы).
    var sections: [Section]?
    /// Чья модель писала: «Qwen3-4B» или подключённая.
    var model: String?

    /// Все тексты через словарь: модель могла написать фамилию так, как её услышал Whisper.
    func fixed(_ g: Glossary) -> MeetingSummary {
        guard !g.isEmpty else { return self }
        var s = self
        s.title = g.fix(title)
        s.summary = g.fix(summary)
        s.decisions = decisions.map(g.fix)
        s.tasks = tasks.map { Task(who: g.fix($0.who), what: g.fix($0.what), due: $0.due) }
        s.questions = questions.map(g.fix)
        s.topics = topics.map { Topic(time: $0.time, title: g.fix($0.title)) }
        s.dates = dates?.map { var a = $0; a.what = g.fix(a.what); return a }
        s.sections = sections?.map { Section(title: g.fix($0.title), time: $0.time, points: $0.points.map(g.fix), outcome: g.fix($0.outcome)) }
        return s
    }
}

/// Заметки модели о части встречи — из них собирается саммари.
struct MeetingNotes: Codable {
    var from: TimeInterval
    var notes: String
    var decisions: [String]
    var tasks: [MeetingSummary.Task]
    var questions: [String]
    var topics: [MeetingSummary.Topic]
    var dates: [MeetingSummary.Agreed]?
    var facts: [String]?
}

/// Кто был на встрече и как пишутся имена — общее для всех запросов к модели.
struct MeetingContext {
    var owner: String
    var attendees: [String]
    var glossary: Glossary
}

/// Чем разбирать встречу: встроенной моделью или подключённой (Claude, OpenAI, Ollama) — выбор в Настройках.
struct MeetingModel {
    let title: String
    /// Подключённой модели расшифровка отдаётся целиком, одним запросом.
    let complete: ((_ system: String, _ user: String) async throws -> String)?

    static let local = MeetingModel(title: "Qwen3-4B", complete: nil)
    var isLocal: Bool { complete == nil }
}

enum MeetingSummarizer {
    private static let chunk: TimeInterval = 600

    private static let string: [String: Any] = ["type": "string"]
    /// max — сколько элементов разрешено: встроенная модель лимиты из текста не держит, а схема (грамматика llama.cpp) — держит.
    private static func array(_ item: [String: Any], max: Int? = nil) -> [String: Any] {
        var a: [String: Any] = ["type": "array", "items": item]
        if let max { a["maxItems"] = max }
        return a
    }
    private static func object(_ props: [String: [String: Any]]) -> [String: Any] {
        ["type": "object", "properties": props, "required": Array(props.keys)]
    }
    private static let task = object(["who": string, "what": string, "due": string])
    private static let topic = object(["time": string, "title": string])
    private static let agreed = object(["when": string, "what": string])
    private static let section = object(["title": string, "time": string, "points": array(string, max: 6), "outcome": string])

    static func stamp(_ t: TimeInterval) -> String {
        let s = Int(t)
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    /// Строки расшифровки для модели: «[3:12] Собеседник 2: …».
    static func lines(_ phrases: [Phrase]) -> [String] {
        phrases.map { "[\(stamp($0.start))] \($0.label): \($0.text)" }
    }

    /// Кто был на встрече — подсказка модели, чтобы подписывать задачи именами.
    static func people(_ c: MeetingContext) -> String {
        let me = c.owner.isEmpty ? "«Я» — автор записи" : "«Я» — автор записи (\(c.owner))"
        let others = c.attendees.filter { $0.caseInsensitiveCompare(c.owner) != .orderedSame }
        return others.isEmpty
            ? "Участники: \(me); остальных называй так, как к ним обращаются в разговоре."
            : "Участники: \(me); \(others.joined(separator: ", "))."
    }

    private static func note(_ phrases: [Phrase]) -> String {
        let voices = phrases.contains { $0.voice != nil }
        return "Расшифровка сделана автоматически, возможны ошибки распознавания — исправляй их по смыслу. "
            + (voices
               ? "«Я» — автор записи; «Собеседник N» — один и тот же человек по голосу на всей встрече. "
                 + "Кто есть кто, понимай по обращениям («Елена, расскажите…» — дальше говорит Елена) и по тому, кто о чём докладывает. "
               : "«Я» — автор записи, «Собеседники» — все остальные вместе; кто говорит, понимай по обращениям и контексту. ")
    }

    private static func context(_ phrases: [Phrase], _ c: MeetingContext) -> String {
        "\(note(phrases))\(people(c)) \(c.glossary.hint)"
    }

    // MARK: - Правила, общие для встроенной и подключённой модели

    private static let factRules = "facts — 6–12 фактов: каждый — одно законченное предложение, понятное без расшифровки: "
        + "о какой системе, проекте или вопросе речь, что сделано и в каком состоянии, кто докладывает или отвечает, "
        + "и обязательно все цифры, суммы, сроки, проценты, оценки трудозатрат, названия систем, компаний, сервисов и людей так, как они прозвучали. "
        + "Никаких общих фраз вроде «обсуждались вопросы внедрения»"

    private static let taskRules = "tasks — только то, что кому-то явно поручили или что кто-то пообещал сделать: who — имя ответственного "
        + "(как в списке участников или в словаре), «Я» для автора записи, «Собеседник», если человек неизвестен; "
        + "what — с глагола, 4–14 слов, конкретно; due — срок как сказано или «без срока»"

    private static let openRules = "open — проблемы и вопросы, которые остались нерешёнными по существу: одно предложение — что не решено. "
        + "Риторические вопросы, вопросы, на которые тут же ответили, и вопросы-уточнения не пиши"

    private static let dateRules = "dates — только явно названные дни и сроки, о которых договорились (следующая встреча, дедлайн, демо): "
        + "when — как сказано («в пятницу в 15:00», «к декабрю»), what — что в этот срок, 3–10 слов"

    private static let sectionRules = "sections — 4–8 тематических разделов в порядке обсуждения; одна тема из разных частей встречи — один раздел. "
        + "title — 2–6 слов по сути («Проверка контрагентов в 1С», а не «Обсуждение»); time — таймкод начала темы; "
        + "points — 2–6 пунктов, пункт может начинаться с короткой метки и двоеточия («Статус: …», «Проблема: …», «План: …», «Риски: …»); "
        + "сохраняй цифры, суммы, сроки, названия и имена; outcome — вывод или итог раздела одной фразой, если он прозвучал, иначе пустая строка"

    private static let finalRules = "decisions — до 8 решений, о которых действительно договорились или которые утвердил руководитель "
        + "(идеи и предложения — не решения; поручение — это задача, а не решение)"

    // MARK: - Саммари

    static func summarize(_ phrases: [Phrase], context c: MeetingContext, model: MeetingModel,
                          progress: @escaping (Double) -> Void) async throws -> (MeetingSummary, [MeetingNotes]) {
        if let complete = model.complete {
            progress(0.1)
            let s = try await whole(phrases, context: c, model: model.title, complete: complete)
            progress(1)
            return (s.fixed(c.glossary), [])
        }
        let (s, notes) = try await local(phrases, context: c, progress: progress)
        return (s.fixed(c.glossary), notes)
    }

    /// Подключённая модель: вся расшифровка одним запросом — она видит встречу целиком и сама сводит темы.
    private static func whole(_ phrases: [Phrase], context c: MeetingContext, model: String,
                              complete: (String, String) async throws -> String) async throws -> MeetingSummary {
        let system = "Ты — опытный секретарь, ведёшь протокол рабочей встречи на русском. \(context(phrases, c))"
            + "Ответь только JSON без пояснений: {\"title\": \"…\", \"summary\": \"…\", \"sections\": [{\"title\": \"…\", \"time\": \"м:сс\", "
            + "\"points\": [\"…\"], \"outcome\": \"…\"}], \"decisions\": [\"…\"], \"tasks\": [{\"who\": \"…\", \"what\": \"…\", \"due\": \"…\"}], "
            + "\"open\": [\"…\"], \"dates\": [{\"when\": \"…\", \"what\": \"…\"}]}. "
            + "title — название встречи 3–7 слов по сути; summary — 2–4 предложения: зачем собрались и главные итоги; "
            + "\(sectionRules). \(finalRules). \(taskRules); до 15 задач, одно поручение нескольким людям — одна задача с именами через запятую. "
            + "\(openRules); до 6. \(dateRules). Ничего не выдумывай: только то, что есть в расшифровке."
        let text = try await complete(system, lines(phrases).joined(separator: "\n").prefix(400_000).description)
        guard let start = text.firstIndex(of: "{"), let end = text.lastIndex(of: "}"),
              let r = (try? JSONSerialization.jsonObject(with: Data(text[start...end].utf8))) as? [String: Any] else {
            throw MeetingError("Модель ответила не по формату")
        }
        return build(r, model: model)
    }

    /// Модель не всегда держит лимиты — режем сами. Из задач первыми уходят те, где ответственный неизвестен.
    private static func build(_ r: [String: Any], model: String) -> MeetingSummary {
        let sections: [MeetingSummary.Section] = Array((decode(r["sections"]) as [MeetingSummary.Section]).prefix(8))
        var tasks: [MeetingSummary.Task] = decode(r["tasks"])
        while tasks.count > 15, let i = tasks.lastIndex(where: { $0.who.lowercased().hasPrefix("собеседник") || $0.who.isEmpty }) {
            tasks.remove(at: i)
        }
        return MeetingSummary(title: r["title"] as? String ?? "", summary: r["summary"] as? String ?? "",
                              decisions: Array(strings(r["decisions"]).prefix(8)), tasks: Array(tasks.prefix(15)),
                              questions: Array(strings(r["open"]).prefix(6)),
                              topics: sections.map { .init(time: $0.time, title: $0.title) }, dates: decode(r["dates"]),
                              sections: sections, model: model)
    }

    /// Встроенная 4B: вся встреча в неё не помещается, а на длинном тексте она теряет детали.
    /// Поэтому сначала каждые ~10 минут — подробные факты и черновые поручения, потом модель сама сводит
    /// факты в разделы, а черновики — в итоговые решения, задачи и вопросы (с повторами и шумом справляется она, а не код).
    private static func local(_ phrases: [Phrase], context c: MeetingContext,
                              progress: @escaping (Double) -> Void) async throws -> (MeetingSummary, [MeetingNotes]) {
        let groups = Dictionary(grouping: phrases) { Int($0.start / chunk) }.sorted { $0.key < $1.key }
        let steps = Double(groups.count + 2)
        let schema = object(["topics": array(topic, max: 4), "facts": array(string, max: 12), "decisions": array(string, max: 6),
                             "tasks": array(task, max: 10), "open": array(string, max: 5), "dates": array(agreed, max: 6)])
        let system = "Ты ведёшь подробный протокол рабочей встречи на русском. \(context(phrases, c))Из фрагмента выпиши: "
            + "topics — 1–4 темы фрагмента с таймкодом начала, название 3–8 слов по сути; \(factRules); "
            + "decisions — только то, о чём явно договорились (идеи и предложения — не решения); \(taskRules); \(openRules); \(dateRules). "
            + "Ничего не выдумывай и не додумывай."
        var parts: [MeetingNotes] = []
        var lastError: Error?
        for (i, (key, group)) in groups.enumerated() {
            // Сбойный ответ на одном куске (обрыв по длине, мусор) не должен ронять всё саммари:
            // повторяем с запасом токенов, а если и так не вышло — пропускаем кусок.
            var reply: [String: Any]?
            for tokens in [2500, 4000] where reply == nil {
                do { reply = try await LocalLLM.shared.json(system: system, user: lines(group).joined(separator: "\n"),
                                                            schema: schema, maxTokens: tokens) } catch { lastError = error }
            }
            progress(Double(i + 1) / steps)
            guard let r = reply else { continue }
            let facts = strings(r["facts"]).map(c.glossary.fix)
            parts.append(MeetingNotes(from: TimeInterval(key) * chunk, notes: facts.joined(separator: " "),
                                      decisions: strings(r["decisions"]).map(c.glossary.fix), tasks: decode(r["tasks"]),
                                      questions: strings(r["open"]).map(c.glossary.fix), topics: decode(r["topics"]),
                                      dates: decode(r["dates"]), facts: facts))
        }
        if parts.isEmpty { throw lastError ?? MeetingError("Модель не смогла разобрать встречу") }

        var head = await sections(parts, context: c)
        if head.isEmpty {
            head = ["title": "", "summary": parts.map(\.notes).joined(separator: " ").prefix(600).description,
                    "sections": parts.flatMap { p in p.topics.prefix(1).map { ["title": $0.title, "time": $0.time,
                                                                               "points": Array((p.facts ?? []).prefix(5)), "outcome": ""] } }]
        }
        progress((steps - 1) / steps)

        // Черновые решения, задачи, вопросы и сроки → итоговые, без повторов.
        let drafts: [String: Any] = [
            "решения": parts.flatMap { p in p.decisions.map { "[\(stamp(p.from))] \($0)" } },
            "задачи": parts.flatMap { p in p.tasks.map { ["кто": $0.who, "что": $0.what, "срок": $0.due, "когда": stamp(p.from)] } },
            "вопросы": parts.flatMap { p in p.questions.map { "[\(stamp(p.from))] \($0)" } },
            "сроки": parts.flatMap { p in (p.dates ?? []).map { ["когда": $0.when, "что": $0.what] } },
            "темы": (head["sections"] as? [[String: Any]] ?? []).compactMap { $0["title"] as? String },
        ]
        var final: [String: Any]
        do {
            final = try await LocalLLM.shared.json(
                system: "Ниже — черновые решения, задачи, открытые вопросы и сроки, выписанные по частям рабочей встречи; в них много повторов и шума. "
                    + "\(people(c)) \(c.glossary.hint)Сведи их в итог: \(finalRules), без повторов; "
                    + "\(taskRules); до 15 задач: объедини повторы, одно поручение нескольким людям — одна задача с именами через запятую; "
                    + "\(openRules); до 6, объединяй похожие; \(dateRules), без повторов. Не добавляй того, чего нет в черновиках.",
                user: String(decoding: try JSONSerialization.data(withJSONObject: drafts), as: UTF8.self),
                schema: object(["decisions": array(string, max: 8), "tasks": array(task, max: 15), "open": array(string, max: 6),
                                "dates": array(agreed, max: 10)]),
                maxTokens: 3000)
        } catch {
            MeetingLog.write("meeting actions failed: \(error.localizedDescription)")
            final = ["decisions": Array(unique(parts.flatMap(\.decisions)) { $0 }.prefix(8)),
                     "tasks": unique(parts.flatMap(\.tasks)) { $0.who + " " + $0.what }.prefix(15).map { ["who": $0.who, "what": $0.what, "due": $0.due] },
                     "open": Array(unique(parts.flatMap(\.questions)) { $0 }.prefix(6)),
                     "dates": unique(parts.flatMap { $0.dates ?? [] }) { $0.when + " " + $0.what }.map { ["when": $0.when, "what": $0.what] }]
        }
        progress(1)
        final.merge(head) { a, _ in a }
        return (build(final, model: MeetingModel.local.title), parts)
    }

    /// Факты по частям → название, суть и разделы протокола. В два шага: сначала план разделов по темам всей встречи
    /// (иначе 4B тратит все разделы на первые двадцать минут), потом пункты каждого раздела — из фактов его отрезка времени.
    static func sections(_ parts: [MeetingNotes], context c: MeetingContext) async -> [String: Any] {
        var overview = ""
        for p in parts {
            overview += "Часть с \(stamp(p.from)). Темы: " + p.topics.map { "[\($0.time)] \($0.title)" }.joined(separator: "; ") + "\n"
            overview += (p.facts ?? []).prefix(4).map { "— \($0)" }.joined(separator: "\n") + "\n\n"
        }
        // Изредка модель отвечает пусто или обрывает JSON — план пробуем дважды.
        var plan: [String: Any] = [:]
        for attempt in 1...2 where plan.isEmpty {
        do {
            plan = try await LocalLLM.shared.json(
                system: "Ты — опытный секретарь. По темам и главным фактам частей рабочей встречи составь план протокола на русском. \(c.glossary.hint)"
                    + "title — название встречи 3–7 слов по сути; summary — 2–4 предложения: зачем собрались и главные итоги; "
                    + "outline — 4–8 разделов, которые вместе покрывают ВСЮ встречу от первой до последней части, в порядке времени; "
                    + "похожие темы соседних частей — один раздел. title — 2–6 слов по сути («Проверка контрагентов в 1С», а не «Обсуждение»); "
                    + "time — таймкод начала раздела из списка тем.",
                user: overview, schema: object(["title": string, "summary": string, "outline": array(topic, max: 8)]), maxTokens: 1200)
        } catch {
            MeetingLog.write("meeting outline failed (\(attempt)): \(error.localizedDescription)")
        }
        }
        if plan.isEmpty { return [:] }
        let outline: [MeetingSummary.Topic] = decode(plan["outline"])
        let starts = outline.map { seconds($0.time) ?? 0 }
        var sections: [[String: Any]] = []
        for (i, item) in outline.enumerated() {
            let from = starts[i], to = i + 1 < starts.count ? max(starts[i + 1], from + 1) : .infinity
            // Факты частей, которые пересекаются с отрезком раздела.
            let facts = parts.filter { $0.from < to && $0.from + chunk > from }.flatMap { $0.facts ?? [] }
            guard !facts.isEmpty else { continue }
            var points: [String] = [], outcome = ""
            do {
                let r = try await LocalLLM.shared.json(
                    system: "Ты — опытный секретарь, пишешь раздел протокола рабочей встречи «\(item.title)» на русском. \(c.glossary.hint)"
                        + "Из фактов возьми только относящиеся к этой теме. points — 2–6 пунктов, пункт может начинаться с короткой метки и двоеточия "
                        + "(«Статус: …», «Проблема: …», «План: …», «Риски: …»); сохраняй цифры, суммы, сроки, названия и имена; "
                        + "outcome — вывод или итог раздела одной фразой, если он есть в фактах, иначе пустая строка. Ничего не добавляй от себя.",
                    user: facts.map { "— \($0)" }.joined(separator: "\n"),
                    schema: object(["points": array(string, max: 6), "outcome": string]), maxTokens: 2000)
                points = strings(r["points"])
                outcome = (r["outcome"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            } catch {
                MeetingLog.write("meeting section failed: \(error.localizedDescription)")
                points = Array(facts.prefix(4))
            }
            guard !points.isEmpty else { continue }
            sections.append(["title": item.title, "time": item.time, "points": points, "outcome": outcome])
        }
        return ["title": plan["title"] ?? "", "summary": plan["summary"] ?? "", "sections": sections]
    }

    /// «12:30», «1:02:03», «1:47–2:48» → секунды начала.
    static func seconds(_ s: String) -> TimeInterval? {
        let head = s.split { $0 == "–" || $0 == "-" || $0 == " " }.first.map(String.init) ?? s
        let n = head.split(separator: ":").compactMap { Double($0) }
        guard !n.isEmpty, n.count <= 3 else { return nil }
        return n.reduce(0) { $0 * 60 + $1 }
    }

    // MARK: - Кто есть кто

    /// Имена голосов: «Собеседник 2» → «Елена», только если это видно из разговора (к человеку обратились, и он ответил;
    /// он представился; его назвали докладчиком). Имя должно звучать во встрече или быть в словаре — иначе это догадка.
    static func names(_ phrases: [Phrase], context c: MeetingContext, model: MeetingModel) async -> [Int: String] {
        let voices = Set(phrases.compactMap(\.voice))
        guard voices.count > 1 else { return [:] }
        let system = "По расшифровке рабочей встречи определи, кто есть кто. \(context(phrases, c))"
            + "Для каждого «Собеседник N» назови имя (фамилию или имя с отчеством — как к нему обращаются), только если это явно видно: "
            + "к нему обратились по имени и ответил именно он, он представился или его назвали перед его докладом. "
            + "Если уверенности нет — не пиши этого собеседника. Разным собеседникам — разные имена. "
            + "Ответь JSON: {\"speakers\": [{\"voice\": \"Собеседник N\", \"name\": \"…\"}]}."
        // Встроенная 4B имена угадывает (путает, кто обращается, а кто отвечает), поэтому ей — только правила.
        if model.isLocal { return addressed(phrases, glossary: c.glossary) }
        var text = ""
        if model.isLocal {
            // Встроенной модели — по каждому голосу его первые реплики и то, что прозвучало перед ними.
            // Голоса, сказавшие две-три реплики, не разбираем: по ним не понять, кто это, а вход раздувается.
            let main = voices.filter { v in phrases.filter { $0.voice == v }.count >= 5 }
            for v in main.sorted() {
                let idx = phrases.indices.filter { phrases[$0].voice == v }
                var picked: [Int] = []
                for i in idx where !picked.contains(where: { abs($0 - i) < 3 }) {
                    picked.append(i)
                    if picked.count == 6 { break }
                }
                for i in picked { for j in max(0, i - 2)...i { text += lines([phrases[j]])[0] + "\n" } ; text += "\n" }
            }
        } else {
            text = lines(phrases).joined(separator: "\n")
        }
        let reply: [String: Any]
        do {
            if let complete = model.complete {
                let raw = try await complete(system, String(text.prefix(400_000)))
                guard let a = raw.firstIndex(of: "{"), let b = raw.lastIndex(of: "}"),
                      let r = (try? JSONSerialization.jsonObject(with: Data(raw[a...b].utf8))) as? [String: Any] else { return [:] }
                reply = r
            } else {
                reply = try await LocalLLM.shared.json(system: system, user: String(text.prefix(30_000)),
                                                       schema: object(["speakers": array(object(["voice": string, "name": string]),
                                                                                         max: voices.count)]),
                                                       maxTokens: 800)
            }
        } catch {
            MeetingLog.write("meeting names failed: \(error.localizedDescription)")
            return [:]
        }
        MeetingLog.write("meeting names: \((reply["speakers"] as? [[String: Any]] ?? []).map { "\($0["voice"] ?? "") = \($0["name"] ?? "")" })")
        let spoken = Set(phrases.flatMap { $0.text.lowercased().split { !$0.isLetter }.map { String($0.prefix(5)) } })
        let known = Set(c.glossary.entries.flatMap { $0.term.lowercased().split { !$0.isLetter }.map { String($0.prefix(5)) } })
        var out: [Int: String] = [:], used = Set<String>()
        let items = reply["speakers"] as? [[String: Any]] ?? []
        // Одному голосу модель дала разные имена — не знает, кто это.
        let named = Dictionary(grouping: items) { ($0["voice"] as? String) ?? "" }
        for item in items {
            guard let key = item["voice"] as? String, Set((named[key] ?? []).compactMap { $0["name"] as? String }).count == 1 else { continue }
            guard let voice = Optional(key).flatMap({ Int($0.filter(\.isNumber)) }).map({ $0 - 1 }), voices.contains(voice),
                  let raw = item["name"] as? String else { continue }
            let name = c.glossary.fix(raw.trimmingCharacters(in: .whitespacesAndNewlines))
            let words = name.lowercased().split { !$0.isLetter }.map { String($0.prefix(5)) }
            guard !name.isEmpty, name.count <= 40, !name.lowercased().hasPrefix("собеседник"), name != "Я",
                  words.contains(where: { spoken.contains($0) || known.contains($0) }), used.insert(name.lowercased()).inserted else { continue }
            out[voice] = name
        }
        return out
    }

    /// Имена по обращениям: «Елена, расскажите…» — и сразу после этого заговорил другой голос; это голос Елены.
    /// Имя присваивается, если так было хотя бы дважды и этот голос явно чаще других отвечал на это имя.
    static func addressed(_ phrases: [Phrase], glossary: Glossary) -> [Int: String] {
        let re = try! NSRegularExpression(pattern: #"(?:^|[.!?]\s+)([А-ЯЁ][а-яё]+(?:\s[А-ЯЁ][а-яё]+)?),|,\s([А-ЯЁ][а-яё]+(?:\s[А-ЯЁ][а-яё]+)?)[?!.]*$"#)
        var votes: [String: [Int: Int]] = [:]
        var last: [String: TimeInterval] = [:]
        for (i, p) in phrases.enumerated() {
            let text = p.text
            // Перечисление («Голубский, Мадаев, Федосов») — не обращение: имя в реплике должно быть одно.
            let capitals = text.split { !$0.isLetter }.filter { $0.first?.isUppercase == true && looksLikeName(String($0), glossary: glossary) }
            guard capitals.count <= 1 else { continue }
            for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let r = Range(m.range(at: 1), in: text) ?? Range(m.range(at: 2), in: text) else { continue }
                let name = glossary.fix(String(text[r]))
                guard looksLikeName(name, glossary: glossary) else { continue }
                // Одно и то же обращение подряд (или повтор Whisper) считаем один раз.
                if let t = last[name], p.start - t < 30 { continue }
                last[name] = p.start
                // Ответ — первая следующая реплика другого голоса в пределах 15 секунд.
                guard let next = phrases[(i + 1)...].first(where: { $0.start - p.start <= 15 && ($0.voice != p.voice || $0.speaker != p.speaker) }),
                      next.start - p.start <= 15, next.speaker == .others, let v = next.voice else { continue }
                votes[name, default: [:]][v, default: 0] += 1
            }
        }
        var best: [(name: String, voice: Int, count: Int)] = []
        for (name, byVoice) in votes {
            let total = byVoice.values.reduce(0, +)
            guard let top = byVoice.max(by: { $0.value < $1.value }), top.value >= 2, Double(top.value) >= 0.6 * Double(total) else { continue }
            best.append((name, top.key, top.value))
        }
        var out: [Int: String] = [:]
        for b in best.sorted(by: { $0.count > $1.count }) where out[b.voice] == nil && !out.values.contains(b.name) {
            out[b.voice] = b.name
        }
        return out
    }

    /// Похоже на имя: есть в словаре, или имя с отчеством («Антон Юрьевич»), или фамилия по окончанию («Голубский», «Федосов»).
    private static func looksLikeName(_ s: String, glossary: Glossary) -> Bool {
        let words = s.split(separator: " ").map(String.init)
        let known = Set(glossary.entries.flatMap { $0.term.lowercased().split(separator: " ").map(String.init) })
        if words.contains(where: { known.contains($0.lowercased()) }) { return true }
        if words.count == 2, ["вич", "вна", "ична", "ич"].contains(where: { words[1].hasSuffix($0) }) { return true }
        guard words.count == 1, let w = words.first, w.count >= 5 else { return false }
        return ["ов", "ев", "ин", "ова", "ева", "ина", "ский", "цкий", "ская", "енко", "ук", "юк"].contains { w.hasSuffix($0) }
    }

    // MARK: - Вопросы о встрече

    /// Вопрос о встрече. Подключённой модели — вся расшифровка; встроенной — суть и самые подходящие куски (часовая встреча в 4B не помещается).
    static func answer(_ question: String, phrases: [Phrase], summary: MeetingSummary?, context c: MeetingContext,
                       model: MeetingModel) async throws -> String {
        let system = "Ты отвечаешь на вопросы о прошедшей встрече по её расшифровке, на русском, коротко и по делу. \(context(phrases, c))"
            + "Отвечай только по расшифровке и указывай таймкоды; если ответа в ней нет — так и скажи."
        var text = ""
        if let summary { text += "Суть встречи: \(summary.summary)\n\n" }
        if let complete = model.complete {
            text += lines(phrases).joined(separator: "\n").prefix(400_000)
            return c.glossary.fix(try await complete(system, "\(text)\n\nВопрос: \(question)"))
        }
        let words = keywords(question)
        let groups = Dictionary(grouping: phrases) { Int($0.start / chunk) }.sorted { $0.key < $1.key }.map(\.value)
        let best = groups.enumerated()
            .map { i, g in (i, g.reduce(0) { $0 + keywords($1.text).intersection(words).count }) }
            .sorted { $0.1 > $1.1 }.prefix(2).map(\.0).sorted()
        for i in best { text += lines(groups[i]).joined(separator: "\n") + "\n\n" }
        return c.glossary.fix(try await LocalLLM.shared.complete(system: system, user: "\(text)Вопрос: \(question)", maxTokens: 600))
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

/// Журнал разбора встреч: ~/Library/Logs/Saturn/meetings.log — что не получилось у модели и почему.
enum MeetingLog {
    static func write(_ line: String) {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Saturn", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("meetings.log")
        let text = "\(ISO8601DateFormatter().string(from: Date())) \(line)\n"
        if let h = try? FileHandle(forWritingTo: url) {
            defer { try? h.close() }
            _ = try? h.seekToEnd()
            try? h.write(contentsOf: Data(text.utf8))
        } else {
            try? Data(text.utf8).write(to: url)
        }
    }
}
