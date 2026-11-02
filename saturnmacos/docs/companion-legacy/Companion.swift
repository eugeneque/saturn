import SwiftUI

/// One companion, nine forms. Stable identifiers are also used by the notch's mode menu.
enum Companion: String, CaseIterable, Identifiable {
    case cube, memo, echo, obbi, nori, link, focus, sprout, inky
    var id: String { rawValue }
    var name: String {
        switch self {
        case .cube: return "Кубик"
        case .memo: return "Мемо"
        case .echo: return "Эхо"
        case .obbi: return "Обби"
        case .nori: return "Нори"
        case .link: return "Линк"
        case .focus: return "Фокус"
        case .sprout: return "Росток"
        case .inky: return "Инки"
        }
    }
    var role: String {
        switch self {
        case .cube: return "Просто рядом"
        case .memo: return "Заметки и память"
        case .echo: return "Аудио и встречи"
        case .obbi: return "Обдумывание"
        case .nori: return "Просмотр видео"
        case .link: return "Поиск и связи"
        case .focus: return "Работа над задачей"
        case .sprout: return "Новости и обновления"
        case .inky: return "Написание и правки"
        }
    }
    var color: RGB {
        switch self {
        case .cube: return RGB(0.57, 0.61, 0.79)
        case .memo: return RGB(0.20, 0.43, 0.97)
        case .echo: return RGB(1, 0.54, 0.20)
        case .obbi: return RGB(0.64, 0.44, 0.91)
        case .nori: return RGB(0.19, 0.39, 0.30)
        case .link: return RGB(0.97, 0.38, 0.34)
        case .focus: return RGB(0.98, 0.76, 0.22)
        case .sprout: return RGB(0.64, 0.83, 0.30)
        case .inky: return RGB(0.28, 0.19, 0.34)
        }
    }
    var motions: String {
        "Дыхание · взгляд · жест · клик · радость · сон"
    }

    /// Only known local signals are used: no guesses from titles or surveillance of other apps.
    static func resolve(mood: ActivityHub.Mood, tool: String, route: Route?, appActive: Bool,
                        recording: Bool, processing: Bool, meetingDone: Bool, media: Companion?) -> Companion {
        if recording { return .echo }
        if processing { return .obbi }
        if meetingDone { return .memo }
        if mood == .thinking { return .obbi }
        if mood == .listening { return .echo }
        if mood == .working {
            switch tool {
            case "Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch": return .inky
            case "Read", "result": return .memo
            case "Grep", "Glob", "WebFetch", "WebSearch", "Task", "Agent": return .link
            case "TodoWrite", "update_plan", "reasoning": return .obbi
            default: return .focus
            }
        }
        if appActive {
            switch route {
            case .news, .whatsNew: return .sprout
            case .page, .mail: return .inky
            case .space, .folder, .meetings: return .memo
            case .calendar: return .focus
            case .apps, .mcp: return .link
            default: break
            }
        }
        if let media { return media }
        if mood == .vibing { return .echo }
        if mood == .watching { return .nori }
        return .cube
    }
}

/// Hysteresis and a two-stage morph; shared by collapsed and expanded notch presentations.
final class CompanionTransition {
    private(set) var current: Companion = .cube
    private(set) var previous: Companion = .cube
    private var pending: Companion = .cube
    private var pendingAt: Double = 0
    private var started: Double = -.infinity

    func sample(requested: Companion, time: Double, immediate: Bool = false, reduced: Bool = false) -> (Companion, Double) {
        if pending != requested { pending = requested; pendingAt = time }
        let delay = immediate ? 0.0 : requested == .cube ? 2.5 : 0.9
        if pending != current, time - pendingAt >= delay, time - started >= 0.8 {
            previous = current; current = pending; started = time
        }
        if reduced { return (current, 1) }
        return Self.frame(from: previous, to: current, elapsed: time - started)
    }
    static func frame(from: Companion, to: Companion, elapsed: Double) -> (Companion, Double) {
        let k = min(1, max(0, elapsed / 0.8))
        func ease(_ x: Double) -> Double { x * x * (3 - 2 * x) }
        return k < 0.5 ? (from, 1 - ease(k * 2)) : (to, ease((k - 0.5) * 2))
    }
}

/// Shared timing and rendering entry point for live UI and exported animation previews.
enum CompanionDrawing {
    static func pulse(_ t: Double, offset: Double = 0) -> Double {
        let x = (t + offset).truncatingRemainder(dividingBy: 8)
        return x >= 1 && x <= 3 ? pow(sin((x - 1) / 2 * .pi), 2) : 0
    }
    static func draw(_ context: GraphicsContext, in box: CGRect, pose p: SaturnPose, character: Companion,
                     amount: Double = 1, compact: Bool = false, reduced: Bool = false) {
        CompanionVector.draw(context, in: box, pose: p, character: character,
                             amount: amount, compact: compact, reduced: reduced)
    }
}
