import SwiftUI

/// Журнал изменений для «Что нового?». Свежая версия — первой: её показывает презентация,
/// остальные — лентой ниже. Новый выпуск — новая запись сверху (и тот же текст в NOTES для scripts/release.sh).
struct Release: Identifiable {
    var id: String { version }
    let version: String
    /// "2026-10-29"
    let date: String
    let title: String
    /// Абзацы под обложкой.
    let lead: [String]
    /// Значки в стеклянной капсуле на обложке.
    let cover: [String]
    /// Цвета мазков на обложке.
    let palette: [UInt32]
    let highlights: [Highlight]
    /// Ссылка «… →» под записью.
    var link: (title: String, target: Link)?

    enum Link {
        case route(Route)
        /// Открыть настройку сайдбара.
        case customizeSidebar
    }

    var day: Date { Self.parser.date(from: date) ?? .distantPast }

    var dateTitle: String { Self.printer.string(from: day) }

    private static let parser: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let printer: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU")
        f.dateFormat = "d MMMM yyyy"
        return f
    }()
}

/// Плитка презентации: значок, заголовок, подпись. `stat` — крупная цифра вместо значка («90Hz» из кейноутов).
struct Highlight: Identifiable {
    var id: String { title }
    let symbol: String
    let title: String
    var detail = ""
    var stat = ""
    var tint: UInt32 = 0x3B82F6
    var size: Size = .small
    var style: Style = .light
    /// Абзац для ленты: есть — нововведение получает в ленте свой подраздел с иллюстрацией, нет — строку «→».
    var about = ""

    /// Сколько клеток сетки занимает плитка: ширина × высота.
    enum Size {
        case small, wide, tall, large

        var span: (Int, Int) {
            switch self {
            case .small: return (1, 1)
            case .wide: return (2, 1)
            case .tall: return (1, 2)
            case .large: return (2, 2)
            }
        }
    }

    /// Светлая карточка, цветной градиент или тёмный космос.
    enum Style { case light, gradient, dark }
}

enum Changelog {
    static var latest: Release { releases[0] }

    /// Последняя версия, чью презентацию видел пользователь: пока она старее `latest`, у «Что нового?» горит точка.
    static let seenKey = "saturn.whatsNew.seen"

    static let releases: [Release] = [
        Release(
            version: "0.3",
            date: "2026-10-29",
            title: "Artifact, который подстраивается под вас",
            lead: [
                "Сайдбар теперь ваш: спрячьте разделы, которыми не пользуетесь, сверните группы и оставьте под рукой только нужное.",
                "Обновления больше не прерывают работу: Artifact сам скачивает новую версию и ставит её при перезапуске, а плашка в сайдбаре позволяет обновиться сразу.",
                "А здесь, в «Что нового?», всегда видно, что изменилось и зачем.",
            ],
            cover: ["sidebar.left", "sparkles", "arrow.down.circle", "globe"],
            palette: [0x1E5F52, 0xE8445A, 0x3FA88E, 0xF2A33A, 0xF6E7D8],
            highlights: [
                Highlight(symbol: "sidebar.left", title: "Сайдбар под себя", detail: "Прячьте разделы и группы",
                          tint: 0x6366F1, size: .large, style: .light,
                          about: "Нажмите правой кнопкой на раздел — «Скрыть», или откройте «Настроить сайдбар» рядом с настройками: там переключатели для каждого раздела и группы. Группы «Инструменты» и «Пространства» сворачиваются кликом по заголовку, а поиск теперь открывается из любого места по ⌘K."),
                Highlight(symbol: "arrow.down.circle.fill", title: "Обновления без окон", detail: "Сами при перезапуске",
                          tint: 0x10B981, size: .wide, style: .gradient,
                          about: "Когда выходит новая версия, Artifact тихо скачивает её и ставит, когда вы его закрываете, — следующий запуск уже новый. Не хотите ждать — нажмите плашку «Доступно обновление» внизу сайдбара, и Artifact обновится и перезапустится сразу."),
                Highlight(symbol: "gift.fill", title: "Что нового?", detail: "Презентация каждой версии",
                          tint: 0xF97316, size: .small,
                          about: "Каждая версия начинается с короткой презентации, а ниже — журнал всех выпусков. Точка у «Что нового?» в сайдбаре подскажет, что вышло что-то свежее."),
                Highlight(symbol: "globe", title: "Artifact в браузере", detail: "Все данные — в /app/",
                          tint: 0x0EA5E9, size: .tall, style: .dark),
                Highlight(symbol: "rectangle.3.group", title: "Виджеты в строку", detail: "Новая раскладка",
                          tint: 0xA855F7, size: .small),
                Highlight(symbol: "chevron.down.circle", title: "Группы сворачиваются", tint: 0x64748B, size: .small),
                Highlight(symbol: "eye.slash", title: "Скрыть в один клик", detail: "Правый клик по разделу",
                          tint: 0xEC4899, size: .wide),
                Highlight(symbol: "magnifyingglass", title: "Поиск", detail: "Из любого места", stat: "⌘K", tint: 0xEAB308, size: .small),
            ],
            link: ("Настроить сайдбар", .customizeSidebar)
        ),
        Release(
            version: "0.2.1",
            date: "2026-10-28",
            title: "Вход одной кнопкой и автообновление",
            lead: [
                "Чтобы войти, больше не нужно копировать код: нажмите кнопку в письме, и Artifact откроется уже с аккаунтом. Код остался запасным путём.",
                "Artifact сам узнаёт о новых версиях, проверяет их подпись и ставит — тестерам больше не нужно скачивать установщик заново.",
            ],
            cover: ["envelope.open", "checkmark.seal", "arrow.triangle.2.circlepath"],
            palette: [0x23395B, 0x5BC0EB, 0xF4D35E, 0xEE964B, 0xF95738],
            highlights: [
                Highlight(symbol: "envelope.open.fill", title: "Вход кнопкой в письме", tint: 0x3B82F6, size: .wide),
                Highlight(symbol: "arrow.triangle.2.circlepath", title: "Автообновление", detail: "Через Sparkle", tint: 0x10B981),
                Highlight(symbol: "checkmark.seal.fill", title: "Подписанные версии", tint: 0x8B5CF6),
            ]
        ),
        Release(
            version: "0.2",
            date: "2026-10-28",
            title: "Закрытая бета",
            lead: [
                "Artifact открылся первым тестерам. Заявка — на сайте, вход — только для одобренных аккаунтов.",
                "При первом запуске короткий онбординг поможет выбрать имя, аватар и цвета Artifact.",
            ],
            cover: ["person.crop.circle.badge.checkmark", "hand.wave", "lock.shield"],
            palette: [0x2B2D42, 0x8D99AE, 0xEF233C, 0xEDF2F4, 0xD90429],
            highlights: [
                Highlight(symbol: "person.crop.circle.badge.checkmark", title: "Аккаунты Artifact", tint: 0xEF4444, size: .wide),
                Highlight(symbol: "hand.wave.fill", title: "Онбординг", tint: 0xF59E0B),
                Highlight(symbol: "lock.shield.fill", title: "Вход для одобренных", tint: 0x0EA5E9),
            ]
        ),
        Release(
            version: "0.1",
            date: "2026-10-28",
            title: "Привет, Artifact",
            lead: [
                "Первая версия: пространства, страницы и базы данных, почта, календарь, новости и дашборд с виджетами — в одном окне.",
                "Artifact живёт в вырезе камеры: следит за агентами, записывает встречи и делает по ним саммари прямо на Маке.",
            ],
            cover: ["square.stack", "envelope", "calendar", "waveform"],
            palette: [0x0B0C10, 0x4CA8FF, 0x8F80FF, 0x1F8A8A, 0xF2F2F2],
            highlights: [
                Highlight(symbol: "square.stack.fill", title: "Пространства и страницы", tint: 0x6366F1, size: .wide),
                Highlight(symbol: "waveform", title: "Записи встреч", tint: 0xEC4899),
                Highlight(symbol: "point.3.connected.trianglepath.dotted", title: "Artifact MCP", tint: 0x1F8A8A),
            ],
            link: ("Открыть дашборд", .route(.dashboard))
        ),
    ]
}
