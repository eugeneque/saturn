import AppKit
import SwiftUI

/// `Saturn --snapshot <папка>` — рендерит чёлку и маскота во всех состояниях в PNG (для разработки без записи экрана).
/// `Saturn --icon <файл.png>` — иконка приложения 1024×1024.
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
                let view = NotchView(openMain: {})
                    .environmentObject(state)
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
            let view = NotchView(openMain: {})
                .environmentObject(state)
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
                let view = NotchView(openMain: {})
                    .environmentObject(state)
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

        // Глаза-звёздочки на новый трек: полный и компактный.
        let stars = HStack(spacing: 0) {
            ForEach([false, true], id: \.self) { compact in
                Canvas { ctx, size in
                    let box = CGRect(origin: .zero, size: size).insetBy(dx: compact ? 50 : 0, dy: compact ? 50 : 0)
                    var p = pose(.idle, look: CGPoint(x: 0.3, y: 0.2))
                    p.reaction = .wow
                    p.reactionK = 0.35
                    if compact { Saturn.drawCompact(ctx, in: box, pose: p) } else { Saturn.draw(ctx, in: box, pose: p) }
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
                            if compact { Saturn.drawCompact(ctx, in: box, pose: p) } else { Saturn.draw(ctx, in: box, pose: p) }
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
        let view = Canvas { ctx, size in
            // Сетка macOS: квадрат 824 в холсте 1024, мягкая тень снизу.
            let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
            var shadow = ctx
            shadow.addFilter(.shadow(color: .black.opacity(0.35), radius: 18, y: 12))
            shadow.fill(Path(roundedRect: tile, cornerRadius: 824 * 0.24, style: .continuous), with: .color(.black))
            Saturn.drawIcon(ctx, in: tile, pose: pose(.idle, look: CGPoint(x: 0.45, y: 0.1)))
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

    /// `Saturn --widgets <папка>` — все виджеты во всех размерах: по листу на стиль.
    static func widgets(to dir: URL, profiles: ProfileStore, mail: MailCenter, calendars: CalendarCenter, workspace: Workspace, hub: ActivityHub) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // Погода, курсы и новости приходят из сети — ждём их до 20 секунд.
        Task { await WeatherStore.shared.refresh() }
        Task { await RatesStore.shared.refresh() }
        Task { await NewsStore.shared.refresh() }
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline, WeatherStore.shared.forecast == nil || RatesStore.shared.rates.isEmpty || NewsStore.shared.updated == nil {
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
            event("Демо Saturn", 5, 60, "#0A84FF", link: "https://telemost.yandex.ru/j/1"),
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
