import Foundation

/// Что Artifact и локальной модели можно делать с данными профиля — Настройки → «Автоматизация и ИИ».
/// Хранится в базе профиля: у рабочего и личного профиля разрешения могут быть разными.
struct AIPolicy {
    /// Отправлять ли события из календаря Artifact в календари интеграций (Яндекс, CalDAV).
    enum Push: String, CaseIterable, Identifiable {
        case off, ask, auto
        var id: String { rawValue }
        var title: String {
            switch self {
            case .off: return "Не предлагать"
            case .ask: return "Предлагать"
            case .auto: return "Всегда"
            }
        }
    }

    /// Модель читает записи встреч: саммари, задачи, «Спросить о встрече», даты из разговора.
    var meetings: Bool
    /// Даты в тексте страниц подсвечиваются и сверяются с календарём (без модели).
    var dates: Bool
    /// Модель читает абзац с датой, чтобы назвать событие и собрать задачи.
    var todos: Bool
    /// Даты, о которых договорились на встрече, — предлагать внести в календарь.
    var meetingDates: Bool
    var push: Push
    /// Календарь интеграции по умолчанию: «<аккаунт>|<адрес календаря>».
    var target: String

    static let keys = (meetings: "ai.meetings", dates: "ai.dates", todos: "ai.todos", meetingDates: "ai.meetingDates",
                       push: "cal.push", target: "cal.target", meetingModel: "ai.meetingModel")

    @MainActor
    init(_ library: Library?) {
        func flag(_ key: String) -> Bool { library?.setting(key) != "0" }
        meetings = flag(Self.keys.meetings)
        dates = flag(Self.keys.dates)
        todos = flag(Self.keys.todos)
        meetingDates = flag(Self.keys.meetingDates)
        push = library?.setting(Self.keys.push).flatMap(Push.init(rawValue:)) ?? .ask
        target = library?.setting(Self.keys.target) ?? ""
    }

    /// Модели можно анализировать встречи — она активирована и человек не против.
    var analyzeMeetings: Bool { meetings && LocalLLM.available }
    /// Модель собирает название и задачи для события.
    var draftTodos: Bool { todos && LocalLLM.available }
}
