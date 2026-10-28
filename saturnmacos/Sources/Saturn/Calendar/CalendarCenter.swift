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

    var tint: Color? {
        guard color.hasPrefix("#"), let v = UInt32(color.dropFirst(), radix: 16) else { return nil }
        return Color(hex: v)
    }
}

/// Календари профиля по CalDAV: события за ближайшие недели кэшируются в базе, чтобы дашборд открывался без сети.
@MainActor
final class CalendarCenter: ObservableObject {
    @Published private(set) var accounts: [CalendarAccount] = []
    @Published private(set) var events: [CalendarEvent] = []
    @Published private(set) var syncing: Set<String> = []

    private var library: Library?
    private var profileID = ""
    private var timer: Timer?

    /// Окно синхронизации: со вчерашнего дня на 8 недель вперёд.
    private static let pastDays = 1, futureDays = 56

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
        events = db.query("""
            SELECT account_id, uid, calendar, color, title, start, end, all_day, location, link, attendees
            FROM cal_events ORDER BY start
            """) {
            CalendarEvent(accountId: $0.text(0), uid: $0.text(1), calendar: $0.text(2), color: $0.text(3), title: $0.text(4),
                          start: $0.date(5), end: $0.date(6), allDay: $0.int(7) != 0, location: $0.text(8), link: $0.text(9),
                          attendees: $0.text(10).split(separator: "\n").map(String.init))
        }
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
                for remote in try await client.calendars(base: base) {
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
                    db.run("UPDATE cal_accounts SET last_sync = ?, error = '' WHERE id = ?", [Date(), id])
                }
            } catch {
                db.run("UPDATE cal_accounts SET error = ? WHERE id = ?", [error.localizedDescription, id])
            }
            reload()
        }
    }
}
