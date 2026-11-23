import Foundation
import SwiftUI

/// Настроение маскота, текущая задача агента и лента свежих событий из всех источников.
@MainActor
final class ActivityHub: ObservableObject {
    enum Mood: String {
        case sleeping, idle, listening, thinking, working, happy
        /// Агент свободен, играет музыка. Хаб сам его не ставит — его выбирает чёлка, глядя на MusicHub.
        case vibing
        /// Агент свободен, в браузере или видеоплеере идёт ролик — Artifact смотрит его вместе с вами.
        case watching

        var line: String {
            switch self {
            case .sleeping: return "Сплю. Разбуди, когда что-то начнётся"
            case .idle: return "Просто рядом"
            case .listening: return "Слушаю новую задачу…"
            case .thinking: return "Думаю над следующим шагом…"
            case .working: return "Работаю изо всех сил"
            case .happy: return "Готово!"
            case .vibing: return "Качаюсь под музыку"
            case .watching: return "Смотрю вместе с тобой"
            }
        }

        /// Агент занят задачей.
        var isBusy: Bool { self == .listening || self == .thinking || self == .working }
    }

    @Published private(set) var mood: Mood = .idle
    @Published private(set) var recent: [ActivityEvent] = []
    @Published private(set) var revision = 0
    @Published private(set) var activeSource: String?
    @Published var status = ""

    /// Последний запрос пользователя — то, над чем сейчас работает агент.
    @Published private(set) var task: String?
    @Published private(set) var taskStarted: Date?
    /// Что агент делает прямо сейчас («Правит код», «Запускает команду»…).
    @Published private(set) var step = ""
    @Published private(set) var toolCount = 0
    @Published private(set) var lastTool = ""

    private var lastActivity = Date().addingTimeInterval(-30)
    private var lastRole = ""
    private var happyUntil = Date.distantPast
    private var timer: Timer?

    /// Неживой хаб с зафиксированным настроением — для снапшотов.
    init(previewMood: Mood, recent: [ActivityEvent]) {
        mood = previewMood
        self.recent = recent
        activeSource = "claude"
        if previewMood.isBusy {
            task = "Переименуй приложение в Artifact и нарисуй маскота"
            taskStarted = Date().addingTimeInterval(-134)
            step = Self.label(forTool: "Edit")
            lastTool = "Edit"
            toolCount = 17
        }
    }

    init() {
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
    }

    func post(_ events: [ActivityEvent], changed: Bool) {
        if changed { revision += 1 }
        guard let last = events.max(by: { $0.ts < $1.ts }) else { return }
        for e in events.sorted(by: { $0.ts < $1.ts }) { track(e) }
        lastActivity = Date()
        lastRole = last.role
        activeSource = last.source
        let visible = events.filter { $0.role != "tool" }.sorted { $0.ts > $1.ts }
        recent.insert(contentsOf: visible, at: 0)
        if recent.count > 30 { recent.removeLast(recent.count - 30) }
        tick()
    }

    func poke() {
        happyUntil = Date().addingTimeInterval(1.6)
        tick()
    }

    private func track(_ e: ActivityEvent) {
        switch e.role {
        case "user":
            task = TextKit.title(from: e.text)
            taskStarted = e.ts
            toolCount = 0
            step = "Читает запрос"
        case "tool":
            lastTool = e.text
            step = Self.label(forTool: e.text)
            if e.text != "result" {
                toolCount += 1
            }
        case "assistant":
            step = TextKit.title(from: e.text)
        default:
            break
        }
    }

    private func tick() {
        let now = Date()
        let idle = now.timeIntervalSince(lastActivity)
        let wasBusy = mood.isBusy
        // Пока инструмент выполняется (сборка, тесты), в лог ничего не пишется — ждём дольше.
        let toolRunning = lastRole == "tool" && lastTool != "result"
        let window: TimeInterval
        switch lastRole {
        case "tool": window = toolRunning ? 240 : 90
        case "user": window = 90
        default: window = 12
        }

        let next: Mood
        if now < happyUntil { next = .happy }
        else if idle < 4, lastRole == "user" { next = .listening }
        else if idle < window {
            next = toolRunning || lastRole == "assistant" ? .working : .thinking
        }
        else if wasBusy, let started = taskStarted, now.timeIntervalSince(started) > 5 {
            // Агент закончил — коротко радуемся вместе с пользователем.
            happyUntil = now.addingTimeInterval(2.8)
            next = .happy
        }
        else if idle < 600 { next = .idle }
        else { next = .sleeping }

        if next != mood { mood = next }
        if idle >= window, now >= happyUntil, activeSource != nil { activeSource = nil }
    }

    static func label(forTool name: String) -> String {
        switch name {
        case "Bash", "local_shell_call", "shell", "exec_command": return "Запускает команду"
        case "Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch": return "Правит код"
        case "Read": return "Читает файл"
        case "Grep", "Glob": return "Ищет по проекту"
        case "WebFetch", "WebSearch": return "Ищет в сети"
        case "Task", "Agent": return "Зовёт помощника"
        case "TodoWrite", "update_plan": return "Планирует"
        case "reasoning": return "Думает"
        case "result": return "Смотрит результат"
        default:
            if name.hasPrefix("mcp__") { return "Инструмент · " + (name.split(separator: "_").last.map(String.init) ?? name) }
            return name
        }
    }

    static func accent(for source: String?) -> Color {
        switch source {
        case "claude": return Color(red: 0.98, green: 0.58, blue: 0.42)
        case "codex": return Color(red: 0.35, green: 0.90, blue: 0.75)
        case "inbox", "note": return Color(red: 0.98, green: 0.80, blue: 0.35)
        default: return Color(red: 1.0, green: 0.52, blue: 0.86)
        }
    }
}
