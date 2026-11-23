import SwiftUI
import UniformTypeIdentifiers

// Island design system recreated from Coucou, Copyright (c) 2026 Louis Raillé, MIT
// (license in Resources/Companions/Coucou-LICENSE.txt): geometry, palette, motion curves,
// header tabs, cards, step ticker and pills. The character stays Artifact's own.

/// Размеры, палитра и кривые острова. Высота раскрытой чёлки одна на все вкладки — «закон» оригинала.
enum Island {
    static let width: CGFloat = 640
    static let height: CGFloat = 160
    static let greetingHeight: CGFloat = 150
    /// Ширина «уха» свёрнутой чёлки с каждой стороны выреза.
    static let ear: CGFloat = 80
    static let restCorner: CGFloat = 14
    static let openCorner: CGFloat = 22
    static let header: CGFloat = 34
    static let leftCard: CGFloat = 322
    static let cardHeight: CGFloat = 98
    /// Отступ текста в левой карточке: слева живёт маскот.
    static let botColumn: CGFloat = 108
    /// Центр маскота в раскрытой чёлке (координаты острова шириной 640).
    static let botCenter = CGPoint(x: 68, y: 98)
    static let botDiameter: CGFloat = 58

    static let ink = Color(hex: 0xF5F6F8)
    static let muted = Color(hex: 0x8E939C)
    static let faint = Color(hex: 0x6B7079)
    static let hoverInk = Color(hex: 0xB0B5BE)
    static let card = Color(hex: 0x141518)
    static let pill = Color(hex: 0x0E0F11)
    static let tabOn = Color(hex: 0x1D1F23)

    /// Свечение за маскотом — цвет состояния.
    static func glow(_ mood: ActivityHub.Mood, tint: Color) -> (Color, Double) {
        switch mood {
        case .working: return (Color(hex: 0x3B9EFF), 0.65)
        case .thinking: return (Color(hex: 0xA78BFA), 0.65)
        case .listening: return (Color(hex: 0x6366F1), 0.65)
        case .happy: return (Color(hex: 0x34D399), 0.65)
        case .vibing, .watching: return (tint, 0.65)
        case .idle, .sleeping: return (.white, 0.15)
        }
    }
}

struct NotchShape: Shape {
    var bottomRadius: CGFloat

    var animatableData: CGFloat {
        get { bottomRadius }
        set { bottomRadius = newValue }
    }

    /// Плоский верх вровень со строкой меню, скруглённый низ.
    func path(in r: CGRect) -> Path {
        let cr = max(0, min(bottomRadius, r.height / 2, r.width / 2))
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - cr))
        p.addArc(center: CGPoint(x: r.maxX - cr, y: r.maxY - cr), radius: cr,
                 startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false)
        p.addLine(to: CGPoint(x: r.minX + cr, y: r.maxY))
        p.addArc(center: CGPoint(x: r.minX + cr, y: r.maxY - cr), radius: cr,
                 startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
        p.closeSubpath()
        return p
    }
}

/// Карточка острова: почти чёрная, радиус 20, волосяная обводка и цветная подсветка снизу.
struct IslandCard<Content: View>: View {
    var wash: Color? = nil
    @ViewBuilder var content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 20)
        ZStack {
            shape.fill(Island.card)
                .overlay(
                    RadialGradient(stops: [.init(color: wash ?? .clear, location: 0), .init(color: .clear, location: 0.7)],
                                   center: UnitPoint(x: 0.5, y: 1.3), startRadius: 0, endRadius: 280)
                        .clipShape(shape)
                )
                .overlay(shape.stroke(Color.white.opacity(0.035), lineWidth: 1))
            content()
        }
    }
}

extension IslandCard where Content == EmptyView {
    init(wash: Color? = nil) { self.init(wash: wash) { EmptyView() } }
}

/// Вкладка-капсула в шапке.
private struct IslandTab: View {
    let icon: String
    let on: Bool
    let help: String
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13))
                .foregroundStyle(on ? Island.ink : hovered ? Island.hoverInk : Island.muted)
                .frame(width: 30, height: 22)
                .background(on ? Island.tabOn : hovered ? Color.white.opacity(0.07) : .clear)
                .clipShape(Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(help)
    }
}

/// Значок действия справа в шапке.
private struct IslandIcon: View {
    let symbol: String
    let help: String
    var tint: Color? = nil
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14))
                .foregroundStyle(tint ?? (hovered ? Island.ink : Island.muted))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(help)
    }
}

/// Строка тикера: шеврон → галочка, перелив → тусклый текст. phase 0 — текущий шаг, 1 — пройденный.
private struct IslandTickerRow: View {
    let text: String
    let phase: Double
    var active = true
    var shimmerPaused = false

    var body: some View {
        let chevron = active ? max(0, 1 - phase * 2) : 0
        let check = active ? max(0, phase * 2 - 1) : 1
        let shimmer = active ? max(0, 1 - phase * 1.6) : 0
        let still = active ? min(1, max(0, phase * 2 - 0.4)) : 1
        let stillColor = (!active && phase < 0.5) ? Color(hex: 0xC9CDD4) : Island.faint
        HStack(spacing: 6) {
            ZStack {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .medium))
                    .foregroundStyle(Island.muted)
                    .opacity(chevron)
                Image(systemName: "checkmark")
                    .font(.system(size: 8))
                    .foregroundStyle(Color(hex: 0x454850))
                    .opacity(check)
            }
            .frame(width: 12)
            ZStack(alignment: .leading) {
                IslandShimmerText(text: text, paused: shimmerPaused || !active)
                    .opacity(shimmer)
                Text(text)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(stillColor)
                    .lineLimit(1).truncationMode(.tail)
                    .opacity(still)
            }
        }
        .frame(height: 22, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Блик пробегает по тексту текущего шага за 2,2 с.
private struct IslandShimmerText: View {
    let text: String
    var paused = false

    var body: some View {
        TimelineView(.animation(paused: paused)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let phase = CGFloat(t.truncatingRemainder(dividingBy: 2.2) / 2.2) * 1.2 - 0.1
            Text(text)
                .font(.system(size: 13, weight: .medium))
                .lineLimit(1).truncationMode(.tail)
                .foregroundStyle(LinearGradient(stops: [
                    .init(color: Color(hex: 0x7C818A), location: max(0, phase - 0.3)),
                    .init(color: Color(hex: 0xF2F3F5), location: max(0, min(1, phase))),
                    .init(color: Color(hex: 0x7C818A), location: min(1, phase + 0.3)),
                ], startPoint: .leading, endPoint: .trailing))
        }
    }
}

/// Два шага: пройденный сверху, текущий снизу. Новый шаг въезжает снизу,
/// текущий уходит по диагонали вверх-влево и уменьшается до размера пройденного.
struct IslandTicker: View {
    let current: String
    let previous: String
    var active = true

    @State private var rowA = ""
    @State private var rowB = ""
    @State private var rowC = ""
    @State private var aY: CGFloat = 0
    @State private var aOpacity = 1.0
    @State private var bY: CGFloat = 22
    @State private var bPhase = 0.0
    @State private var cY: CGFloat = 44
    @State private var cOpacity = 0.0
    @State private var moving = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let small: CGFloat = 11.5 / 13

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            IslandTickerRow(text: rowA, phase: 1, active: active, shimmerPaused: true)
                .scaleEffect(small, anchor: .leading)
                .offset(x: -10, y: aY)
                .opacity(rowA.isEmpty ? 0 : aOpacity)
            IslandTickerRow(text: rowB, phase: bPhase, active: active)
                .scaleEffect(1 - bPhase * (1 - small), anchor: .leading)
                .offset(x: -bPhase * 10, y: bY)
            IslandTickerRow(text: rowC, phase: 0, active: active, shimmerPaused: true)
                .offset(y: cY)
                .opacity(cOpacity)
        }
        .frame(height: 44)
        .clipped()
        .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.12),
                                     .init(color: .black, location: 0.85), .init(color: .clear, location: 1)],
                             startPoint: .top, endPoint: .bottom))
        .onAppear {
            rowA = previous
            rowB = current
        }
        .onChange(of: current) { _, _ in advance() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(current)
    }

    private func advance() {
        guard !moving, current != rowB else { return }
        if reduceMotion {
            rowA = rowB
            rowB = current
            return
        }
        moving = true
        rowC = current
        cY = 44
        cOpacity = 0
        withAnimation(.easeOut(duration: 0.28)) {
            aY = -22
            aOpacity = 0
        }
        withAnimation(.timingCurve(0.4, 0, 0.2, 1, duration: 0.38)) {
            bY = 0
            bPhase = 1
            cY = 22
            cOpacity = 1
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            rowA = rowB
            aY = 0
            aOpacity = 1
            rowB = rowC
            bY = 22
            bPhase = 0
            cY = 44
            cOpacity = 0
            moving = false
            // Шаг успел смениться ещё раз за время перехода.
            if current != rowB { advance() }
        }
    }
}

/// Пилюля источника в правой карточке.
private struct IslandPill: View {
    let title: String
    let symbol: String
    let color: Color
    var badge: Color? = nil
    var selected = false
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                ZStack {
                    Capsule().fill(hovered ? color.opacity(0.18) : Island.pill)
                    Capsule().stroke(color.opacity(hovered ? 0.55 : selected ? 0.3 : 0.14), lineWidth: 1)
                    HStack(spacing: 0) {
                        Image(systemName: symbol)
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(.black.opacity(0.7))
                            .frame(width: 18, height: 18)
                            .background(Circle().fill(LinearGradient(colors: [RGB(color).mix(.white, 0.35).color, color],
                                                                     startPoint: .top, endPoint: .bottom)))
                            .shadow(color: color.opacity(0.5), radius: 4)
                            .padding(.leading, 6)
                        Spacer(minLength: 0)
                    }
                    Text(title)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(hovered ? RGB(color).mix(.white, 0.3).color : selected ? Island.hoverInk : Island.faint)
                        .lineLimit(1).truncationMode(.tail)
                        .padding(.horizontal, 28)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 28)
                .shadow(color: color.opacity(hovered ? 0.35 : 0), radius: 10, y: 2)
                if let badge {
                    Circle().fill(badge)
                        .frame(width: 7, height: 7)
                        .overlay(Circle().stroke(.black, lineWidth: 1.5))
                        .offset(x: 2, y: -2)
                }
            }
        }
        .buttonStyle(.plain)
        .scaleEffect(hovered ? 1.04 : 1)
        .brightness(hovered ? 0.06 : 0)
        .onHover { on in withAnimation(.spring(response: 0.2, dampingFraction: 0.7)) { hovered = on } }
        .help(title)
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
    /// Пилюля, выбранная руками; nil — карточка следует за событиями.
    @State private var picked: Focus?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Что показывает левая карточка.
    enum Focus: Hashable { case agent, music, meeting, saturn }

    /// Агент свободен, а звук играет: из музыкального сервиса — Artifact надевает наушники и качается, из браузера — смотрит.
    private var mood: ActivityHub.Mood {
        // Агент свободен, а идёт встреча — Artifact слушает её, потом думает над расшифровкой.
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
    /// Встреча ждёт решения — карточка во всю ширину, как запрос разрешения в оригинале.
    private var showsMeeting: Bool {
        meetings.phase != .idle && !(meetings.isRecording && hub.mood.isBusy)
    }
    private var trackKey: String? { music.track.map { $0.title + "\u{1}" + $0.artist } }
    private var agentLive: Bool { hub.mood.isBusy || hub.task != nil }

    private var available: [Focus] {
        var list: [Focus] = []
        if agentLive { list.append(.agent) }
        if music.track != nil { list.append(.music) }
        if meetings.phase != .idle { list.append(.meeting) }
        list.append(.saturn)
        return list
    }

    private var automatic: Focus {
        if showsMeeting { return .meeting }
        if hub.mood.isBusy { return .agent }
        if music.track != nil { return .music }
        if agentLive { return .agent }
        return .saturn
    }

    private var focus: Focus {
        if let picked, available.contains(picked) { return picked }
        return automatic
    }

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
        let open = state.expanded || state.greeting
        let shape = NotchShape(bottomRadius: open ? Island.openCorner : Island.restCorner)
        let glow = Island.glow(mood, tint: music.tint)
        let bot = botFrame(size)
        VStack(spacing: 0) {
            ZStack(alignment: .topLeading) {
                shape.fill(Color.black)
                if state.appeared {
                    Group {
                        if state.expanded {
                            expanded
                        } else if state.greeting {
                            greeting
                        } else {
                            collapsed
                        }
                    }
                    .frame(width: size.width, height: size.height, alignment: .top)
                    .transition(.opacity)
                }
                // Свечение цвета состояния за маскотом — только в раскрытой чёлке.
                Circle()
                    .fill(RadialGradient(stops: [.init(color: glow.0, location: 0), .init(color: .clear, location: 0.62)],
                                         center: .center, startRadius: 0, endRadius: Island.botDiameter * 1.1))
                    .frame(width: Island.botDiameter * 2.2, height: Island.botDiameter * 2.2)
                    .blur(radius: 6)
                    .opacity(state.expanded && state.appeared ? glow.1 : 0)
                    .position(x: bot.midX, y: bot.midY)
                    .animation(.easeInOut(duration: 0.4), value: mood)
                    .allowsHitTesting(false)
                // Один холст на все состояния: раскрытие не сбивает его пружины и такт.
                saturn(compact: !open)
                    .frame(width: bot.width, height: bot.height)
                    .position(x: bot.midX, y: bot.midY)
                    .opacity(state.appeared ? 1 : 0)
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .onDrop(of: [UTType.fileURL.identifier], isTargeted: Binding(get: { state.draggingFile }, set: { targeted in
                if targeted {
                    state.draggingFile = true
                    state.tab = .shelf
                    withAnimation(NotchMotion.open) { state.finishGreeting(); state.expanded = true }
                }
            })) { providers in
                clipboard.accept(providers)
            }
            .clipShape(shape)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .coordinateSpace(name: "notch")
        .foregroundStyle(Island.ink)
        .transaction { if reduceMotion { $0.animation = nil } }
        .onChange(of: clipboard.clips.isEmpty, initial: true) { _, empty in
            withAnimation(NotchMotion.open) { state.clipboardVisible = !empty }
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
        .onChange(of: automatic) { _, _ in
            withAnimation(NotchMotion.swap) { picked = nil }
        }
        .onChange(of: state.expanded) { _, open in
            if !open, !state.draggingFile { state.tab = .home }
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

    /// Где стоит холст маскота: в ухе свёрнутой чёлки, слева в карточке раскрытой, по центру приветствия.
    private func botFrame(_ size: CGSize) -> CGRect {
        let side: CGFloat = 132
        if state.greeting {
            return CGRect(x: size.width / 2 - side / 2, y: 84 - side / 2, width: side, height: side)
        }
        if state.expanded {
            let x = (size.width - Island.width) / 2 + Island.botCenter.x
            return CGRect(x: x - side / 2, y: Island.botCenter.y - side / 2, width: side, height: side)
        }
        let inset = (size.width - state.collapsedSize.width) / 2
        return CGRect(x: inset, y: 0, width: Island.ear, height: state.notch.height)
    }

    private func replayGreeting() {
        withAnimation(NotchMotion.open) {
            state.expanded = false
            state.greet()
        }
    }

    /// Приветствие как в оригинале: карточка проявляется, маскот в центре, вокруг — ореол и искры.
    private var greeting: some View {
        ZStack(alignment: .topLeading) {
            GreetingCard(started: state.greetingStarted)
                .frame(width: 620, height: 104)
                .offset(x: 10, y: 36)
            AssistantBackdrop(greetingStarted: state.greetingStarted)
                .frame(width: Island.width, height: Island.greetingHeight)
            Text(CompanionGreeting.salutation(at: state.greetingStarted ?? Date()) + " · готов к работе")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Island.muted)
                .frame(width: Island.width)
                .offset(y: 122)
        }
        .frame(width: Island.width, height: Island.greetingHeight, alignment: .topLeading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(CompanionGreeting.salutation()). Нажмите, чтобы открыть шторку.")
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
                    .frame(width: Island.ear, height: state.notch.height)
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
                .frame(width: Island.ear, height: state.notch.height)
            }
            if state.prompt {
                MeetingPrompt()
                    .frame(height: NotchState.promptHeight - 4)
                    .transition(.opacity)
            } else if state.banner, let track = music.track {
                TrackBanner(title: track.title, artist: track.artist.isEmpty ? track.app : track.artist, tint: music.tint)
                    .frame(height: NotchState.bannerHeight - 4)
                    .padding(.horizontal, 12)
                    .transition(.opacity)
            }
            if let clip = clipboard.clips.first {
                TrackBanner(title: clip.text.replacingOccurrences(of: "\n", with: " "), artist: "Скопировано", tint: .cyan)
                    .id(clip.id)
                    .frame(height: NotchState.bannerHeight - 4)
                    .padding(.horizontal, 12)
                    .accessibilityLabel("Скопировано: \(clip.text)")
            }
        }
        .frame(height: state.visibleSize.height, alignment: .top)
    }

    // MARK: Раскрытая чёлка

    private var expanded: some View {
        VStack(spacing: 0) {
            header
                .frame(height: Island.header)
            ZStack {
                page(.home) { home }
                page(.shelf) { shelf }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, 10)
        }
        .padding(.top, 8)
        .padding(.bottom, 10)
        .frame(width: Island.width, height: Island.height)
    }

    /// Вкладки остаются в дереве: при переключении одна гаснет, другая проявляется с задержкой и пружиной.
    private func page<V: View>(_ tab: NotchState.Tab, @ViewBuilder _ content: () -> V) -> some View {
        let on = state.tab == tab
        return content()
            .frame(maxWidth: .infinity)
            .frame(height: Island.cardHeight)
            .opacity(on ? 1 : 0)
            .scaleEffect(on ? 1 : 0.97)
            .allowsHitTesting(on)
            .accessibilityHidden(!on)
            .animation(on ? NotchMotion.contentIn : NotchMotion.contentOut, value: state.tab)
    }

    private func select(_ tab: NotchState.Tab) {
        withAnimation(NotchMotion.swap) { state.tab = tab }
    }

    private var header: some View {
        HStack(spacing: 0) {
            HStack(spacing: 5) {
                IslandTab(icon: "house.fill", on: state.tab == .home, help: "Главная") { select(.home) }
                IslandTab(icon: "plus", on: state.tab == .shelf, help: "Файлы и буфер обмена") { select(.shelf) }
            }
            .padding(.leading, 14)
            Spacer(minLength: state.notch.width)
            HStack(spacing: 8) {
                if meetings.isRecording, let started = meetings.started {
                    HStack(spacing: 5) {
                        RecDot(size: 6)
                        Text(started, style: .timer)
                    }
                    .font(.system(size: 11, weight: .medium).monospacedDigit())
                    .foregroundStyle(Island.muted)
                }
                HStack(spacing: 14) {
                    IslandIcon(symbol: "books.vertical", help: "Открыть Artifact", action: openMain)
                    IslandIcon(symbol: "square.and.pencil", help: "Новая страница", action: openInbox)
                    IslandIcon(symbol: meetings.isRecording ? "stop.circle.fill" : "record.circle",
                               help: meetings.isRecording ? "Остановить запись" : "Записать встречу",
                               tint: meetings.isRecording ? Color(hex: 0xF4505E) : nil, action: meetings.toggle)
                    IslandIcon(symbol: "xmark", help: "Свернуть") {
                        withAnimation(NotchMotion.close) { state.dismiss() }
                    }
                }
            }
            .padding(.trailing, 16)
        }
        .frame(maxHeight: .infinity)
    }

    @ViewBuilder private var home: some View {
        if focus == .meeting {
            // Решение по встрече — во всю ширину, как запрос разрешения.
            IslandCard(wash: Color(hex: 0xF4505E).opacity(meetings.isRecording ? 0.4 : 0.22)) {
                MeetingCard()
                    .padding(.leading, Island.botColumn)
                    .padding(.trailing, 14)
            }
            .transition(.opacity)
        } else {
            HStack(alignment: .top, spacing: 10) {
                leftCard
                    .frame(width: Island.leftCard)
                IslandCard {
                    pills
                }
                .frame(height: Island.cardHeight)
            }
            .transition(.opacity)
        }
    }

    private var leftCard: some View {
        ZStack(alignment: .topLeading) {
            IslandCard()
            Group {
                switch focus {
                case .agent: agentCard
                case .music: if let track = music.track { musicCard(track) }
                case .meeting, .saturn: saturnCard
                }
            }
            .id(focus)
            .transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .leading)))
            Button(action: jump) {
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 8, weight: .medium))
                    .foregroundStyle(Color(hex: 0x5F646D))
                    .frame(width: 16, height: 16)
                    .background(Color.white.opacity(0.07))
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .help(focus == .music ? "Открыть \(music.track?.app ?? "плеер")" : "Открыть Artifact")
            .padding(.top, 8)
            .padding(.trailing, 10)
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(height: Island.cardHeight)
        .animation(NotchMotion.contentIn, value: focus)
    }

    private func jump() {
        if focus == .music { music.openSource() } else { openMain() }
    }

    /// Строка заголовка карточки: цветная точка, имя, источник, справа — счётчик.
    private func titleRow<Trailing: View>(_ color: Color, _ name: String, _ source: String,
                                          @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(name)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Island.ink)
                .lineLimit(1).truncationMode(.tail)
                .layoutPriority(1)
            Text(source)
                .font(.system(size: 11))
                .foregroundStyle(Island.muted)
                .lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 2)
            trailing()
        }
        .padding(.top, 6)
        .padding(.leading, Island.botColumn)
        .padding(.trailing, 36)
    }

    private func cardBody<Title: View, Rows: View>(@ViewBuilder _ title: () -> Title, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            title()
            rows()
                .frame(height: 44)
                .padding(.top, 6)
                .padding(.leading, Island.botColumn)
                .padding(.trailing, 12)
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .padding(.top, 4)
    }

    private var agentProject: String {
        hub.recent.last(where: { $0.source == hub.activeSource })?.project ?? mascot.displayName
    }

    private var agentCard: some View {
        cardBody {
            titleRow(accent, agentProject, hub.activeSource.map(SourceInfo.title) ?? "Агент") {
                if hub.mood.isBusy, let started = hub.taskStarted {
                    Text(started, style: .timer)
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(Island.faint)
                        .fixedSize()
                } else if hub.toolCount > 0 {
                    Text("\(hub.toolCount)")
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(Island.faint)
                }
            }
        } rows: {
            IslandTicker(current: hub.step.isEmpty ? hub.mood.line : hub.step,
                         previous: hub.task ?? "",
                         active: hub.mood.isBusy)
        }
    }

    private var saturnCard: some View {
        let last = hub.recent.last
        return cardBody {
            titleRow(ActivityHub.accent(for: nil), mascot.displayName, "Artifact") { EmptyView() }
        } rows: {
            IslandTicker(current: mood == .idle || mood == .sleeping ? "Готов к работе" : mood.line,
                         previous: last.map { ($0.role == "user" ? "Вы: " : "") + $0.text.replacingOccurrences(of: "\n", with: " ") } ?? "",
                         active: false)
        }
    }

    private func musicCard(_ t: NowPlaying) -> some View {
        cardBody {
            titleRow(music.tint, t.app, t.isMusic ? "Музыка" : "Видео") {
                EQBars(tint: music.tint, playing: t.playing, height: 11)
            }
        } rows: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Island.ink)
                    Text(t.artist.isEmpty ? t.app : t.artist)
                        .font(.system(size: 11))
                        .foregroundStyle(Island.muted)
                }
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentTransition(.opacity)
                .animation(.smooth(duration: 0.3), value: t.title)
                HStack(spacing: 2) {
                    round("backward.fill", 22, .clear, music.previous, ink: Island.muted).help("Предыдущий трек")
                    round(t.playing ? "pause.fill" : "play.fill", 28, .white.opacity(0.12), music.toggle)
                        .help(t.playing ? "Пауза" : "Воспроизвести")
                    round("forward.fill", 22, .clear, music.next, ink: Island.muted).help("Следующий трек")
                }
            }
        }
    }

    private var pills: some View {
        let columns = [GridItem(.flexible(), spacing: 4), GridItem(.flexible(), spacing: 4)]
        return VStack(spacing: 0) {
            Spacer(minLength: 0)
            LazyVGrid(columns: columns, spacing: 4) {
                ForEach(available, id: \.self) { item in
                    pill(item)
                }
            }
            .padding(.horizontal, 8)
            Spacer(minLength: 0)
        }
    }

    private func pill(_ item: Focus) -> some View {
        let pick = { withAnimation(NotchMotion.swap) { picked = item } }
        switch item {
        case .agent:
            let source = hub.activeSource
            return IslandPill(title: source.map(SourceInfo.title) ?? "Агент", symbol: source.map(SourceInfo.symbol) ?? "sparkle",
                              color: ActivityHub.accent(for: source),
                              badge: hub.mood.isBusy ? Color(hex: 0x3B9EFF) : hub.mood == .happy ? Color(hex: 0x34D399) : nil,
                              selected: focus == item, action: pick)
        case .music:
            return IslandPill(title: music.track?.app ?? "Музыка", symbol: music.track?.isMusic == false ? "play.rectangle.fill" : "music.note",
                              color: music.tint, badge: music.isPlaying ? music.tint : nil,
                              selected: focus == item, action: pick)
        case .meeting:
            return IslandPill(title: "Встреча", symbol: "waveform", color: Color(hex: 0xF4505E),
                              badge: meetings.isRecording ? Color(hex: 0xF4505E) : nil,
                              selected: focus == item, action: pick)
        case .saturn:
            return IslandPill(title: mascot.displayName, symbol: "circle.circle.fill", color: ActivityHub.accent(for: nil),
                              selected: focus == item, action: pick)
        }
    }

    /// Файлы и буфер обмена — вторая вкладка.
    private var shelf: some View {
        IslandCard(wash: state.draggingFile ? Color(hex: 0x22D3EE).opacity(0.38) : nil) {
            ClipboardShelfView(clipboard: clipboard, dragging: state.draggingFile)
                .padding(.leading, Island.botColumn)
                .padding(.trailing, 12)
                .padding(.vertical, 6)
        }
        .animation(.easeInOut(duration: 0.25), value: state.draggingFile)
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
}

/// Карточка приветствия проявляется вместе с ореолом (0,18–0,45 с).
private struct GreetingCard: View {
    let started: Date?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion || started == nil)) { tl in
            let t = started.map { tl.date.timeIntervalSince($0) } ?? 1
            let k = reduceMotion ? 1 : min(1, max(0, (t - 0.18) / 0.27))
            IslandCard().opacity(k)
        }
        .allowsHitTesting(false)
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
