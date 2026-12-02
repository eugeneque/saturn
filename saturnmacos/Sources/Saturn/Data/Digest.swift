import Foundation

struct DigestMailItem {
    let id: Int64
    let from: String
    let subject: String
    let body: String
    let date: Date
    var seen: Bool = false
}

struct DigestCard {
    let kind: String
    let status: String
    let title: String
    let meta: String
    let metric: String
    let summary: String
    let points: [String]
    var items: [[String: Any]] = []
    var unread: Int = 0
    /// Подключён ли хотя бы один почтовый ящик — иначе виджет предлагает подключить почту.
    var connected: Bool = true

    var json: [String: Any] {
        ["kind": kind, "status": status, "title": title, "meta": meta, "metric": metric, "summary": summary, "points": points, "items": items, "unread": unread, "connected": connected]
    }

    static func unavailable(_ kind: String, title: String, text: String, status: String = "error", meta: String = "") -> DigestCard {
        DigestCard(kind: kind, status: status, title: title, meta: meta, metric: "", summary: text, points: [])
    }
}

@MainActor
final class DigestCenter {
    static let shared = DigestCenter()

    private var cache: [String: DigestCard] = [:]

    func cards(library: Library, force: Bool = false) async -> [String: Any] {
        if force { cache.removeAll() }
        let profile = library.directory.path
        let messages = Self.today(Self.mail(library: library), now: Date())
        let accounts = library.db.scalar("SELECT COUNT(*) FROM mail_accounts")
        let mailKey = profile + "|mail|" + Self.mailKey(messages)
        if var card = cache[mailKey] {
            // Саммари кэшируется по набору писем, а прочитанность меняется — её берём свежей.
            card.unread = messages.filter { !$0.seen }.count
            card.items = Self.items(messages)
            return ["mail": card.json, "weather": await weather(profile: profile).json]
        }
        guard LocalLLM.available else {
            let text = "Загрузите и активируйте локальную модель в Настройках → «Автоматизация и ИИ»."
            var mail = DigestCard.unavailable("mail", title: "Почта сегодня", text: accounts == 0 ? "Подключите почтовый ящик, и здесь появится краткий обзор писем за день." : text, status: "model", meta: "\(messages.count) " + plural(messages.count, "письмо", "письма", "писем"))
            mail.unread = messages.filter { !$0.seen }.count
            mail.items = Self.items(messages)
            mail.connected = accounts > 0
            return ["mail": mail.json,
                    "weather": DigestCard.unavailable("weather", title: "Погода", text: text, status: "model").json]
        }
        let mail = await mailCard(messages: messages, accounts: accounts, key: mailKey)
        let weather = await weather(profile: profile)
        return ["mail": mail.json, "weather": weather.json]
    }

    private func mailCard(messages: [DigestMailItem], accounts: Int64, key: String) async -> DigestCard {
        if accounts == 0 {
            var card = DigestCard.unavailable("mail", title: "Почта сегодня", text: "Подключите почтовый ящик, и здесь появится краткий обзор писем за день.", status: "empty")
            card.connected = false
            return card
        }
        if messages.isEmpty {
            var card = DigestCard.unavailable("mail", title: "Почта сегодня", text: "Сегодня писем нет — можно спокойно заняться другими делами.", status: "empty")
            card.items = []
            card.unread = 0
            return card
        }
        let meta = "\(messages.count) " + plural(messages.count, "письмо", "письма", "писем")
        do {
            let schema: [String: Any] = ["type": "object", "properties": [
                "summary": ["type": "string"],
                "points": ["type": "array", "items": ["type": "string"], "maxItems": 4],
            ], "required": ["summary", "points"]]
            let r = try await LocalLLM.shared.json(
                system: "Ты составляешь короткий дайджест почты на русском. summary — один связный абзац до 45 слов о главном за день. "
                    + "points — 2–4 самых важных конкретных пункта: что требует внимания, решения или ответа; сохраняй имена, темы, даты и цифры. "
                    + "Не выдумывай факты, сроки и намерения. Рассылки и уведомления не выдавай за личные просьбы. "
                    + "Без приветствий, обращений по имени, пожеланий, эмодзи и Markdown.",
                user: Self.mailPrompt(messages), schema: schema, maxTokens: 650)
            var card = DigestCard(kind: "mail", status: "ok", title: "Почта сегодня", meta: meta, metric: "\(messages.count)",
                                  summary: (r["summary"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                                  points: Self.points(r["points"]))
            card.unread = messages.filter { !$0.seen }.count
            card.items = Self.items(messages)
            cache[key] = card
            return card
        } catch {
            var card = DigestCard.unavailable("mail", title: "Почта сегодня", text: "Не удалось составить саммари: \(error.localizedDescription)", meta: meta)
            card.unread = messages.filter { !$0.seen }.count
            card.items = Self.items(messages)
            return card
        }
    }

    private func weather(profile: String) async -> DigestCard {
        let store = WeatherStore.shared
        store.refreshIfNeeded()
        guard let f = store.forecast else {
            return .unavailable("weather", title: "Погода", text: store.failed ? "Не удалось загрузить прогноз. Проверьте сеть." : "Загружаю прогноз…",
                                status: store.failed ? "error" : "loading", meta: store.place.name)
        }
        let key = profile + "|weather|" + store.place.id + "|\(f.updated.timeIntervalSince1970)"
        if let card = cache[key] { return card }
        do {
            let schema: [String: Any] = ["type": "object", "properties": [
                "summary": ["type": "string"],
                "points": ["type": "array", "items": ["type": "string"], "maxItems": 3],
            ], "required": ["summary", "points"]]
            let r = try await LocalLLM.shared.json(
                system: "Ты составляешь короткий погодный дайджест на русском строго по переданным данным. "
                    + "summary — до 35 слов: какой будет погода сегодня и что важно учесть. "
                    + "points — 2–3 коротких пункта: осадки и время, ветер или ощущаемая температура; последний пункт — практичная рекомендация по одежде. "
                    + "Не называй показатели, которых нет во входных данных. Без приветствий, обращений по имени, эмодзи и Markdown.",
                user: Self.weatherPrompt(place: store.place, forecast: f), schema: schema, maxTokens: 500)
            let card = DigestCard(kind: "weather", status: "ok", title: "Погода", meta: store.place.name,
                                  metric: WeatherCode.temp(f.temp),
                                  summary: (r["summary"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                                  points: Self.points(r["points"]))
            cache[key] = card
            return card
        } catch {
            return .unavailable("weather", title: "Погода", text: "Не удалось составить саммари: \(error.localizedDescription)", meta: store.place.name)
        }
    }

    private static func mail(library: Library) -> [DigestMailItem] {
        library.db.query("""
            SELECT id, COALESCE(NULLIF(from_name, ''), from_addr), subject, CASE WHEN body = '' THEN snippet ELSE body END, date, seen
            FROM mail_messages ORDER BY date DESC
            """) {
            DigestMailItem(id: $0.int(0), from: $0.text(1), subject: $0.text(2), body: $0.text(3), date: $0.date(4), seen: $0.int(5) != 0)
        }
    }

    private static func items(_ messages: [DigestMailItem]) -> [[String: Any]] {
        messages.prefix(3).map { m in
            let snippet = m.body.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).prefix(140)
            return ["from": m.from, "subject": m.subject, "snippet": String(snippet), "time": m.date.formatted(.dateTime.hour().minute()), "seen": m.seen]
        }
    }

    static func today(_ messages: [DigestMailItem], now: Date = Date(), calendar: Calendar = .current) -> [DigestMailItem] {
        messages.filter { calendar.isDate($0.date, inSameDayAs: now) }.sorted { $0.date > $1.date }
    }

    static func mailKey(_ messages: [DigestMailItem]) -> String {
        messages.map(\.id).map(String.init).joined(separator: ",")
    }

    static func mailPrompt(_ messages: [DigestMailItem], limit: Int = 24_000) -> String {
        var out = "Письма за сегодня, сначала новые:\n"
        for m in messages {
            let body = clean(m.body).prefix(2400)
            let item = "\nОт: \(m.from)\nТема: \(m.subject)\nВремя: \(m.date.formatted(.dateTime.hour().minute()))\nТекст: \(body)\n"
            if out.count + item.count > limit { break }
            out += item
        }
        return out
    }

    static func clean(_ text: String) -> String {
        text.replacingOccurrences(of: "&(?:zwnj|zwj|nbsp|shy);", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[\\u200B\\u200C\\u200D\\uFEFF]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func weatherPrompt(place: WeatherStore.Place, forecast f: WeatherStore.Forecast) -> String {
        var out = "Место: \(place.name). Сейчас: \(WeatherCode.title(f.code)), \(WeatherCode.temp(f.temp)), ощущается \(WeatherCode.temp(f.feels)), "
            + "ветер \(Int(f.wind.rounded())) м/с, влажность \(f.humidity)%.\n"
        if let d = f.days.first { out += "Дневной диапазон: от \(WeatherCode.temp(d.min)) до \(WeatherCode.temp(d.max)).\n" }
        out += "Ближайшие часы:\n"
        for h in f.hours.prefix(12) {
            out += "\(h.date.formatted(.dateTime.hour().minute())): \(WeatherCode.title(h.code)), \(WeatherCode.temp(h.temp)), осадки \(h.rain)%.\n"
        }
        return out
    }

    private static func points(_ any: Any?) -> [String] {
        (any as? [Any] ?? []).compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.prefix(4).map { $0 }
    }
}
