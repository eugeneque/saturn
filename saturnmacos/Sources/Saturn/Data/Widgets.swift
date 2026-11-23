import Foundation

/// Виджет дашборда. `span` хранит размер (1 — компактный, 2 — стандартный, 3 — широкий), `config` — оформление.
struct Widget: Identifiable, Hashable {
    let id: String
    let kind: WidgetKind
    var span: Int
    var config: String

    var size: WidgetSize { WidgetSize(rawValue: min(max(span, 1), 3)) ?? .standard }
}

/// Три варианта каждого виджета в сетке из четырёх колонок одинаковой высоты.
enum WidgetSize: Int, CaseIterable, Identifiable {
    case compact = 1, standard = 2, wide = 3

    var id: Int { rawValue }
    var columns: Int {
        switch self {
        case .compact: return 1
        case .standard: return 2
        case .wide: return 4
        }
    }
    var title: String {
        switch self {
        case .compact: return "Компактный"
        case .standard: return "Стандартный"
        case .wide: return "Широкий"
        }
    }
    var symbol: String {
        switch self {
        case .compact: return "square"
        case .standard: return "rectangle"
        case .wide: return "rectangle.ratio.16.to.9"
        }
    }
    /// Ближайший размер к ширине в колонках — для растягивания за край.
    static func nearest(columns: CGFloat) -> WidgetSize {
        allCases.min { abs(CGFloat($0.columns) - columns) < abs(CGFloat($1.columns) - columns) } ?? .standard
    }
}

enum WidgetKind: String, CaseIterable, Identifiable {
    case greeting, recent, quickNote, mail, spaces, calendar, saturn, stats
    case tasks, search, dailyNote, focus, quickActions, discovery, music
    case weather, rates, worldClock, system, metric

    var id: String { rawValue }

    static let defaults: [WidgetKind] = [.weather, .mail, .calendar, .rates, .metric]

    var title: String {
        switch self {
        case .greeting: return "Приветствие"
        case .recent: return "Недавние страницы"
        case .quickNote: return "Быстрая запись"
        case .mail: return "Почта"
        case .spaces: return "Пространства"
        case .calendar: return "Календарь"
        case .saturn: return "Artifact"
        case .stats: return "Статистика"
        case .tasks: return "Задачи"
        case .search: return "Поиск по базе"
        case .dailyNote: return "Ежедневная заметка"
        case .focus: return "Фокус-таймер"
        case .quickActions: return "Быстрые действия"
        case .discovery: return "Случайная страница"
        case .music: return "Сейчас играет"
        case .weather: return "Погода"
        case .rates: return "Курсы валют"
        case .worldClock: return "Мировое время"
        case .system: return "Система"
        case .metric: return "Своя метрика"
        }
    }

    var subtitle: String {
        switch self {
        case .greeting: return "Настроение Artifact и контекст дня"
        case .recent: return "Продолжайте работу без лишнего поиска"
        case .quickNote: return "Сохраняйте мысль сразу в нужное пространство"
        case .mail: return "Новые письма из всех подключённых ящиков"
        case .spaces: return "Быстрый доступ к разделам базы знаний"
        case .calendar: return "Месяц, сегодняшняя дата и встречи дня"
        case .saturn: return "Состояние агента и текущий этап работы"
        case .stats: return "Объём страниц, папок, слов и писем"
        case .tasks: return "Открытые чек-листы со всех страниц"
        case .search: return "Полнотекстовый поиск по вашей базе"
        case .dailyNote: return "План и дневник на сегодня в один клик"
        case .focus: return "Таймер на 15, 25 или 50 минут"
        case .quickActions: return "Новая страница и основные разделы"
        case .discovery: return "Возвращайтесь к полезным забытым заметкам"
        case .music: return "Управление текущим треком и источником"
        case .weather: return "Сейчас, по часам и на пять дней вперёд"
        case .rates: return "Доллар, евро, юань по ЦБ и биткоин"
        case .worldClock: return "Москва, Нью-Йорк, Лондон и другие города"
        case .system: return "Батарея, память, диск и нагрузка Mac"
        case .metric: return "Счётчики, таблицы и графики по вашим данным — конструктор или SQL"
        }
    }

    var symbol: String {
        switch self {
        case .greeting: return "sun.horizon"
        case .recent: return "clock.arrow.circlepath"
        case .quickNote: return "square.and.pencil"
        case .mail: return "envelope"
        case .spaces: return "square.grid.2x2"
        case .calendar: return "calendar"
        case .saturn: return "sparkles"
        case .stats: return "chart.bar"
        case .tasks: return "checklist"
        case .search: return "magnifyingglass"
        case .dailyNote: return "book.closed"
        case .focus: return "timer"
        case .quickActions: return "bolt"
        case .discovery: return "shuffle"
        case .music: return "music.note"
        case .weather: return "cloud.sun"
        case .rates: return "rublesign"
        case .worldClock: return "globe"
        case .system: return "cpu"
        case .metric: return "wand.and.stars"
        }
    }

    var category: WidgetCategory {
        switch self {
        case .recent, .quickNote, .spaces, .calendar, .stats, .search, .dailyNote, .discovery: return .knowledge
        case .mail: return .communication
        case .greeting, .saturn, .music: return .saturn
        case .tasks, .focus, .quickActions, .system, .metric: return .productivity
        case .weather, .rates, .worldClock: return .world
        }
    }

    /// Цветной стиль: карточка тёмная, этот цвет получают только акценты — числа, иконки, шкалы, иллюстрации.
    var accentHex: UInt32 {
        switch self {
        case .greeting: return 0xFF9F0A
        case .recent: return 0x0A84FF
        case .quickNote: return 0xBF5AF2
        case .mail: return 0x64D2FF
        case .spaces: return 0x7D7AFF
        case .calendar: return 0xFF453A
        case .saturn: return 0x30D5C8
        case .stats: return 0x30D158
        case .tasks: return 0x63E6BE
        case .search: return 0x8E9BFF
        case .dailyNote: return 0xFFD60A
        case .focus: return 0xFF375F
        case .quickActions: return 0xFF9F0A
        case .discovery: return 0xDA70FF
        case .music: return 0xFF375F
        case .weather: return 0x5AC8FA
        case .rates: return 0x30D158
        case .worldClock: return 0xFFD60A
        case .system: return 0x64D2FF
        case .metric: return 0x0A84FF
        }
    }

    var defaultSize: WidgetSize {
        switch self {
        case .greeting, .recent, .quickNote, .tasks, .search, .music, .discovery, .weather, .rates, .system, .metric: return .standard
        case .mail: return .wide
        default: return .compact
        }
    }
}

enum WidgetCategory: String, CaseIterable, Identifiable {
    case world, knowledge, productivity, communication, saturn

    var id: String { rawValue }
    var title: String {
        switch self {
        case .world: return "Мир"
        case .knowledge: return "Знания"
        case .productivity: return "Продуктивность"
        case .communication: return "Почта"
        case .saturn: return "Artifact"
        }
    }
}

/// Оформление хранится в `config` и не зависит от типа виджета.
enum DashboardWidgetStyle: String, CaseIterable, Identifiable {
    case color, monochrome

    var id: String { rawValue }
    var title: String {
        switch self {
        case .color: return "Цветной"
        case .monochrome: return "Монохромный"
        }
    }
    var symbol: String {
        switch self {
        case .color: return "paintpalette"
        case .monochrome: return "circle.lefthalf.filled"
        }
    }
}

extension Widget {
    var style: DashboardWidgetStyle {
        if kind == .metric { return MetricConfig(config).style == "monochrome" ? .monochrome : .color }
        switch config {
        case "midnight", "monochrome": return .monochrome
        default: return .color
        }
    }
}
