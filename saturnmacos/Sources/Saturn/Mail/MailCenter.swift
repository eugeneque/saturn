import SwiftUI

enum MailProvider: String, CaseIterable, Identifiable {
    case mirtek, yandex, gmail, mailru, icloud, outlook, custom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .mirtek: return "Миртек"
        case .yandex: return "Яндекс Почта"
        case .gmail: return "Gmail"
        case .mailru: return "Mail.ru"
        case .icloud: return "iCloud"
        case .outlook: return "Outlook"
        case .custom: return "Другой IMAP"
        }
    }

    var imap: (String, Int) {
        switch self {
        // Сервер умеет и STARTTLS на 143, но мы ходим сразу по TLS.
        case .mirtek: return ("mail.mirtekgroup.ru", 993)
        case .yandex: return ("imap.yandex.ru", 993)
        case .gmail: return ("imap.gmail.com", 993)
        case .mailru: return ("imap.mail.ru", 993)
        case .icloud: return ("imap.mail.me.com", 993)
        case .outlook: return ("outlook.office365.com", 993)
        case .custom: return ("", 993)
        }
    }

    var smtp: (String, Int) {
        switch self {
        case .mirtek: return ("smtp.mirtekgroup.ru", 465)
        case .yandex: return ("smtp.yandex.ru", 465)
        case .gmail: return ("smtp.gmail.com", 465)
        case .mailru: return ("smtp.mail.ru", 465)
        case .icloud: return ("smtp.mail.me.com", 587)
        case .outlook: return ("smtp.office365.com", 587)
        case .custom: return ("", 465)
        }
    }

    /// Почти все сервисы пускают сторонние приложения только по паролю приложения.
    var hint: String {
        switch self {
        case .mirtek: return "Корпоративная почта: логин — адрес целиком, пароль — тот же, что для входа в Roundcube."
        case .yandex: return "Нужен пароль приложения: Яндекс ID → Безопасность → Пароли приложений → Почта. Также включите IMAP в настройках почты."
        case .gmail: return "Нужен пароль приложения (доступен при включённой двухэтапной проверке): Google Аккаунт → Безопасность → Пароли приложений."
        case .mailru: return "Нужен пароль для внешних приложений: Настройки → Безопасность → Пароли для внешних приложений."
        case .icloud: return "Нужен пароль для приложения: appleid.apple.com → Вход и безопасность → Пароли приложений. Логин — адрес без @icloud.com."
        case .outlook: return "Microsoft отключила вход по паролю для IMAP — нужен OAuth, он появится в следующих версиях."
        case .custom: return "Укажите сервер IMAP вашего провайдера. Соединение — только через TLS."
        }
    }

    var helpURL: URL? {
        switch self {
        case .yandex: return URL(string: "https://id.yandex.ru/security/app-passwords")
        case .gmail: return URL(string: "https://myaccount.google.com/apppasswords")
        case .mailru: return URL(string: "https://account.mail.ru/user/2-step-auth/passwords")
        case .icloud: return URL(string: "https://account.apple.com/account/manage")
        default: return nil
        }
    }

    var supported: Bool { self != .outlook }

    /// Корпоративные серверы пускают по обычному паролю, публичные сервисы — по паролю приложения.
    var passwordTitle: String { self == .mirtek || self == .custom ? "Пароль" : "Пароль приложения" }

    var placeholder: String {
        switch self {
        case .mirtek: return "i.ivanov@mirtekgroup.ru"
        case .gmail: return "you@gmail.com"
        case .mailru: return "you@mail.ru"
        case .icloud: return "you@icloud.com"
        default: return "you@yandex.ru"
        }
    }

    var symbol: String {
        switch self {
        case .yandex: return "y.circle.fill"
        case .gmail: return "g.circle.fill"
        case .mailru: return "at.circle.fill"
        case .icloud: return "icloud.fill"
        case .outlook: return "o.circle.fill"
        case .mirtek: return "building.2.fill"
        case .custom: return "server.rack"
        }
    }

    static func guess(_ email: String) -> MailProvider {
        let domain = email.split(separator: "@").last.map { $0.lowercased() } ?? ""
        if domain == "mirtekgroup.ru" { return .mirtek }
        if ["yandex.ru", "ya.ru", "yandex.com", "narod.ru"].contains(domain) { return .yandex }
        if ["gmail.com", "googlemail.com"].contains(domain) { return .gmail }
        if ["mail.ru", "inbox.ru", "list.ru", "bk.ru", "internet.ru"].contains(domain) { return .mailru }
        if ["icloud.com", "me.com", "mac.com"].contains(domain) { return .icloud }
        if ["outlook.com", "hotmail.com", "live.com"].contains(domain) { return .outlook }
        return .custom
    }
}

/// Цветовая метка ящика — кружок рядом с названием, как метки в Finder.
enum MailTag: String, CaseIterable, Identifiable {
    case red, orange, yellow, green, blue, purple, gray

    var id: String { rawValue }

    var title: String {
        switch self {
        case .red: return "Красный"
        case .orange: return "Оранжевый"
        case .yellow: return "Жёлтый"
        case .green: return "Зелёный"
        case .blue: return "Синий"
        case .purple: return "Фиолетовый"
        case .gray: return "Серый"
        }
    }

    var color: Color {
        switch self {
        case .red: return Color(hex: 0xFF5F57)
        case .orange: return Color(hex: 0xFF9F0A)
        case .yellow: return Color(hex: 0xFFCC00)
        case .green: return Color(hex: 0x34C759)
        case .blue: return Color(hex: 0x0A84FF)
        case .purple: return Color(hex: 0xBF5AF2)
        case .gray: return Color(hex: 0x8E8E93)
        }
    }
}

struct MailAccount: Identifiable, Hashable {
    let id: String
    var email: String
    /// Своё название ящика; пустое — показываем адрес.
    var name: String
    var icon: String
    var tag: MailTag?
    var provider: MailProvider
    var imapHost: String
    var imapPort: Int
    var username: String
    var lastSync: Date?
    var lastUID: Int64
    var error: String

    var displayName: String { name.isEmpty ? email : name }
}

struct MailMessage: Identifiable, Hashable {
    let id: Int64
    let accountId: String
    let uid: Int64
    let fromName: String
    let fromAddr: String
    let subject: String
    let date: Date
    let snippet: String
    let body: String
    var seen: Bool
    /// Локальная папка Artifact; nil — «Входящие». На сервере письмо не перемещается.
    var folderId: String?

    var fromDisplay: String { fromName.isEmpty ? fromAddr : fromName }
}

struct MailFolder: Identifiable, Hashable {
    let id: String
    var name: String
}

/// Все ящики профиля и единый список писем. Синхронизация — по IMAP, только чтение;
/// папки — локальные, живут только в базе Artifact.
@MainActor
final class MailCenter: ObservableObject {
    @Published private(set) var accounts: [MailAccount] = []
    @Published private(set) var messages: [MailMessage] = []
    @Published private(set) var folders: [MailFolder] = []
    @Published private(set) var syncing: Set<String> = []
    @Published var selected: Int64?
    /// Письма целиком (HTML и вложения) — подгружаются при открытии и кэшируются в Profiles/<id>/mail/.
    @Published private(set) var contents: [Int64: MIME.Parsed] = [:]
    @Published private(set) var loading: Set<Int64> = []
    @Published private(set) var contentErrors: [Int64: String] = [:]

    private var library: Library?
    private var profileID = ""
    private var timer: Timer?

    var unread: Int { messages.filter { !$0.seen }.count }

    func attach(library: Library, profile: String) {
        self.library = library
        profileID = profile
        selected = nil
        contents = [:]
        contentErrors = [:]
        reload()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.syncAll() }
        }
        syncAll()
    }

    func reload() {
        guard let db = library?.db else { return }
        accounts = db.query("""
            SELECT id, email, name, provider, imap_host, imap_port, username, last_sync, last_uid, error, icon, color
            FROM mail_accounts ORDER BY created
            """) {
            MailAccount(id: $0.text(0), email: $0.text(1), name: $0.text(2), icon: $0.text(10), tag: MailTag(rawValue: $0.text(11)),
                        provider: MailProvider(rawValue: $0.text(3)) ?? .custom,
                        imapHost: $0.text(4), imapPort: Int($0.int(5)), username: $0.text(6),
                        lastSync: $0.double(7) > 0 ? $0.date(7) : nil, lastUID: $0.int(8), error: $0.text(9))
        }
        // Во «Входящих» — последние 500, а разложенное по папкам — всё.
        let columns = "id, account_id, uid, from_name, from_addr, subject, date, snippet, body, seen, folder_id"
        messages = db.query("""
            SELECT \(columns) FROM mail_messages WHERE folder_id IS NOT NULL
            UNION ALL
            SELECT * FROM (SELECT \(columns) FROM mail_messages WHERE folder_id IS NULL ORDER BY date DESC LIMIT 500)
            ORDER BY date DESC
            """) {
            MailMessage(id: $0.int(0), accountId: $0.text(1), uid: $0.int(2), fromName: $0.text(3), fromAddr: $0.text(4),
                        subject: $0.text(5), date: $0.date(6), snippet: $0.text(7), body: $0.text(8), seen: $0.int(9) != 0,
                        folderId: $0.optText(10))
        }
        folders = db.query("SELECT id, name FROM mail_folders ORDER BY sort, created") { MailFolder(id: $0.text(0), name: $0.text(1)) }
    }

    private func secretKey(_ account: String) -> String { "\(profileID)/mail/\(account)" }

    /// Проверяет вход и сохраняет ящик; пароль — в Связке ключей.
    func add(email: String, name: String, provider: MailProvider, host: String, port: Int, username: String, password: String) async throws {
        let client = IMAPClient(host: host, port: port)
        try await client.connect()
        try await client.login(username, password)
        await client.logout()

        guard let db = library?.db else { return }
        let id = UUID().uuidString
        db.run("""
            INSERT INTO mail_accounts(id, email, name, provider, imap_host, imap_port, smtp_host, smtp_port, username, created)
            VALUES(?,?,?,?,?,?,?,?,?,?)
            """, [id, email, name, provider.rawValue, host, port, provider.smtp.0, provider.smtp.1, username, Date()])
        Keychain.set(password, for: secretKey(id))
        reload()
        sync(id)
    }

    /// Название, эмодзи и метка — только оформление, на сервер не влияет.
    func customize(_ id: String, name: String, icon: String, tag: MailTag?) {
        library?.db.run("UPDATE mail_accounts SET name = ?, icon = ?, color = ? WHERE id = ?",
                        [name.trimmingCharacters(in: .whitespaces), icon, tag?.rawValue ?? "", id])
        reload()
    }

    func setTag(_ id: String, _ tag: MailTag?) {
        library?.db.run("UPDATE mail_accounts SET color = ? WHERE id = ?", [tag?.rawValue ?? "", id])
        reload()
    }

    func hasPassword(_ id: String) -> Bool { Keychain.get(secretKey(id)) != nil }

    /// Пробует войти с этими параметрами; пустой пароль — берём сохранённый. Возвращает число писем во «Входящих».
    func testConnection(account id: String, host: String, port: Int, username: String, password: String) async throws -> Int {
        let password = password.isEmpty ? (Keychain.get(secretKey(id)) ?? "") : password
        let client = IMAPClient(host: host, port: port)
        try await client.connect()
        try await client.login(username, password)
        let count = try await client.select()
        await client.logout()
        return count
    }

    /// Новые параметры входа; пустой пароль — оставить прежний. Другой сервер или логин — другой ящик,
    /// поэтому счётчик UID сбрасываем и забираем последние письма заново.
    func reconfigure(_ id: String, host: String, port: Int, username: String, password: String) {
        guard let db = library?.db, let a = accounts.first(where: { $0.id == id }) else { return }
        let moved = a.imapHost != host || a.username != username
        db.run("UPDATE mail_accounts SET imap_host = ?, imap_port = ?, username = ?, error = '' WHERE id = ?", [host, port, username, id])
        if moved { db.run("UPDATE mail_accounts SET last_uid = 0 WHERE id = ?", [id]) }
        if !password.isEmpty { Keychain.set(password, for: secretKey(id)) }
        reload()
        sync(id)
    }

    func remove(_ id: String) {
        for m in messages where m.accountId == id { try? FileManager.default.removeItem(at: rawURL(m.id)) }
        library?.db.run("DELETE FROM mail_accounts WHERE id = ?", [id])
        Keychain.delete(secretKey(id))
        reload()
    }

    func markSeen(_ id: Int64) {
        guard let i = messages.firstIndex(where: { $0.id == id }), !messages[i].seen else { return }
        library?.db.run("UPDATE mail_messages SET seen = 1 WHERE id = ?", [id])
        messages[i].seen = true
    }

    // MARK: - Папки

    @discardableResult
    func createFolder(_ name: String) -> String? {
        let name = name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, let db = library?.db else { return nil }
        let id = UUID().uuidString
        db.run("INSERT INTO mail_folders(id, name, sort, created) VALUES(?,?,?,?)", [id, name, Double(folders.count), Date()])
        reload()
        return id
    }

    func renameFolder(_ id: String, to name: String) {
        let name = name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        library?.db.run("UPDATE mail_folders SET name = ? WHERE id = ?", [name, id])
        reload()
    }

    /// Папка исчезает, её письма возвращаются во «Входящие».
    func deleteFolder(_ id: String) {
        guard let db = library?.db else { return }
        db.transaction {
            db.run("UPDATE mail_messages SET folder_id = NULL WHERE folder_id = ?", [id])
            db.run("DELETE FROM mail_folders WHERE id = ?", [id])
        }
        reload()
    }

    /// Перекладывает письма в папку (nil — обратно во «Входящие»). Только в Artifact.
    func move(_ ids: [Int64], to folder: String?) {
        guard let db = library?.db, !ids.isEmpty else { return }
        db.transaction {
            for id in ids { db.run("UPDATE mail_messages SET folder_id = ? WHERE id = ?", [folder, id]) }
        }
        reload()
    }

    // MARK: - Письмо целиком

    private func rawURL(_ id: Int64) -> URL {
        (library?.directory ?? FileManager.default.temporaryDirectory).appendingPathComponent("mail/\(id).eml")
    }

    /// Берёт письмо из кэша на диске, а если его там нет — забирает с сервера.
    func loadContent(_ id: Int64) {
        guard contents[id] == nil, !loading.contains(id), let m = messages.first(where: { $0.id == id }) else { return }
        let file = rawURL(id)
        loading.insert(id)
        contentErrors[id] = nil
        Task {
            defer { loading.remove(id) }
            do {
                var raw = try? Data(contentsOf: file)
                if raw == nil {
                    guard let account = accounts.first(where: { $0.id == m.accountId }),
                          let password = Keychain.get(secretKey(account.id)) else { return }
                    guard let fetched = try await Self.fetchRaw(account, password: password, uid: m.uid) else {
                        contentErrors[id] = "Письма больше нет на сервере — показан сохранённый текст."
                        return
                    }
                    try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try? fetched.write(to: file)
                    raw = fetched
                }
                let data = raw ?? Data()
                contents[id] = await Task.detached { MIME.parse(data) }.value
            } catch {
                contentErrors[id] = error.localizedDescription
            }
        }
    }

    private static func fetchRaw(_ account: MailAccount, password: String, uid: Int64) async throws -> Data? {
        let client = IMAPClient(host: account.imapHost, port: account.imapPort)
        try await client.connect()
        try await client.login(account.username, password)
        _ = try await client.select()
        let raw = try await client.fetchRaw(uid: uid)
        await client.logout()
        return raw
    }

    // MARK: - Синхронизация

    func syncAll() {
        for a in accounts { sync(a.id) }
    }

    func sync(_ id: String) {
        guard !syncing.contains(id), let account = accounts.first(where: { $0.id == id }),
              let password = Keychain.get(secretKey(id)), let db = library?.db else { return }
        syncing.insert(id)
        Task {
            defer { syncing.remove(id) }
            do {
                let fetched = try await Self.fetchNew(account, password: password)
                var maxUID = account.lastUID
                db.transaction {
                    for m in fetched {
                        maxUID = max(maxUID, m.uid)
                        db.run("""
                            INSERT OR IGNORE INTO mail_messages(account_id, uid, from_name, from_addr, subject, date, snippet, body, seen)
                            VALUES(?,?,?,?,?,?,?,?,?)
                            """, [id, m.uid, m.fromName, m.fromAddr, m.subject, m.date, m.snippet, m.body, m.seen])
                    }
                    db.run("UPDATE mail_accounts SET last_sync = ?, last_uid = ?, error = '' WHERE id = ?", [Date(), maxUID, id])
                }
            } catch {
                db.run("UPDATE mail_accounts SET error = ? WHERE id = ?", [error.localizedDescription, id])
            }
            reload()
        }
    }

    private struct Fetched {
        let uid: Int64
        let fromName, fromAddr, subject, snippet, body: String
        let date: Date
        let seen: Bool
    }

    /// Первая синхронизация — последние 50 писем, дальше — всё, что новее последнего UID.
    private static func fetchNew(_ account: MailAccount, password: String) async throws -> [Fetched] {
        let client = IMAPClient(host: account.imapHost, port: account.imapPort)
        try await client.connect()
        try await client.login(account.username, password)
        let count = try await client.select()
        guard count > 0 else { await client.logout(); return [] }
        let responses = account.lastUID == 0
            ? try await client.fetch("\(max(1, count - 49)):\(count)", uid: false)
            : try await client.fetch("\(account.lastUID + 1):*", uid: true)
        await client.logout()

        return responses.compactMap { r in
            guard let uidRange = r.text.range(of: "UID (\\d+)", options: .regularExpression),
                  let uid = Int64(r.text[uidRange].dropFirst(4)), uid > account.lastUID else { return nil }
            let seen = r.text.contains("\\Seen")
            let headerData = r.literals.first ?? Data()
            let h = MIME.headers(headerData)
            let body = r.literals.count > 1 ? MIME.bodyText(r.literals[1], headers: h) : ""
            let from = MIME.address(h["from"] ?? "")
            let snippet = body.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).prefix(180)
            return Fetched(uid: uid, fromName: from.name, fromAddr: from.email, subject: h["subject"] ?? "(без темы)",
                           snippet: String(snippet), body: body, date: MIME.date(h["date"] ?? "") ?? Date(), seen: seen)
        }
    }
}
