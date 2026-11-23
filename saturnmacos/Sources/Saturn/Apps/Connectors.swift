import AppKit
import SwiftUI

/// Коннектор в каталоге «Приложения»: что подключается, как и что умеет.
struct Connector: Identifiable, Hashable {
    enum Kind: Hashable {
        case model(ModelProvider)
        case mail(MailProvider)
        case calendar(CalendarProvider)
        case markdown
        case upcoming
    }

    enum Category: String, CaseIterable, Identifiable {
        case models, mail, calendars, importing, upcoming

        var id: String { rawValue }

        var title: String {
            switch self {
            case .models: return "Модели ИИ"
            case .mail: return "Почта"
            case .calendars: return "Календари"
            case .importing: return "Импорт"
            case .upcoming: return "Скоро"
            }
        }

        var symbol: String {
            switch self {
            case .models: return "sparkles"
            case .mail: return "envelope"
            case .calendars: return "calendar"
            case .importing: return "square.and.arrow.down"
            case .upcoming: return "clock"
            }
        }
    }

    let id: String
    let name: String
    /// Файл в Resources/connectors (без .svg); пусто — SF Symbol `symbol`.
    var icon = ""
    var symbol = "app"
    /// Цвет для одноцветных логотипов; nil — логотип в своих цветах.
    var tint: Color?
    let summary: String
    let about: String
    let developer: String
    let overview: [String]
    var examples: [String] = []
    var website: String?
    var docs: String?
    var support: String?
    let kind: Kind
    let category: Category
    var popular = false

    static func == (a: Connector, b: Connector) -> Bool { a.id == b.id }
    func hash(into h: inout Hasher) { h.combine(id) }

    /// Можно ли подключить уже сейчас.
    var available: Bool {
        switch kind {
        case .upcoming: return false
        case .mail(let p): return p.supported
        default: return true
        }
    }
}

extension Connector {
    static let all: [Connector] = [
        // MARK: Модели
        Connector(id: "claude", name: "Claude", icon: "claude",
                  summary: "Пересказ, редактура и задачи по страницам моделями Anthropic",
                  about: "Обрабатывайте страницы моделями Claude: пересказ, редактура, задачи и вопросы",
                  developer: "Anthropic",
                  overview: ["Кратко пересказывайте длинные страницы, сохраняя факты и цифры",
                             "Переписывайте черновики яснее и короче без потери структуры",
                             "Выписывайте задачи и договорённости из заметок встреч чек-листом",
                             "Готовьте вопросы для самопроверки по конспектам"],
                  examples: ["Кратко пересказать протокол встречи", "Выписать задачи из заметок", "Улучшить текст черновика"],
                  website: "https://claude.com", docs: "https://docs.claude.com", support: "https://support.claude.com",
                  kind: .model(.anthropic), category: .models, popular: true),
        Connector(id: "openai", name: "OpenAI", icon: "openai", tint: Theme.ink,
                  summary: "Обработка страниц моделями OpenAI по вашему ключу API",
                  about: "Подключите модели OpenAI, чтобы обрабатывать страницы",
                  developer: "OpenAI",
                  overview: ["Используйте любую модель из вашего аккаунта OpenAI",
                             "Пересказывайте, редактируйте и разбирайте страницы на задачи",
                             "Ключ хранится в Связке ключей macOS"],
                  examples: ["Кратко пересказать статью", "Вопросы для повторения по конспекту"],
                  website: "https://openai.com", docs: "https://platform.openai.com/docs", support: "https://help.openai.com",
                  kind: .model(.openai), category: .models),
        Connector(id: "ollama", name: "Ollama", icon: "ollama", tint: Theme.ink,
                  summary: "Локальные модели — данные не покидают ваш Mac",
                  about: "Обрабатывайте страницы локальными моделями без отправки текста в облако",
                  developer: "Ollama",
                  overview: ["Запускайте Llama, Qwen, Mistral и другие модели прямо на Mac",
                             "Текст страниц не уходит в интернет",
                             "Artifact сам найдёт модели, установленные в Ollama"],
                  examples: ["Пересказать личные заметки офлайн", "Выписать задачи из дневника"],
                  website: "https://ollama.com", docs: "https://github.com/ollama/ollama/tree/main/docs",
                  support: "https://github.com/ollama/ollama/issues",
                  kind: .model(.ollama), category: .models),

        // MARK: Почта
        Connector(id: "gmail", name: "Gmail", icon: "gmail",
                  summary: "Читайте и отправляйте письма Gmail прямо в Artifact",
                  about: "Подключите ящик Gmail по IMAP с паролем приложения",
                  developer: "Google",
                  overview: ["Входящие и папки Gmail рядом с вашими страницами",
                             "Отвечайте и пишите новые письма без браузера",
                             "Сохраняйте письма страницами в пространства"],
                  examples: ["Разобрать входящие за утро", "Сохранить письмо как страницу"],
                  website: "https://mail.google.com", docs: "https://support.google.com/mail/answer/7126229",
                  support: "https://support.google.com/mail",
                  kind: .mail(.gmail), category: .mail, popular: true),
        Connector(id: "yandex-mail", name: "Яндекс Почта", icon: "yandex", tint: Color(hex: 0xFC3F1D),
                  summary: "Письма Яндекса по IMAP с паролем приложения",
                  about: "Подключите Яндекс Почту, чтобы читать письма в Artifact",
                  developer: "Яндекс",
                  overview: ["Входящие Яндекса рядом со страницами и письмами других ящиков",
                             "Письма целиком: HTML, картинки по запросу и вложения",
                             "Раскладывайте письма по локальным папкам — на сервере ничего не меняется",
                             "Пароль приложения хранится в Связке ключей"],
                  examples: ["Разобрать входящие за утро", "Сохранить вложение из письма"],
                  website: "https://mail.yandex.ru", docs: "https://yandex.ru/support/mail/mail-clients/others.html",
                  support: "https://yandex.ru/support/mail/",
                  kind: .mail(.yandex), category: .mail, popular: true),
        Connector(id: "mailru", name: "Mail.ru", icon: "mailru", tint: Color(hex: 0x0077FF),
                  summary: "Почта Mail.ru, Inbox, List и BK в одном окне",
                  about: "Подключите ящик Mail.ru по IMAP с паролем для внешнего приложения",
                  developer: "VK",
                  overview: ["Поддерживаются домены mail.ru, inbox.ru, list.ru, bk.ru",
                             "Чтение, ответы и отправка писем",
                             "Письма можно сохранять страницами"],
                  examples: ["Разобрать рассылки", "Сохранить письмо как страницу"],
                  website: "https://mail.ru", docs: "https://help.mail.ru/mail/mailer/popsmtp", support: "https://help.mail.ru/mail",
                  kind: .mail(.mailru), category: .mail),
        Connector(id: "icloud-mail", name: "iCloud Почта", icon: "icloud", tint: Color(hex: 0x3693F3),
                  summary: "Ящики icloud.com, me.com и mac.com",
                  about: "Подключите iCloud Почту с паролем приложения Apple ID",
                  developer: "Apple",
                  overview: ["Письма iCloud рядом со страницами Artifact",
                             "Отправка через SMTP iCloud",
                             "Пароль приложения создаётся на account.apple.com"],
                  examples: ["Найти письмо с вложением", "Ответить на письмо"],
                  website: "https://www.icloud.com/mail", docs: "https://support.apple.com/102525",
                  support: "https://support.apple.com/icloud",
                  kind: .mail(.icloud), category: .mail),
        Connector(id: "mirtek-mail", name: "Миртек", symbol: "building.2.fill",
                  summary: "Корпоративная почта mirtekgroup.ru",
                  about: "Подключите рабочий ящик Миртек по обычному паролю",
                  developer: "Миртек",
                  overview: ["Рабочие письма рядом с заметками и задачами",
                             "Вход по обычному паролю учётной записи",
                             "Отправка через корпоративный SMTP"],
                  examples: ["Разобрать рабочие входящие"],
                  kind: .mail(.mirtek), category: .mail, popular: true),
        Connector(id: "imap", name: "Другой IMAP", symbol: "server.rack",
                  summary: "Любой почтовый сервер с IMAP и SMTP",
                  about: "Подключите почтовый сервер, указав адрес IMAP вручную",
                  developer: "Artifact",
                  overview: ["Работает с любым сервером, поддерживающим IMAP по TLS",
                             "Адрес и порт сервера задаются вручную"],
                  kind: .mail(.custom), category: .mail),
        Connector(id: "outlook", name: "Outlook", icon: "outlook",
                  summary: "Почта Outlook и Microsoft 365",
                  about: "Outlook требует входа через Microsoft — поддержка появится позже",
                  developer: "Microsoft",
                  overview: ["Письма Outlook.com и Microsoft 365", "Вход через учётную запись Microsoft"],
                  website: "https://outlook.com", support: "https://support.microsoft.com/outlook",
                  kind: .mail(.outlook), category: .mail),

        // MARK: Календари
        Connector(id: "yandex-calendar", name: "Яндекс Календарь", icon: "yandex", tint: Color(hex: 0xFC3F1D),
                  summary: "Встречи по CalDAV на дашборде",
                  about: "Встречи из Яндекс Календаря на дашборде Artifact",
                  developer: "Яндекс",
                  overview: ["Все календари аккаунта, включая общие",
                             "Ближайшие встречи и ссылки на Телемост на виджете «Календарь»",
                             "Повторяющиеся встречи и переносы отдельных встреч",
                             "Пароль приложения хранится в Связке ключей"],
                  examples: ["Что у меня сегодня?", "Открыть ссылку на встречу"],
                  website: "https://calendar.yandex.ru", docs: "https://yandex.ru/support/yandex-360/customers/calendar/web/ru/sync/sync-desktop",
                  support: "https://yandex.ru/support/calendar/",
                  kind: .calendar(.yandex), category: .calendars, popular: true),
        Connector(id: "google-calendar", name: "Google Календарь", icon: "googlecalendar",
                  summary: "Встречи Google на дашборде — по секретной ссылке iCal",
                  about: "Встречи из Google Календаря в сайдбаре и на дашборде Artifact",
                  developer: "Google",
                  overview: ["Все события календаря, повторы и переносы",
                             "Только чтение: Google не даёт CalDAV по паролю",
                             "Секретная ссылка хранится в Связке ключей"],
                  website: "https://calendar.google.com", support: "https://support.google.com/calendar/answer/37648",
                  kind: .calendar(.google), category: .calendars, popular: true),
        Connector(id: "icloud-calendar", name: "iCloud", icon: "icloud", tint: Color(hex: 0x3693F3),
                  summary: "Календари Apple — по паролю для приложений",
                  about: "Встречи из календарей iCloud на дашборде Artifact",
                  developer: "Apple",
                  overview: ["Все календари аккаунта, повторы и переносы",
                             "События из дат в заметках отправляются в календарь",
                             "Пароль для приложений хранится в Связке ключей"],
                  website: "https://www.icloud.com/calendar", support: "https://support.apple.com/102654",
                  kind: .calendar(.icloud), category: .calendars),
        Connector(id: "outlook-calendar", name: "Outlook", icon: "outlook",
                  summary: "Календарь Outlook — по опубликованной ссылке ICS",
                  about: "Встречи из календаря Outlook на дашборде Artifact",
                  developer: "Microsoft",
                  overview: ["Все события календаря, повторы и переносы",
                             "Только чтение: Outlook не поддерживает CalDAV",
                             "Ссылка хранится в Связке ключей"],
                  website: "https://outlook.live.com/calendar",
                  kind: .calendar(.outlook), category: .calendars),
        Connector(id: "caldav", name: "Другой CalDAV", symbol: "calendar",
                  summary: "Любой календарь с поддержкой CalDAV",
                  about: "Подключите календарь по адресу CalDAV-сервера",
                  developer: "Artifact",
                  overview: ["Nextcloud, Fastmail, Mail.ru и другие CalDAV-серверы",
                             "Artifact сам найдёт все календари аккаунта"],
                  kind: .calendar(.custom), category: .calendars),

        // MARK: Импорт
        Connector(id: "obsidian", name: "Obsidian", icon: "obsidian",
                  summary: "Перенесите хранилище Obsidian со всей структурой папок",
                  about: "Импортируйте хранилище Obsidian в новое пространство",
                  developer: "Obsidian",
                  overview: ["Папки хранилища становятся папками пространства",
                             "Ссылки [[страница]] превращаются в обычный текст",
                             "Фронтматтер YAML отбрасывается"],
                  examples: ["Перенести рабочее хранилище", "Импортировать архив заметок"],
                  website: "https://obsidian.md", docs: "https://help.obsidian.md", support: "https://forum.obsidian.md",
                  kind: .markdown, category: .importing, popular: true),
        Connector(id: "markdown", name: "Markdown", icon: "markdown", tint: Theme.ink,
                  summary: "Папка .md и .txt → пространство с той же структурой",
                  about: "Импортируйте папку с Markdown-файлами в новое пространство",
                  developer: "Artifact",
                  overview: ["Поддерживаются файлы .md, .markdown и .txt",
                             "Вложенные папки сохраняются",
                             "Заголовки, списки и цитаты становятся блоками"],
                  website: "https://commonmark.org", docs: "https://www.markdownguide.org",
                  kind: .markdown, category: .importing),

        // MARK: Скоро
        Connector(id: "macos-calendar", name: "Календарь macOS", icon: "apple", tint: Theme.ink,
                  summary: "Все календари, добавленные в систему",
                  about: "Все календари из системного приложения «Календарь»",
                  developer: "Apple", overview: ["Календари iCloud, Exchange и CalDAV из настроек macOS"],
                  website: "https://support.apple.com/guide/calendar/welcome/mac", kind: .upcoming, category: .upcoming),
        Connector(id: "telegram", name: "Telegram", icon: "telegram",
                  summary: "Избранное → страницы",
                  about: "Сохраняйте сообщения из «Избранного» страницами",
                  developer: "Telegram", overview: ["Пересланные себе сообщения становятся страницами"],
                  website: "https://telegram.org", kind: .upcoming, category: .upcoming),
        Connector(id: "yandex-disk", name: "Яндекс Диск", icon: "yandex", tint: Color(hex: 0xFC3F1D),
                  summary: "Файлы и вложения в страницах",
                  about: "Вставляйте файлы с Яндекс Диска в страницы",
                  developer: "Яндекс", overview: ["Файлы с Диска как вложения страниц"],
                  website: "https://disk.yandex.ru", kind: .upcoming, category: .upcoming),
        Connector(id: "notion", name: "Notion", icon: "notion",
                  summary: "Импорт рабочих пространств",
                  about: "Перенесите страницы и базы из Notion",
                  developer: "Notion Labs", overview: ["Страницы и вложенность сохраняются"],
                  website: "https://www.notion.so", kind: .upcoming, category: .upcoming),
        Connector(id: "google-drive", name: "Google Drive", icon: "googledrive",
                  summary: "Документы и файлы из Google Диска",
                  about: "Ссылки и файлы Google Диска в страницах",
                  developer: "Google", overview: ["Файлы Диска как вложения страниц"],
                  website: "https://drive.google.com", kind: .upcoming, category: .upcoming),
        Connector(id: "github", name: "GitHub", icon: "github", tint: Theme.ink,
                  summary: "Задачи и pull request'ы на дашборде",
                  about: "Задачи и pull request'ы из GitHub на дашборде",
                  developer: "GitHub", overview: ["Назначенные вам задачи и ревью"],
                  website: "https://github.com", kind: .upcoming, category: .upcoming),
    ]
}

/// Где лежат логотипы: в собранном приложении — Contents/Resources/connectors, при `swift run` — папка Resources в репозитории.
enum ConnectorIcons {
    static var directory: URL {
        if let res = Bundle.main.resourceURL?.appendingPathComponent("connectors"),
           FileManager.default.fileExists(atPath: res.path) { return res }
        return URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Resources/connectors")
    }

    @MainActor private static var cache: [String: NSImage] = [:]

    @MainActor static func image(_ name: String) -> NSImage? {
        if let img = cache[name] { return img }
        let img = NSImage(contentsOf: directory.appendingPathComponent(name + ".svg"))
        cache[name] = img
        return img
    }
}

/// Плитка с логотипом коннектора.
struct ConnectorIcon: View {
    let connector: Connector
    var size: CGFloat = 44

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
            .fill(Theme.bg)
            .overlay(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous).strokeBorder(Theme.line))
            .overlay { glyph.frame(width: size * 0.56, height: size * 0.56) }
            .frame(width: size, height: size)
    }

    @ViewBuilder private var glyph: some View {
        if !connector.icon.isEmpty, let img = ConnectorIcons.image(connector.icon) {
            if let tint = connector.tint {
                Image(nsImage: img).renderingMode(.template).resizable().scaledToFit().foregroundStyle(tint)
            } else {
                Image(nsImage: img).resizable().scaledToFit()
            }
        } else {
            Image(systemName: connector.symbol).resizable().scaledToFit().foregroundStyle(Theme.muted)
        }
    }
}
