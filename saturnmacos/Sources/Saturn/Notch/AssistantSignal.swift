import SwiftUI

/// A family of animated status marks, drawn on a fixed grid rather than a character silhouette.
enum AssistantSignal {
    enum State: String, CaseIterable {
        case idle, thinking, reading, searching, building, responding, done, listening, music, watching, sleeping
        var title: String {
            switch self {
            case .idle: return "Ожидание"
            case .thinking: return "Размышление"
            case .reading: return "Чтение"
            case .searching: return "Поиск"
            case .building: return "Создание"
            case .responding: return "Ответ"
            case .done: return "Готово"
            case .listening: return "Прослушивание"
            case .music: return "Музыка"
            case .watching: return "Видео"
            case .sleeping: return "Пауза"
            }
        }
    }

    static func state(mood: ActivityHub.Mood, step: String) -> State {
        switch mood {
        case .idle: return .idle
        case .sleeping: return .sleeping
        case .thinking: return .thinking
        case .happy: return .done
        case .listening: return .listening
        case .vibing: return .music
        case .watching: return .watching
        case .working:
            if step.contains("Читает") || step.contains("Смотрит результат") { return .reading }
            if step.contains("Ищет") { return .searching }
            if step.contains("Думает") || step.contains("Планирует") { return .thinking }
            if step.contains("Отвечает") { return .responding }
            return .building
        }
    }

    /// Continuous per-cell intensity. State changes crossfade; pixels never rotate off the grid.
    static func intensity(_ state: State, x: Int, y: Int, time t: Double) -> Double {
        let radius = max(abs(x), abs(y))
        let angle = atan2(Double(y), Double(x))
        let wave = 0.5 + 0.5 * sin(t * 3 - Double(x + y) * 0.9)
        switch state {
        case .idle: return radius == 0 ? 0.85 : (radius == 1 && (x == 0 || y == 0) ? 0.15 + wave * 0.4 : 0)
        case .sleeping: return y == 0 && abs(x) <= 1 ? 0.2 + wave * 0.18 : 0
        case .thinking:
            guard radius == 1 else { return 0 }
            return 0.12 + 0.88 * pow(0.5 + 0.5 * cos(angle - t * 2.8), 3)
        case .reading:
            guard abs(x) <= 1 else { return 0 }
            return 0.15 + 0.85 * pow(0.5 + 0.5 * cos(Double(y) * 1.2 - t * 4), 5)
        case .searching:
            guard radius <= 2 else { return 0 }
            let target = (sin(t * 1.6) + 1) * 1.3
            return exp(-pow(Double(radius) - target, 2) * 6) * (x == 0 || y == 0 ? 1 : 0.5)
        case .building:
            guard radius <= 1 || (abs(x) == 2 && abs(y) == 2) else { return 0 }
            return 0.08 + 0.92 * pow(wave, 3)
        case .responding:
            return abs(y) <= 1 ? pow(0.5 + 0.5 * sin(t * 4 - Double(x) * 1.2), 4) * (y == 0 ? 1 : 0.45) : 0
        case .done:
            let tick = [CGPoint(x: -2, y: 0), CGPoint(x: -1, y: 1), CGPoint(x: 0, y: 0), CGPoint(x: 1, y: -1), CGPoint(x: 2, y: -2)]
            return tick.contains(CGPoint(x: x, y: y)) ? 0.8 + wave * 0.2 : 0
        case .listening, .music:
            let height = 0.3 + (0.5 + 0.5 * sin(t * (state == .music ? 5 : 2.7) + Double(x) * 1.7)) * 2
            return abs(Double(y)) <= height ? 0.4 + 0.6 * wave : 0
        case .watching:
            return radius == 2 ? 0.35 : (x == 0 && abs(y) <= 1 || x == 1 && y == 0 ? 0.9 : 0)
        }
    }

    static func draw(_ ctx: GraphicsContext, in box: CGRect, pose p: SaturnPose, compact: Bool) {
        draw(ctx, in: box, state: state(mood: p.mood, step: p.activityStep), time: p.t,
             compact: compact, previous: p.previousSignal, transition: p.signalTransition)
    }

    static func draw(_ ctx: GraphicsContext, in box: CGRect, state: State, time: Double,
                     compact: Bool = false, previous: State? = nil, transition: Double = 1) {
        let unit = floor(min(box.width, box.height) / (compact ? 8 : 11))
        let origin = CGPoint(x: floor(box.midX), y: floor(box.midY))
        let phase = time * 0.22
        let warm = RGB(1, 0.73, 0.48), rose = RGB(0.96, 0.42, 0.62), blue = RGB(0.36, 0.8, 1)
        let colors = [warm, rose, blue, warm]
        let color = state == .done ? RGB(0.5, 0.92, 0.72) : Saturn.sample(colors, (sin(phase) + 1) / 2)
        for y in -2...2 {
            for x in -2...2 {
                let current = intensity(state, x: x, y: y, time: time)
                let old = previous.map { intensity($0, x: x, y: y, time: time) } ?? current
                let alpha = old + (current - old) * transition
                guard alpha > 0.01 else { continue }
                let rect = CGRect(x: origin.x + CGFloat(x) * unit - unit / 2,
                                  y: origin.y + CGFloat(y) * unit - unit / 2, width: unit, height: unit)
                var glow = ctx
                glow.addFilter(.blur(radius: unit * 0.8))
                glow.fill(Path(rect.insetBy(dx: -unit * 0.12, dy: -unit * 0.12)), with: .color(color.color.opacity(alpha * 0.42)))
                ctx.fill(Path(rect), with: .color(color.mix(.white, alpha * 0.35).color.opacity(alpha)))
            }
        }
    }
}
