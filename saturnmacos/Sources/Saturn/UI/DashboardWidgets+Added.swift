import SwiftUI

// MARK: - Задачи из чек-листов

struct TasksDashboardWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        let tasks = DashboardTaskStore.tasks(library: library)
        let done = tasks.filter(\.done).count
        let progress = tasks.isEmpty ? 0 : Double(done) / Double(tasks.count)
        if tasks.isEmpty {
            VStack(alignment: .leading) {
                WidgetCaption("Задачи", icon: true)
                WidgetEmptyState(symbol: "checklist", text: "Добавьте чек-лист на любую страницу — задачи появятся здесь.")
            }
        } else {
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 4) {
                    WidgetCaption("Задачи", trailing: "\(done)/\(tasks.count)", icon: true)
                    gauge(progress, remaining: tasks.count - done).frame(maxWidth: .infinity)
                }
            case .standard:
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        WidgetCaption("Задачи", icon: true)
                        gauge(progress, remaining: tasks.count - done).frame(width: 104, height: 104)
                    }
                    list(Array(tasks.prefix(4)))
                }
            case .wide:
                HStack(spacing: 18) {
                    VStack(alignment: .leading, spacing: 4) {
                        WidgetCaption("Задачи", icon: true)
                        gauge(progress, remaining: tasks.count - done).frame(width: 110, height: 110)
                    }
                    let open = Array(tasks.prefix(8))
                    list(Array(open.prefix(4)))
                    if open.count > 4 { list(Array(open.dropFirst(4))) }
                }
            }
        }
    }

    private func gauge(_ progress: Double, remaining: Int) -> some View {
        WidgetGauge(progress: progress) {
            VStack(spacing: 0) {
                WidgetNumber("\(Int(progress * 100))%", size: 22)
                Text(remaining == 0 ? "всё готово" : "ещё \(remaining)").font(Theme.text(10)).foregroundStyle(palette.secondary)
            }
        }
    }

    private func list(_ tasks: [DashboardTask]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(tasks.enumerated()), id: \.element.id) { i, task in
                HStack(spacing: 8) {
                    Button {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.6)) {
                            DashboardTaskStore.setDone(!task.done, task: task, library: library)
                        }
                    } label: {
                        Image(systemName: task.done ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(task.done ? palette.icon : palette.tertiary)
                            .contentTransition(.symbolEffect(.replace))
                            .symbolEffect(.bounce, value: task.done)
                            .frame(width: 20, height: 28)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(task.done ? "Вернуть задачу: \(task.title)" : "Выполнить задачу: \(task.title)")
                    Button { workspace.open(.page(task.pageID)) } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(task.title).font(Theme.text(12.5, weight: .medium)).lineLimit(1)
                                .strikethrough(task.done)
                            Text(task.pageTitle).font(Theme.text(10)).foregroundStyle(palette.tertiary).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).foregroundStyle(task.done ? palette.tertiary : palette.primary)
                }
                .widgetReveal(i)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Поиск

struct SearchDashboardWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var query = ""

    private var results: [PageHit] { query.isEmpty ? [] : library.search(query) }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            WidgetCaption("Поиск", trailing: query.isEmpty ? "\(library.pages.count) стр." : "\(results.count)", icon: true)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(query.isEmpty ? palette.secondary : palette.icon)
                    .symbolEffect(.bounce, value: results.count)
                TextField(size == .compact ? "Найти" : "Название или текст страницы", text: $query)
                    .textFieldStyle(.plain).font(Theme.text(13)).foregroundStyle(palette.primary)
                    .onSubmit { if let first = results.first { workspace.open(.page(first.id)) } }
                if !query.isEmpty {
                    Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain).foregroundStyle(palette.tertiary)
                }
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(Capsule().fill(palette.field))
            .overlay(Capsule().strokeBorder(palette.meter.opacity(query.isEmpty ? 0 : 0.7), lineWidth: 1.5)
                .shadow(color: palette.meter.opacity(query.isEmpty ? 0 : 0.5), radius: 6))
            .animation(.easeOut(duration: 0.25), value: query.isEmpty)

            if query.isEmpty {
                Spacer(minLength: 0)
                Text(size == .compact ? "По заголовкам и тексту" : "Ищет по заголовкам и всему содержимому. ⏎ — открыть первую.")
                    .font(Theme.text(11.5)).foregroundStyle(palette.tertiary).lineLimit(2)
            } else if results.isEmpty {
                Text("Совпадений нет.").font(Theme.text(12)).foregroundStyle(palette.secondary)
            } else if size == .wide {
                HStack(spacing: 8) {
                    ForEach(Array(results.prefix(3).enumerated()), id: \.element.id) { i, hit in
                        hitView(hit).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                            .padding(8).background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(palette.field))
                            .widgetReveal(i)
                    }
                }
            } else {
                VStack(spacing: 2) {
                    ForEach(Array(results.prefix(2).enumerated()), id: \.element.id) { i, hit in hitView(hit).widgetReveal(i) }
                }
            }
        }
    }

    private func hitView(_ hit: PageHit) -> some View {
        Button { workspace.open(.page(hit.id)) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.page.displayTitle).font(Theme.text(12.5, weight: .semibold)).lineLimit(1)
                if size != .compact {
                    Text(highlighted(hit.snippet)).font(Theme.text(10.5)).foregroundStyle(palette.secondary).lineLimit(size == .wide ? 3 : 1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).foregroundStyle(palette.primary)
    }
}

// MARK: - Ежедневная заметка

@MainActor
enum DailyNote {
    static var title: String { "День · " + Date().formatted(.dateTime.day().month(.wide).year()) }

    static func existing(in library: Library) -> PageInfo? { library.pages.first { $0.title == title } }

    static func open(library: Library, workspace: Workspace) {
        if let existing = existing(in: library) {
            workspace.open(.page(existing.id))
            return
        }
        let space = library.spaces.first?.id ?? library.createSpace(name: "Личное", icon: "🪐")
        let content = Blocks.json(Blocks.fromMarkdown("""
        ## Фокус дня
        - [ ] Главное на сегодня

        ## Заметки

        ## Итог дня
        """))
        workspace.open(.page(library.createPage(space: space, folder: nil, title: title, content: content)))
    }
}

struct DailyNoteDashboardWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        TimelineView(.everyMinute) { context in
            let now = context.date
            let note = DailyNote.existing(in: library)
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("Сегодня", signal: note == nil, icon: true)
                    Spacer(minLength: 0)
                    HStack(alignment: .bottom) {
                        WidgetNumber(now.formatted(.dateTime.day()), size: 46)
                        Spacer()
                        WidgetCircleButton(symbol: note == nil ? "plus" : "arrow.up.right", size: 32) { open() }
                            .help(note == nil ? "Начать заметку дня" : "Открыть заметку дня")
                    }
                    SegmentBar(progress: dayProgress(now), segments: 12, height: 8, live: true)
                }
            case .standard, .wide:
                HStack(alignment: .top, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        WidgetCaption(now.formatted(.dateTime.weekday(.wide)), signal: note == nil, icon: true)
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            WidgetNumber(now.formatted(.dateTime.day()), size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(note == nil ? "Заметка дня" : "Продолжить день").font(.system(size: 16, weight: .semibold, design: .rounded))
                                Text("План, мысли и итог").font(Theme.text(11.5)).foregroundStyle(palette.secondary)
                            }
                            .foregroundStyle(palette.primary)
                        }
                        Spacer(minLength: 0)
                        HStack {
                            Text("00").font(Theme.mono(9)).foregroundStyle(palette.tertiary)
                            TickRuler(progress: dayProgress(now)).frame(height: 12)
                            Text("24").font(Theme.mono(9)).foregroundStyle(palette.tertiary)
                        }
                        WidgetActionButton(title: note == nil ? "Начать" : "Открыть", symbol: "arrow.right") { open() }
                    }
                    if size == .wide {
                        VStack(alignment: .leading, spacing: 6) {
                            WidgetCaption("Внутри")
                            let plain = note.map { Blocks.plain(library.content(of: $0.id)) } ?? ""
                            Text(plain.isEmpty ? "Фокус дня · Заметки · Итог дня" : String(plain.prefix(320)))
                                .font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(6)
                            Spacer(minLength: 0)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.field))
                    }
                }
            }
        }
    }

    private func open() { DailyNote.open(library: library, workspace: workspace) }
}

// MARK: - Фокус-таймер

struct FocusDashboardWidget: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var total = 25 * 60
    @State private var remaining = 25 * 60
    @State private var running = false
    private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    private var time: String { String(format: "%02d:%02d", remaining / 60, remaining % 60) }
    private var progress: Double { total == 0 ? 0 : 1 - Double(remaining) / Double(total) }
    private var state: String { running ? "Фокус" : remaining == 0 ? "Готово" : remaining < total ? "Пауза" : "Таймер" }

    var body: some View {
        Group {
            switch size {
            case .compact:
                VStack(spacing: 6) {
                    WidgetCaption(state, signal: running, icon: true)
                    WidgetGauge(progress: progress, lineWidth: 6, ticks: false) {
                        VStack(spacing: 6) {
                            WidgetNumber(time, size: 19)
                            WidgetCircleButton(symbol: running ? "pause.fill" : "play.fill", size: 28) { toggle() }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            case .standard:
                HStack(spacing: 16) {
                    WidgetGauge(progress: progress) {
                        WidgetNumber(time, size: 20)
                    }
                    .frame(width: 128)
                    VStack(alignment: .leading, spacing: 10) {
                        WidgetCaption(state, signal: running, icon: true)
                        presets
                        Spacer(minLength: 0)
                        controls
                    }
                }
            case .wide:
                HStack(spacing: 24) {
                    VStack(alignment: .leading, spacing: 8) {
                        WidgetCaption(state, signal: running, icon: true)
                        Spacer(minLength: 0)
                        WidgetNumber(time, size: 64)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        WidgetCaption("Прогресс", trailing: "\(Int(progress * 100))%")
                        SegmentBar(progress: progress, segments: 24, height: 22, live: running)
                        Spacer(minLength: 0)
                        HStack { presets; Spacer(); controls }
                    }
                }
            }
        }
        .onReceive(timer) { _ in
            guard running else { return }
            remaining = max(0, remaining - 1)
            if remaining == 0 { running = false }
        }
    }

    private var presets: some View {
        HStack(spacing: 5) {
            ForEach([15, 25, 50], id: \.self) { minutes in
                let on = total == minutes * 60
                Button("\(minutes)") { set(minutes: minutes) }
                    .buttonStyle(.plain)
                    .font(.system(size: 11.5, weight: on ? .bold : .medium, design: .rounded))
                    .foregroundStyle(on ? palette.accentForeground : palette.secondary)
                    .frame(width: 34, height: 26)
                    .background(Capsule().fill(on ? palette.accent : palette.field))
                    .help("\(minutes) минут")
            }
        }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            WidgetCircleButton(symbol: "arrow.counterclockwise", size: 30, filled: false) { reset() }.help("Сбросить")
            WidgetActionButton(title: running ? "Пауза" : remaining < total && remaining > 0 ? "Дальше" : "Старт",
                               symbol: running ? "pause.fill" : "play.fill") { toggle() }
                .disabled(remaining == 0)
        }
    }

    private func toggle() {
        if remaining == 0 { remaining = total }
        running.toggle()
    }

    private func set(minutes: Int) {
        total = minutes * 60
        remaining = total
        running = false
    }

    private func reset() {
        remaining = total
        running = false
    }
}

// MARK: - Быстрые действия

struct QuickActionsDashboardWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    private struct Action: Identifiable {
        let symbol: String
        let title: String
        let run: () -> Void
        var id: String { title }
    }

    private var actions: [Action] {
        [
            Action(symbol: "square.and.pencil", title: "Страница") { newPage() },
            Action(symbol: "book.closed", title: "День") { DailyNote.open(library: library, workspace: workspace) },
            Action(symbol: "envelope", title: "Почта") { workspace.open(.mail) },
            Action(symbol: "cpu", title: "Модели") { workspace.open(.apps) },
            Action(symbol: "point.3.connected.trianglepath.dotted", title: "MCP") { workspace.open(.mcp) },
            Action(symbol: "gearshape", title: "Настройки") { workspace.open(.settings) },
        ]
    }

    var body: some View {
        switch size {
        case .compact:
            let four = [actions[0], actions[1], actions[2], actions[5]]
            Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                GridRow { circle(four[0], 50).widgetReveal(0); circle(four[1], 50).widgetReveal(1) }
                GridRow { circle(four[2], 50).widgetReveal(2); circle(four[3], 50).widgetReveal(3) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .standard, .wide:
            VStack(alignment: .leading, spacing: 10) {
                WidgetCaption("Действия", icon: true)
                HStack(spacing: 0) {
                    ForEach(Array((size == .wide ? actions : Array(actions.prefix(4))).enumerated()), id: \.element.id) { i, a in
                        VStack(spacing: 7) {
                            circle(a, size == .wide ? 56 : 52)
                            Text(a.title).font(Theme.text(11.5, weight: .medium)).foregroundStyle(palette.secondary).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity)
                        .widgetReveal(i)
                    }
                }
                .frame(maxHeight: .infinity)
            }
        }
    }

    private func circle(_ a: Action, _ d: CGFloat) -> some View {
        WidgetCircleButton(symbol: a.symbol, size: d, filled: palette.style == .monochrome, action: a.run)
            .help(a.title)
            .accessibilityLabel(a.title)
    }

    private func newPage() {
        let space = library.spaces.first?.id ?? library.createSpace(name: "Личное", icon: "🪐")
        workspace.open(.page(library.createPage(space: space, folder: nil)))
    }
}

// MARK: - Возвращение к заметкам

struct DiscoveryDashboardWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var offset = 0

    private var page: PageInfo? {
        guard !library.pages.isEmpty else { return nil }
        let day = Calendar.current.ordinality(of: .day, in: .year, for: Date()) ?? 0
        return library.pages[(day + offset) % library.pages.count]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            WidgetCaption("Случайная", trailing: page.map { $0.updated.formatted(.relative(presentation: .named)) }, icon: true)
            if let page {
                HStack(alignment: .top, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(page.icon.isEmpty ? "📄" : page.icon).font(.system(size: size == .compact ? 26 : 30))
                        Text(page.displayTitle).font(.system(size: size == .compact ? 15 : 17, weight: .semibold, design: .rounded))
                            .lineLimit(2).foregroundStyle(palette.primary)
                        if size != .compact {
                            Text(library.space(page.spaceId)?.name ?? "Страница").font(Theme.text(11)).foregroundStyle(palette.secondary)
                        }
                    }
                    .frame(maxWidth: size == .wide ? 260 : .infinity, alignment: .leading)
                    if size != .compact {
                        let plain = Blocks.plain(library.content(of: page.id))
                        Text(plain.isEmpty ? "Пустая страница — возможно, пора её продолжить." : String(plain.prefix(size == .wide ? 420 : 140)))
                            .font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(size == .wide ? 5 : 4)
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                    }
                }
                .id(page.id)
                .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity),
                                        removal: .move(edge: .leading).combined(with: .opacity)))
                Spacer(minLength: 0)
                HStack(spacing: 8) {
                    if size == .compact {
                        WidgetCircleButton(symbol: "arrow.up.right", size: 30) { workspace.open(.page(page.id)) }.help("Открыть")
                    } else {
                        WidgetActionButton(title: "Открыть", symbol: "arrow.right") { workspace.open(.page(page.id)) }
                    }
                    WidgetCircleButton(symbol: "shuffle", size: 30, filled: false) { withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { offset += 1 } }
                        .help("Другая страница")
                }
            } else {
                WidgetEmptyState(symbol: "doc.text", text: "Создайте страницы — Artifact поможет возвращаться к ним.")
            }
        }
    }
}

// MARK: - Музыка

struct MusicDashboardWidget: View {
    @EnvironmentObject var music: MusicHub
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        if let track = music.track {
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top) {
                        artwork(54)
                        Spacer()
                        Equalizer(playing: track.playing, bars: 4).frame(width: 22, height: 18).padding(.top, 7)
                        WidgetCircleButton(symbol: track.playing ? "pause.fill" : "play.fill", size: 32) { music.toggle() }
                    }
                    Spacer(minLength: 0)
                    titles(track)
                    progress(track, times: false)
                }
            case .standard, .wide:
                HStack(spacing: 16) {
                    artwork(size == .wide ? 140 : 104)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 10) {
                            WidgetCaption(track.app, icon: true)
                            Equalizer(playing: track.playing, bars: size == .wide ? 32 : 5, spacing: size == .wide ? 3 : 2)
                                .frame(width: size == .wide ? 260 : 24, height: size == .wide ? 30 : 14)
                        }
                        Spacer(minLength: 0)
                        titles(track)
                        progress(track, times: true)
                        HStack(spacing: 18) {
                            Button { music.previous() } label: { Image(systemName: "backward.fill") }
                            Button { music.toggle() } label: { Image(systemName: track.playing ? "pause.fill" : "play.fill").font(.system(size: 20)) }
                            Button { music.next() } label: { Image(systemName: "forward.fill") }
                            Spacer()
                            if size == .wide {
                                Button { music.openSource() } label: { Label("Открыть \(track.app)", systemImage: "arrow.up.right").font(Theme.text(11.5, weight: .medium)) }
                            }
                        }
                        .font(.system(size: 15))
                        .buttonStyle(.plain).foregroundStyle(palette.primary)
                    }
                }
            }
        } else {
            VStack(alignment: .leading) {
                WidgetCaption("Сейчас играет", icon: true)
                WidgetEmptyState(symbol: "music.note", text: size == .compact ? "Тишина" : "Включите музыку — здесь появятся трек и управление.")
            }
        }
    }

    private func artwork(_ side: CGFloat) -> some View {
        Group {
            if let artwork = music.artwork {
                Image(nsImage: artwork).resizable().scaledToFill()
            } else {
                Image(systemName: "music.note").font(.system(size: side * 0.32)).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).background(music.tint)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: side * 0.16, style: .continuous))
        .onTapGesture { music.openSource() }
    }

    private func titles(_ track: NowPlaying) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(track.title).font(.system(size: size == .compact ? 14 : 17, weight: .semibold, design: .rounded)).lineLimit(1)
                .foregroundStyle(palette.primary)
            Text(track.artist.isEmpty ? track.app : track.artist).font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(1)
        }
    }

    private func progress(_ track: NowPlaying, times: Bool) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let position = track.position(at: context.date)
            let fraction = track.duration.map { $0 > 0 ? position / $0 : 0 } ?? 0
            HStack(spacing: 8) {
                if times { Text(clock(position)).font(Theme.mono(9.5)).foregroundStyle(palette.tertiary) }
                GeometryReader { geo in
                    Capsule().fill(palette.field.opacity(1.8))
                        .overlay(alignment: .leading) {
                            Capsule().fill(palette.meter).frame(width: max(4, geo.size.width * fraction))
                                .shadow(color: palette.meter.opacity(0.6), radius: 4)
                                .animation(.linear(duration: 1), value: fraction)
                        }
                }
                .frame(height: 4)
                if times { Text(track.duration.map { "-" + clock($0 - position) } ?? "").font(Theme.mono(9.5)).foregroundStyle(palette.tertiary) }
            }
        }
        .frame(height: 12)
    }

    private func clock(_ seconds: Double) -> String {
        let s = max(Int(seconds), 0)
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}
