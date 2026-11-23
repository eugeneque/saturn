import SwiftUI

/// «Добавить в календарь»: название и задачи предлагает локальная модель (если ей разрешено),
/// человек правит и подтверждает. Событие ссылается на страницу, откуда пришла дата.
struct AddEventSheet: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    let draft: EventDraft
    /// Задачи можно вставить на страницу — только когда лист открыт из редактора.
    var canInsert = false
    let onDone: (EventResult) -> Void

    @State private var title = ""
    @State private var titleEdited = false
    @State private var day = Date()
    @State private var hasTime = false
    @State private var time = Date()
    @State private var minutes = 60
    @State private var todos: [Todo] = []
    @State private var insert = true
    @State private var target = ""
    @State private var thinking = false
    @State private var note: String?
    @State private var busy = false
    @State private var error: String?
    /// Событие уже создано, а в интеграцию не ушло — повторно не добавляем, только закрываем.
    @State private var saved = false

    struct Todo: Identifiable { let id = UUID(); var text: String; var on = true }

    private var policy: AIPolicy { AIPolicy(library) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Календарь Artifact")
                SerifTitle("Новое", italic: "событие", size: 28)
            }

            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    TextField("Название", text: Binding(get: { title }, set: { if $0 != title { title = $0; titleEdited = true } }))
                        .textFieldStyle(.plain).font(Theme.text(15, weight: .medium))
                        .padding(.horizontal, 10).frame(height: 34)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.bg))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                    if thinking { ProgressView().controlSize(.small) }
                }
                HStack(spacing: 12) {
                    DatePicker("", selection: $day, displayedComponents: .date).labelsHidden().fixedSize()
                    Toggle("Время", isOn: $hasTime).toggleStyle(.checkbox)
                    if hasTime {
                        DatePicker("", selection: $time, displayedComponents: .hourAndMinute).labelsHidden().fixedSize()
                        Picker("", selection: $minutes) {
                            ForEach([15, 30, 45, 60, 90, 120, 180], id: \.self) { Text(duration($0)).tag($0) }
                        }
                        .labelsHidden().fixedSize()
                    } else {
                        Text("весь день").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Задачи").font(Theme.text(13, weight: .semibold))
                    Spacer()
                    if thinking {
                        Text("Qwen3-4B читает контекст…").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                    }
                }
                if todos.isEmpty && !thinking {
                    Text(note ?? (draft.context.isEmpty ? "Добавьте задачи — они попадут в описание события." : "Модель не нашла, что сделать к этой дате. Добавьте задачи сами."))
                        .font(Theme.text(12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                }
                ForEach($todos) { $t in
                    HStack(spacing: 8) {
                        Toggle("", isOn: $t.on).toggleStyle(.checkbox).labelsHidden()
                        TextField("Задача", text: $t.text).textFieldStyle(.plain).font(Theme.text(13))
                            .opacity(t.on ? 1 : 0.45)
                    }
                }
                Button { todos.append(Todo(text: "")) } label: { Label("Задача", systemImage: "plus") }
                    .buttonStyle(.plain).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                if canInsert, todos.contains(where: { $0.on && !$0.text.isEmpty }) {
                    Toggle("Вставить задачи чек-листом после абзаца с датой", isOn: $insert)
                        .toggleStyle(.checkbox).font(Theme.text(12.5))
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 10).fill(Theme.bg))

            if policy.push != .off, !calendars.targets.isEmpty {
                HStack(spacing: 10) {
                    Text("Также в").font(Theme.text(13)).foregroundStyle(Theme.muted)
                    Picker("", selection: $target) {
                        Text("Только Artifact").tag("")
                        ForEach(calendars.targets) { Text($0.title).tag($0.id) }
                    }
                    .labelsHidden().frame(maxWidth: 300)
                }
            }

            if let page = library.page(draft.page) {
                Label("В событии будет ссылка на «\(page.displayTitle)»", systemImage: "link")
                    .font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
            if let error { Text(error).font(Theme.text(12)).foregroundStyle(.red) }

            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button { if saved { dismiss() } else { save() } } label: {
                    HStack(spacing: 6) { if busy { ProgressView().controlSize(.mini) }; Text(saved ? "Закрыть" : "Добавить") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(26)
        .frame(width: 500)
        .background(Theme.surface)
        .onAppear(perform: setup)
    }

    private func duration(_ m: Int) -> String { m < 60 ? "\(m) мин" : m % 60 == 0 ? "\(m / 60) ч" : "\(m / 60),5 ч" }

    private func setup() {
        title = draft.title
        day = draft.start
        hasTime = draft.hasTime
        time = draft.start
        if let end = draft.end { minutes = max(15, Int(end.timeIntervalSince(draft.start) / 60)) }
        todos = draft.todos.map { Todo(text: $0) }
        // Человек сам выбрал «Всегда» — календарь интеграции уже отмечен; «Предлагать» — выбор виден, но не сделан.
        if policy.push == .auto { target = calendars.target(policy.target)?.id ?? "" }
        guard draft.todos.isEmpty, !draft.context.isEmpty else { return }
        guard policy.draftTodos else {
            note = ModelStore.isActive
                ? "Сбор задач моделью выключен в Настройках → «Автоматизация и ИИ»."
                : "Задачи из контекста собирает локальная модель — загрузите и активируйте её в Настройках → «Автоматизация и ИИ»."
            return
        }
        thinking = true
        let pageTitle = library.page(draft.page)?.displayTitle ?? ""
        Task {
            defer { thinking = false }
            do {
                let s = try await Automation.draft(draft, pageTitle: pageTitle)
                if !titleEdited, !s.title.isEmpty { title = s.title }
                todos += s.todos.map { Todo(text: $0) }
            } catch {
                note = "Модель не ответила: \(error.localizedDescription)"
            }
        }
    }

    private func save() {
        let cal = Calendar.current
        let start: Date, end: Date
        if hasTime {
            let t = cal.dateComponents([.hour, .minute], from: time)
            start = cal.date(bySettingHour: t.hour ?? 9, minute: t.minute ?? 0, second: 0, of: day) ?? day
            end = start.addingTimeInterval(TimeInterval(minutes * 60))
        } else {
            start = cal.startOfDay(for: day)
            end = cal.date(byAdding: .day, value: 1, to: start)!
        }
        let result = EventResult(title: title.trimmingCharacters(in: .whitespaces), start: start, end: end, allDay: !hasTime,
                                 todos: todos.filter { $0.on }.map { $0.text.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty },
                                 insertTodos: canInsert && insert, target: calendars.targets.first { $0.id == target })
        busy = true
        error = nil
        Task {
            do {
                try await Automation.commit(result, page: draft.page, calendars: calendars)
                onDone(result)
                dismiss()
            } catch {
                // Событие в Artifact уже есть — не получилось только отправить в интеграцию.
                self.error = "Событие добавлено в Artifact, но не отправлено: \(error.localizedDescription)"
                saved = true
                onDone(EventResult(title: result.title, start: start, end: end, allDay: result.allDay, todos: result.todos,
                                   insertTodos: result.insertTodos, target: nil))
            }
            busy = false
        }
    }
}
