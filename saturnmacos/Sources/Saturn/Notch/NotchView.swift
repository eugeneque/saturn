import SwiftUI
import UniformTypeIdentifiers

struct NotchShape: Shape {
    var flare: CGFloat
    var bottomRadius: CGFloat

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(flare, bottomRadius) }
        set { flare = newValue.first; bottomRadius = newValue.second }
    }

    func path(in r: CGRect) -> Path {
        let t = flare, b = min(bottomRadius, r.height / 2)
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.minX + t, y: r.minY + t), control: CGPoint(x: r.minX + t, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + t, y: r.maxY - b))
        p.addQuadCurve(to: CGPoint(x: r.minX + t + b, y: r.maxY), control: CGPoint(x: r.minX + t, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - t - b, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.maxX - t, y: r.maxY - b), control: CGPoint(x: r.maxX - t, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - t, y: r.minY + t))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.maxX - t, y: r.minY))
        p.closeSubpath()
        return p
    }
}

/// Появление/исчезновение содержимого: размытие + прозрачность + лёгкий масштаб от верхнего края.
private struct BlurFade: ViewModifier {
    let radius: CGFloat
    let opacity: Double
    let scale: CGFloat

    func body(content: Content) -> some View {
        content
            .blur(radius: radius)
            .opacity(opacity)
            .scaleEffect(scale, anchor: .top)
    }
}

private extension AnyTransition {
    static func blurFade(delay: Double) -> AnyTransition {
        .asymmetric(
            insertion: .modifier(active: BlurFade(radius: 10, opacity: 0, scale: 0.94),
                                 identity: BlurFade(radius: 0, opacity: 1, scale: 1))
                .animation(.smooth(duration: 0.42).delay(delay)),
            removal: .modifier(active: BlurFade(radius: 6, opacity: 0, scale: 0.97),
                               identity: BlurFade(radius: 0, opacity: 1, scale: 1))
                .animation(.easeOut(duration: 0.14)))
    }
}

struct NotchView: View {
    @EnvironmentObject var state: NotchState
    @EnvironmentObject var clipboard: ClipboardShelf
    @EnvironmentObject var hub: ActivityHub
    @EnvironmentObject var music: MusicHub
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var workspace: Workspace
    @AppStorage(Mascot.key) private var mascot = Mascot.standard
    var openMain: () -> Void
    var openInbox: () -> Void = {}
    var openMascot: () -> Void = {}
    var isPreview = false
    /// Номер показа строки с треком: старый таймер не прячет новую строку.
    @State private var bannerToken = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Слоты быстрых действий справа в раскрытой чёлке; пустые — заготовка под будущие шорткаты.
    private var shortcuts: [Shortcut] {
        [Shortcut(symbol: "books.vertical.fill", title: "Saturn", action: openMain),
         Shortcut(symbol: "square.and.pencil", title: "Новая страница", action: openInbox),
         Shortcut(symbol: meetings.isRecording ? "stop.circle.fill" : "record.circle",
                  title: meetings.isRecording ? "Остановить запись" : "Записать встречу", action: meetings.toggle)]
    }

    /// Агент свободен, а звук играет: из музыкального сервиса — Saturn надевает наушники и качается, из браузера — смотрит.
    private var mood: ActivityHub.Mood {
        // Агент свободен, а идёт встреча — Saturn слушает её, потом думает над расшифровкой.
        if meetings.isRecording { return .listening }
        if meetings.phase == .processing { return .thinking }
        if case .done = meetings.phase { return .happy }
        guard music.isPlaying, hub.mood == .idle || hub.mood == .sleeping, let t = music.track else { return hub.mood }
        return t.isMusic ? .vibing : .watching
    }
    /// Настроение задаёт плеер, а не агент.
    private var media: Bool { mood == .vibing || mood == .watching }
    private var accent: Color { media ? music.tint : ActivityHub.accent(for: hub.activeSource) }
    /// Темп для маскота, пока играет музыка (под видео наушники не нужны).
    private var bpm: Double? { music.isPlaying && music.track?.isMusic == true ? music.track?.bpm : nil }
    /// На смену трека — новая «комета» по контуру.
    private var stage: String { media ? music.track?.title ?? "" : hub.step }
    /// Агент работает, а плеер есть — плеер уезжает на полку внизу.
    private var shelf: Bool { hub.mood.isBusy && music.track != nil }
    /// Карточка встречи в раскрытой чёлке; идущая запись не прячет задачу агента — о ней скажет шапка.
    private var showsMeeting: Bool {
        meetings.phase != .idle && !(meetings.isRecording && hub.mood.isBusy)
    }
    private var trackKey: String? { music.track.map { $0.title + "\u{1}" + $0.artist } }

    private func saturn(compact: Bool) -> some View {
        SaturnView(mood: mood, accent: accent, stage: stage, mouse: { state.mouse }, onPoke: hub.poke, compact: compact,
                   music: bpm, reaction: music.reaction, reactionID: music.reactionID,
                   greetingStarted: state.greeting ? state.greetingStarted : nil)
            .help("\(mascot.displayName). Правый клик — форма, цвет и конструктор")
            .accessibilityLabel("Маскот \(mascot.displayName)")
            .contextMenu {
                Menu("Форма") {
                    ForEach(MascotShape.allCases) { shape in
                        Button("\(mascot.shape == shape ? "✓ " : "")\(shape.title)") { mascot.shape = shape }
                    }
                }
                Menu("Цвет") {
                    ForEach(MascotPalette.allCases.filter { $0 != .custom }) { palette in
                        Button("\(mascot.palette == palette ? "✓ " : "")\(palette.title)") { mascot.palette = palette }
                    }
                }
                Menu("Аксессуар") {
                    ForEach(MascotAccessory.allCases) { item in
                        Button("\(mascot.accessory == item ? "✓ " : "")\(item.title)") { mascot.accessory = item }
                    }
                }
                Divider()
                Button("Поздороваться") { replayGreeting() }
                Button("Случайный маскот") { let name = mascot.name; mascot = .random(); mascot.name = name }
                Button("Открыть конструктор…") { openMascot() }
            }
    }

    var body: some View {
        let size = state.visibleSize
        let shape = NotchShape(flare: NotchState.flare, bottomRadius: state.expanded || state.greeting ? 30 : state.prompt ? 18 : state.banner ? 14 : state.hovering ? 12 : 10)
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                if state.appeared {
                    if state.expanded {
                        expanded.transition(.blurFade(delay: 0.08))
                    } else if state.greeting {
                        greeting.transition(.blurFade(delay: 0.12))
                    } else {
                        collapsed.transition(.blurFade(delay: 0.05))
                    }
                }
            }
            .frame(width: size.width, height: size.height, alignment: .top)
            .background(shape.fill(Color.black))
            .overlay(alignment: .topLeading) {
                // One persistent canvas travels with the shell; opening never resets its physics or beat.
                saturn(compact: !state.expanded && !state.greeting)
                    .frame(width: state.expanded || state.greeting ? 144 : NotchState.ear,
                           height: state.expanded || state.greeting ? 132 : state.notch.height)
                    .offset(x: mascotOrigin.x, y: mascotOrigin.y)
                    .opacity(state.appeared ? 1 : 0)
            }
            .clipShape(shape)
            .onDrop(of: [UTType.fileURL.identifier], isTargeted: Binding(get: { state.draggingFile }, set: { targeted in
                if targeted {
                    state.draggingFile = true
                    withAnimation(NotchMotion.open) { state.finishGreeting(); state.expanded = true }
                }
            })) { providers in
                clipboard.accept(providers)
            }
            .background(
                shape.fill(Color.black)
                    .shadow(color: accent.opacity(state.expanded && (mood.isBusy || media) ? 0.3 : 0),
                            radius: 22, y: 4)
                    .shadow(color: .black.opacity(state.expanded ? 0.55 : 0), radius: 16, y: 8)
            )
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .coordinateSpace(name: "notch")
        .transaction { if reduceMotion { $0.animation = nil } }
        .onChange(of: clipboard.clips.isEmpty, initial: true) { _, empty in
            withAnimation(NotchMotion.open) { state.clipboardVisible = !empty }
        }
        .onChange(of: shelf, initial: true) { _, on in
            withAnimation(NotchMotion.open) { state.tall = on }
        }
        .onChange(of: meetings.phase, initial: true) { _, phase in
            let show: Bool
            switch phase {
            case .offer, .processing, .done, .failed: show = true
            case .idle, .recording: show = false
            }
            withAnimation(NotchMotion.open) {
                state.prompt = show
                if show || meetings.isRecording { state.finishGreeting() }
            }
        }
        .onChange(of: trackKey) { old, new in
            guard old != nil, new != nil, music.isPlaying else { return }
            showBanner()
        }
        .onChange(of: hub.mood) { _, mood in
            if mood.isBusy { withAnimation(NotchMotion.close) { state.finishGreeting() } }
        }
        .onChange(of: state.greetingStarted) { _, date in
            if date != nil && (hub.mood.isBusy || meetings.phase != .idle) {
                withAnimation(NotchMotion.close) { state.finishGreeting() }
            }
        }
        .task(id: state.greetingStarted) {
            guard let started = state.greetingStarted, !isPreview else { return }
            let remaining = max(0, CompanionGreeting.duration - Date().timeIntervalSince(started))
            do { try await Task.sleep(for: .seconds(remaining)) } catch { return }
            withAnimation(NotchMotion.close) { state.finishGreeting() }
        }
    }

    private var mascotOrigin: CGPoint {
        if state.greeting { return CGPoint(x: 42, y: state.notch.height + 8) }
        if state.expanded { return CGPoint(x: 17, y: state.notch.height + 1) }
        return CGPoint(x: NotchState.flare + (state.visibleSize.width - state.collapsedSize.width) / 2, y: 0)
    }

    private func replayGreeting() {
        withAnimation(NotchMotion.open) {
            state.expanded = false
            state.greet()
        }
    }

    private var greeting: some View {
        VStack(spacing: 0) {
            HStack {
                Text(mascot.displayName)
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                Spacer(minLength: state.notch.width)
                Image(systemName: "sparkle")
                    .font(.system(size: 11, weight: .medium))
            }
            .foregroundStyle(.white.opacity(0.55))
            .padding(.horizontal, 26)
            .frame(height: state.notch.height)
            HStack(spacing: 18) {
                Color.clear.frame(width: 150, height: 132)
                VStack(alignment: .leading, spacing: 8) {
                    Text(CompanionGreeting.salutation(at: state.greetingStarted ?? Date()))
                        .font(.system(size: 23, weight: .semibold, design: .rounded))
                        .foregroundStyle(Color(red: 0.97, green: 0.95, blue: 0.91))
                    Text("Готов к работе.")
                        .font(.system(size: 12, design: .rounded))
                        .foregroundStyle(.white.opacity(0.52))
                        .fixedSize(horizontal: false, vertical: true)

                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 28)
        }
        .background(ambient)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(CompanionGreeting.salutation()). Нажмите, чтобы открыть шторку.")
    }

    private var ambient: some View {
        AssistantBackdrop(greetingStarted: state.greetingStarted)
    }

    /// Свёрнутая чёлка вытягивается вниз со строкой трека и через несколько секунд втягивается обратно.
    private func showBanner() {
        bannerToken += 1
        let token = bannerToken
        withAnimation(NotchMotion.open) { state.banner = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5.5) {
            guard token == bannerToken else { return }
            withAnimation(NotchMotion.close) { state.banner = false }
        }
    }

    private var collapsed: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Color.clear
                    .frame(width: NotchState.ear, height: state.notch.height)
                Spacer(minLength: state.notch.width)
                Group {
                    if meetings.isRecording, let started = meetings.started {
                        RecGlyph(started: started)
                    } else if !mood.isBusy, let track = music.track {
                        MusicGlyph(artwork: music.artwork, tint: music.tint, kind: track.kind, playing: track.playing)
                    } else {
                        ActivityGlyph(mood: mood, accent: accent)
                    }
                }
                .frame(width: NotchState.ear, height: state.notch.height)
            }
            if state.prompt {
                MeetingPrompt()
                    .frame(height: NotchState.promptHeight - 4)
                    .transition(.blurFade(delay: 0.08))
            } else if state.banner, let track = music.track {
                TrackBanner(title: track.title, artist: track.artist.isEmpty ? track.app : track.artist, tint: music.tint)
                    .frame(height: NotchState.bannerHeight - 4)
                    .padding(.horizontal, 12)
                    .transition(.blurFade(delay: 0.08))
            }
            if let clip = clipboard.clips.first {
                TrackBanner(title: clip.text.replacingOccurrences(of: "\n", with: " "), artist: "Скопировано", tint: .cyan)
                    .id(clip.id)
                    .frame(height: NotchState.bannerHeight - 4)
                    .padding(.horizontal, 12)
                    .accessibilityLabel("Скопировано: \(clip.text)")
            }
        }
        .padding(.horizontal, NotchState.flare)
        .frame(height: state.visibleSize.height, alignment: .top)
    }

    private var expanded: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            HStack(alignment: .center, spacing: 18) {
                Color.clear.frame(width: 124, height: 120)
                Group {
                    if showsMeeting { MeetingCard() }
                    else if hub.mood.isBusy { taskInfo }
                    else if let track = music.track { player(track) }
                    else { feed }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(height: 128)
            .animation(reduceMotion ? nil : .smooth(duration: 0.35), value: hub.mood.isBusy)
            .animation(reduceMotion ? nil : .smooth(duration: 0.35), value: music.track == nil)
            .animation(reduceMotion ? nil : .smooth(duration: 0.35), value: showsMeeting)
            if shelf, let track = music.track {
                player(track)
                    .frame(height: NotchState.playerShelf)
                    .padding(.bottom, 8)
                    .transition(.blurFade(delay: 0.08))
            }
            ClipboardShelfView(clipboard: clipboard, dragging: state.draggingFile)
                .frame(height: 86)
            HStack(spacing: 16) {
                ForEach(Array(shortcuts.enumerated()), id: \.offset) { _, shortcut in
                    Button(action: shortcut.action) {
                        Label(shortcut.title, systemImage: shortcut.symbol)
                            .font(.system(size: 10, weight: .medium, design: .rounded))
                    }
                    .help(shortcut.title)
                }
                Spacer(minLength: 0)
                Text(hub.status.isEmpty ? "Saturn" : hub.status)
                    .lineLimit(1)
                    .font(.system(size: 9, design: .rounded))
                    .foregroundStyle(.white.opacity(0.28))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white.opacity(0.55))
            .frame(height: 32)
        }
        .padding(.horizontal, 18 + NotchState.flare)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity)
        .frame(height: state.visibleSize.height, alignment: .top)
        .background(ambient)
    }

    /// Верхняя строка по бокам от физического выреза: название слева, источник и таймер задачи справа.
    private var header: some View {
        HStack(spacing: 0) {
            Text(mascot.displayName)
                .font(.system(size: 11, weight: .semibold, design: .rounded))
                .foregroundStyle(.white)
                .contentShape(Rectangle())
            .onTapGesture(perform: openMain)
            .help("Открыть базу знаний")
            Spacer(minLength: state.notch.width + 8)
            HStack(spacing: 6) {
                if meetings.isRecording, hub.mood.isBusy, let started = meetings.started {
                    RecDot(size: 6)
                    Text(started, style: .timer)
                        .font(.system(size: 11, weight: .semibold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white.opacity(0.85))
                        .padding(.trailing, 4)
                }
                ActivityGlyph(mood: mood, accent: accent).frame(width: 22)
                if let label = hub.activeSource.map(SourceInfo.title) ?? (media ? music.track?.app : nil) {
                    Text(label)
                        .font(.system(size: 11, weight: .medium, design: .rounded))
                        .foregroundStyle(.white.opacity(0.6))
                }
                if hub.mood.isBusy, let started = hub.taskStarted {
                    Text(started, style: .timer)
                        .font(.system(size: 11, weight: .semibold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white.opacity(0.85))
                }
            }
        }
        .frame(height: state.notch.height)
    }

    private var taskInfo: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(hub.task ?? hub.mood.line)
                .font(.system(size: 13.5, weight: .semibold, design: .rounded))
                .foregroundStyle(.white)
                .lineLimit(2)
            HStack(spacing: 6) {
                PulseDot(color: accent)
                Text(hub.step.isEmpty ? hub.mood.line : hub.step)
                    .font(.system(size: 11.5, weight: .medium, design: .rounded))
                    .foregroundStyle(.white.opacity(0.7))
                    .lineLimit(1)
                    .contentTransition(.opacity)
                    .animation(.smooth(duration: 0.3), value: hub.step)
            }
            Text(hub.toolCount == 0 ? hub.mood.line : "\(hub.toolCount) \(Self.steps(hub.toolCount)) · \(hub.mood.line.lowercased())")
                .font(.system(size: 10.5, design: .rounded))
                .foregroundStyle(.white.opacity(0.4))
        }
        .transition(.opacity)
    }

    private var feed: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(mood == .idle || mood == .sleeping ? "Готов к работе" : mood.line)
                .font(.system(size: 20, weight: .semibold, design: .rounded))
                .foregroundStyle(.white)
            if hub.recent.isEmpty {
                Text("Твоя музыка, мысли и файлы — под рукой.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.white.opacity(0.5))
            }
            ForEach(hub.recent.prefix(2)) { e in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Circle().fill(ActivityHub.accent(for: e.source)).frame(width: 5, height: 5)
                    Text(e.role == "user" ? "Вы" : SourceInfo.title(e.source))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.75))
                    Text(e.text.replacingOccurrences(of: "\n", with: " "))
                        .font(.system(size: 11))
                        .foregroundStyle(.white.opacity(0.5))
                        .lineLimit(1)
                }
            }
        }
        .transition(.opacity)
    }

    /// Плеер — виджет-карточка: обложка, эквалайзер со временем, трек и круглые кнопки.
    private func player(_ t: NowPlaying) -> some View {
        let wide = music.artwork.map { $0.size.width > $0.size.height * 1.2 } ?? !t.isMusic
        return HStack(spacing: 10) {
            Artwork(image: music.artwork, tint: music.tint, kind: t.kind, radius: 10)
                .frame(width: wide ? 70 : 44, height: 44)
                .shadow(color: music.tint.opacity(t.playing ? 0.45 : 0), radius: 8)
                .scaleEffect(t.playing ? 1 : 0.92)
                .opacity(t.playing ? 1 : 0.7)
                .animation(.spring(response: 0.4, dampingFraction: 0.6), value: t.playing)
                .onTapGesture(perform: music.openSource)
                .help("Открыть \(t.app)")
            TrackTime(track: t, tint: music.tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(t.title)
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Text(t.artist.isEmpty ? t.app : t.artist)
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundStyle(.white.opacity(0.5))
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 4) {
                // Перемотка — без подложки, главное — пауза и источник.
                round("backward.fill", 24, .clear, music.previous, ink: .white.opacity(0.6)).help("Предыдущий трек")
                round(t.playing ? "pause.fill" : "play.fill", 34, .white.opacity(0.16), music.toggle).help(t.playing ? "Пауза" : "Воспроизвести")
                round("forward.fill", 24, .clear, music.next, ink: .white.opacity(0.6)).help("Следующий трек")
                    .padding(.trailing, 2)
                // Значок источника цвета приложения — открыть его.
                round(Self.symbol(t.kind), 34, music.tint, music.openSource, ink: .black.opacity(0.75))
                    .help("Открыть \(t.app)")
            }
        }
        .frame(maxWidth: .infinity)
        .widgetCard()
        .contentTransition(.opacity)
        .animation(.smooth(duration: 0.3), value: t.title)
        .transition(.opacity)
    }

    private func round(_ symbol: String, _ size: CGFloat, _ fill: Color, _ action: @escaping () -> Void,
                       ink: Color = .white.opacity(0.9)) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size * 0.36, weight: .bold))
                .foregroundStyle(ink)
                .frame(width: size, height: size)
                .background(Circle().fill(fill))
                .contentShape(Circle())
        }
        .buttonStyle(CompanionButtonStyle())
    }

    private static func symbol(_ k: NowPlaying.Kind) -> String {
        switch k {
        case .browser: return "globe"
        case .video: return "play.rectangle.fill"
        default: return "music.note"
        }
    }

    private static func steps(_ n: Int) -> String {
        let d = n % 10, dd = n % 100
        if d == 1, dd != 11 { return "шаг" }
        if (2...4).contains(d), !(12...14).contains(dd) { return "шага" }
        return "шагов"
    }
}

private struct PulseDot: View {
    let color: Color
    @State private var on = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: 6, height: 6)
            .background(Circle().fill(color.opacity(0.5)).scaleEffect(on ? 2.4 : 1).opacity(on ? 0 : 1))
            .onAppear {
                withAnimation(.easeOut(duration: 1.1).repeatForever(autoreverses: false)) { on = true }
            }
    }
}

/// Индикатор справа от выреза: «эквалайзер» во время работы агента.
struct ActivityGlyph: View {
    let mood: ActivityHub.Mood
    let accent: Color

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: mood == .sleeping || mood == .idle)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2.5) {
                ForEach(0..<3, id: \.self) { i in
                    Capsule()
                        .fill(mood == .idle || mood == .sleeping ? Color.white.opacity(0.25) : accent)
                        .frame(width: 3, height: height(i, t))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func height(_ i: Int, _ t: Double) -> CGFloat {
        switch mood {
        case .working: return 4 + 10 * abs(sin(t * 8 + Double(i) * 1.3))
        case .thinking: return 4 + 5 * abs(sin(t * 2.2 + Double(i) * 0.8))
        case .listening: return 5 + 4 * abs(sin(t * 3 + Double(i) * 0.9))
        case .happy: return 6 + 6 * abs(sin(t * 9 + Double(i)))
        case .vibing: return 4 + 7 * abs(sin(t * 4.5 + Double(i) * 1.1))
        case .watching: return 4 + 4 * abs(sin(t * 2 + Double(i) * 1.4))
        case .idle, .sleeping: return 3
        }
    }
}

/// Обложка трека; без неё — значок источника на цвете приложения.
struct Artwork: View {
    let image: NSImage?
    let tint: Color
    let kind: NowPlaying.Kind
    var radius: CGFloat = 5

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        ZStack {
            if let image {
                // Заполняем рамку и обрезаем по ней: широкое превью не вылезает за обложку.
                Color.clear.overlay(Image(nsImage: image).resizable().aspectRatio(contentMode: .fill))
            } else {
                shape.fill(LinearGradient(colors: [tint, tint.opacity(0.45)], startPoint: .topLeading, endPoint: .bottomTrailing))
                Image(systemName: kind == .browser ? "globe" : kind == .video ? "play.rectangle.fill" : "music.note")
                    .font(.system(size: radius * 2.2, weight: .bold))
                    .foregroundStyle(.black.opacity(0.55))
            }
        }
        .clipShape(shape)
        .overlay(shape.strokeBorder(.white.opacity(0.12), lineWidth: 0.5))
    }
}

/// Быстрое действие в раскрытой чёлке.
struct Shortcut: Identifiable {
    let symbol: String
    let title: String
    let action: () -> Void
    var id: String { title }
}

/// Виджет 2×2 быстрых действий; незанятые слоты — пунктирные заготовки.
struct ShortcutGrid: View {
    let items: [Shortcut]
    static let slots = 4

    var body: some View {
        Grid(horizontalSpacing: 4, verticalSpacing: 4) {
            ForEach(0..<Self.slots / 2, id: \.self) { row in
                GridRow {
                    ForEach(0..<2, id: \.self) { col in
                        let i = row * 2 + col
                        if i < items.count { tile(items[i]) } else { empty }
                    }
                }
            }
        }
        .widgetCard()
    }

    private func tile(_ s: Shortcut) -> some View {
        Button(action: s.action) {
            Image(systemName: s.symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white.opacity(0.85))
                .frame(width: 30, height: 20)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(.white.opacity(0.09)))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(s.title)
    }

    private var empty: some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous)
            .strokeBorder(.white.opacity(0.14), style: StrokeStyle(lineWidth: 0.8, dash: [2.5, 2.5]))
            .frame(width: 30, height: 20)
            .overlay(Image(systemName: "plus").font(.system(size: 9, weight: .bold)).foregroundStyle(.white.opacity(0.2)))
            .help("Свободный слот для шортката")
    }
}

/// Эквалайзер и сколько прошло, под ними — сколько осталось; позиция досчитывается по времени без опроса плеера.
private struct TrackTime: View {
    let track: NowPlaying
    let tint: Color

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { tl in
            let pos = track.position(at: tl.date)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    EQBars(tint: tint, playing: track.playing, height: 14)
                    Text(Self.time(pos))
                        .font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white.opacity(0.9))
                }
                Group {
                    if let d = track.duration { Text("−" + Self.time(max(d - pos, 0))) } else { Text("в эфире").foregroundStyle(tint) }
                }
                .font(.system(size: 10, weight: .medium, design: .rounded).monospacedDigit())
                .foregroundStyle(.white.opacity(0.4))
                .padding(.leading, 1)
            }
            .lineLimit(1)
            .fixedSize()
        }
    }

    private static func time(_ s: Double) -> String {
        let s = Int(s.rounded(.down))
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
}

/// Правое «ухо» свёрнутой чёлки, когда играет музыка: мини-обложка и эквалайзер цвета обложки.
struct MusicGlyph: View {
    let artwork: NSImage?
    let tint: Color
    let kind: NowPlaying.Kind
    let playing: Bool

    var body: some View {
        HStack(spacing: 4) {
            Artwork(image: artwork, tint: tint, kind: kind, radius: 6)
                .frame(width: 22, height: 22)
                .opacity(playing ? 1 : 0.6)
            EQBars(tint: tint, playing: playing, height: 14)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Три пляшущих столбика цвета обложки; на паузе — низкие и серые.
struct EQBars: View {
    let tint: Color
    let playing: Bool
    var height: CGFloat = 14

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !playing)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(0..<3, id: \.self) { i in
                    Capsule()
                        .fill(playing ? tint : Color.white.opacity(0.25))
                        .frame(width: 2.5, height: playing ? 3 + (height - 3) * abs(sin(t * (5 + Double(i)) + Double(i) * 1.7)) : 3)
                }
            }
            .frame(height: height, alignment: .bottom)
        }
    }
}

extension View {
    /// Внутренний виджет раскрытой чёлки: скруглённая карточка на тёмном стекле.
    func widgetCard() -> some View {
        padding(8)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.white.opacity(0.06)))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(.white.opacity(0.08), lineWidth: 0.5))
    }
}

/// Строка нового трека под свёрнутой чёлкой: длинное название бежит по кругу, по тексту пробегает блик.
struct TrackBanner: View {
    let title: String
    let artist: String
    let tint: Color
    @State private var textWidth: CGFloat = 0
    /// Сначала строка секунду стоит, потом едет.
    @State private var start = Date().timeIntervalSinceReferenceDate + 1

    private static let gap: CGFloat = 32
    private static let speed = 26.0

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let scrolls = textWidth > w
            TimelineView(.animation(minimumInterval: 1.0 / 60)) { tl in
                let t = tl.date.timeIntervalSinceReferenceDate
                let loop = Double(textWidth + Self.gap)
                let x: CGFloat = scrolls ? -CGFloat(max(t - start, 0) * Self.speed).truncatingRemainder(dividingBy: CGFloat(loop))
                                         : (w - textWidth) / 2
                let line = HStack(spacing: Self.gap) {
                    label
                    if scrolls { label }
                }
                .fixedSize()
                .offset(x: x)
                .frame(width: w, height: geo.size.height, alignment: .leading)

                // Блик: светлая полоса проходит по буквам раз в пару секунд.
                let sweep = CGFloat(Saturn.fract(t / 2.4)) * (w + 120) - 60
                line
                    .overlay(
                        LinearGradient(colors: [.clear, .white.opacity(0.95), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: 50)
                            .offset(x: sweep - 25)
                            .frame(width: w, alignment: .leading)
                            .mask(line)
                    )
                    .mask(
                        // Края гаснут, когда строка бежит.
                        LinearGradient(stops: [.init(color: .clear, location: 0),
                                               .init(color: .black, location: scrolls ? 0.08 : 0),
                                               .init(color: .black, location: scrolls ? 0.92 : 1),
                                               .init(color: .clear, location: 1)],
                                       startPoint: .leading, endPoint: .trailing)
                    )
            }
        }
        .background(
            label.fixedSize().hidden().background(GeometryReader { g in
                Color.clear
                    .onAppear { textWidth = g.size.width }
                    .onChange(of: g.size.width) { _, v in textWidth = v }
            })
        )
        .clipped()
    }

    private var label: some View {
        HStack(spacing: 5) {
            Text(title)
                .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                .foregroundStyle(LinearGradient(colors: [.white, RGB(tint).mix(.white, 0.4).color],
                                                startPoint: .leading, endPoint: .trailing))
            Text("·").foregroundStyle(.white.opacity(0.3))
            Text(artist)
                .font(.system(size: 11, weight: .medium, design: .rounded))
                .foregroundStyle(RGB(tint).mix(.white, 0.35).color)
        }
        .font(.system(size: 11, weight: .bold, design: .rounded))
        .lineLimit(1)
    }
}

/// Фон раскрытой шторки: тёмный, с мягким светом цветов маскота слева и акцентом активности справа.
struct MascotBackdrop: View {
    let mascot: Mascot
    let accent: Color
    let mood: ActivityHub.Mood

    var body: some View {
        let c = mascot.colors
        TimelineView(.periodic(from: .now, by: 1.0 / 20)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let breathe = 0.5 + 0.5 * sin(t * (mood == .sleeping ? 0.4 : 0.9))
            GeometryReader { geo in
                ZStack {
                    Color.black
                    RadialGradient(colors: [c[0].color.opacity(0.26 + 0.06 * breathe), .clear],
                                   center: UnitPoint(x: 0.08, y: 0.55), startRadius: 0, endRadius: geo.size.width * 0.32)
                    RadialGradient(colors: [c[2].color.opacity(0.10), .clear],
                                   center: UnitPoint(x: 0.22, y: 1.0), startRadius: 0, endRadius: geo.size.width * 0.28)
                    RadialGradient(colors: [accent.opacity(mood == .idle || mood == .sleeping ? 0.05 : 0.14), .clear],
                                   center: UnitPoint(x: 0.92, y: 0.85), startRadius: 0, endRadius: geo.size.width * 0.38)
                }
            }
        }
        .allowsHitTesting(false)
    }
}
