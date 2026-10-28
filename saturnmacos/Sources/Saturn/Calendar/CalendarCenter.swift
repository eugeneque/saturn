import SwiftUI

enum CalendarProvider: String, CaseIterable, Identifiable {
    case yandex, custom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .yandex: return "Яндекс Календарь"
        case .custom: return "Другой CalDAV"
        }
    }

    /// С чего начинать поиск календарей; у своего сервера адрес вводят вручную.
    var server: String {
        switch self {
        case .yandex: return "https://caldav.yandex.ru/"
        case .custom: return ""
        }
    }

    var hint: String {
        switch self {
        case .yandex: return "Нужен пароль приложения: Яндекс ID → Безопасность → Пароли приложений → Календарь (CalDAV). Пароль от Почты сюда не подойдёт."
        case .custom: return "Укажите адрес CalDAV-сервера — Saturn сам найдёт календари аккаунта."
        }
    }

    var helpURL: URL? {
        switch self {
        case .yandex: return URL(string: "https://id.yandex.ru/security/app-passwords")
        case .custom: return nil
        }
    }

    var placeholder: String {
        switch self {
        case .yandex: return "you@yandex.ru"
        case .custom: return "you@example.com"
        }
    }

    var symbol: String {
        switch self {
        case .yandex: return "y.circle.fill"
        case .custom: return "calendar"
        }
    }
}

struct CalendarAccount: Identifiable, Hashable {
    let id: String
    var email: String
    var provider: CalendarProvider
    var server: String
    var username: String
    var lastSync: Date?
    var error: String
}

struct CalendarEvent: Identifiable, Hashable {
    var id: String { "\(accountId)|\(uid)|\(start.timeIntervalSince1970)" }
    let accountId: String
    let uid: String
    let calendar: String
    /// «#RRGGBB» из настроек календаря; пусто — цвет виджета.
    let color: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let location: String
    let link: String
    var attendees: [String] = []
    /// Событие календаря Saturn: его id, страница, из которой оно появилось, и календарь интеграции, куда отправлено.
    var localID = ""
    var pageID = ""
    var remoteName = ""

    var isLocal: Bool { !localID.isEmpty }

    var tint: Color? {
        guard color.hasPrefix("#"), let v = UInt32(color.dropFirst(), radix: 16) else { return nil }
        return Color(hex: v)
    }
}

/// Календарь подключённого аккаунта, в который Saturn может записывать.
struct CalendarTarget: Identifiable, Hashable {
    let accountId: String
    let url: String
    let name: String
    let color: String
    let email: String

    var id: String { "\(accountId)|\(url)" }
    var title: String { "\(name) · \(email)" }
}

/// Что в календаре на дату из текста: свободно, уже есть встречи, или событие уже создано из этой страницы.
struct DateStatus {
    enum State: String { case free, busy, linked, past }
    let state: State
    let events: [CalendarEvent]
}

/// Календари профиля: свой календарь Saturn (события из заметок и встреч) и календари по CalDAV —
/// их события за ближайшие недели кэшируются в базе, чтобы дашборд открывался без сети.
@MainActor
final class CalendarCenter: ObservableObject {
    static let localAccount = "local"

    @Published private(set) var accounts: [CalendarAccount] = []
    @Published private(set) var events: [CalendarEvent] = []
    @Published private(set) var syncing: Set<String> = []
    @Published private(set) var targets: [CalendarTarget] = []
    /// Отправка события в интеграцию: id события календаря Saturn.
    @Published private(set) var pushing: Set<String> = []
    /// Открыть страницу, из которой появилось событие.
    var openPage: (String) -> Void = { _ in }

    private var library: Library?
    private var profileID = ""
    private var timer: Timer?

    /// Окно синхронизации: три месяца назад и год вперёд — чтобы листать календарь по месяцам.
    private static let pastDays = 92, futureDays = 92 + 365

    func attach(library: Library, profile: String) {
        self.library = library
        profileID = profile
        reload()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 900, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.syncAll() }
        }
        syncAll()
    }

    init() {}

    /// Для `--widgets`: встречи-образцы без базы и сети.
    init(preview events: [CalendarEvent]) { self.events = events }

    func reload() {
        guard let db = library?.db else { return }
        accounts = db.query("SELECT id, email, provider, server, username, last_sync, error FROM cal_accounts ORDER BY created") {
            CalendarAccount(id: $0.text(0), email: $0.text(1), provider: CalendarProvider(rawValue: $0.text(2)) ?? .custom,
                            server: $0.text(3), username: $0.text(4), lastSync: $0.double(5) > 0 ? $0.date(5) : nil, error: $0.text(6))
        }
        let remote = db.query("""
            SELECT account_id, uid, calendar, color, title, start, end, all_day, location, link, attendees
            FROM cal_events ORDER BY start
            """) {
            CalendarEvent(accountId: $0.text(0), uid: $0.text(1), calendar: $0.text(2), color: $0.text(3), title: $0.text(4),
                          start: $0.date(5), end: $0.date(6), allDay: $0.int(7) != 0, location: $0.text(8), link: $0.text(9),
                          attendees: $0.text(10).split(separator: "\n").map(String.init))
        }
        targets = db.query("""
            SELECT c.account_id, c.url, c.name, c.color, a.email FROM cal_calendars c
            JOIN cal_accounts a ON a.id = c.account_id ORDER BY a.created, c.name
            """) { CalendarTarget(accountId: $0.text(0), url: $0.text(1), name: $0.text(2), color: $0.text(3), email: $0.text(4)) }
        let names = Dictionary(targets.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let since = Calendar.current.date(byAdding: .day, value: -Self.pastDays, to: Calendar.current.startOfDay(for: Date()))!
        let local = db.query("""
            SELECT id, title, start, end, all_day, notes, page_id, remote_account, remote_calendar
            FROM local_events WHERE end >= ? ORDER BY start
            """, [since]) {
            CalendarEvent(accountId: Self.localAccount, uid: Self.uid($0.text(0)), calendar: "Saturn", color: "", title: $0.text(1),
                          start: $0.date(2), end: $0.date(3), allDay: $0.int(4) != 0, location: "", link: "",
                          localID: $0.text(0), pageID: $0.text(6), remoteName: names["\($0.text(7))|\($0.text(8))"] ?? ($0.text(7).isEmpty ? "" : "календарь"))
        }
        // Отправленное в интеграцию событие возвращается при синхронизации — показываем его один раз, своим.
        let mine = Set(local.map(\.uid))
        events = (remote.filter { !mine.contains($0.uid) } + local).sorted { $0.start < $1.start }
    }

    /// UID события Saturn — он же у копии в календаре интеграции.
    static func uid(_ id: String) -> String { "saturn-\(id)" }

    // MARK: - Календарь Saturn

    /// Новое событие календаря Saturn; страница — откуда оно (заметка или запись встречи).
    @discardableResult
    func addLocal(title: String, start: Date, end: Date, allDay: Bool, notes: String, page: String) -> String {
        let id = UUID().uuidString
        library?.db.run("""
            INSERT INTO local_events(id, title, start, end, all_day, notes, page_id, created) VALUES(?,?,?,?,?,?,?,?)
            """, [id, title, start, end, allDay, notes, page, Date()])
        reload()
        return id
    }

    /// Удаляет событие Saturn и его копию в интеграции.
    func deleteLocal(_ id: String) {
        guard let db = library?.db,
              let row = db.query("SELECT remote_account, remote_href FROM local_events WHERE id = ?", [id], { ($0.text(0), $0.text(1)) }).first
        else { return }
        db.run("DELETE FROM local_events WHERE id = ?", [id])
        reload()
        if !row.0.isEmpty, let url = URL(string: row.1), let password = Keychain.get(secretKey(row.0)),
           let account = accounts.first(where: { $0.id == row.0 }) {
            Task {
                try? await CalDAVClient(username: account.username, password: password).delete(url)
                sync(account.id)
            }
        }
    }

    /// Календарь интеграции по умолчанию из настроек, иначе первый подключённый.
    func target(_ id: String) -> CalendarTarget? { targets.first { $0.id == id } ?? targets.first }

    /// Отправляет событие Saturn в календарь интеграции; в описании — ссылка saturn:// на страницу.
    func push(_ localID: String, to target: CalendarTarget) async throws {
        guard let db = library?.db, let event = events.first(where: { $0.localID == localID }),
              let account = accounts.first(where: { $0.id == target.accountId }),
              let password = Keychain.get(secretKey(account.id)), let calendar = URL(string: target.url) else {
            throw CalDAVClient.CalDAVError.network("календарь не найден — переподключите его в «Приложениях»")
        }
        pushing.insert(localID)
        defer { pushing.remove(localID) }
        let notes = db.query("SELECT notes FROM local_events WHERE id = ?", [localID]) { $0.text(0) }.first ?? ""
        let pageTitle = event.pageID.isEmpty ? nil : library?.page(event.pageID)?.displayTitle
        let link = event.pageID.isEmpty ? "" : "saturn://page/\(event.pageID)"
        let description = [notes, pageTitle.map { "Заметка в Saturn: «\($0)» — \(link)" }].compactMap { $0 }.filter { !$0.isEmpty }
            .joined(separator: "\n\n")
        let ics = ICS.event(uid: event.uid, title: event.title, start: event.start, end: event.end, allDay: event.allDay,
                            notes: description, url: link)
        let href = try await CalDAVClient(username: account.username, password: password).put(ics: ics, uid: event.uid, in: calendar)
        db.run("UPDATE local_events SET remote_account = ?, remote_calendar = ?, remote_href = ? WHERE id = ?",
               [target.accountId, target.url, href.absoluteString, localID])
        reload()
        sync(account.id)
    }

    /// События Saturn, которых ещё нет ни в одном календаре интеграций.
    var localOnly: [CalendarEvent] { events.filter { $0.isLocal && $0.remoteName.isEmpty && $0.end > Date() } }

    /// Есть ли что-то в календаре на дату из текста страницы `page`.
    func status(of match: DateDetector.Match, page: String, now: Date = Date()) -> DateStatus {
        let cal = Calendar.current
        let dayStart = cal.startOfDay(for: match.start), dayEnd = cal.date(byAdding: .day, value: 1, to: dayStart)!
        let from = match.hasTime ? match.start : dayStart
        let to = match.hasTime ? (match.end ?? match.start.addingTimeInterval(3600)) : dayEnd
        let day = events.filter { $0.start < dayEnd && $0.end > dayStart }
        if !page.isEmpty {
            let linked = day.filter { $0.pageID == page && (!match.hasTime || $0.allDay || ($0.start < to && $0.end > from)) }
            if !linked.isEmpty { return DateStatus(state: .linked, events: linked) }
        }
        if (match.hasTime ? match.start : dayEnd) <= now { return DateStatus(state: .past, events: []) }
        let busy = match.hasTime ? day.filter { $0.allDay || ($0.start < to && $0.end > from) } : day
        return DateStatus(state: busy.isEmpty ? .free : .busy, events: busy.isEmpty ? day : busy)
    }

    /// События, которые ещё не закончились, — для дашборда.
    func upcoming(from now: Date = Date(), limit: Int) -> [CalendarEvent] {
        Array(events.filter { $0.end > now || ($0.allDay && Calendar.current.isDate($0.start, inSameDayAs: now)) }.prefix(limit))
    }

    /// Встречи, которые захватывают этот день, — по времени начала.
    func events(on day: Date) -> [CalendarEvent] {
        let cal = Calendar.current
        let start = cal.startOfDay(for: day), end = cal.date(byAdding: .day, value: 1, to: start)!
        return events.filter { $0.start < end && $0.end > start }
    }

    private func secretKey(_ account: String) -> String { "\(profileID)/calendar/\(account)" }

    /// Проверяет вход (находит хотя бы один календарь) и сохраняет аккаунт; пароль — в Связке ключей.
    func add(email: String, provider: CalendarProvider, server: String, password: String) async throws {
        let base = URL(string: server.contains("://") ? server : "https://" + server)
        guard let base else { throw CalDAVClient.CalDAVError.network("неверный адрес сервера") }
        _ = try await CalDAVClient(username: email, password: password).calendars(base: base)

        guard let library else { return }
        let id = UUID().uuidString
        library.db.run("INSERT INTO cal_accounts(id, email, provider, server, username, created) VALUES(?,?,?,?,?,?)",
                       [id, email, provider.rawValue, base.absoluteString, email, Date()])
        Keychain.set(password, for: secretKey(id))
        // Встречи видно на виджете «Календарь» — ставим его на дашборд, если его там нет.
        if !library.widgets.contains(where: { $0.kind == .calendar }) { library.addWidget(.calendar, size: .wide) }
        reload()
        sync(id)
    }

    func remove(_ id: String) {
        library?.db.run("DELETE FROM cal_accounts WHERE id = ?", [id])
        Keychain.delete(secretKey(id))
        reload()
    }

    func syncAll() {
        for a in accounts { sync(a.id) }
    }

    func sync(_ id: String) {
        guard !syncing.contains(id), let account = accounts.first(where: { $0.id == id }),
              let password = Keychain.get(secretKey(id)), let base = URL(string: account.server), let db = library?.db else { return }
        syncing.insert(id)
        let cal = Calendar.current
        let from = cal.date(byAdding: .day, value: -Self.pastDays, to: cal.startOfDay(for: Date()))!
        let to = cal.date(byAdding: .day, value: Self.futureDays, to: from)!
        Task {
            defer { syncing.remove(id) }
            do {
                let client = CalDAVClient(username: account.username, password: password)
                var found: [(CalDAVClient.RemoteCalendar, ICS.Occurrence)] = []
                let remotes = try await client.calendars(base: base)
                for remote in remotes {
                    let texts = try await client.events(in: remote.url, from: from, to: to)
                    let parsed = await Task.detached { texts.flatMap { ICS.occurrences($0, from: from, to: to) } }.value
                    found += parsed.map { (remote, $0) }
                }
                db.transaction {
                    db.run("DELETE FROM cal_events WHERE account_id = ?", [id])
                    for (remote, e) in found {
                        db.run("""
                            INSERT OR IGNORE INTO cal_events(account_id, uid, calendar, color, title, start, end, all_day, location, link, attendees)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?)
                            """, [id, e.uid, remote.name, remote.color, e.title, e.start, e.end, e.allDay, e.location, e.link,
                                   e.attendees.joined(separator: "\n")])
                    }
                    db.run("DELETE FROM cal_calendars WHERE account_id = ?", [id])
                    for r in remotes {
                        db.run("INSERT OR IGNORE INTO cal_calendars(account_id, url, name, color) VALUES(?,?,?,?)",
                               [id, r.url.absoluteString, r.name, r.color])
                    }
                    db.run("UPDATE cal_accounts SET last_sync = ?, error = '' WHERE id = ?", [Date(), id])
                }
            } catch {
                db.run("UPDATE cal_accounts SET error = ? WHERE id = ?", [error.localizedDescription, id])
            }
            reload()
        }
    }
}
