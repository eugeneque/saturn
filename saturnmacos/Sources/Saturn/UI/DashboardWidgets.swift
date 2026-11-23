import SwiftUI

// Каждый виджет рисует три варианта: компактный (1×1), стандартный (2×1) и широкий (4×1).
// Высота у всех одна — 172 pt, из них 140 pt под содержимое.

// MARK: - Приветствие

struct GreetingWidget: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var hub: ActivityHub
    @EnvironmentObject var library: Library
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    private func greeting(_ now: Date) -> (String, String) {
        switch Calendar.current.component(.hour, from: now) {
        case 5..<12: return ("Доброе", "утро")
        case 12..<18: return ("Добрый", "день")
        case 18..<23: return ("Добрый", "вечер")
        default: return ("Доброй", "ночи")
        }
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let now = context.date
            let (lead, part) = greeting(now)
            let name = profiles.current.name.split(separator: " ").first.map(String.init) ?? ""
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 0) {
                    WidgetCaption(now.formatted(.dateTime.weekday(.abbreviated).day()), icon: true)
                    Spacer(minLength: 0)
                    HStack(alignment: .bottom) {
                        (Text(lead + "\n") + Text(part).italic())
                            .font(Theme.display(24)).tracking(-0.6).lineSpacing(-4)
                            .foregroundStyle(palette.primary)
                        Spacer(minLength: 0)
                        mascot.frame(width: 62, height: 62)
                    }
                }
            case .standard, .wide:
                HStack(spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        WidgetCaption(now.formatted(.dateTime.weekday(.wide).day().month(.wide)), icon: true)
                        Spacer(minLength: 0)
                        (Text(lead + " ") + Text(part).italic() + Text(name.isEmpty ? "" : ",\n\(name)"))
                            .font(Theme.display(size == .wide ? 34 : 28)).tracking(-0.8).lineLimit(2)
                            .foregroundStyle(palette.primary)
                        Text(hub.mood.line).font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(1)
                    }
                    if size == .wide {
                        Spacer(minLength: 0)
                        VStack(alignment: .leading, spacing: 4) {
                            WidgetCaption("День", trailing: "\(Int(dayProgress(now) * 100))%")
                            ZStack(alignment: .bottom) {
                                DayArc(progress: dayProgress(now)).padding(.top, 14)
                                BlinkingClock(size: 34).padding(.bottom, 2)
                            }
                        }
                        .frame(width: 290)
                    }
                    Spacer(minLength: 0)
                    mascot.frame(width: size == .wide ? 140 : 118)
                }
            }
        }
    }

    private var mascot: some View {
        SaturnView(mood: hub.mood, accent: ActivityHub.accent(for: hub.activeSource), mouse: { CGPoint(x: -10_000, y: -10_000) })
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.space))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

func dayProgress(_ date: Date) -> Double {
    let start = Calendar.current.startOfDay(for: date)
    return date.timeIntervalSince(start) / 86_400
}

// MARK: - Недавние страницы

struct RecentWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        let pages = Array(library.recent.prefix(size == .wide ? 4 : 3))
        VStack(alignment: .leading, spacing: 10) {
            WidgetCaption("Недавнее", trailing: "\(library.pages.count)", icon: true)
            if pages.isEmpty {
                WidgetEmptyState(symbol: "doc.text", text: "Страниц пока нет.")
            } else {
                switch size {
                case .compact:
                    let p = pages[0]
                    Spacer(minLength: 0)
                    Button { workspace.open(.page(p.id)) } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(p.icon.isEmpty ? "📄" : p.icon).font(.system(size: 26))
                            Text(p.displayTitle).font(.system(size: 15, weight: .semibold, design: .rounded)).lineLimit(2)
                            HStack(spacing: 5) {
                                WidgetPulse(color: palette.signal, size: 5)
                                Text(p.updated, format: .relative(presentation: .named))
                            }
                            .font(Theme.text(11, weight: .medium)).foregroundStyle(palette.icon)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).foregroundStyle(palette.primary)
                case .standard:
                    VStack(spacing: 4) {
                        ForEach(Array(pages.enumerated()), id: \.element.id) { i, p in
                            Button { workspace.open(.page(p.id)) } label: {
                                HStack(spacing: 10) {
                                    Text(p.icon.isEmpty ? "📄" : p.icon).font(.system(size: 14))
                                        .frame(width: 28, height: 28)
                                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(palette.field))
                                    Text(p.displayTitle).font(Theme.text(13, weight: .medium)).lineLimit(1)
                                    Spacer()
                                    Text(p.updated, format: .relative(presentation: .named)).font(Theme.text(11))
                                        .foregroundStyle(i == 0 ? palette.icon : palette.tertiary)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).foregroundStyle(palette.primary)
                            .widgetReveal(i)
                        }
                    }
                case .wide:
                    HStack(spacing: 10) {
                        ForEach(Array(pages.enumerated()), id: \.element.id) { i, p in
                            Button { workspace.open(.page(p.id)) } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(p.icon.isEmpty ? "📄" : p.icon).font(.system(size: 20))
                                    Spacer(minLength: 0)
                                    Text(p.displayTitle).font(Theme.text(13, weight: .semibold)).lineLimit(2)
                                    Text(p.updated, format: .relative(presentation: .named)).font(Theme.text(10.5))
                                        .foregroundStyle(i == 0 ? palette.icon : palette.tertiary)
                                }
                                .padding(11)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.field))
                                .overlay(alignment: .topTrailing) { if i == 0 { WidgetPulse(color: palette.signal, size: 6).padding(11) } }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).foregroundStyle(palette.primary)
                            .widgetReveal(i)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Быстрая запись

struct QuickNoteWidget: View {
    @EnvironmentObject var library: Library
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var text = ""
    @State private var space: String?
    @State private var saved = false

    private var target: String? { space ?? library.spaces.first?.id }
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            WidgetCaption(saved && text.isEmpty ? "Сохранено" : "Запись", trailing: empty ? nil : "\(text.count)", signal: !empty, icon: true)
            HStack(alignment: .top, spacing: 12) {
                editor
                if size == .wide {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(library.spaces.prefix(4)) { s in
                            Button { space = s.id } label: {
                                HStack(spacing: 7) {
                                    Text(s.icon.isEmpty ? "🗂" : s.icon)
                                    Text(s.name).font(Theme.text(12, weight: .medium)).lineLimit(1)
                                    Spacer(minLength: 0)
                                    if target == s.id { Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(palette.icon) }
                                }
                                .padding(.horizontal, 9).frame(height: 24)
                                .background(Capsule().fill(target == s.id ? palette.field : .clear))
                                .contentShape(Capsule())
                            }
                            .buttonStyle(.plain).foregroundStyle(palette.primary)
                        }
                    }
                    .frame(width: 190)
                }
            }
            HStack(spacing: 8) {
                if size == .standard {
                    Picker("Пространство", selection: Binding(get: { target }, set: { space = $0 })) {
                        ForEach(library.spaces) { s in Text(s.icon.isEmpty ? s.name : "\(s.icon) \(s.name)").tag(Optional(s.id)) }
                    }
                    .labelsHidden().fixedSize().tint(palette.primary)
                }
                Spacer(minLength: 0)
                if size == .compact {
                    WidgetCircleButton(symbol: "arrow.up", size: 30) { save() }.disabled(empty).opacity(empty ? 0.5 : 1)
                } else {
                    WidgetActionButton(title: "Сохранить", symbol: "arrow.down") { save() }
                        .disabled(empty).opacity(empty ? 0.6 : 1)
                        .keyboardShortcut(.return, modifiers: .command)
                }
            }
        }
    }

    private var editor: some View {
        TextEditor(text: $text)
            .font(Theme.text(13)).foregroundStyle(palette.primary)
            .scrollContentBackground(.hidden)
            .padding(.horizontal, 5).padding(.vertical, 6)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(palette.field))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(palette.meter.opacity(empty ? 0 : 0.7), lineWidth: 1.5)
                .shadow(color: palette.meter.opacity(empty ? 0 : 0.5), radius: 6)
                .animation(.easeOut(duration: 0.25), value: empty))
            .overlay(alignment: .topLeading) {
                if text.isEmpty {
                    Text(size == .compact ? "Мысль…" : "Мысль, ссылка, задача…").font(Theme.text(13)).foregroundStyle(palette.tertiary)
                        .padding(.horizontal, 10).padding(.vertical, 6).allowsHitTesting(false)
                }
            }
    }

    private func save() {
        guard let target, !empty else { return }
        let lines = text.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
        library.createPage(space: target, folder: nil, title: String(lines[0].prefix(80)),
                           content: Blocks.json(Blocks.fromMarkdown(lines.dropFirst().joined(separator: "\n"))))
        text = ""
        saved = true
    }
}

// MARK: - Почта

struct MailWidget: View {
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        if mail.accounts.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                WidgetCaption("Почта", icon: true)
                Spacer(minLength: 0)
                Text(size == .compact ? "Все ящики в одном месте" : "Подключите ящики — письма из всех адресов соберутся здесь.")
                    .font(Theme.text(12.5)).foregroundStyle(palette.secondary).lineLimit(3)
                WidgetActionButton(title: "Подключить", symbol: "arrow.right") { workspace.open(.mail) }
            }
        } else {
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("Почта", signal: mail.unread > 0, icon: true)
                    Spacer(minLength: 0)
                    WidgetNumber("\(mail.unread)", size: 46)
                    Text(plural(mail.unread, "новое письмо", "новых письма", "новых писем")).font(Theme.text(12)).foregroundStyle(palette.secondary)
                    if let m = mail.messages.first(where: { !$0.seen }) ?? mail.messages.first {
                        Text(m.fromDisplay).font(Theme.text(11.5, weight: .semibold)).foregroundStyle(palette.primary).lineLimit(1)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture { workspace.open(.mail) }
            case .standard:
                VStack(alignment: .leading, spacing: 8) {
                    WidgetCaption("Почта", trailing: mail.unread > 0 ? "\(mail.unread) новых" : nil, signal: mail.unread > 0, icon: true)
                    messages(3, snippets: false)
                }
            case .wide:
                HStack(spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        WidgetCaption("Почта", signal: mail.unread > 0, icon: true)
                        Spacer(minLength: 0)
                        WidgetNumber("\(mail.unread)", size: 54)
                        Text(plural(mail.unread, "новое", "новых", "новых") + " · \(mail.accounts.count) " +
                             plural(mail.accounts.count, "ящик", "ящика", "ящиков"))
                            .font(Theme.text(12)).foregroundStyle(palette.secondary)
                    }
                    .frame(width: 170, alignment: .leading)
                    messages(4, snippets: true)
                }
            }
        }
    }

    private func messages(_ count: Int, snippets: Bool) -> some View {
        VStack(spacing: 3) {
            ForEach(Array(mail.messages.prefix(count).enumerated()), id: \.element.id) { i, m in
                Button { mail.selected = m.id; workspace.open(.mail) } label: {
                    HStack(spacing: 9) {
                        if m.seen { Circle().fill(.clear).frame(width: 6, height: 6) } else { WidgetPulse(color: palette.signal, size: 6) }
                        Text(m.fromDisplay).font(Theme.text(12.5, weight: m.seen ? .regular : .semibold)).lineLimit(1)
                            .frame(width: snippets ? 150 : 120, alignment: .leading)
                        Text(m.subject).font(Theme.text(12.5)).foregroundStyle(palette.secondary).lineLimit(1)
                        if snippets {
                            Text(m.snippet).font(Theme.text(12)).foregroundStyle(palette.tertiary).lineLimit(1)
                        }
                        Spacer(minLength: 4)
                        Text(m.date, format: .relative(presentation: .named)).font(Theme.text(10.5)).foregroundStyle(palette.tertiary)
                    }
                    .frame(height: 26).contentShape(Rectangle())
                }
                .buttonStyle(.plain).foregroundStyle(palette.primary)
                .widgetReveal(i)
            }
            if mail.messages.isEmpty { Text("Писем пока нет.").font(Theme.text(12.5)).foregroundStyle(palette.secondary) }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

// MARK: - Пространства

struct SpacesWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        let counts = Dictionary(grouping: library.pages, by: \.spaceId).mapValues(\.count)
        let top = max(counts.values.max() ?? 1, 1)
        VStack(alignment: .leading, spacing: 10) {
            WidgetCaption("Пространства", trailing: size == .compact ? nil : "\(library.spaces.count)", icon: true)
            switch size {
            case .compact:
                Spacer(minLength: 0)
                WidgetNumber("\(library.spaces.count)", size: 46)
                HStack(spacing: -6) {
                    ForEach(Array(library.spaces.prefix(5).enumerated()), id: \.element.id) { i, s in
                        Button { workspace.open(.space(s.id)) } label: {
                            Text(s.icon.isEmpty ? "🗂" : s.icon).font(.system(size: 14))
                                .frame(width: 30, height: 30)
                                .background(Circle().fill(Color(hex: 0x2C2C30)))
                                .overlay(Circle().strokeBorder(palette.meter.opacity(i == 0 ? 0.9 : 0), lineWidth: 1.5))
                                .overlay(Circle().strokeBorder(Color(hex: 0x151517), lineWidth: 2).padding(-2))
                        }
                        .buttonStyle(.plain).help(s.name)
                        .widgetReveal(i)
                    }
                }
            case .standard:
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(Array(library.spaces.prefix(4).enumerated()), id: \.element.id) { i, s in
                        let n = counts[s.id] ?? 0
                        Button { workspace.open(.space(s.id)) } label: {
                            HStack(spacing: 9) {
                                Text(s.icon.isEmpty ? "🗂" : s.icon).font(.system(size: 16))
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(s.name).font(Theme.text(12.5, weight: .semibold)).lineLimit(1)
                                    ShareBar(fraction: Double(n) / Double(top))
                                }
                                Text("\(n)").font(Theme.mono(10.5)).foregroundStyle(palette.icon)
                            }
                            .padding(.horizontal, 10).frame(height: 44)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(palette.field))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).foregroundStyle(palette.primary)
                        .widgetReveal(i)
                    }
                }
            case .wide:
                HStack(spacing: 8) {
                    ForEach(Array(library.spaces.prefix(6).enumerated()), id: \.element.id) { i, s in
                        let n = counts[s.id] ?? 0
                        Button { workspace.open(.space(s.id)) } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(alignment: .top) {
                                    Text(s.icon.isEmpty ? "🗂" : s.icon).font(.system(size: 22))
                                    Spacer()
                                    WidgetNumber("\(n)", size: 22)
                                }
                                Spacer(minLength: 0)
                                Text(s.name).font(Theme.text(13, weight: .semibold)).lineLimit(1)
                                ShareBar(fraction: Double(n) / Double(top))
                            }
                            .padding(11)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.field))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).foregroundStyle(palette.primary)
                        .widgetReveal(i)
                    }
                }
            }
        }
    }
}

// MARK: - Календарь

/// В духе календаря Apple: красное название месяца, сетка с приглушёнными выходными и кружком «сегодня»;
/// рядом — крупная дата и встречи дня с цветной чертой календаря.
struct CalendarWidget: View {
    @EnvironmentObject var calendars: CalendarCenter
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        TimelineView(.everyMinute) { context in
            let now = context.date
            switch size {
            case .compact:
                MonthGrid(today: now, number: 11, row: 16.5, mark: 20)
            case .standard:
                HStack(alignment: .top, spacing: 20) {
                    dayColumn(now)
                    MonthGrid(today: now, number: 11.5, row: 16.5, mark: 20).frame(width: 196)
                }
            case .wide:
                HStack(alignment: .top, spacing: 22) {
                    headline(now).frame(width: 196, alignment: .leading)
                    todayGrid(now)
                    MonthGrid(today: now, number: 11.5, row: 16.5, mark: 20).frame(width: 206)
                }
            }
        }
    }

    // MARK: Стандартный: день и его встречи

    private func dayColumn(_ now: Date) -> some View {
        // Сначала то, что ещё впереди; прошедшие — только если больше ничего нет.
        let all = calendars.events(on: now)
        let ahead = all.filter { $0.end > now || $0.allDay }
        let today = ahead.isEmpty ? all : ahead
        return VStack(alignment: .leading, spacing: 0) {
            Text(now.formatted(.dateTime.weekday(.wide)).uppercased())
                .font(Theme.text(12, weight: .semibold)).tracking(0.4).foregroundStyle(palette.signal)
            Text(now.formatted(.dateTime.day()))
                .font(.system(size: 50, weight: .light)).foregroundStyle(palette.primary)
                .padding(.top, -4)
            Spacer(minLength: 4)
            if today.isEmpty {
                Text("Нет событий сегодня").font(Theme.text(13.5)).foregroundStyle(palette.secondary).lineLimit(1)
                if let next = calendars.upcoming(from: now, limit: 1).first {
                    Text("Дальше: " + when(next, now: now) + " · " + next.title)
                        .font(Theme.text(11)).foregroundStyle(palette.tertiary).lineLimit(1).padding(.top, 3)
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(today.prefix(2).enumerated()), id: \.element.id) { i, e in
                        eventRow(e, now: now, compact: true).widgetReveal(i)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: Широкий: ближайшая встреча, встречи дня и месяц

    private func headline(_ now: Date) -> some View {
        let next = calendars.upcoming(from: now, limit: 4).first { !$0.allDay }
        return VStack(alignment: .leading, spacing: 0) {
            Text(now.formatted(.dateTime.weekday(.wide).day().month(.wide)).prefix(1).uppercased()
                 + now.formatted(.dateTime.weekday(.wide).day().month(.wide)).dropFirst())
                .font(Theme.text(11.5, weight: .medium)).foregroundStyle(palette.secondary).lineLimit(1)
            Spacer(minLength: 6)
            if let next {
                let live = next.start <= now
                Text(live ? "Идёт встреча" : "Следующая встреча")
                    .font(Theme.text(19, weight: .semibold)).foregroundStyle(palette.primary)
                Text(live ? "до " + next.end.formatted(.dateTime.hour().minute()) : countdown(next.start, now: now))
                    .font(Theme.text(19, weight: .semibold)).foregroundStyle(palette.signal).lineLimit(1)
                Text(next.title).font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(1).padding(.top, 3)
                Spacer(minLength: 8)
                if let url = URL(string: next.link), !next.link.isEmpty {
                    Button { NSWorkspace.shared.open(url) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "video.fill").font(.system(size: 10.5))
                            Text("Подключиться").font(Theme.text(12, weight: .semibold))
                        }
                        .foregroundStyle(Color(hex: 0x111113))
                        .padding(.horizontal, 13).frame(height: 28)
                        .background(Capsule().fill(.white))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain).help(next.link)
                }
            } else {
                Text(now.formatted(.dateTime.day()))
                    .font(.system(size: 54, weight: .light)).foregroundStyle(palette.primary)
                Text("Встреч не запланировано").font(Theme.text(12.5)).foregroundStyle(palette.secondary)
            }
        }
        .frame(maxHeight: .infinity, alignment: .topLeading)
    }

    /// Встречи дня плиткой 2×2; если сегодня пусто — ближайшие дни.
    private func todayGrid(_ now: Date) -> some View {
        let today = calendars.events(on: now)
        let items = today.isEmpty ? calendars.upcoming(from: now, limit: 4) : Array(today.prefix(4))
        let more = today.count - items.count
        return VStack(alignment: .leading, spacing: 8) {
            Text(today.isEmpty ? "Ближайшие" : "Сегодня" + (more > 0 ? " · ещё \(more)" : ""))
                .font(Theme.text(11.5, weight: .medium)).foregroundStyle(palette.secondary)
            if items.isEmpty {
                Text("Свободный день").font(Theme.text(14)).foregroundStyle(palette.tertiary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], alignment: .leading, spacing: 10) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { i, e in
                        eventRow(e, now: now, compact: false, showDay: today.isEmpty).widgetReveal(i)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// Цветная черта календаря, название, место и время; по клику — ссылка на встречу.
    private func eventRow(_ e: CalendarEvent, now: Date, compact: Bool, showDay: Bool = false) -> some View {
        let past = e.end <= now && !e.allDay
        let live = !e.allDay && e.start <= now && e.end > now
        let range = e.allDay ? "весь день"
            : e.start.formatted(.dateTime.hour().minute()) + "–" + e.end.formatted(.dateTime.hour().minute())
        let time = showDay ? when(e, now: now) : range
        return Button {
            // Событие из заметки или встречи открывает свою страницу, остальные — ссылку на звонок.
            if !e.pageID.isEmpty { calendars.openPage(e.pageID) }
            else if let url = URL(string: e.link), !e.link.isEmpty { NSWorkspace.shared.open(url) }
        } label: {
            HStack(alignment: .top, spacing: 8) {
                Capsule().fill(e.tint ?? palette.meter).frame(width: 3)
                VStack(alignment: .leading, spacing: 1) {
                    Text(e.title).font(Theme.text(compact ? 12.5 : 13, weight: .semibold)).foregroundStyle(palette.primary).lineLimit(1)
                    if compact {
                        Text(time).font(Theme.text(11)).foregroundStyle(live ? palette.signal : palette.secondary).lineLimit(1)
                    } else {
                        Text(place(e)).font(Theme.text(11)).foregroundStyle(palette.tertiary).lineLimit(1)
                        Text(live ? "Сейчас · до " + e.end.formatted(.dateTime.hour().minute()) : time)
                            .font(Theme.text(11, weight: .medium)).foregroundStyle(live ? palette.signal : palette.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .fixedSize(horizontal: false, vertical: true)
            .opacity(past ? 0.45 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(!e.pageID.isEmpty ? "Открыть заметку" : e.link.isEmpty ? e.calendar : "Открыть встречу")
    }

    /// «Телемост», «Переговорная 3», «Видеозвонок» или название календаря.
    private func place(_ e: CalendarEvent) -> String {
        if !e.location.isEmpty, e.location != e.link { return e.location }
        return e.link.isEmpty ? e.calendar : "Видеозвонок"
    }

    /// «через 5 мин», «через 1 ч 20 мин», «в 14:00», «завтра в 10:30», «пт, 31 окт. в 9:00».
    private func countdown(_ start: Date, now: Date) -> String {
        let minutes = Int((start.timeIntervalSince(now) / 60).rounded(.up))
        if minutes < 60 { return "через \(max(minutes, 1)) мин" }
        if minutes < 180 { return "через \(minutes / 60) ч" + (minutes % 60 == 0 ? "" : " \(minutes % 60) мин") }
        let cal = Calendar.current
        let time = start.formatted(.dateTime.hour().minute())
        if cal.isDate(start, inSameDayAs: now) { return "в " + time }
        if cal.isDateInTomorrow(start) { return "завтра в " + time }
        return start.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)) + " в " + time
    }

    /// «Сейчас», «14:00», «завтра 10:30», «пт 9:00», «весь день».
    private func when(_ e: CalendarEvent, now: Date) -> String {
        let cal = Calendar.current
        if !e.allDay, e.start <= now, e.end > now { return "Сейчас" }
        let day: String
        if cal.isDate(e.start, inSameDayAs: now) { day = "" }
        else if cal.isDateInTomorrow(e.start) { day = "завтра" }
        else { day = e.start.formatted(.dateTime.weekday(.abbreviated).day()) }
        let time = e.allDay ? "весь день" : e.start.formatted(.dateTime.hour().minute())
        return day.isEmpty ? time : day + " " + time
    }
}

/// Сетка месяца как у Apple: название месяца цветом сигнала, выходные приглушены, сегодня — в кружке.
private struct MonthGrid: View {
    @Environment(\.widgetPalette) private var palette
    let today: Date
    var number: CGFloat
    var row: CGFloat
    var mark: CGFloat

    var body: some View {
        let cal = Calendar.current
        let start = cal.dateInterval(of: .month, for: today)!.start
        let days = cal.range(of: .day, in: .month, for: today)!.count
        // Понедельник — первый день недели.
        let lead = (cal.component(.weekday, from: start) + 5) % 7
        let todayN = cal.component(.day, from: today)
        let weeks = (lead + days + 6) / 7
        VStack(alignment: .leading, spacing: 3) {
            Text(today.formatted(.dateTime.month(.wide)).uppercased())
                .font(Theme.text(12, weight: .semibold)).tracking(0.4).foregroundStyle(palette.signal)
                .padding(.leading, 4)
            VStack(spacing: 0) {
                week { col in
                    Text(["П", "В", "С", "Ч", "П", "С", "В"][col])
                        .font(Theme.text(number - 1.5, weight: .semibold))
                        .foregroundStyle(col >= 5 ? palette.tertiary : palette.secondary)
                }
                ForEach(0..<weeks, id: \.self) { w in
                    week { col in
                        let d = w * 7 + col - lead + 1
                        if d >= 1, d <= days {
                            Text("\(d)")
                                .font(Theme.text(number, weight: d == todayN ? .bold : .medium))
                                .monospacedDigit()
                                .foregroundStyle(d == todayN ? (palette.style == .monochrome ? .white : palette.accentForeground)
                                                 : col >= 5 ? palette.tertiary : palette.primary)
                                .background {
                                    if d == todayN { TodayMark(color: palette.signal).frame(width: mark, height: mark) }
                                }
                        } else {
                            Color.clear
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func week(@ViewBuilder _ cell: @escaping (Int) -> some View) -> some View {
        HStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { col in
                cell(col).frame(maxWidth: .infinity).frame(height: row)
            }
        }
    }
}

/// Сегодняшний день в сетке месяца: кружок цвета сигнала с расходящимся кольцом.
private struct TodayMark: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let color: Color
    @State private var pulse = false

    var body: some View {
        Circle().fill(color)
            .background(Circle().stroke(color, lineWidth: 1.5).scaleEffect(pulse ? 1.7 : 1).opacity(pulse ? 0 : 0.7))
            .shadow(color: color.opacity(0.6), radius: 4)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
            }
    }
}

// MARK: - Artifact

struct SaturnWidget: View {
    @EnvironmentObject var hub: ActivityHub
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        let mascot = SaturnView(mood: hub.mood, accent: ActivityHub.accent(for: hub.activeSource), mouse: { CGPoint(x: -10_000, y: -10_000) })
        switch size {
        case .compact:
            ZStack(alignment: .bottomLeading) {
                Theme.space
                mascot.padding(.bottom, 18)
                VStack(alignment: .leading, spacing: 2) {
                    WidgetCaption("Artifact", signal: hub.task != nil, icon: true)
                    Text(hub.mood.line).font(Theme.text(11.5)).foregroundStyle(palette.secondary).lineLimit(1)
                }
                .padding(14)
            }
        case .standard, .wide:
            HStack(spacing: 0) {
                mascot
                    .frame(width: size == .wide ? 230 : 170)
                    .background(Theme.space)
                VStack(alignment: .leading, spacing: 8) {
                    WidgetCaption("Artifact", trailing: hub.activeSource, signal: hub.task != nil, icon: true)
                    Spacer(minLength: 0)
                    Text(hub.mood.line).font(.system(size: 17, weight: .semibold, design: .rounded)).foregroundStyle(palette.primary).lineLimit(2)
                    if let task = hub.task {
                        SegmentBar(progress: min(Double(hub.toolCount) / 30, 1), segments: 16, height: 6, live: true)
                        Text(task).font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(size == .wide ? 1 : 2)
                        HStack(spacing: 8) {
                            if !hub.step.isEmpty { Text(hub.step).lineLimit(1) }
                            Spacer(minLength: 0)
                            Text("\(hub.toolCount) шаг.").monospacedDigit()
                        }
                        .font(Theme.mono(10)).foregroundStyle(palette.tertiary)
                    } else {
                        Text("Агент свободен").font(Theme.text(12)).foregroundStyle(palette.secondary)
                    }
                }
                .padding(16)
                if size == .wide {
                    VStack(alignment: .leading, spacing: 6) {
                        WidgetCaption("Журнал")
                        ForEach(hub.recent.suffix(4).reversed()) { e in
                            HStack(spacing: 8) {
                                Circle().fill(ActivityHub.accent(for: e.source)).frame(width: 6, height: 6)
                                Text(e.text).font(Theme.text(11.5)).foregroundStyle(palette.secondary).lineLimit(1)
                                Spacer(minLength: 0)
                                Text(e.ts, format: .dateTime.hour().minute()).font(Theme.mono(9.5)).foregroundStyle(palette.tertiary)
                            }
                        }
                        if hub.recent.isEmpty { Text("Пока тихо.").font(Theme.text(11.5)).foregroundStyle(palette.tertiary) }
                        Spacer(minLength: 0)
                    }
                    .padding(16)
                    .frame(width: 320)
                }
            }
        }
    }
}

// MARK: - Статистика

struct StatsWidget: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var mail: MailCenter
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    /// Сколько страниц правили в каждый из последних `days` дней; последний — сегодня.
    private func activity(days: Int) -> [Int] {
        let cal = Calendar.current
        let today = cal.startOfDay(for: Date())
        return (0..<days).reversed().map { back in
            let day = cal.date(byAdding: .day, value: -back, to: today)!
            return library.pages.filter { cal.isDate($0.updated, inSameDayAs: day) }.count
        }
    }

    private func labels(days: Int) -> [String] {
        let cal = Calendar.current
        let today = Date()
        return (0..<days).reversed().map { back in
            let d = cal.date(byAdding: .day, value: -back, to: today)!
            return String(d.formatted(.dateTime.weekday(.narrow)))
        }
    }

    var body: some View {
        switch size {
        case .compact:
            VStack(alignment: .leading, spacing: 6) {
                WidgetCaption("Страниц", icon: true)
                WidgetNumber("\(library.pages.count)", size: 40)
                WidgetBars(values: activity(days: 7))
            }
        case .standard:
            HStack(spacing: 18) {
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("База", icon: true)
                    Spacer(minLength: 0)
                    WidgetNumber("\(library.pages.count)", size: 46)
                    Text(plural(library.pages.count, "страница", "страницы", "страниц") + " · \(library.folders.count) " +
                         plural(library.folders.count, "папка", "папки", "папок"))
                        .font(Theme.text(11.5)).foregroundStyle(palette.secondary).lineLimit(1)
                }
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("7 дней")
                    WidgetBars(values: activity(days: 7), labels: labels(days: 7))
                }
            }
        case .wide:
            let words = library.db.query("SELECT plain FROM pages") { $0.text(0) }
                .reduce(0) { $0 + $1.split(whereSeparator: \.isWhitespace).count }
            let items: [(String, Int)] = [("Страниц", library.pages.count), ("Папок", library.folders.count),
                                          ("Слов", words), ("Писем", mail.messages.count)]
            HStack(spacing: 20) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                    VStack(alignment: .leading, spacing: 6) {
                        WidgetCaption(item.0, icon: i == 0)
                        Spacer(minLength: 0)
                        WidgetNumber(item.1 >= 10_000 ? "\(item.1 / 1000)K" : "\(item.1)", size: 34,
                                     color: i == 0 ? nil : palette.primary)
                    }
                    .frame(width: 84, alignment: .leading)
                    .widgetReveal(i)
                }
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("12 недель", trailing: "\(activity(days: 7).reduce(0, +)) за неделю")
                    HeatGrid(values: activity(days: 84))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
    }
}
