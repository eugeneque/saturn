import Foundation

/// Минимальный CalDAV-клиент: находит календари пользователя, забирает события за период
/// и записывает события из календаря Artifact (PUT/DELETE одного .ics).
struct CalDAVClient {
    struct RemoteCalendar: Hashable {
        let url: URL
        let name: String
        /// «#RRGGBB» или пусто.
        let color: String
    }

    enum CalDAVError: LocalizedError {
        case auth, http(Int), noCalendars, network(String)
        var errorDescription: String? {
            switch self {
            case .auth: return "Неверный логин или пароль приложения"
            case .http(let code): return "Сервер календаря ответил ошибкой \(code)"
            case .noCalendars: return "В аккаунте не нашлось календарей с событиями"
            case .network(let s): return "Не удалось подключиться: \(s)"
            }
        }
    }

    let username: String
    let password: String

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25
        return URLSession(configuration: config)
    }()

    /// current-user-principal → calendar-home-set → календари с событиями (VEVENT).
    func calendars(base: URL) async throws -> [RemoteCalendar] {
        let principal = try await propfind(base, depth: 0, props: "<d:current-user-principal/>")
            .first?.prop("current-user-principal")?.child("href")?.url(relativeTo: base) ?? base
        let home = try await propfind(principal, depth: 0, props: "<c:calendar-home-set/>")
            .first?.prop("calendar-home-set")?.child("href")?.url(relativeTo: principal) ?? principal
        let list = try await propfind(home, depth: 1, props: """
            <d:resourcetype/><d:displayname/><ic:calendar-color/><c:supported-calendar-component-set/>
            """)
        let out: [RemoteCalendar] = list.compactMap { r in
            guard r.prop("resourcetype")?.child("calendar") != nil,
                  let url = URL(string: r.href, relativeTo: home)?.absoluteURL else { return nil }
            if let set = r.prop("supported-calendar-component-set"),
               !set.children.isEmpty, !set.children.contains(where: { $0.attributes["name"] == "VEVENT" }) { return nil }
            let color = (r.prop("calendar-color")?.text ?? "").trimmingCharacters(in: .whitespaces)
            return RemoteCalendar(url: url, name: r.prop("displayname")?.text ?? url.lastPathComponent,
                                  color: color.hasPrefix("#") && color.count >= 7 ? String(color.prefix(7)) : "")
        }
        guard !out.isEmpty else { throw CalDAVError.noCalendars }
        return out
    }

    /// Тексты iCalendar всех событий, задевающих период; повторы разворачиваем сами — `expand` поддерживают не все серверы.
    func events(in calendar: URL, from: Date, to: Date) async throws -> [String] {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let body = """
            <?xml version="1.0" encoding="utf-8"?>
            <c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
              <d:prop><c:calendar-data/></d:prop>
              <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
                <c:time-range start="\(f.string(from: from))" end="\(f.string(from: to))"/>
              </c:comp-filter></c:comp-filter></c:filter>
            </c:calendar-query>
            """
        return try await request(calendar, method: "REPORT", depth: 1, body: body)
            .compactMap { $0.prop("calendar-data")?.text }
    }

    /// Кладёт событие в календарь; возвращает адрес созданного .ics — по нему же событие удаляется.
    func put(ics: String, uid: String, in calendar: URL) async throws -> URL {
        let safe = uid.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_."))) ?? UUID().uuidString
        let url = calendar.appendingPathComponent(safe + ".ics")
        try await send(url, method: "PUT", body: ics, type: "text/calendar; charset=utf-8")
        return url
    }

    func delete(_ url: URL) async throws {
        do { try await send(url, method: "DELETE", body: nil, type: nil) } catch CalDAVError.http(404) {}
    }

    private func send(_ url: URL, method: String, body: String?, type: String?) async throws {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.httpBody = body.map { Data($0.utf8) }
        if let type { req.setValue(type, forHTTPHeaderField: "Content-Type") }
        req.setValue("Basic " + Data("\(username):\(password)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        let response: URLResponse
        do { (_, response) = try await Self.session.data(for: req) } catch { throw CalDAVError.network(error.localizedDescription) }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 { throw CalDAVError.auth }
        guard (200..<300).contains(code) else { throw CalDAVError.http(code) }
    }

    // MARK: - WebDAV

    private func propfind(_ url: URL, depth: Int, props: String) async throws -> [DAVResponse] {
        try await request(url, method: "PROPFIND", depth: depth, body: """
            <?xml version="1.0" encoding="utf-8"?>
            <d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:ic="http://apple.com/ns/ical/">
              <d:prop>\(props)</d:prop>
            </d:propfind>
            """)
    }

    private func request(_ url: URL, method: String, depth: Int, body: String) async throws -> [DAVResponse] {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.httpBody = Data(body.utf8)
        req.setValue("\(depth)", forHTTPHeaderField: "Depth")
        req.setValue("application/xml; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.setValue("Basic " + Data("\(username):\(password)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        let data: Data, response: URLResponse
        do {
            (data, response) = try await Self.session.data(for: req)
        } catch {
            throw CalDAVError.network(error.localizedDescription)
        }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 { throw CalDAVError.auth }
        guard (200..<300).contains(code) else { throw CalDAVError.http(code) }
        return XMLNode.parse(data)?.all("response").map(DAVResponse.init) ?? []
    }
}

/// Один <d:response> из multistatus: адрес и свойства из успешных propstat.
private struct DAVResponse {
    let href: String
    let props: [XMLNode]

    init(_ node: XMLNode) {
        href = node.child("href")?.text ?? ""
        props = node.children.filter { $0.name == "propstat" && ($0.child("status")?.text.contains(" 200") ?? true) }
            .compactMap { $0.child("prop") }
    }

    func prop(_ name: String) -> XMLNode? { props.lazy.compactMap { $0.child(name) }.first }
}

/// Крошечное дерево XML: имена — без пространств имён, этого для ответов CalDAV достаточно.
final class XMLNode {
    let name: String
    let attributes: [String: String]
    var children: [XMLNode] = []
    var text = ""

    init(name: String, attributes: [String: String]) {
        self.name = name
        self.attributes = attributes
    }

    func child(_ name: String) -> XMLNode? { children.first { $0.name == name } }

    /// Текст узла как ссылка: href в ответах WebDAV обычно относительный.
    func url(relativeTo base: URL) -> URL? { text.isEmpty ? nil : URL(string: text, relativeTo: base)?.absoluteURL }

    /// Все потомки с этим именем, в порядке документа.
    func all(_ name: String) -> [XMLNode] {
        children.flatMap { ($0.name == name ? [$0] : []) + $0.all(name) }
    }

    static func parse(_ data: Data) -> XMLNode? {
        let builder = Builder()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.delegate = builder
        parser.parse()
        return builder.root
    }

    private final class Builder: NSObject, XMLParserDelegate {
        var root: XMLNode?
        var stack: [XMLNode] = []

        func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
                    attributes: [String: String] = [:]) {
            let node = XMLNode(name: name, attributes: attributes)
            stack.last?.children.append(node)
            if root == nil { root = node }
            stack.append(node)
        }

        func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
            if let node = stack.popLast() { node.text = node.text.trimmingCharacters(in: .whitespacesAndNewlines) }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) { stack.last?.text += string }

        func parser(_ parser: XMLParser, foundCDATA data: Data) { stack.last?.text += String(decoding: data, as: UTF8.self) }
    }
}

// MARK: - iCalendar

/// Разбор VEVENT из iCalendar (RFC 5545) и разворот повторов в конкретные даты.
enum ICS {
    struct Occurrence: Hashable {
        let uid: String
        let title: String
        let start: Date
        let end: Date
        let allDay: Bool
        let location: String
        /// Ссылка на встречу (Телемост, Zoom…) или страницу события.
        let link: String
        /// Организатор и участники: имя (CN) или адрес, если имени нет.
        let attendees: [String]
    }

    private struct Prop {
        let value: String
        let params: [String: String]
    }

    private struct Event {
        var props: [String: [Prop]] = [:]
        func first(_ name: String) -> Prop? { props[name]?.first }
    }

    /// Одно событие из календаря Artifact в iCalendar: время — в UTC, событие на весь день — датами.
    static func event(uid: String, title: String, start: Date, end: Date, allDay: Bool, notes: String, url: String) -> String {
        let utc = DateFormatter()
        utc.locale = Locale(identifier: "en_US_POSIX")
        utc.timeZone = TimeZone(identifier: "UTC")
        utc.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "yyyyMMdd"
        func esc(_ s: String) -> String {
            s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ";", with: "\\;")
                .replacingOccurrences(of: ",", with: "\\,").replacingOccurrences(of: "\n", with: "\\n")
        }
        var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Saturn//Saturn//RU", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
                     "UID:\(uid)", "DTSTAMP:\(utc.string(from: Date()))"]
        if allDay {
            lines += ["DTSTART;VALUE=DATE:\(day.string(from: start))", "DTEND;VALUE=DATE:\(day.string(from: max(end, start.addingTimeInterval(86_400))))"]
        } else {
            lines += ["DTSTART:\(utc.string(from: start))", "DTEND:\(utc.string(from: end))"]
        }
        lines.append("SUMMARY:\(esc(title))")
        if !notes.isEmpty { lines.append("DESCRIPTION:\(esc(notes))") }
        if !url.isEmpty { lines.append("URL:\(url)") }
        lines += ["END:VEVENT", "END:VCALENDAR"]
        return lines.map(fold).joined(separator: "\r\n") + "\r\n"
    }

    /// Строки длиннее 75 байт переносятся с пробелом в начале — не разрывая символы UTF-8.
    private static func fold(_ line: String) -> String {
        var out = "", count = 0
        for ch in line {
            let n = String(ch).utf8.count
            if count + n > 75 { out += "\r\n "; count = 1 }
            out.append(ch)
            count += n
        }
        return out
    }

    static func occurrences(_ text: String, from: Date, to: Date) -> [Occurrence] {
        let events = parse(text)
        // Изменённые экземпляры повторяющейся встречи: UID + исходное время → новая версия.
        var overrides: [String: Set<Date>] = [:]
        for e in events {
            if let uid = e.first("UID")?.value, let rid = e.first("RECURRENCE-ID").flatMap(date) {
                overrides[uid, default: []].insert(rid.date)
            }
        }
        var out: [Occurrence] = []
        for e in events {
            guard let start = e.first("DTSTART").flatMap(date), e.first("STATUS")?.value.uppercased() != "CANCELLED" else { continue }
            let uid = e.first("UID")?.value ?? UUID().uuidString
            let duration: TimeInterval = {
                if let end = e.first("DTEND").flatMap(date) { return end.date.timeIntervalSince(start.date) }
                if let d = e.first("DURATION").flatMap({ parseDuration($0.value) }) { return d }
                return start.allDay ? 86_400 : 0
            }()
            let title = unescape(e.first("SUMMARY")?.value ?? "")
            let location = unescape(e.first("LOCATION")?.value ?? "")
            let link = [e.first("URL")?.value, location, unescape(e.first("DESCRIPTION")?.value ?? "")]
                .compactMap { $0.flatMap(firstLink) }.first ?? ""
            var attendees: [String] = []
            for p in (e.props["ORGANIZER"] ?? []) + (e.props["ATTENDEE"] ?? []) {
                let name = unescape(p.params["CN"] ?? "").trimmingCharacters(in: .whitespaces)
                let mail = p.value.replacingOccurrences(of: "mailto:", with: "", options: .caseInsensitive)
                let who = name.isEmpty ? mail : name
                if !who.isEmpty, !attendees.contains(who) { attendees.append(who) }
            }

            var starts = [start.date]
            if e.first("RECURRENCE-ID") == nil, let rule = e.first("RRULE")?.value {
                let excluded = Set((e.props["EXDATE"] ?? []).flatMap { p in
                    p.value.split(separator: ",").compactMap { date(Prop(value: String($0), params: p.params))?.date }
                }).union(overrides[uid] ?? [])
                starts = expand(rule, start: start, until: to, duration: duration).filter { !excluded.contains($0) }
            }
            for s in starts where s < to && s.addingTimeInterval(max(duration, 1)) > from {
                out.append(Occurrence(uid: uid, title: title.isEmpty ? "Без названия" : title, start: s,
                                      end: s.addingTimeInterval(duration), allDay: start.allDay, location: location, link: link,
                                      attendees: attendees))
            }
        }
        return out
    }

    private static func parse(_ text: String) -> [Event] {
        // Длинные строки переносятся с пробелом или табом в начале следующей.
        let unfolded = text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\n ", with: "").replacingOccurrences(of: "\n\t", with: "")
        var events: [Event] = []
        var current: Event?
        var nested = 0
        for line in unfolded.split(separator: "\n") {
            let line = String(line)
            if line == "BEGIN:VEVENT" { current = Event(); nested = 0; continue }
            if line == "END:VEVENT" { if let c = current { events.append(c) }; current = nil; continue }
            guard current != nil else { continue }
            // Напоминания (VALARM) внутри события пропускаем целиком.
            if line.hasPrefix("BEGIN:") { nested += 1; continue }
            if line.hasPrefix("END:") { nested -= 1; continue }
            guard nested == 0, let (name, prop) = parseLine(line) else { continue }
            current?.props[name, default: []].append(prop)
        }
        return events
    }

    /// NAME;PARAM=a;PARAM2="b:c":VALUE — двоеточие внутри кавычек значение не начинает.
    private static func parseLine(_ line: String) -> (String, Prop)? {
        var quoted = false
        guard let colon = line.firstIndex(where: { c in
            if c == "\"" { quoted.toggle() }
            return c == ":" && !quoted
        }) else { return nil }
        let head = line[..<colon].split(separator: ";")
        guard let name = head.first else { return nil }
        var params: [String: String] = [:]
        for p in head.dropFirst() {
            let kv = p.split(separator: "=", maxSplits: 1)
            if kv.count == 2 { params[kv[0].uppercased()] = kv[1].trimmingCharacters(in: CharacterSet(charactersIn: "\"")) }
        }
        return (name.uppercased(), Prop(value: String(line[line.index(after: colon)...]), params: params))
    }

    private struct Stamp {
        let date: Date
        let allDay: Bool
        let zone: TimeZone
    }

    private static func date(_ p: Prop) -> Stamp? {
        let v = p.value.trimmingCharacters(in: .whitespaces)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        if p.params["VALUE"] == "DATE" || v.count == 8 {
            // Событие на весь день — по местному времени, а не по поясу сервера.
            f.timeZone = .current
            f.dateFormat = "yyyyMMdd"
            return f.date(from: String(v.prefix(8))).map { Stamp(date: $0, allDay: true, zone: .current) }
        }
        let zone: TimeZone = v.hasSuffix("Z") ? TimeZone(identifier: "UTC")!
            : p.params["TZID"].flatMap { TimeZone(identifier: $0) ?? windowsZone($0) } ?? .current
        f.timeZone = zone
        f.dateFormat = "yyyyMMdd'T'HHmmss"
        return f.date(from: String(v.prefix(15))).map { Stamp(date: $0, allDay: false, zone: zone) }
    }

    /// Outlook и Exchange пишут пояса по-виндовски; самые частые для нас — московский и UTC.
    private static func windowsZone(_ id: String) -> TimeZone? {
        if id.contains("Russian") || id.contains("Moscow") { return TimeZone(identifier: "Europe/Moscow") }
        if id.contains("UTC") || id.contains("GMT") { return TimeZone(identifier: "UTC") }
        return nil
    }

    /// P1W, P2D, PT1H30M, -PT15M.
    private static func parseDuration(_ s: String) -> TimeInterval? {
        var total: TimeInterval = 0, number = "", time = false
        for c in s.uppercased() {
            switch c {
            case "-", "+", "P": continue
            case "T": time = true
            case "0"..."9": number.append(c)
            default:
                guard let n = Double(number) else { return nil }
                switch (c, time) {
                case ("W", _): total += n * 604_800
                case ("D", _): total += n * 86_400
                case ("H", true): total += n * 3600
                case ("M", true): total += n * 60
                case ("S", true): total += n
                default: return nil
                }
                number = ""
            }
        }
        return s.hasPrefix("-") ? -total : total
    }

    private static func unescape(_ s: String) -> String {
        s.replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\N", with: "\n")
            .replacingOccurrences(of: "\\,", with: ",").replacingOccurrences(of: "\\;", with: ";")
            .replacingOccurrences(of: "\\\\", with: "\\")
    }

    private static func firstLink(_ s: String) -> String? {
        guard let r = s.range(of: "https?://[^\\s\"<>]+", options: .regularExpression) else { return nil }
        return String(s[r])
    }

    // MARK: Повторы

    /// Начала повторов по RRULE до `until`. Поддержаны FREQ, INTERVAL, COUNT, UNTIL, BYDAY и BYMONTHDAY —
    /// этого хватает для того, что создают Яндекс, Google и Apple.
    private static func expand(_ rule: String, start: Stamp, until limit: Date, duration: TimeInterval) -> [Date] {
        var parts: [String: String] = [:]
        for p in rule.split(separator: ";") {
            let kv = p.split(separator: "=", maxSplits: 1)
            if kv.count == 2 { parts[kv[0].uppercased()] = String(kv[1]) }
        }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = start.zone
        cal.firstWeekday = 2
        let interval = max(Int(parts["INTERVAL"] ?? "") ?? 1, 1)
        let count = Int(parts["COUNT"] ?? "")
        let until = parts["UNTIL"].flatMap { date(Prop(value: $0, params: [:]))?.date }.map { min($0, limit) } ?? limit
        let time = cal.dateComponents([.hour, .minute, .second], from: start.date)
        let weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]
        // BYDAY: «MO», «2TU», «-1FR» → (номер дня недели по Calendar, порядковый номер или nil).
        let byDay: [(Int, Int?)] = (parts["BYDAY"] ?? "").split(separator: ",").compactMap { d in
            guard let i = weekdays.firstIndex(of: String(d.suffix(2))) else { return nil }
            return (i + 1, Int(d.dropLast(2)))
        }
        let byMonthDay = (parts["BYMONTHDAY"] ?? "").split(separator: ",").compactMap { Int($0) }

        func at(_ day: Date) -> Date? {
            cal.date(bySettingHour: time.hour ?? 0, minute: time.minute ?? 0, second: time.second ?? 0, of: day)
        }

        var out: [Date] = []
        var emitted = 0
        for k in 0..<20_000 {
            var candidates: [Date] = []
            switch parts["FREQ"] {
            case "DAILY":
                candidates = [cal.date(byAdding: .day, value: k * interval, to: start.date)].compactMap { $0 }
            case "WEEKLY":
                if byDay.isEmpty {
                    candidates = [cal.date(byAdding: .weekOfYear, value: k * interval, to: start.date)].compactMap { $0 }
                } else if let week = cal.dateInterval(of: .weekOfYear, for: start.date)?.start,
                          let base = cal.date(byAdding: .weekOfYear, value: k * interval, to: week) {
                    candidates = (0..<7).compactMap { cal.date(byAdding: .day, value: $0, to: base) }
                        .filter { d in byDay.contains { $0.0 == cal.component(.weekday, from: d) } }
                        .compactMap(at)
                }
            case "MONTHLY":
                guard let month = cal.date(byAdding: .month, value: k * interval, to: cal.dateInterval(of: .month, for: start.date)!.start),
                      let days = cal.range(of: .day, in: .month, for: month)?.count else { break }
                let all = (0..<days).compactMap { cal.date(byAdding: .day, value: $0, to: month) }
                if !byMonthDay.isEmpty {
                    candidates = byMonthDay.compactMap { n in n > 0 ? (n <= days ? all[n - 1] : nil) : (-n <= days ? all[days + n] : nil) }
                } else if !byDay.isEmpty {
                    for (weekday, nth) in byDay {
                        let matching = all.filter { cal.component(.weekday, from: $0) == weekday }
                        if let nth { if nth > 0, nth <= matching.count { candidates.append(matching[nth - 1]) }
                                     else if nth < 0, -nth <= matching.count { candidates.append(matching[matching.count + nth]) } }
                        else { candidates += matching }
                    }
                } else {
                    let day = cal.component(.day, from: start.date)
                    if day <= days { candidates = [all[day - 1]] }
                }
                candidates = candidates.compactMap(at)
            case "YEARLY":
                // Повтор 29 февраля в невисокосный год пропускаем, а не переносим.
                if let d = cal.date(byAdding: .year, value: k * interval, to: start.date),
                   cal.component(.day, from: d) == cal.component(.day, from: start.date) { candidates = [d] }
            default:
                return [start.date]
            }
            for c in candidates.sorted() where c >= start.date {
                if c > until { return out }
                if let count, emitted >= count { return out }
                emitted += 1
                out.append(c)
            }
            if let count, emitted >= count { return out }
        }
        return out
    }
}
