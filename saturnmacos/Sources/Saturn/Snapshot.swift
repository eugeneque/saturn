import AppKit
import SwiftUI

/// `Artifact --snapshot <папка>` — рендерит чёлку и маскота во всех состояниях в PNG (для разработки без записи экрана).
/// `Artifact --icon <файл.png>` — иконка приложения 1024×1024.
@MainActor
enum Snapshot {
    static func run(to dir: URL, hub: ActivityHub) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let moods: [ActivityHub.Mood] = [.idle, .working, .thinking, .sleeping, .happy, .listening, .vibing, .watching]
        for expanded in [false, true] {
            for mood in moods {
                let state = NotchState()
                state.notch = CGSize(width: 185, height: 32)
                state.expanded = expanded
                state.appeared = true
                state.mouse = CGPoint(x: 520, y: 140)
                // Музыка: в «вайбе» — играет, при работе агента — тоже (плеер на полке внизу), ролик — в «смотрит», иначе тишина.
                let media = mood == .vibing || mood == .watching
                let snapshotHub = ActivityHub(previewMood: media ? .idle : mood, recent: hub.recent)
                let track = mood == .watching ? previewVideo : mood == .vibing || mood == .working ? previewTrack : nil
                state.tall = mood == .working
                let view = NotchView(openMain: {}, isPreview: true)
                    .environmentObject(state)
                    .environmentObject(ClipboardShelf())
                    .environmentObject(Workspace())
                    .environmentObject(snapshotHub)
                    .environmentObject(MusicHub(preview: track))
                    .environmentObject(MeetingRecorder(preview: .idle))
                    .frame(width: NotchState.panelSize.width, height: NotchState.panelSize.height)
                    .background(Color(white: 0.85))
                let r = ImageRenderer(content: view)
                r.scale = 2
                write(r, to: dir.appendingPathComponent("\(expanded ? "expanded" : "collapsed")-\(mood.rawValue).png"))
            }
        }

        // Свёрнутая чёлка сразу после смены трека: строка с названием под ней.
        do {
            let state = NotchState()
            state.notch = CGSize(width: 185, height: 32)
            state.appeared = true
            state.banner = true
            let view = NotchView(openMain: {}, isPreview: true)
                .environmentObject(state)
                    .environmentObject(ClipboardShelf())
                    .environmentObject(Workspace())
                .environmentObject(ActivityHub(previewMood: .idle, recent: hub.recent))
                .environmentObject(MusicHub(preview: previewTrack))
                .environmentObject(MeetingRecorder(preview: .idle))
                .frame(width: NotchState.panelSize.width, height: NotchState.panelSize.height)
                .background(Color(white: 0.85))
            let r = ImageRenderer(content: view)
            r.scale = 2
            write(r, to: dir.appendingPathComponent("collapsed-banner.png"))
        }

        // Встречи: предложение записать, запись, расшифровка, готово — свёрнутая и раскрытая чёлка.
        let phases: [(String, MeetingRecorder.Phase)] = [("offer", .offer), ("recording", .recording),
                                                         ("processing", .processing), ("done", .done(page: ""))]
        for expanded in [false, true] {
            for (name, phase) in phases {
                let state = NotchState()
                state.notch = CGSize(width: 185, height: 32)
                state.appeared = true
                state.expanded = expanded
                let view = NotchView(openMain: {}, isPreview: true)
                    .environmentObject(state)
                    .environmentObject(ClipboardShelf())
                    .environmentObject(Workspace())
                    .environmentObject(ActivityHub(previewMood: .idle, recent: hub.recent))
                    .environmentObject(MusicHub(preview: nil))
                    .environmentObject(MeetingRecorder(preview: phase))
                    .frame(width: NotchState.panelSize.width, height: NotchState.panelSize.height)
                    .background(Color(white: 0.85))
                let r = ImageRenderer(content: view)
                r.scale = 2
                write(r, to: dir.appendingPathComponent("\(expanded ? "expanded" : "collapsed")-meeting-\(name).png"))
            }
        }

        // Review sheet uses the exact notch renderer, including transient reactions.
        let labels = ["Ожидание", "Работает", "Думает", "Сон", "Готово", "Слушает", "Музыка", "Видео",
                      "Удивление", "Радость", "Грусть", "Нажатие"]
        let review = VStack(alignment: .leading, spacing: 24) {
            Text("SATURN / МАСКОТ").font(.system(size: 22, weight: .medium, design: .rounded)).foregroundStyle(.white)
            Text("Реальная отрисовка шторки · состояния и реакции").foregroundStyle(.white.opacity(0.5))
            ForEach(0..<3) { row in
                HStack(spacing: 20) {
                    ForEach(0..<4) { col in
                        let index = row * 4 + col
                        VStack(spacing: 8) {
                            Canvas { ctx, size in
                                var p = pose(index < 8 ? moods[index] : .idle, look: CGPoint(x: 0.2, y: 0))
                                if index == 6 { p.beat = 0.3; p.phones = 1; p.tilt = -0.12 }
                                if index == 8 { p.reaction = .wow; p.reactionK = 0.35 }
                                if index == 9 { p.reaction = .cheer; p.reactionK = 0.35; p.tilt = -0.13 }
                                if index == 10 { p.reaction = .sad; p.reactionK = 0.35; p.tilt = 0.14 }
                                if index == 11 { p.poke = 0.3; p.squash = 0.16; p.tilt = -0.18 }
                                MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: p, mascot: .standard)
                            }.frame(width: 210, height: 180)
                            Text(labels[index]).font(.system(size: 13)).foregroundStyle(.white.opacity(0.7))
                        }
                    }
                }
            }
            HStack(spacing: 24) {
                Text("24 pt").foregroundStyle(.white.opacity(0.45))
                ForEach(moods, id: \.self) { mood in
                    Canvas { ctx, size in
                        MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: pose(mood, look: .zero), mascot: .standard, compact: true)
                    }.frame(width: 24, height: 24)
                }
            }.padding(.top, 12)
        }.padding(40).background(Color(red: 0.025, green: 0.028, blue: 0.04))
        let reviewRenderer = ImageRenderer(content: review)
        reviewRenderer.scale = 2
        write(reviewRenderer, to: dir.appendingPathComponent("mascot-states.png"))

        // Галерея конструктора: каждая фигура, цвет, лицо и аксессуар в большом и компактном виде.
        let palettes = MascotPalette.allCases.filter { $0 != .custom }
        let gallery = VStack(alignment: .leading, spacing: 18) {
            Text("SATURN / КОНСТРУКТОР МАСКОТА").font(.system(size: 22, weight: .medium, design: .rounded)).foregroundStyle(.white)
            ForEach(MascotShape.allCases) { shape in
                HStack(spacing: 6) {
                    Text(shape.title).font(.system(size: 12)).foregroundStyle(.white.opacity(0.6)).frame(width: 80, alignment: .leading)
                    ForEach(Array(palettes.enumerated()), id: \.offset) { i, palette in
                        Canvas { ctx, size in
                            var m = Mascot()
                            m.shape = shape; m.palette = palette
                            m.face = MascotFace.allCases[(i + MascotShape.allCases.firstIndex(of: shape)!) % MascotFace.allCases.count]
                            m.accessory = MascotAccessory.allCases[i % MascotAccessory.allCases.count]
                            MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: pose(.idle, look: CGPoint(x: 0.2, y: 0.1)), mascot: m)
                        }.frame(width: 96, height: 90)
                    }
                    Canvas { ctx, size in
                        var m = Mascot(); m.shape = shape
                        MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: pose(.idle, look: .zero), mascot: m, compact: true)
                    }.frame(width: 34, height: 30).background(Color.black)
                }
            }
        }.padding(40).background(Color(red: 0.025, green: 0.028, blue: 0.04))
        let galleryRenderer = ImageRenderer(content: gallery)
        galleryRenderer.scale = 2
        write(galleryRenderer, to: dir.appendingPathComponent("mascot-gallery.png"))

        // Конструктор в настройках, как его видит пользователь.
        let studio = ImageRenderer(content: MascotStudio().frame(width: 680).padding(24).background(Theme.bg))
        studio.scale = 2
        write(studio, to: dir.appendingPathComponent("mascot-studio.png"))

        // Глаза-звёздочки на новый трек: полный и компактный.
        let stars = HStack(spacing: 0) {
            ForEach([false, true], id: \.self) { compact in
                Canvas { ctx, size in
                    let box = CGRect(origin: .zero, size: size).insetBy(dx: compact ? 50 : 0, dy: compact ? 50 : 0)
                    var p = pose(.idle, look: CGPoint(x: 0.3, y: 0.2))
                    p.reaction = .wow
                    p.reactionK = 0.35
                    MascotArt.draw(ctx, in: box, pose: p, mascot: .standard, compact: compact)
                }
                .frame(width: 180, height: 180)
            }
        }
        .background(Color.black)
        let sr = ImageRenderer(content: stars)
        sr.scale = 2
        write(sr, to: dir.appendingPathComponent("mascot-stars.png"))

        // Маскот крупно: все состояния, полный и компактный, с обводкой этапа.
        let grid = VStack(spacing: 0) {
            ForEach([false, true], id: \.self) { compact in
                HStack(spacing: 0) {
                    ForEach(moods, id: \.self) { mood in
                        Canvas { ctx, size in
                            let box = CGRect(origin: .zero, size: size).insetBy(dx: compact ? 50 : 0, dy: compact ? 50 : 0)
                            var p = pose(mood, look: CGPoint(x: 0.5, y: 0.3))
                            let colors = Saturn.stageColors(mood: mood, step: "Правит код", accent: p.accent)
                            if !colors.isEmpty { p.stage = SaturnStage(u: 0.12, head: 0.4, colors: colors) }
                            if mood == .vibing { p.beat = 0.3; p.phones = 1; p.accent = RGB(MusicHub.appTint(.spotify)) }
                            if mood == .happy { p.heart = 1 }
                            MascotArt.draw(ctx, in: box, pose: p, mascot: .standard, compact: compact)
                        }
                        .frame(width: 180, height: 180)
                    }
                }
            }
        }
        .background(Color.black)
        let r = ImageRenderer(content: grid)
        r.scale = 2
        write(r, to: dir.appendingPathComponent("mascot.png"))
    }

    private static let previewTrack = NowPlaying(
        title: "Сансара", artist: "Баста", album: "", duration: 248, elapsed: 71, stamp: Date(), rate: 1, playing: true,
        app: "Spotify", bundleID: "com.spotify.client", kind: .spotify, artworkID: nil)

    private static let previewVideo = NowPlaying(
        title: "Home is not a place, it's…", artist: "Sethic", album: "", duration: 10_800, elapsed: 1128, stamp: Date(), rate: 1,
        playing: true, app: "Google Chrome", bundleID: "com.google.Chrome", kind: .browser, artworkID: nil)

    static func icon(to url: URL) {
        let view = ZStack {
            RoundedRectangle(cornerRadius: 824 * 0.24, style: .continuous)
                .fill(Color.white)
                .frame(width: 824, height: 824)
                .shadow(color: .black.opacity(0.18), radius: 18, y: 12)
            ArtifactBrandMark(size: 700, color: Color(hex: 0x202020))
        }
        .frame(width: 1024, height: 1024)
        let r = ImageRenderer(content: view)
        r.scale = 1
        write(r, to: url)
    }

    private static func pose(_ mood: ActivityHub.Mood, look: CGPoint) -> SaturnPose {
        SaturnPose(mood: mood, planet: Paint.sky.rgb!, ring: Paint.violet.rgb!,
                   accent: RGB(ActivityHub.accent(for: "claude")), t: 0.3, look: mood == .thinking ? CGPoint(x: 0.5, y: -0.7) : look,
                   spin: mood == .working ? 1.2 : 0.9)
    }

    /// `Artifact --widgets <папка>` — все виджеты во всех размерах: по листу на стиль.
    static func widgets(to dir: URL, profiles: ProfileStore, mail: MailCenter, calendars: CalendarCenter, workspace: Workspace, hub: ActivityHub) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // Погода и курсы приходят из сети — ждём их до 20 секунд.
        Task { await WeatherStore.shared.refresh() }
        Task { await RatesStore.shared.refresh() }
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline, WeatherStore.shared.forecast == nil || RatesStore.shared.rates.isEmpty {
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        }
        let cell: CGFloat = 230
        for style in DashboardWidgetStyle.allCases {
            let sheet = VStack(alignment: .leading, spacing: WidgetGrid.spacing) {
                ForEach(WidgetKind.allCases) { kind in
                    HStack(alignment: .top, spacing: WidgetGrid.spacing) {
                        ForEach(WidgetSize.allCases) { size in
                            let cols = CGFloat(size.columns)
                            WidgetCard(widget: Widget(id: kind.rawValue, kind: kind, span: size.rawValue, config: style.rawValue), size: size)
                                .frame(width: cell * cols + WidgetGrid.spacing * (cols - 1), height: WidgetGrid.rowHeight)
                        }
                    }
                }
                // Календарь ещё раз — со встречами-образцами, если своих нет.
                HStack(alignment: .top, spacing: WidgetGrid.spacing) {
                    ForEach(WidgetSize.allCases) { size in
                        let cols = CGFloat(size.columns)
                        WidgetCard(widget: Widget(id: "calendar-preview", kind: .calendar, span: size.rawValue, config: style.rawValue), size: size)
                            .frame(width: cell * cols + WidgetGrid.spacing * (cols - 1), height: WidgetGrid.rowHeight)
                    }
                }
                .environmentObject(calendars.events.isEmpty ? previewCalendar : calendars)
            }
            .padding(30)
            .background(Color(hex: 0xE9E8E4))
            .environmentObject(profiles)
            .environmentObject(profiles.library)
            .environmentObject(mail)
            .environmentObject(calendars)
            .environmentObject(workspace)
            .environmentObject(ActivityHub(previewMood: .working, recent: hub.recent))
            .environmentObject(MusicHub(preview: previewTrack))
            let r = ImageRenderer(content: sheet)
            r.scale = 1.5
            write(r, to: dir.appendingPathComponent("widgets-\(style.rawValue).png"))
        }
    }

    private static var previewCalendar: CalendarCenter {
        let cal = Calendar.current, now = Date()
        func at(_ minutes: Int) -> Date { cal.date(byAdding: .minute, value: minutes, to: now)! }
        func event(_ title: String, _ from: Int, _ length: Int, _ color: String, _ location: String = "", link: String = "") -> CalendarEvent {
            CalendarEvent(accountId: "preview", uid: title, calendar: "Работа", color: color, title: title,
                          start: at(from), end: at(from + length), allDay: false, location: location, link: link)
        }
        return CalendarCenter(preview: [
            event("Планёрка", -90, 30, "#30D158", "Переговорная 3"),
            event("Демо Artifact", 5, 60, "#0A84FF", link: "https://telemost.yandex.ru/j/1"),
            event("Ревью виджетов", 120, 30, "#FF9F0A", "Телемост", link: "https://telemost.yandex.ru/j/2"),
            event("Спринт", 200, 60, "#BF5AF2", "Видеозвонок"),
            event("Созвон с дизайном", 260, 30, "#FF453A"),
        ])
    }

    private static func write(_ r: ImageRenderer<some View>, to url: URL) {
        if let img = r.nsImage, let tiff = img.tiffRepresentation,
           let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
            try? png.write(to: url)
        }
    }
}

extension Snapshot {
    /// `Artifact --snapshot-tasks <папка>` — доска задач проекта с демо-данными (светлая и тёмная тема).
    static func tasks(to dir: URL) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-tasks-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        guard let library = try? Library(directory: tmp) else { return }
        let space = library.createSpace(name: "Миртек", type: "team")
        let project = library.createProject(space: space, name: "Тестовый проект", code: "TEST")
        _ = library.createProject(space: space, name: "Центр качества", code: "QA")
        let members = [["id": "me", "name": "Евгений Орлов", "email": "me@x"], ["id": "anna", "name": "Анна Смирнова", "email": "a@x"],
                       ["id": "ivan", "name": "Иван Петров", "email": "i@x"], ["id": "olga", "name": "Ольга Ким", "email": "o@x"]]
        let raw = try! JSONSerialization.data(withJSONObject: [space: members])
        library.setSetting("sync.members", String(decoding: raw, as: UTF8.self))
        // Настройки пользователя временно подменяем и возвращаем после рендера.
        let keys = [Sidebar.activeSpaceKey, TasksView.projectKey, TasksView.scopeKey, TasksView.viewKey]
        let saved = keys.map { AppPaths.defaults.object(forKey: $0) }
        defer { for (k, v) in zip(keys, saved) { AppPaths.defaults.set(v, forKey: k) }; try? FileManager.default.removeItem(at: tmp) }
        AppPaths.defaults.set(space, forKey: Sidebar.activeSpaceKey)
        AppPaths.defaults.set(project, forKey: TasksView.projectKey)
        AppPaths.defaults.set("all", forKey: TasksView.scopeKey)
        let day: TimeInterval = 86400
        func task(_ title: String, _ status: String, _ who: String?, notes: String = "", due: TimeInterval? = nil, prio: String = "none", tags: [String] = [], subs: (Int, Int) = (0, 0), type: String = "task", parent: Int? = nil, n: Int) {
            var t = TaskItem(id: "t\(n)", title: title)
            t.type = type; t.parentId = parent.map { "t\($0)" }
            t.status = status; t.spaceId = space; t.projectId = project; t.number = n; t.assignee = who; t.notes = notes
            t.due = due.map { Date().addingTimeInterval($0) }; t.priority = prio; t.tags = tags
            t.subtasks = (0..<subs.1).map { .init(title: "s\($0)", done: $0 < subs.0) }
            _ = library.createTask(t)
        }
        task("Согласовать ТЗ на счётчики", "todo", "anna", notes: "Заказчик просит уточнить класс точности", due: -day, prio: "high", tags: ["Тендер", "Документы"], subs: (1, 4), n: 1)
        task("Подготовить смету", "todo", nil, due: 2 * day, prio: "medium", n: 2)
        task("Сверить реестр ГРСИ", "todo", "me", tags: ["Реестр"], n: 3)
        task("Обновить лендинг продукта", "progress", "ivan", notes: "Hero-блок и форма заявки", due: day, prio: "high", tags: ["Сайт"], subs: (3, 5), n: 4)
        task("Интеграция с Bitrix", "progress", "me", due: 0, prio: "low", subs: (2, 2), n: 5)
        task("Созвон с поставщиком", "done", "olga", n: 6)
        task("Выгрузить отчёт за октябрь", "done", "anna", tags: ["Отчёты"], n: 7)
        task("Личный кабинет заказчика", "progress", "me", type: "story", n: 8)
        task("Не сохраняется фильтр реестра", "new", "ivan", prio: "high", type: "defect", parent: 8, n: 9)
        task("Требования к экспорту в Excel", "review", "olga", type: "requirement", parent: 8, n: 10)
        task("Исправить вёрстку таблицы", "fixed", "anna", type: "defect", n: 11)
        // Для планирования: даты, зависимости, версия и история закрытий.
        func plan(_ n: Int, _ a: Int?, _ b: Int, closedAgo: Int? = nil, follows: Int? = nil, createdAgo: Int = 30) {
            guard var t = library.task("t\(n)") else { return }
            let d = PlanDay.today
            t.start = a.map { PlanDay.noon(d + $0) }; t.due = PlanDay.noon(d + b)
            t.created = PlanDay.noon(d - createdAgo)
            if let c = closedAgo {
                t.history = [.init(id: "h\(n)", type: "status", at: PlanDay.noon(d - c), by: "", from: "progress", to: t.status)]
            }
            if let f = follows { t.relations = [.init(type: "follows", to: "t\(f)")] }
            library.saveTask(t)
        }
        plan(1, -3, 2, createdAgo: 40); plan(2, 3, 6, follows: 1, createdAgo: 35); plan(3, 0, 4, createdAgo: 20)
        plan(4, -6, 1, createdAgo: 25); plan(5, -2, 0, createdAgo: 12); plan(6, -20, -15, closedAgo: 14, createdAgo: 38)
        plan(7, -12, -9, closedAgo: 6, createdAgo: 33); plan(9, 1, 5, follows: 11, createdAgo: 10); plan(10, -4, 8, createdAgo: 18)
        plan(11, -5, 2, createdAgo: 22)
        let version = (Date().timeIntervalSince1970 + 12 * day) * 1000
        library.db.run("UPDATE folders SET config = ? WHERE id = ?", ["{\"versions\":[{\"id\":\"v1\",\"name\":\"1.0\",\"date\":\(version)}],"
            + "\"fields\":[{\"id\":\"os\",\"name\":\"Платформа\",\"kind\":\"list\",\"options\":[\"iOS\",\"Android\",\"Веб\"],\"types\":[\"defect\"],\"required\":true},"
            + "{\"id\":\"est\",\"name\":\"Оценка, ч\",\"kind\":\"number\"},{\"id\":\"env\",\"name\":\"Окружения\",\"kind\":\"multi\",\"options\":[\"Тест\",\"Прод\"]}],"
            + "\"categories\":[{\"id\":\"c1\",\"name\":\"Интерфейс\"}],\"typeConfig\":{\"defect\":{\"required\":[\"versionId\"]}},"
            + "\"listViews\":[{\"id\":\"f1\",\"name\":\"Открытые ошибки\",\"isDefault\":true,\"filters\":{\"types\":[\"defect\"]}},{\"id\":\"f2\",\"name\":\"Мои задачи\",\"filters\":{\"assignee\":\"me\"}}]}", project])
        library.reload()
        let presence = SpacePresence.shared
        presence.preview(space: space, [.init(userId: "anna", name: "Анна Смирнова", email: "a@x", task: ""),
                                        .init(userId: "ivan", name: "Иван Петров", email: "i@x", task: "t4"),
                                        .init(userId: "olga", name: "Ольга Ким", email: "o@x", task: "t4")])
        TasksView.rendering = true
        let account = AccountCenter()
        account.previewUser(.init(id: "me", email: "me@x", name: "Евгений Орлов", nickname: nil, onboarded: true))
        for (dark, mode) in [(false, "board"), (true, "board"), (false, "list")] {
            AppPaths.defaults.set(mode, forKey: TasksView.viewKey)
            let view = TasksView().background(Theme.surface)
            .environmentObject(library).environmentObject(Workspace()).environmentObject(account)
            .foregroundStyle(Theme.ink)
            .frame(width: 1240, height: 860)
            .environment(\.colorScheme, dark ? .dark : .light)
            let r = ImageRenderer(content: view)
            r.scale = 2
            write(r, to: dir.appendingPathComponent(mode == "list" ? "tasks-list.png" : dark ? "tasks-dark.png" : "tasks-light.png"))
        }
        AppPaths.defaults.set("list", forKey: TasksView.viewKey)
        let filtered = TasksView().background(Theme.surface)
            .environmentObject(library).environmentObject(Workspace()).environmentObject(account)
            .foregroundStyle(Theme.ink).frame(width: 1240, height: 560)
        let fr = ImageRenderer(content: filtered)
        fr.scale = 2
        write(fr, to: dir.appendingPathComponent("tasks-filters.png"))
        if var d = library.task("t9") {
            d.versionId = "v1"; d.categoryId = "c1"; d.fields = ["os": "iOS", "est": 6, "env": ["Тест", "Прод"]]
            d.history = [.init(id: "f1", type: "field", at: Date().addingTimeInterval(-3600), by: "Анна Смирнова", field: "fields.est",
                               rawFrom: "4", rawTo: "6")]
            library.saveTask(d)
            if let s = library.space(space) {
                let card = TaskDetail(taskID: "t9", space: s).background(Theme.surface)
                    .environmentObject(library).environmentObject(Workspace()).environmentObject(account).foregroundStyle(Theme.ink)
                let r = ImageRenderer(content: card)
                r.scale = 2
                write(r, to: dir.appendingPathComponent("task-detail.png"))
            }
        }
        // Вики: главная и статья.
        WikiStore.shared.preview(wikis: [["id": "w1", "spaceId": space, "projectId": project, "name": "Справочный центр", "icon": "📘",
                                          "description": "Руководства и ответы на частые вопросы по проекту."]], pages: [
            ["id": "wp1", "wikiId": "w1", "spaceId": space, "title": "Начало работы", "icon": "🚀", "label": "Руководство", "tags": ["Основы"], "sort": 1,
             "summary": "С чего начать: как устроена эта вики и где что искать.", "updated": Date().timeIntervalSince1970 * 1000 - 3_600_000,
             "updatedBy": ["name": "Анна Смирнова"], "blocks": [
                ["id": "a", "type": "text", "text": "Эта вики — **база знаний** команды. Ответы на частые вопросы — в разделе [Вопросы и ответы](wiki:wp2)."],
                ["id": "b", "type": "h2", "text": "Как устроена вики"],
                ["id": "c", "type": "bullets", "items": ["Разделы слева — страницы верхнего уровня.", "Теги помогают отфильтровать статьи."]],
                ["id": "d", "type": "callout", "tone": "tip", "text": "Ссылки на страницы добавляет кнопка «Ссылка» у блока."],
                ["id": "e", "type": "table", "header": true, "rows": [["Раздел", "Для кого"], ["Руководства", "Новые участники"], ["FAQ", "Все"]], "caption": ""],
                ["id": "f", "type": "cards", "title": "Что почитать дальше", "pages": ["wp2"]],
             ]],
            ["id": "wp2", "wikiId": "w1", "spaceId": space, "title": "Вопросы и ответы", "icon": "💬", "label": "FAQ", "tags": ["Основы"], "sort": 2,
             "summary": "Короткие ответы на частые вопросы.", "blocks": [
                ["id": "g", "type": "faq", "title": "Частые вопросы", "items": [["id": "q1", "q": "Кто может править вики?", "a": "Участники с правом записи в проект."]]]]],
            ["id": "wp3", "wikiId": "w1", "spaceId": space, "parentId": "wp1", "title": "Регламент релизов", "icon": "📦", "tags": ["Процессы"], "sort": 3,
             "summary": "Как готовим и выпускаем версии.", "blocks": []],
        ])
        for (route, name) in [(Route.wiki("w1"), "wiki-home"), (Route.wikiPage("wp1"), "wiki-article")] {
            let view = WikiRouteView(route: route).background(Theme.surface)
                .environmentObject(library).environmentObject(Workspace()).environmentObject(account)
                .foregroundStyle(Theme.ink).frame(width: 1300, height: 900)
            let r = ImageRenderer(content: view)
            r.scale = 2
            write(r, to: dir.appendingPathComponent("\(name).png"))
        }
        // Корзина проекта.
        let now = Date().timeIntervalSince1970 * 1000, dayMs = 86_400_000.0
        let trash = [
            ["id": "x1", "kind": "task", "key": "TEST-14", "title": "Убрать старый экспорт в CSV", "deletedBy": ["name": "Анна Смирнова"], "deletedAt": now - 2 * 3_600_000, "expiresAt": now + 30 * dayMs],
            ["id": "x2", "kind": "task", "key": "TEST-12", "title": "Черновик письма поставщику", "deletedBy": ["name": "Евгений Орлов"], "deletedAt": now - 3 * dayMs, "expiresAt": now + 27 * dayMs],
            ["id": "x3", "kind": "page", "key": "", "title": "Заметки со встречи", "deletedBy": ["name": "Иван Петров"], "deletedAt": now - dayMs, "expiresAt": now + 29 * dayMs],
        ].map { TrashItem($0) }
        if let pf = library.folder(project) {
            let view = TrashSheet(project: pf, preview: trash).background(Theme.surface)
                .environmentObject(account).environmentObject(SyncCenter()).foregroundStyle(Theme.ink)
            let r = ImageRenderer(content: view)
            r.scale = 2
            write(r, to: dir.appendingPathComponent("trash.png"))
        }
        let tabKey = "saturn.plan.tab", savedTab = AppPaths.defaults.object(forKey: tabKey)
        defer { AppPaths.defaults.set(savedTab, forKey: tabKey) }
        for tab in ["gantt", "forecast"] {
            AppPaths.defaults.set(tab, forKey: tabKey)
            let view = PlanningView(projectID: project).background(Theme.surface)
                .environmentObject(library).environmentObject(Workspace()).environmentObject(account)
                .foregroundStyle(Theme.ink).frame(width: 1400, height: 900)
            let r = ImageRenderer(content: view)
            r.scale = 2
            write(r, to: dir.appendingPathComponent("planning-\(tab).png"))
        }
    }
}
