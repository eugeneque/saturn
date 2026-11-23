import SwiftUI

/// Календарь: месяц сверху (с точками событий) и почасовая шкала выбранного дня снизу.
/// События Artifact (из заметок и встреч, со ссылкой на страницу) и подключённых календарей.
/// Отсюда события Artifact уходят в Яндекс Календарь или другой CalDAV.
struct CalendarView: View {
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @State private var draft: EventDraft?
    @State private var bulkTarget = ""
    @State private var error: String?
    @State private var sending = false
    @State private var connecting = false
    /// Первое число показанного месяца и выбранный день.
    @State private var shown = Calendar.current.dateInterval(of: .month, for: Date())!.start
    @State private var selected = Calendar.current.startOfDay(for: Date())
    @State private var direction = 1

    private var policy: AIPolicy { AIPolicy(library) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                SectionHeader(label: Date().formatted(.dateTime.weekday(.wide).day().month(.wide)), title: "Календарь",
                              subtitle: "События из заметок и встреч и подключённые календари") {
                    Button { draft = newDraft(on: selected) } label: { Label("Новое событие", systemImage: "plus") }
                        .buttonStyle(PrimaryButtonStyle())
                }
                suggestion
                month
                dayDetail
            }
            .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
            .frame(maxWidth: 920, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .sheet(item: $draft) { AddEventSheet(draft: $0) { _ in } }
        .sheet(isPresented: $connecting) { ConnectCalendarSheet() }
        .alert("Не получилось отправить", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("Понятно", role: .cancel) {}
        } message: { Text(error ?? "") }
    }

    /// Сегодня — ближайший целый час, другой день — 10:00.
    private func newDraft(on day: Date) -> EventDraft {
        let cal = Calendar.current
        let next = cal.isDateInToday(day)
            ? cal.nextDate(after: Date(), matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? Date()
            : cal.date(bySettingHour: 10, minute: 0, second: 0, of: day) ?? day
        return EventDraft(title: "", start: next, end: nil, hasTime: true, context: "", page: "")
    }

    // MARK: - Предложение отправить в интеграцию

    @ViewBuilder
    private var suggestion: some View {
        let local = calendars.localOnly
        if !local.isEmpty, policy.push != .off {
            HStack(alignment: .center, spacing: 14) {
                Image(systemName: "arrow.triangle.2.circlepath").font(.system(size: 16, weight: .medium))
                    .foregroundStyle(Theme.accent(planet))
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(local.count) \(plural(local.count, "событие", "события", "событий")) только в Artifact")
                        .font(Theme.text(14, weight: .semibold))
                    Text(calendars.targets.isEmpty
                         ? "Подключите iCloud, Яндекс Календарь или CalDAV — и события будут видны на телефоне и коллегам."
                         : "Отправьте их в календарь интеграции — в описании будет ссылка на заметку.")
                        .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if calendars.targets.isEmpty {
                    Button("Подключить") { connecting = true }.buttonStyle(QuietButtonStyle())
                } else {
                    Picker("", selection: $bulkTarget) {
                        ForEach(calendars.targets) { Text($0.title).tag($0.id) }
                    }
                    .labelsHidden().frame(maxWidth: 220)
                    Button { sendAll(local) } label: {
                        HStack(spacing: 6) { if sending { ProgressView().controlSize(.mini) }; Text("Отправить все") }
                    }
                    .buttonStyle(PrimaryButtonStyle()).disabled(sending)
                }
            }
            .padding(16)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.accent(planet).opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.accent(planet).opacity(0.25)))
            .onAppear { if bulkTarget.isEmpty { bulkTarget = calendars.target(policy.target)?.id ?? "" } }
        }
    }

    private func sendAll(_ events: [CalendarEvent]) {
        guard let target = calendars.targets.first(where: { $0.id == bulkTarget }) ?? calendars.target(policy.target) else { return }
        sending = true
        Task {
            defer { sending = false }
            for e in events {
                do { try await calendars.push(e.localID, to: target) } catch { self.error = error.localizedDescription; return }
            }
        }
    }

    // MARK: - Месяц

    private var month: some View {
        let cal = Calendar.current
        let days = gridDays
        let byDay = eventsByDay(from: days.first!, to: cal.date(byAdding: .day, value: 1, to: days.last!)!)
        let symbols = cal.veryShortStandaloneWeekdaySymbols
        let weekdays = (0..<7).map { symbols[($0 + cal.firstWeekday - 1) % 7].uppercased() }
        return VStack(spacing: 14) {
            HStack(spacing: 6) {
                Text(monthTitle).font(Theme.display(26))
                Spacer()
                Button("Сегодня") { go(to: Date()) }.buttonStyle(QuietButtonStyle())
                    .disabled(cal.isDateInToday(selected) && cal.isDate(shown, equalTo: Date(), toGranularity: .month))
                Button { flip(-1) } label: { Image(systemName: "chevron.left") }
                    .buttonStyle(IconButtonStyle()).help("Предыдущий месяц")
                Button { flip(1) } label: { Image(systemName: "chevron.right") }
                    .buttonStyle(IconButtonStyle()).help("Следующий месяц")
            }
            VStack(spacing: 2) {
                HStack(spacing: 0) {
                    ForEach(weekdays.indices, id: \.self) { i in
                        Text(weekdays[i]).font(Theme.mono(10.5)).foregroundStyle(Theme.faint).frame(maxWidth: .infinity)
                    }
                }
                .padding(.bottom, 6)
                ForEach(0..<6, id: \.self) { row in
                    HStack(spacing: 0) {
                        ForEach(0..<7, id: \.self) { col in
                            let day = days[row * 7 + col]
                            dayCell(day, events: byDay[day] ?? [])
                        }
                    }
                }
            }
            .id(shown)
            .transition(.push(from: direction > 0 ? .trailing : .leading))
            .clipped()
        }
        .card(padding: 18)
    }

    private func dayCell(_ day: Date, events: [CalendarEvent]) -> some View {
        let cal = Calendar.current
        let inMonth = cal.isDate(day, equalTo: shown, toGranularity: .month)
        let isSelected = cal.isDate(day, inSameDayAs: selected)
        let isToday = cal.isDateInToday(day)
        return Button { select(day) } label: {
            VStack(spacing: 4) {
                Text("\(cal.component(.day, from: day))")
                    .font(Theme.text(14, weight: isSelected || isToday ? .semibold : .regular))
                    .foregroundStyle(isSelected ? .white : isToday ? Theme.accent(planet) : inMonth ? Theme.ink : Theme.faint)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(isSelected ? Theme.accent(planet) : .clear))
                HStack(spacing: 3) {
                    ForEach(events.prefix(3)) { e in Circle().fill(color(e)).frame(width: 5, height: 5) }
                }
                .frame(height: 5)
                .opacity(inMonth ? 1 : 0.45)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// 6 недель вокруг показанного месяца — сетка не прыгает по высоте.
    private var gridDays: [Date] {
        let cal = Calendar.current
        let first = cal.dateInterval(of: .month, for: shown)!.start
        let lead = (cal.component(.weekday, from: first) - cal.firstWeekday + 7) % 7
        let start = cal.date(byAdding: .day, value: -lead, to: first)!
        return (0..<42).map { cal.date(byAdding: .day, value: $0, to: start)! }
    }

    /// События по дням (многодневные — в каждом дне), чтобы не фильтровать список на каждую клетку.
    private func eventsByDay(from: Date, to: Date) -> [Date: [CalendarEvent]] {
        let cal = Calendar.current
        var out: [Date: [CalendarEvent]] = [:]
        for e in calendars.events where e.start < to && e.end > from {
            var day = cal.startOfDay(for: max(e.start, from))
            while day < min(e.end, to) {
                out[day, default: []].append(e)
                day = cal.date(byAdding: .day, value: 1, to: day)!
            }
        }
        return out
    }

    private var monthTitle: String {
        let s = shown.formatted(.dateTime.month(.wide).year())
        return s.prefix(1).uppercased() + s.dropFirst()
    }

    private func flip(_ by: Int) {
        direction = by
        withAnimation(.snappy(duration: 0.3)) {
            shown = Calendar.current.date(byAdding: .month, value: by, to: shown)!
        }
    }

    private func go(to day: Date) {
        let cal = Calendar.current
        let target = cal.dateInterval(of: .month, for: day)!.start
        direction = target < shown ? -1 : 1
        withAnimation(.snappy(duration: 0.3)) { shown = target; selected = cal.startOfDay(for: day) }
    }

    private func select(_ day: Date) {
        if Calendar.current.isDate(day, equalTo: shown, toGranularity: .month) {
            withAnimation(.snappy(duration: 0.2)) { selected = day }
        } else {
            go(to: day)
        }
    }

    private func color(_ e: CalendarEvent) -> Color { e.isLocal ? Theme.accent(planet) : e.tint ?? Theme.muted }

    // MARK: - День

    private var dayDetail: some View {
        let cal = Calendar.current
        let events = calendars.events(on: selected)
        let allDay = events.filter { $0.allDay || ($0.start <= selected && $0.end >= cal.date(byAdding: .day, value: 1, to: selected)!) }
        let timed = events.filter { e in !allDay.contains(where: { $0.id == e.id }) }
        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text(dayTitle(selected)).font(Theme.text(15, weight: .semibold))
                    .foregroundStyle(cal.isDateInToday(selected) ? Theme.accent(planet) : Theme.ink)
                Text(events.isEmpty ? "свободно" : "\(events.count) \(plural(events.count, "событие", "события", "событий"))")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                Spacer()
                Button { draft = newDraft(on: selected) } label: { Label("Добавить", systemImage: "plus") }
                    .buttonStyle(QuietButtonStyle())
            }
            if events.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "calendar").font(.system(size: 24, weight: .medium)).foregroundStyle(Theme.faint)
                    Text("В этот день событий нет").font(Theme.text(14, weight: .medium))
                    Text("Напишите дату в заметке — Artifact подсветит её и предложит добавить сюда.")
                        .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 36)
            } else {
                if !allDay.isEmpty {
                    FlowChips(events: allDay, color: color, onError: { error = $0 })
                }
                if !timed.isEmpty {
                    DayTimeline(day: selected, events: timed, color: color, onError: { error = $0 })
                }
            }
        }
        .card(padding: 18)
    }

    private func dayTitle(_ d: Date) -> String {
        let cal = Calendar.current
        let base = d.formatted(.dateTime.weekday(.wide).day().month(.wide))
        if cal.isDateInToday(d) { return "Сегодня · " + base }
        if cal.isDateInTomorrow(d) { return "Завтра · " + base }
        return base.prefix(1).uppercased() + base.dropFirst()
    }
}

/// Действия с событием — общие для чипа «весь день» и блока на шкале.
private struct EventActions: ViewModifier {
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    let event: CalendarEvent
    let onError: (String) -> Void

    func body(content: Content) -> some View {
        content
            .onTapGesture { open() }
            .contextMenu {
                if let page = library.page(event.pageID) {
                    Button("Открыть «\(page.displayTitle)»") { workspace.open(.page(page.id)) }
                }
                if let url = URL(string: event.link), !event.link.isEmpty {
                    Button("Подключиться") { NSWorkspace.shared.open(url) }
                }
                if event.isLocal {
                    if !calendars.targets.isEmpty {
                        Menu(event.remoteName.isEmpty ? "Отправить в календарь" : "Отправить ещё раз в") {
                            ForEach(calendars.targets) { t in Button(t.title) { push(t) } }
                        }
                    }
                    Divider()
                    Button("Удалить", role: .destructive) { calendars.deleteLocal(event.localID) }
                }
            }
            .help(help)
    }

    private var help: String {
        var parts = [event.title]
        if !event.allDay {
            parts.append(event.start.formatted(.dateTime.hour().minute()) + "–" + event.end.formatted(.dateTime.hour().minute()))
        }
        if event.isLocal {
            parts.append(event.remoteName.isEmpty ? "Artifact" : "Artifact → \(event.remoteName)")
        } else {
            parts.append(event.location.isEmpty ? event.calendar : "\(event.calendar) · \(event.location)")
        }
        return parts.joined(separator: "\n")
    }

    private func open() {
        if let page = library.page(event.pageID) { workspace.open(.page(page.id)) }
        else if let url = URL(string: event.link), !event.link.isEmpty { NSWorkspace.shared.open(url) }
    }

    private func push(_ t: CalendarTarget) {
        Task {
            do { try await calendars.push(event.localID, to: t) } catch { onError(error.localizedDescription) }
        }
    }
}

/// События на весь день — чипами над шкалой.
private struct FlowChips: View {
    let events: [CalendarEvent]
    let color: (CalendarEvent) -> Color
    let onError: (String) -> Void

    var body: some View {
        HStack(spacing: 6) {
            MonoLabel("весь день").frame(width: 64, alignment: .leading)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(events) { e in
                        HStack(spacing: 6) {
                            Circle().fill(color(e)).frame(width: 6, height: 6)
                            Text(e.title).font(Theme.text(12.5, weight: .medium)).lineLimit(1)
                        }
                        .padding(.horizontal, 10).frame(height: 26)
                        .background(Capsule().fill(color(e).opacity(0.14)))
                        .contentShape(Capsule())
                        .modifier(EventActions(event: e, onError: onError))
                    }
                }
            }
        }
    }
}

/// Почасовая шкала дня: события блоками, пересекающиеся — рядом в колонках.
private struct DayTimeline: View {
    @EnvironmentObject var calendars: CalendarCenter
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    let day: Date
    let events: [CalendarEvent]
    let color: (CalendarEvent) -> Color
    let onError: (String) -> Void

    private let hourHeight: CGFloat = 46
    private let gutter: CGFloat = 64

    private var dayStart: Date { Calendar.current.startOfDay(for: day) }
    private var dayEnd: Date { Calendar.current.date(byAdding: .day, value: 1, to: dayStart)! }

    /// Часы от первого события до последнего, но не уже 8:00–20:00.
    private var range: ClosedRange<Int> {
        let first = events.map { max($0.start, dayStart).timeIntervalSince(dayStart) / 3600 }.min() ?? 8
        let last = events.map { min($0.end, dayEnd).timeIntervalSince(dayStart) / 3600 }.max() ?? 20
        return max(0, min(8, Int(first))) ... min(24, max(20, Int(last.rounded(.up))))
    }

    var body: some View {
        let hours = range
        let laid = layout()
        TimelineView(.everyMinute) { ctx in
            ZStack(alignment: .topLeading) {
                ForEach(Array(hours), id: \.self) { h in
                    HStack(alignment: .center, spacing: 8) {
                        Text(String(format: "%02d:00", h)).font(Theme.mono(10.5)).foregroundStyle(Theme.faint)
                            .frame(width: gutter - 8, alignment: .trailing)
                        Rectangle().fill(Theme.line).frame(height: 1)
                    }
                    .frame(height: 12)
                    .offset(y: y(Double(h)) - 6)
                }
                GeometryReader { geo in
                    let width = geo.size.width - gutter - 4
                    ForEach(laid, id: \.event.id) { item in
                        let e = item.event
                        let top = y(max(e.start, dayStart).timeIntervalSince(dayStart) / 3600)
                        let bottom = y(min(e.end, dayEnd).timeIntervalSince(dayStart) / 3600)
                        let w = width / CGFloat(item.columns)
                        block(e, height: max(bottom - top - 2, 20))
                            .frame(width: w - 3)
                            .offset(x: gutter + CGFloat(item.column) * w, y: top + 1)
                    }
                    if Calendar.current.isDate(ctx.date, inSameDayAs: day) {
                        let now = y(ctx.date.timeIntervalSince(dayStart) / 3600)
                        if now >= 0 && now <= y(Double(hours.upperBound)) {
                            HStack(spacing: 0) {
                                Circle().fill(.red).frame(width: 7, height: 7)
                                Rectangle().fill(.red).frame(height: 1.5)
                            }
                            .frame(width: width + 7)
                            .offset(x: gutter - 3.5, y: now - 3.5)
                        }
                    }
                }
            }
            .frame(height: y(Double(hours.upperBound)) + 6, alignment: .top)
        }
    }

    private func y(_ hour: Double) -> CGFloat { CGFloat(hour - Double(range.lowerBound)) * hourHeight + 6 }

    private func block(_ e: CalendarEvent, height: CGFloat) -> some View {
        let c = color(e)
        return HStack(spacing: 0) {
            Rectangle().fill(c).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                Text(e.title).font(Theme.text(12.5, weight: .medium)).lineLimit(height > 40 ? 2 : 1)
                if height > 34 {
                    Text(e.start.formatted(.dateTime.hour().minute()) + "–" + e.end.formatted(.dateTime.hour().minute()))
                        .font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                }
            }
            .padding(.horizontal, 8).padding(.vertical, 4)
            Spacer(minLength: 0)
            if calendars.pushing.contains(e.localID) { ProgressView().controlSize(.mini).padding(6) }
        }
        .frame(height: height, alignment: .top)
        .background(c.opacity(0.14))
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .contentShape(Rectangle())
        .modifier(EventActions(event: e, onError: onError))
    }

    /// Раскладка пересекающихся событий: каждая группа делит ширину на столько колонок, сколько ей нужно.
    private func layout() -> [(event: CalendarEvent, column: Int, columns: Int)] {
        var out: [(event: CalendarEvent, column: Int, columns: Int)] = []
        var group: [(event: CalendarEvent, column: Int)] = []
        var ends: [Date] = []
        var groupEnd = Date.distantPast
        func flush() {
            out += group.map { ($0.event, $0.column, ends.count) }
            group = []; ends = []
        }
        for e in events.sorted(by: { $0.start < $1.start }) {
            if e.start >= groupEnd { flush() }
            let end = max(e.end, e.start.addingTimeInterval(1800))
            if let free = ends.firstIndex(where: { $0 <= e.start }) {
                ends[free] = end; group.append((e, free))
            } else {
                ends.append(end); group.append((e, ends.count - 1))
            }
            groupEnd = max(groupEnd, end)
        }
        flush()
        return out
    }
}
