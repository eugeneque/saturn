import AppKit
import SwiftUI

/// Палитра для планеты и кольца; «По агенту» — цвет активного источника (Claude, Codex…).
enum Paint: String, CaseIterable, Identifiable {
    case agent, white, graphite, violet, coral, mint, amber, sky, rose

    static let planetKey = "saturn.planet"
    static let ringKey = "saturn.ring"
    var id: String { rawValue }

    var title: String {
        switch self {
        case .agent: return "По агенту"
        case .white: return "Белый"
        case .graphite: return "Графит"
        case .violet: return "Фиолетовый"
        case .coral: return "Коралловый"
        case .mint: return "Мятный"
        case .amber: return "Янтарный"
        case .sky: return "Голубой"
        case .rose: return "Розовый"
        }
    }

    var rgb: RGB? {
        switch self {
        case .agent: return nil
        case .white: return RGB(0.95, 0.94, 1.0)
        case .graphite: return RGB(0.42, 0.43, 0.52)
        case .violet: return RGB(0.56, 0.50, 1.0)
        case .coral: return RGB(1.0, 0.42, 0.36)
        case .mint: return RGB(0.30, 0.86, 0.58)
        case .amber: return RGB(1.0, 0.80, 0.30)
        case .sky: return RGB(0.30, 0.66, 1.0)
        case .rose: return RGB(1.0, 0.42, 0.76)
        }
    }
}

struct RGB {
    var r, g, b: Double

    init(_ r: Double, _ g: Double, _ b: Double) { self.r = r; self.g = g; self.b = b }

    init(_ color: Color) {
        let c = NSColor(color).usingColorSpace(.sRGB) ?? .white
        self.init(Double(c.redComponent), Double(c.greenComponent), Double(c.blueComponent))
    }

    var color: Color { Color(red: r, green: g, blue: b) }

    func mix(_ o: RGB, _ k: Double) -> RGB {
        RGB(r + (o.r - r) * k, g + (o.g - g) * k, b + (o.b - b) * k)
    }

    static let black = RGB(0, 0, 0)
    static let white = RGB(1, 1, 1)
}

/// Изменяемое состояние анимации; живёт вне SwiftUI-инвалидаций, чтобы не перерисовывать дерево 60 раз в секунду.
final class SaturnBrain {
    var look = CGPoint.zero
    var spin: Double = 0
    var speed: Double = 0
    var nextBlink = Date().addingTimeInterval(2)
    var blinkStart: Date?
    var pokeAt: Date?
    var greetingAt: Date?
    var moodAt: Date?
    var lastMood: ActivityHub.Mood?
    var lastFrame = Date()
    /// Пружины: скорость взгляда и лицо, которое чуть отстаёт от тела.
    var lookV = CGPoint.zero
    var face = CGPoint.zero
    var faceV = CGPoint.zero
    /// Обводка этапа: ключ текущего этапа, начало «кометы», её цвета и где она сейчас.
    var stageKey: String?
    var stageAt: Date?
    var stageColors: [RGB] = []
    var stageBase: Double = 0
    var stageHead: Double = 0
    /// Музыка: доля такта, наушники (0…1) и текущая реакция.
    var beat: Double = 0
    var phones: Double = 0
    var reactionID: Int?
    var reactionAt: Date?
    /// Желе: фаза и сила колыхания контура, доля «сердечка» и её скорость (пружина с перелётом).
    var jelly: Double = 0
    var wobble: Double = 0.03
    var heart: Double = 0
    var heartV: Double = 0
    var bodyLift = CompanionSpring()
    var bodySquash = CompanionSpring()
    var bodyTilt = CompanionSpring()
    var bodyScale = CompanionSpring(value: 1)
    var compactness = CompanionSpring()
    var hoverAt: Date?
    var signal: AssistantSignal.State?
    var previousSignal: AssistantSignal.State?
    var signalAt = Date()
}

/// Цветная «комета» по контуру: несколько быстрых кругов, потом замедляется и гаснет.
struct SaturnStage {
    static let duration = 2.8
    static let laps = 3.2

    /// Ход анимации (0…1).
    var u: Double
    /// Положение головы на контуре (в оборотах).
    var head: Double
    var colors: [RGB]
}

/// Поза для одного кадра.
struct SaturnPose {
    var mood: ActivityHub.Mood
    var planet: RGB
    var ring: RGB
    var accent: RGB
    var t: Double
    var activityStep = ""
    var previousSignal: AssistantSignal.State?
    var signalTransition = 1.0
    var look = CGPoint.zero
    var lid: CGFloat = 1
    /// Положение «бегущей» точки на кольце (рад).
    var spin: Double = 0
    var scale: CGFloat = 1
    var lift: CGFloat = 0
    /// > 0 — сплющен (шире и ниже), < 0 — вытянут.
    var squash: CGFloat = 0
    /// Наклон головы (рад).
    var tilt: Double = 0
    /// Ход смены настроения (0…1) или nil.
    var change: Double?
    /// Ход испуга от тыка (0…1) или nil.
    var poke: Double?
    var greeting: Double?
    var compactness: Double?
    var stage: SaturnStage?
    /// Скорость взгляда — глаза вытягиваются по ходу движения.
    var lookV = CGPoint.zero
    /// Отставание лица от тела (в долях стороны).
    var lag = CGPoint.zero
    /// Доли такта, пока играет музыка (растут на 1 за удар), иначе nil.
    var beat: Double?
    /// Наушники: 0 — сняты, 1 — надеты.
    var phones: Double = 0
    /// Реакция на плеер и её ход (0…1).
    var reaction: MusicReaction?
    var reactionK: Double = 0
    /// Мягкое тело: фаза колыхания, его сила и доля «сердечка» (0 — круг/сквиркл, 1 — сердце).
    var jelly: Double = 0
    var wobble: Double = 0.03
    var heart: Double = 0
}

/// Artifact — шар с кольцом и лицом. Настроение — лицом, позой, огоньком на кольце и светом.
enum Saturn {
    static let ink = RGB(0.07, 0.07, 0.09)
    static let blush = RGB(1.0, 0.42, 0.55)
    static let rainbow = [RGB(0.40, 0.92, 0.75), RGB(1.0, 0.80, 0.35), RGB(1.0, 0.55, 0.42),
                          RGB(1.0, 0.50, 0.76), RGB(0.64, 0.52, 1.0), RGB(0.42, 0.74, 1.0)]

    /// Цвета обводки для этапа задачи; пусто — без обводки.
    static func stageColors(mood: ActivityHub.Mood, step: String, accent: RGB) -> [RGB] {
        let mint = rainbow[0], amber = rainbow[1], coral = rainbow[2], rose = rainbow[3], violet = rainbow[4], sky = rainbow[5]
        switch mood {
        case .idle, .sleeping: return []
        case .happy: return rainbow
        case .vibing: return [accent.mix(.white, 0.35), accent, rose]
        case .watching: return [accent.mix(.white, 0.35), accent, sky]
        case .listening: return [sky, violet, rose]
        case .thinking: return [violet, rose, sky]
        case .working:
            switch step {
            case "Запускает команду": return [amber, coral, rose]
            case "Правит код": return [mint, sky, violet]
            case "Читает файл", "Смотрит результат": return [sky, mint, sky]
            case "Ищет по проекту", "Ищет в сети": return [violet, sky, mint]
            case "Зовёт помощника": return [rose, violet, amber]
            case "Планирует", "Думает": return [amber, rose, violet]
            default: return [accent.mix(.white, 0.25), accent, violet]
            }
        }
    }

    /// Иконка приложения: яркий сквиркл, из угла выглядывает пушистая планета с кольцом и большими глазами.
    static func drawIcon(_ ctx: GraphicsContext, in tile: CGRect, pose p: SaturnPose) {
        let w = tile.width
        func pt(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: tile.minX + w * x, y: tile.minY + w * y) }
        func hex(_ v: Int) -> RGB { RGB(Double(v >> 16 & 255) / 255, Double(v >> 8 & 255) / 255, Double(v & 255) / 255) }
        /// Четырёхлучевая искра с вогнутыми гранями.
        func sparkle(_ c: CGPoint, _ r: CGFloat) -> Path {
            var s = Path()
            let k = r * 0.18
            s.move(to: CGPoint(x: c.x, y: c.y - r))
            s.addQuadCurve(to: CGPoint(x: c.x + r, y: c.y), control: CGPoint(x: c.x + k, y: c.y - k))
            s.addQuadCurve(to: CGPoint(x: c.x, y: c.y + r), control: CGPoint(x: c.x + k, y: c.y + k))
            s.addQuadCurve(to: CGPoint(x: c.x - r, y: c.y), control: CGPoint(x: c.x - k, y: c.y + k))
            s.addQuadCurve(to: CGPoint(x: c.x, y: c.y - r), control: CGPoint(x: c.x - k, y: c.y - k))
            return s
        }

        let shape = Path(roundedRect: tile, cornerRadius: w * 0.24, style: .continuous)
        ctx.fill(shape, with: .linearGradient(Gradient(colors: [hex(0x5B6CFF).color, hex(0x3A2CD6).color]),
                                              startPoint: pt(0, 0), endPoint: pt(1, 1)))
        var inner = ctx
        inner.clip(to: shape)
        inner.fill(shape, with: .radialGradient(Gradient(colors: [hex(0x7FB4FF).color.opacity(0.7), .clear]),
                                                center: pt(0.95, 0.02), startRadius: 0, endRadius: w * 0.75))
        inner.fill(shape, with: .radialGradient(Gradient(colors: [hex(0xB06BFF).color.opacity(0.45), .clear]),
                                                center: pt(0.0, 0.95), startRadius: 0, endRadius: w * 0.6))

        // Искры и пылинки в свободном верхнем углу.
        for (x, y, r) in [(0.23, 0.25, 0.05), (0.38, 0.13, 0.024), (0.11, 0.45, 0.02)] {
            inner.fill(sparkle(pt(x, y), w * r), with: .color(.white.opacity(0.95)))
        }
        for (x, y, r) in [(0.14, 0.15, 0.007), (0.31, 0.33, 0.006), (0.52, 0.08, 0.008), (0.08, 0.30, 0.005), (0.47, 0.22, 0.005)] {
            inner.fill(circle(pt(x, y), w * r), with: .color(.white.opacity(0.7)))
        }

        let c = pt(0.64, 0.82), r = w * 0.5
        // Волны атмосферы — светлые ореолы вокруг планеты.
        for k in stride(from: 3, through: 1, by: -1) {
            inner.fill(circle(c, r + w * 0.065 * CGFloat(k)), with: .color(hex(0xC9D2FF).color.opacity(0.1)))
        }

        // Кольцо — наклонная лента: дальняя половина за планетой, ближняя поверх.
        let R = w * 0.82, flat = 0.24
        let place = CGAffineTransform(rotationAngle: 0.36).concatenating(CGAffineTransform(translationX: c.x, y: c.y))
        let ring = Path(ellipseIn: CGRect(x: -R, y: -R * flat, width: R * 2, height: R * 2 * flat)).applying(place)
        let front = Path(CGRect(x: -R * 2, y: 0, width: R * 4, height: R * 2)).applying(place)
        let back = Path(CGRect(x: -R * 2, y: -R * 2, width: R * 4, height: R * 2)).applying(place)
        let band = StrokeStyle(lineWidth: w * 0.052, lineCap: .round)
        let ringFill = GraphicsContext.Shading.linearGradient(
            Gradient(colors: [hex(0xFFFFFF).color, hex(0xD9CCFF).color, hex(0xA9B8FF).color]),
            startPoint: pt(0, 0.5), endPoint: pt(1, 0.9))
        var behind = inner
        behind.clip(to: back)
        behind.opacity = 0.75
        behind.stroke(ring, with: ringFill, style: band)

        // Тело: светлое сверху-слева, густеет к правому нижнему краю.
        let body = circle(c, r)
        var shadow = inner
        shadow.addFilter(.shadow(color: hex(0x1B1590).color.opacity(0.45), radius: w * 0.04, y: -w * 0.01))
        shadow.fill(body, with: .color(hex(0xDDE2FF).color))
        inner.fill(body, with: .radialGradient(
            Gradient(stops: [.init(color: hex(0xFFFFFF).color, location: 0),
                             .init(color: hex(0xEDEBFF).color, location: 0.3),
                             .init(color: hex(0xB9C6FF).color, location: 0.7),
                             .init(color: hex(0x8A97FF).color, location: 1)]),
            center: pt(0.40, 0.42), startRadius: 0, endRadius: r * 1.35))
        var onBody = inner
        onBody.clip(to: body)
        do {
            var glow = onBody
            glow.addFilter(.blur(radius: w * 0.035))
            glow.fill(Path(ellipseIn: CGRect(x: tile.minX + w * 0.24, y: tile.minY + w * 0.33, width: w * 0.34, height: w * 0.16)),
                      with: .color(.white.opacity(0.8)))
            // Румянец.
            glow.fill(Path(ellipseIn: CGRect(x: tile.minX + w * 0.27, y: tile.minY + w * 0.69, width: w * 0.12, height: w * 0.06)),
                      with: .color(hex(0xFF8FC4).color.opacity(0.55)))
            glow.fill(Path(ellipseIn: CGRect(x: tile.minX + w * 0.69, y: tile.minY + w * 0.655, width: w * 0.12, height: w * 0.06)),
                      with: .color(hex(0xFF8FC4).color.opacity(0.55)))
        }

        // Ближняя половина кольца: мягкая тень на теле, затем лента.
        var near = inner
        near.clip(to: front)
        var cast = near
        cast.clip(to: body)
        cast.addFilter(.blur(radius: w * 0.02))
        cast.stroke(ring.applying(CGAffineTransform(translationX: 0, y: w * 0.025)), with: .color(hex(0x4C47D9).color.opacity(0.35)), style: band)
        near.stroke(ring, with: ringFill, style: band)
        near.stroke(ring.applying(CGAffineTransform(translationX: 0, y: -w * 0.011)), with: .color(.white.opacity(0.7)),
                    style: StrokeStyle(lineWidth: w * 0.012, lineCap: .round))

        // Глаза: белки с тенью, большие зрачки смотрят вверх-влево, в зрачках искорки.
        let ink = hex(0x241E8C)
        for (x, y, er, brow) in [(0.405, 0.60, 0.098, 0.0), (0.655, 0.555, 0.106, -0.012)] {
            let e = pt(x, y), R = w * er
            var sh = inner
            sh.addFilter(.shadow(color: hex(0x3B35B8).color.opacity(0.4), radius: w * 0.014, y: w * 0.012))
            sh.fill(circle(e, R), with: .radialGradient(Gradient(colors: [.white, hex(0xE4E8FF).color]),
                                                         center: CGPoint(x: e.x - R * 0.3, y: e.y - R * 0.35), startRadius: 0, endRadius: R * 1.3))
            let pc = CGPoint(x: e.x - R * 0.2, y: e.y - R * 0.12), pr = R * 0.68
            inner.fill(circle(pc, pr), with: .radialGradient(
                Gradient(colors: [hex(0x5563F0).color, hex(0x2B2BA8).color, hex(0x15125C).color]),
                center: CGPoint(x: pc.x + pr * 0.25, y: pc.y + pr * 0.35), startRadius: 0, endRadius: pr * 1.1))
            inner.fill(sparkle(CGPoint(x: pc.x - pr * 0.28, y: pc.y - pr * 0.3), pr * 0.36), with: .color(.white))
            inner.fill(circle(CGPoint(x: pc.x + pr * 0.38, y: pc.y - pr * 0.42), pr * 0.1), with: .color(.white.opacity(0.95)))
            // Бровь — короткая дуга над глазом.
            var b = Path()
            let by = e.y - R * 1.42 + w * brow
            b.move(to: CGPoint(x: e.x - R * 0.55, y: by + R * 0.12))
            b.addQuadCurve(to: CGPoint(x: e.x + R * 0.35, y: by + R * 0.06), control: CGPoint(x: e.x - R * 0.1, y: by - R * 0.18))
            inner.stroke(b, with: .color(ink.color), style: StrokeStyle(lineWidth: w * 0.016, lineCap: .round))
        }

        // Стеклянная кромка по контуру сквиркла.
        ctx.stroke(shape, with: .linearGradient(Gradient(colors: [.white.opacity(0.45), .white.opacity(0.05), .white.opacity(0.2)]),
                                                startPoint: pt(0, 0), endPoint: pt(1, 1)),
                   lineWidth: max(0.5, w * 0.006))
    }

    /// Свёрнутая чёлка: мягкий колышущийся сквиркл с лицом, этапы — цветной «кометой» по контуру.
    static func drawCompact(_ ctx: GraphicsContext, in box: CGRect, pose p: SaturnPose) {
        let s = min(box.width, box.height)
        let S = s * 0.8 * p.scale
        let c = CGPoint(x: box.midX, y: box.midY - p.lift * s)
        let asleep = p.mood == .sleeping
        let planet = asleep ? p.planet.mix(.black, 0.3) : p.planet
        let second = asleep ? p.ring.mix(.black, 0.3) : p.ring
        var body = ctx
        body.translateBy(x: c.x, y: c.y + S / 2 * p.squash)
        body.rotate(by: .radians(p.tilt))
        body.scaleBy(x: 1 + p.squash, y: 1 - p.squash)
        let half = S / 2
        let shape = blob(radius: half, pose: p, squircle: true)
        paintBody(body, shape, r: half, pose: p, main: planet, second: second)
        face(body, S: S, pose: p)
        headphones(body, half: half, S: S, pose: p)
        if let st = p.stage {
            let o = max(1.6, S * 0.07)
            comet(body, along: blob(radius: half + o, pose: p, squircle: true), width: max(1.3, S * 0.05), stage: st)
        }
    }

    /// `size` — радиус шара в долях бокса; кольцо шире шара в 1.62 раза.
    static func draw(_ ctx: GraphicsContext, in box: CGRect, pose p: SaturnPose, size: CGFloat = 0.22) {
        let s = min(box.width, box.height)
        let asleep = p.mood == .sleeping
        let r = s * size * p.scale
        let S = r * 1.8
        let c = CGPoint(x: box.midX, y: box.midY - p.lift * s)
        let planet = asleep ? p.planet.mix(.black, 0.3) : p.planet
        let ringColor = asleep ? p.ring.mix(.black, 0.3) : p.ring

        // Свечение — радиальный градиент, гаснущий раньше краёв холста.
        do {
            let g: Double
            switch p.mood {
            case .working: g = 0.3 + 0.1 * sin(p.t * 9)
            case .listening, .happy: g = 0.26
            case .vibing: g = 0.18 + 0.12 * pow(abs(cos((p.beat ?? 0) * .pi)), 6)
            // Свет от экрана: мерцает сменой кадров.
            case .watching: g = 0.15 + 0.08 * hash(floor(p.t * 3))
            case .thinking: g = 0.18 + 0.08 * sin(p.t * 2.4)
            case .idle: g = 0.14
            case .sleeping: g = 0.04
            }
            let reach = min(box.width, box.height) / 2 - abs(c.y - box.midY) - 2
            let lit = p.mood.isBusy || p.mood == .happy || p.mood == .vibing || p.mood == .watching
            let color = (lit ? p.accent : planet.mix(ringColor, 0.5)).color
            ctx.fill(circle(c, reach), with: .radialGradient(
                Gradient(stops: [.init(color: color.opacity(g), location: 0),
                                 .init(color: color.opacity(g * 0.45), location: 0.45),
                                 .init(color: color.opacity(0), location: 1)]),
                center: c, startRadius: 0, endRadius: reach))
        }

        // Кольцо — петля «от руки» в наклонённой плоскости: дальняя часть за телом, ближняя поверх;
        // на фоне линия светлая, на теле — цветом лица, как росчерк тушью.
        let rc = CGPoint(x: c.x, y: c.y + r * 0.26)
        let tilt = -0.2 + Double(p.look.x) * 0.12 + p.tilt * 0.6
        let flat = (asleep ? 0.18 : 0.25) + Double(p.look.y) * 0.08
        let R = r * 1.62
        let place = CGAffineTransform(rotationAngle: tilt).concatenating(CGAffineTransform(translationX: rc.x, y: rc.y))
        let ring = Path(ellipseIn: CGRect(x: -R, y: -R * flat, width: R * 2, height: R * 2 * flat)).applying(place)
        let doodle = ringDoodle(R: R, flat: flat, t: p.t).applying(place)
        let front = Path(CGRect(x: -R * 2, y: 0, width: R * 4, height: R * 2)).applying(place)
        func ringPoint(_ th: Double) -> CGPoint {
            CGPoint(x: cos(th) * R, y: sin(th) * R * flat).applying(place)
        }
        let line = StrokeStyle(lineWidth: max(0.9, r * 0.075), lineCap: .round, lineJoin: .round)
        let chalk = RGB.white.mix(ringColor, 0.2).color.opacity(asleep ? 0.4 : 0.92)

        var back = ctx
        back.clip(to: front, options: .inverse)
        back.stroke(doodle, with: .color(chalk), style: line)
        ringMarks(ctx, front: false, ringPoint: ringPoint, r: r, pose: p, ring: ringColor)
        if let st = p.stage { comet(back, along: ring, width: r * 0.12, stage: st) }

        // Тело: наклон головы и «сплющивание» от нижнего края.
        let place2 = CGAffineTransform(translationX: c.x, y: c.y + r * p.squash)
            .rotated(by: p.tilt).scaledBy(x: 1 + p.squash, y: 1 - p.squash)
        var body = ctx
        body.concatenate(place2)
        let shape = blob(radius: r, pose: p)
        paintBody(body, shape, r: r, pose: p, main: planet, second: ringColor)
        face(body, S: S, pose: p)
        headphones(body, half: r, S: S, pose: p)

        let onBody = shape.applying(place2)
        var near = ctx
        near.clip(to: front)
        var over = near
        over.clip(to: onBody, options: .inverse)
        over.stroke(doodle, with: .color(chalk), style: line)
        var inked = near
        inked.clip(to: onBody)
        inked.stroke(doodle, with: .color(faceInk(p).color.opacity(asleep ? 0.6 : 1)), style: line)
        ringMarks(near, front: true, ringPoint: ringPoint, r: r, pose: p, ring: ringColor)

        if let st = p.stage { comet(near, along: ring, width: r * 0.12, stage: st) }
        if p.mood == .watching {
            // Плед и попкорн — поверх кольца, вместе с телом; концы кольца торчат из-под пледа.
            var wrap = ctx
            wrap.concatenate(place2)
            snuggle(wrap, r: r, S: S, pose: p)
        }
        extras(ctx, c: c, S: S, pose: p)
    }

    // MARK: - Мягкое тело

    /// Цвет лица и росчерков на теле — глубокий оттенок самого тела, а не чёрный.
    static func faceInk(_ p: SaturnPose) -> RGB {
        p.planet.mix(RGB(0.07, 0.05, 0.16), 0.84)
    }

    /// Заливка как у мягкой игрушки из света: основной цвет, к краю светлее, второй цвет медленно переливается пятном,
    /// по краю — лёгкая дымка.
    private static func paintBody(_ ctx: GraphicsContext, _ shape: Path, r: CGFloat, pose p: SaturnPose, main: RGB, second: RGB) {
        ctx.drawLayer { l in
            l.addFilter(.blur(radius: r * 0.16))
            l.fill(shape, with: .color(main.mix(second, 0.5).color.opacity(0.6)))
        }
        ctx.fill(shape, with: .radialGradient(Gradient(colors: [main.color, main.mix(.white, 0.3).color]),
                                              center: CGPoint(x: r * 0.05, y: r * 0.12), startRadius: 0, endRadius: r * 1.2))
        var inner = ctx
        inner.clip(to: shape)
        let all = Path(CGRect(x: -r * 2, y: -r * 2, width: r * 4, height: r * 4))
        let drift = CGPoint(x: cos(p.t * 0.45) * r * 0.6, y: sin(p.t * 0.33) * r * 0.45 + r * 0.25)
        inner.fill(all, with: .radialGradient(Gradient(colors: [second.color, second.color.opacity(0.5), second.color.opacity(0)]),
                                              center: drift, startRadius: 0, endRadius: r * 1.2))
        inner.fill(all, with: .radialGradient(Gradient(colors: [.white.opacity(0.22), .white.opacity(0)]),
                                              center: CGPoint(x: -r * 0.4, y: -r * 0.5), startRadius: 0, endRadius: r * 0.7))
        inner.drawLayer { l in
            l.addFilter(.blur(radius: r * 0.08))
            l.stroke(shape, with: .color(.white.opacity(0.14)), lineWidth: r * 0.14)
        }
    }

    /// Контур тела по позе: колышется, а на радости перетекает в сердечко.
    static func blob(radius r: CGFloat, pose p: SaturnPose, squircle: Bool = false) -> Path {
        blob(radius: r, phase: p.jelly, wobble: p.wobble * (squircle ? 0.8 : 1), heart: p.heart, squircle: squircle)
    }

    /// Окружность (или сквиркл), которую колышут три медленные гармоники; `heart` подмешивает сердечко.
    static func blob(radius r: CGFloat, phase: Double, wobble: Double, heart: Double, squircle: Bool) -> Path {
        let n = 96
        var pts: [CGPoint] = []
        pts.reserveCapacity(n)
        for i in 0..<n {
            let th: Double = Double(i) / Double(n) * 2.0 * Double.pi
            let c: Double = cos(th), sn: Double = sin(th)
            var k: Double = squircle ? pow(pow(abs(c), 4.0) + pow(abs(sn), 4.0), -0.25) : 1.0
            k += (heartRadius(th) - k) * heart
            let w1: Double = 0.55 * sin(2 * th + phase * 1.3 + 0.4)
            let w2: Double = 0.35 * sin(3 * th - phase * 1.7 + 1.9)
            let w3: Double = 0.2 * sin(5 * th + phase * 2.3 + 3.1)
            k *= 1 + wobble * (w1 + w2 + w3)
            let rr = Double(r)
            pts.append(CGPoint(x: c * rr * k, y: sn * rr * k))
        }
        // Гладко: квадратичные кривые через середины соседних точек.
        func mid(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }
        var path = Path()
        path.move(to: mid(pts[n - 1], pts[0]))
        for i in 0..<n { path.addQuadCurve(to: mid(pts[i], pts[(i + 1) % n]), control: pts[i]) }
        path.closeSubpath()
        return path
    }

    /// Радиус пухлого сердечка по углу (в долях среднего радиуса), y вниз.
    private static let heartTable: [Double] = {
        let bins = 256
        let pts = (0..<3000).map { i -> CGPoint in
            let t = Double(i) / 3000 * 2 * .pi
            let s: Double = sin(t)
            let x: Double = 16 * s * s * s
            let a: Double = 13 * cos(t) - 5 * cos(2 * t)
            let b: Double = 2 * cos(3 * t) + cos(4 * t)
            return CGPoint(x: x, y: -(a - b))
        }
        let cy = (pts.map(\.y).min()! + pts.map(\.y).max()!) / 2
        var table = [Double](repeating: 0, count: bins)
        for p in pts {
            let a = fract(atan2(p.y - cy, p.x) / (2.0 * Double.pi))
            let b = min(Int(a * Double(bins)), bins - 1)
            table[b] = max(table[b], hypot(p.x, p.y - cy))
        }
        for i in 0..<bins where table[i] == 0 { table[i] = table[(i + bins - 1) % bins] }
        // Скругляем впадину и кончик, чтобы сердце было мягким.
        let w = 7
        table = (0..<bins).map { i in (-w...w).map { table[(i + $0 + bins) % bins] }.reduce(0, +) / Double(2 * w + 1) }
        let mean = table.reduce(0, +) / Double(bins)
        return table.map { 1 + ($0 / mean * 1.04 - 1) * 0.85 }
    }()

    static func heartRadius(_ th: Double) -> Double {
        let x = fract(th / (2 * .pi)) * Double(heartTable.count)
        let i = Int(x) % heartTable.count, j = (i + 1) % heartTable.count
        return heartTable[i] + (heartTable[j] - heartTable[i]) * (x - floor(x))
    }

    /// Кольцо, нарисованное от руки: чуть больше оборота с разъезжающимися концами и завитком;
    /// линия «кипит» — дрожит пять раз в секунду, как в покадровой анимации.
    private static func ringDoodle(R: CGFloat, flat: CGFloat, t: Double) -> Path {
        let boil = floor(t * 5)
        let ph1 = hash(boil) * 2 * .pi, ph2 = hash(boil + 3) * 2 * .pi
        let n = 150, start = 2.3, sweep = 2 * Double.pi * 1.1
        var pts: [CGPoint] = []
        for i in 0...n {
            let u = Double(i) / Double(n), th = start + sweep * u
            let k = R * CGFloat(1 + 0.022 * sin(th * 3 + ph1) + 0.01 * sin(th * 7 + ph2) + 0.07 * u - 0.035)
            pts.append(CGPoint(x: cos(th) * k, y: sin(th) * k * flat))
        }
        // Завиток на конце — маленькая петля поперёк хода линии.
        let a = pts[n - 1], e = pts[n]
        let len = max(hypot(e.x - a.x, e.y - a.y), 0.0001)
        let tan = CGPoint(x: (e.x - a.x) / len, y: (e.y - a.y) / len)
        let nor = tan.x > 0 ? CGPoint(x: tan.y, y: -tan.x) : CGPoint(x: -tan.y, y: tan.x)
        let rho = R * 0.075
        for i in 1...28 {
            let f: Double = Double(i) / 28.0 * 2.0 * Double.pi
            let sf = CGFloat(sin(f)), cf = CGFloat(1 - cos(f))
            let px: CGFloat = e.x + tan.x * rho * sf + nor.x * rho * cf
            let py: CGFloat = e.y + tan.y * rho * sf + nor.y * rho * cf
            pts.append(CGPoint(x: px, y: py))
        }
        pts.append(CGPoint(x: e.x + tan.x * rho * 0.9, y: e.y + tan.y * rho * 0.9))
        var path = Path()
        path.addLines(pts)
        return path
    }

    // MARK: - Кино под пледом

    static let munchPeriod = 4.2

    /// Цикл попкорна: полёт зёрнышка ко рту (0…1) или nil; потом Artifact жуёт.
    static func munch(_ t: Double) -> (fly: Double?, chew: Bool) {
        let ph = fract(t / munchPeriod)
        if ph < 0.16 { return (ph / 0.16, false) }
        return (nil, ph < 0.5)
    }

    /// Укутан в клетчатый плед до подбородка, в руках ведёрко попкорна; зёрнышко то и дело летит в рот.
    private static func snuggle(_ ctx: GraphicsContext, r: CGFloat, S: CGFloat, pose p: SaturnPose) {
        // Плед: край огибает подбородок, ниже расходится складками.
        var top = Path()
        top.move(to: CGPoint(x: -r * 1.08, y: r * 0.12))
        top.addQuadCurve(to: CGPoint(x: r * 1.08, y: r * 0.12), control: CGPoint(x: 0, y: r * 0.82))
        var blanket = top
        blanket.addQuadCurve(to: CGPoint(x: r * 1.32, y: r * 1.16), control: CGPoint(x: r * 1.3, y: r * 0.5))
        blanket.addQuadCurve(to: CGPoint(x: 0, y: r * 1.2), control: CGPoint(x: r * 0.66, y: r * 1.3))
        blanket.addQuadCurve(to: CGPoint(x: -r * 1.32, y: r * 1.16), control: CGPoint(x: -r * 0.66, y: r * 1.3))
        blanket.addQuadCurve(to: CGPoint(x: -r * 1.08, y: r * 0.12), control: CGPoint(x: -r * 1.3, y: r * 0.5))
        blanket.closeSubpath()

        let base = p.accent.mix(RGB(0.55, 0.2, 0.22), 0.55)
        ctx.fill(blanket, with: .linearGradient(Gradient(colors: [base.mix(.white, 0.12).color, base.mix(.black, 0.35).color]),
                                                startPoint: CGPoint(x: 0, y: 0), endPoint: CGPoint(x: 0, y: r * 1.25)))
        var plaid = ctx
        plaid.clip(to: blanket)
        let light = base.mix(.white, 0.55), dark = base.mix(.black, 0.5)
        let step = r * 0.42
        for i in -4...4 {
            let x = CGFloat(i) * step, y = r * 0.15 + CGFloat(i + 4) * step * 0.5
            plaid.fill(Path(CGRect(x: x - r * 0.07, y: -r, width: r * 0.14, height: r * 3)), with: .color(light.color.opacity(0.22)))
            plaid.fill(Path(CGRect(x: -r * 2, y: y - r * 0.07, width: r * 4, height: r * 0.14)), with: .color(light.color.opacity(0.18)))
            plaid.fill(Path(CGRect(x: x + step / 2 - r * 0.012, y: -r, width: r * 0.024, height: r * 3)), with: .color(dark.color.opacity(0.4)))
        }
        // Складки.
        for sd in [-1.0, 1.0] {
            var fold = Path()
            fold.move(to: CGPoint(x: sd * r * 0.62, y: r * 0.62))
            fold.addQuadCurve(to: CGPoint(x: sd * r * 0.9, y: r * 1.15), control: CGPoint(x: sd * r * 0.68, y: r * 0.95))
            plaid.stroke(fold, with: .color(dark.color.opacity(0.35)), style: StrokeStyle(lineWidth: r * 0.06, lineCap: .round))
        }
        // Свет от экрана справа мерцает вместе со сменой кадров.
        let flicker = 0.18 + 0.12 * hash(floor(p.t * 3))
        plaid.fill(blanket, with: .linearGradient(Gradient(colors: [p.accent.mix(.white, 0.5).color.opacity(flicker), .clear]),
                                                  startPoint: CGPoint(x: r * 1.3, y: r * 0.4), endPoint: CGPoint(x: 0, y: r * 0.6)))
        // Подвёрнутый край и бахрома.
        ctx.stroke(top, with: .color(light.color), style: StrokeStyle(lineWidth: r * 0.17, lineCap: .round))
        ctx.stroke(top.offsetBy(dx: 0, dy: r * 0.05), with: .color(dark.color.opacity(0.35)),
                   style: StrokeStyle(lineWidth: r * 0.04, lineCap: .round))
        if S >= 30 {
            for i in 0..<9 {
                let x = -r * 1.1 + CGFloat(i) * r * 0.275
                let y = r * (1.2 + 0.05 * (1 - pow(x / (r * 1.3), 2)))
                var f = Path()
                f.move(to: CGPoint(x: x, y: y - r * 0.02))
                f.addLine(to: CGPoint(x: x + sin(p.t * 1.5 + Double(i)) * r * 0.02, y: y + r * 0.1))
                ctx.stroke(f, with: .color(light.color.opacity(0.8)), style: StrokeStyle(lineWidth: max(0.6, r * 0.035), lineCap: .round))
            }
        }

        // Ведёрко попкорна на коленях, слева — экран не загораживает.
        let bx = -r * 0.5, bTop = r * 0.56, bBot = r * 1.08, wT = r * 0.33, wB = r * 0.25
        var bucket = Path()
        bucket.move(to: CGPoint(x: bx - wT, y: bTop))
        bucket.addLine(to: CGPoint(x: bx + wT, y: bTop))
        bucket.addLine(to: CGPoint(x: bx + wB, y: bBot))
        bucket.addQuadCurve(to: CGPoint(x: bx - wB, y: bBot), control: CGPoint(x: bx, y: bBot + r * 0.04))
        bucket.closeSubpath()
        // Горка попкорна над краем.
        let kernels: [(CGFloat, CGFloat, CGFloat)] = [(-0.24, 0.02, 0.1), (0.24, 0.02, 0.1), (-0.12, -0.06, 0.12),
                                                      (0.12, -0.05, 0.12), (0, -0.12, 0.12), (-0.02, 0.01, 0.11)]
        for (dx, dy, kr) in kernels { kernel(ctx, at: CGPoint(x: bx + dx * r, y: bTop + dy * r), r: kr * r) }
        ctx.fill(bucket, with: .color(.white))
        var stripes = ctx
        stripes.clip(to: bucket)
        let red = RGB(0.92, 0.22, 0.25)
        for i in 0..<4 {
            let x0 = bx - wT + CGFloat(i * 2) * wT / 3.5
            var s = Path()
            s.move(to: CGPoint(x: x0, y: bTop))
            s.addLine(to: CGPoint(x: x0 + wT / 3.5, y: bTop))
            s.addLine(to: CGPoint(x: bx + (x0 + wT / 3.5 - bx) * wB / wT, y: bBot + r))
            s.addLine(to: CGPoint(x: bx + (x0 - bx) * wB / wT, y: bBot + r))
            s.closeSubpath()
            stripes.fill(s, with: .color(red.color))
        }
        stripes.fill(bucket, with: .linearGradient(Gradient(colors: [.clear, .black.opacity(0.28)]),
                                                   startPoint: CGPoint(x: bx - wT * 0.2, y: 0), endPoint: CGPoint(x: bx + wT, y: 0)))
        let rim = CGRect(x: bx - wT - r * 0.03, y: bTop - r * 0.035, width: (wT + r * 0.03) * 2, height: r * 0.08)
        ctx.fill(Path(roundedRect: rim, cornerRadius: rim.height / 2), with: .color(RGB(0.98, 0.95, 0.9).color))

        // Зёрнышко то подпрыгивает в ведёрке, то летит по дуге в рот.
        let hop = fract(p.t * 0.55 + 0.4)
        if hop < 0.35 {
            let k = hop / 0.35
            kernel(ctx, at: CGPoint(x: bx + r * 0.18, y: bTop - r * (0.12 + 0.3 * sin(k * .pi))), r: r * 0.09)
        }
        if let k = munch(p.t).fly {
            let mouth = CGPoint(x: p.look.x * S * 0.16 + p.lag.x * S, y: S * 0.13 + p.look.y * S * 0.11 + p.lag.y * S)
            let from = CGPoint(x: bx, y: bTop - r * 0.15)
            let e = 1 - pow(1 - k, 2)
            let pt = CGPoint(x: from.x + (mouth.x - from.x) * e, y: from.y + (mouth.y - from.y) * e - sin(k * .pi) * r * 0.45)
            kernel(ctx, at: pt, r: r * 0.1 * (1 - 0.35 * k))
        }
    }

    /// Воздушное зёрнышко попкорна: три пухлых комочка.
    private static func kernel(_ ctx: GraphicsContext, at c: CGPoint, r: CGFloat) {
        let cream = RGB(1, 0.96, 0.84), butter = RGB(1, 0.82, 0.4)
        for (dx, dy, k) in [(-0.45, 0.2, 0.75), (0.45, 0.2, 0.75), (0.0, -0.3, 0.85)] as [(CGFloat, CGFloat, CGFloat)] {
            let pt = CGPoint(x: c.x + dx * r, y: c.y + dy * r)
            ctx.fill(circle(pt, r * k), with: .radialGradient(Gradient(colors: [cream.color, butter.mix(cream, 0.3).color]),
                                                             center: CGPoint(x: pt.x - r * 0.2, y: pt.y - r * 0.25),
                                                             startRadius: 0, endRadius: r * k * 1.3))
        }
    }

    // MARK: - Обводка этапа

    /// «Комета» по замкнутому контуру: вспышка, хвост с градиентом и мягкий ореол.
    static func comet(_ ctx: GraphicsContext, along path: Path, width lw: CGFloat, stage st: SaturnStage) {
        let u = min(max(st.u, 0), 1)
        let alpha = 1 - smoothstep(0.42, 1, u)
        guard alpha > 0.01, !st.colors.isEmpty else { return }
        // Чем быстрее голова, тем длиннее хвост.
        let speed = 3 * SaturnStage.laps * pow(1 - u, 2)
        let tail = min(0.62, 0.14 + speed * 0.045)

        let flash = 0.45 * pow(1 - min(u * 2.5, 1), 2)
        if flash > 0.01 { ctx.stroke(path, with: .color(st.colors[0].color.opacity(flash)), lineWidth: lw * 0.8) }
        ctx.drawLayer { l in
            l.addFilter(.blur(radius: lw * 1.8))
            trail(l, path, head: st.head, tail: tail, colors: st.colors, width: lw * 2.4, alpha: alpha * 0.85)
        }
        trail(ctx, path, head: st.head, tail: tail, colors: st.colors, width: lw, alpha: alpha)
        let h = loop(path, st.head - 0.002, st.head).boundingRect
        ctx.fill(circle(CGPoint(x: h.midX, y: h.midY), lw * 0.75), with: .color(.white.opacity(alpha)))
    }

    // MARK: - Лицо

    private static func face(_ ctx: GraphicsContext, S: CGFloat, pose p: SaturnPose) {
        let lw = max(1, S * 0.04)
        let inkC = faceInk(p).color
        let react = p.reactionK < 1 ? p.reaction : nil
        let surprised = (p.poke ?? 1) < 0.7
        let sad = react == .sad && !surprised
        // Новый трек: глаза-звёздочки разгораются и медленно гаснут.
        let star = react == .wow && !surprised ? min(p.reactionK * 6, 1) * (1 - smoothstep(0.65, 1, p.reactionK)) : 0
        // Радостный подскок и новый трек рисуются тем же лицом, что и «Готово!».
        var p = p
        if react == .cheer || star > 0 { p.mood = .happy }
        // Лицо скользит по телу за взглядом, как по поверхности шара; к краю сжимается в ракурсе.
        let lx = p.look.x * S * 0.16 + p.lag.x * S, ly = p.look.y * S * 0.11 + p.lag.y * S
        let turn = 1 - 0.32 * min(abs(p.look.x), 1)
        // Быстрый взгляд вытягивает глаза по ходу движения.
        let vx = abs(p.lookV.x), vy = abs(p.lookV.y)
        let stretch = min(max((vx - vy) * 0.04, -0.3), 0.3)

        // Щёки.
        let blushA: Double
        switch p.mood {
        case .happy: blushA = 0.6
        case .listening: blushA = 0.38
        case .working: blushA = 0.32
        case .idle: blushA = 0.24
        case .sleeping: blushA = 0.2
        case .thinking: blushA = 0.16
        case .vibing: blushA = 0.45
        case .watching: blushA = 0.32
        }
        for sd in [-1.0, 1.0] {
            let cx = sd * S * 0.27 * turn + lx, cy = S * 0.08 + ly
            ctx.fill(Path(ellipseIn: CGRect(x: cx - S * 0.06, y: cy - S * 0.028, width: S * 0.12, height: S * 0.056)),
                     with: .color(blush.color.opacity(blushA * 0.55)))
        }

        // Глаза и брови.
        // Глаза — маленькие точки, как в референсах; в крошечной чёлке чуть крупнее, чтобы читались.
        let small = S < 34
        var ew = S * (small ? 0.11 : 0.085), eh = S * (small ? 0.14 : 0.105)
        switch p.mood {
        case .listening: ew *= 1.1; eh *= 1.15
        case .watching: ew *= 1.06; eh *= 1.12
        case .working: eh *= 0.78
        default: break
        }
        if surprised { ew *= 1.15; eh *= 1.2 }
        ew *= (1 + stretch) * turn; eh *= 1 - stretch * 0.7
        for sd in [-1.0, 1.0] {
            let ex = sd * S * 0.17 * turn + lx, ey = -S * 0.04 + ly
            if star > 0 {
                // Свечение, звёздочка с мерцанием и блик-искорка у края.
                let e = CGPoint(x: ex, y: ey)
                let r = max(ew * 1.3, S * 0.12) * (0.6 + 0.4 * star) * (1 + 0.1 * sin(p.t * 11 + sd))
                let gold = RGB(1, 0.8, 0.22)
                ctx.fill(circle(e, r * 1.9), with: .radialGradient(
                    Gradient(colors: [gold.color.opacity(0.6 * star), gold.color.opacity(0)]),
                    center: e, startRadius: 0, endRadius: r * 1.9))
                // Тёмная подложка — звезда читается и на светлом теле.
                ctx.fill(sparkle(e, r * 1.18), with: .color(inkC.opacity(0.55 * star)))
                ctx.fill(sparkle(e, r), with: .color(gold.mix(.white, 0.15).color.opacity(star)))
                ctx.fill(sparkle(CGPoint(x: ex + sd * r * 0.75, y: ey - r * 0.7), r * 0.32 * abs(sin(p.t * 7 + sd))),
                         with: .color(.white.opacity(star)))
                // На затухании сквозь звезду проступает обычный глаз.
                if star < 1 {
                    let h = max(eh * p.lid, lw * 0.8)
                    ctx.fill(Path(ellipseIn: CGRect(x: ex - ew / 2, y: ey - h / 2, width: ew, height: h)),
                             with: .color(inkC.opacity(1 - star)))
                }
            } else if sad {
                // Веки приспущены, взгляд вниз.
                let h = max(eh * 0.55 * p.lid, lw * 0.8)
                ctx.fill(Path(ellipseIn: CGRect(x: ex - ew / 2, y: ey - h / 2 + eh * 0.15, width: ew, height: h)), with: .color(inkC))
            } else if p.mood == .sleeping || p.mood == .vibing, !surprised {
                // Во сне и под музыку глаза закрыты; под музыку — довольнее и жирнее.
                var arc = Path()
                arc.move(to: CGPoint(x: ex - ew * 0.7, y: ey))
                arc.addQuadCurve(to: CGPoint(x: ex + ew * 0.7, y: ey), control: CGPoint(x: ex, y: ey + eh * 0.5))
                ctx.stroke(arc, with: .color(inkC), style: StrokeStyle(lineWidth: p.mood == .vibing ? lw * 1.15 : lw, lineCap: .round))
            } else if p.mood == .happy, !surprised {
                var arc = Path()
                arc.move(to: CGPoint(x: ex - ew * 0.75, y: ey + eh * 0.18))
                arc.addQuadCurve(to: CGPoint(x: ex + ew * 0.75, y: ey + eh * 0.18), control: CGPoint(x: ex, y: ey - eh * 0.6))
                ctx.stroke(arc, with: .color(inkC), style: StrokeStyle(lineWidth: lw * 1.1, lineCap: .round))
            } else {
                let h = max(eh * p.lid, lw * 0.8)
                ctx.fill(Path(ellipseIn: CGRect(x: ex - ew / 2, y: ey - h / 2, width: ew, height: h)), with: .color(inkC))
            }

            let brow: (inner: CGFloat, outer: CGFloat)?
            if surprised { brow = (-0.05, -0.04) } else if sad { brow = (-0.06, 0.01) } else {
                switch p.mood {
                case .listening: brow = (-0.035, -0.02)
                case .watching: brow = (-0.03, -0.025)
                case .working: brow = (0.03, -0.02)
                case .thinking: brow = sd < 0 ? (-0.05, -0.06) : (0.01, 0.005)
                default: brow = nil
                }
            }
            if S >= 20, let brow {
                let by = ey - eh * 0.5 - S * 0.08
                var b = Path()
                b.move(to: CGPoint(x: ex - sd * S * 0.05, y: by + brow.inner * S))
                b.addLine(to: CGPoint(x: ex + sd * S * 0.05, y: by + brow.outer * S))
                ctx.stroke(b, with: .color(inkC), style: StrokeStyle(lineWidth: lw * 0.8, lineCap: .round))
            }
        }

        // Рот.
        let mx = lx, my = S * 0.13 + ly
        let tongue = RGB(1, 0.45, 0.52).color
        if surprised || p.mood == .listening {
            let w = S * (surprised ? 0.1 : 0.075), h = S * (surprised ? 0.12 : 0.085)
            ctx.fill(Path(ellipseIn: CGRect(x: mx - w / 2, y: my - h / 2, width: w, height: h)), with: .color(inkC))
            return
        }
        var m = Path()
        if sad {
            m.move(to: CGPoint(x: mx - S * 0.07, y: my + S * 0.03))
            m.addQuadCurve(to: CGPoint(x: mx + S * 0.07, y: my + S * 0.03), control: CGPoint(x: mx, y: my - S * 0.04))
            ctx.stroke(m, with: .color(inkC), style: StrokeStyle(lineWidth: lw, lineCap: .round))
            return
        }
        switch p.mood {
        case .vibing:
            // Улыбка приоткрывается в такт — подпевает.
            let open = pow(abs(cos((p.beat ?? 0) * .pi)), 4)
            m.move(to: CGPoint(x: mx - S * 0.085, y: my - S * 0.01))
            m.addLine(to: CGPoint(x: mx + S * 0.085, y: my - S * 0.01))
            m.addQuadCurve(to: CGPoint(x: mx - S * 0.085, y: my - S * 0.01), control: CGPoint(x: mx, y: my + S * (0.06 + 0.1 * open)))
            m.closeSubpath()
            ctx.fill(m, with: .color(inkC))
        case .watching where munch(p.t).chew:
            // Жуёт попкорн: щека надута, рот ходит вверх-вниз.
            let k = abs(sin(p.t * 13))
            let w = S * (0.07 + 0.02 * k), h = S * (0.02 + 0.035 * k)
            ctx.fill(Path(ellipseIn: CGRect(x: mx - w / 2, y: my - h / 2, width: w, height: h)), with: .color(inkC))
            ctx.fill(circle(CGPoint(x: mx - S * 0.2, y: my - S * 0.04), S * (0.06 + 0.012 * k)),
                     with: .color(blush.color.opacity(0.35)))
        case .watching:
            // Увлечённо смотрит: рот чуть приоткрыт в улыбке.
            m.move(to: CGPoint(x: mx - S * 0.065, y: my - S * 0.005))
            m.addLine(to: CGPoint(x: mx + S * 0.065, y: my - S * 0.005))
            m.addQuadCurve(to: CGPoint(x: mx - S * 0.065, y: my - S * 0.005), control: CGPoint(x: mx, y: my + S * 0.1))
            m.closeSubpath()
            ctx.fill(m, with: .color(inkC))
        case .idle:
            m.move(to: CGPoint(x: mx - S * 0.08, y: my))
            m.addQuadCurve(to: CGPoint(x: mx + S * 0.08, y: my), control: CGPoint(x: mx, y: my + S * 0.08))
            ctx.stroke(m, with: .color(inkC), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        case .thinking:
            m.move(to: CGPoint(x: mx - S * 0.03, y: my + S * 0.02))
            m.addQuadCurve(to: CGPoint(x: mx + S * 0.09, y: my - S * 0.015), control: CGPoint(x: mx + S * 0.03, y: my + S * 0.045))
            ctx.stroke(m, with: .color(inkC), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        case .working:
            // Сосредоточен: губы в линию, кончик языка в уголке.
            ctx.fill(Path(ellipseIn: CGRect(x: mx + S * 0.02, y: my - S * 0.005, width: S * 0.06, height: S * 0.065)), with: .color(tongue))
            m.move(to: CGPoint(x: mx - S * 0.07, y: my))
            m.addLine(to: CGPoint(x: mx + S * 0.07, y: my - S * 0.008))
            ctx.stroke(m, with: .color(inkC), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        case .happy:
            m.move(to: CGPoint(x: mx - S * 0.11, y: my - S * 0.02))
            m.addLine(to: CGPoint(x: mx + S * 0.11, y: my - S * 0.02))
            m.addQuadCurve(to: CGPoint(x: mx - S * 0.11, y: my - S * 0.02), control: CGPoint(x: mx, y: my + S * 0.2))
            m.closeSubpath()
            ctx.fill(m, with: .color(inkC))
            var inner = ctx
            inner.clip(to: m)
            inner.fill(Path(ellipseIn: CGRect(x: mx - S * 0.06, y: my + S * 0.04, width: S * 0.12, height: S * 0.1)), with: .color(tongue))
        case .sleeping:
            let k = 0.5 + 0.5 * sin(p.t * 1.1)
            let w = S * 0.05, h = S * (0.035 + 0.02 * k)
            ctx.fill(Path(ellipseIn: CGRect(x: mx - w / 2, y: my - h / 2, width: w, height: h)), with: .color(inkC))
        case .listening:
            break
        }
    }

    private static func trail(_ ctx: GraphicsContext, _ path: Path, head: Double, tail: Double, colors: [RGB], width: CGFloat, alpha: Double) {
        let n = 18
        for i in 0..<n {
            let k0 = Double(i) / Double(n), k1 = Double(i + 1) / Double(n)
            let seg = loop(path, head - tail * k1, head - tail * k0 + 0.002)
            let col = sample(colors, k0).mix(.white, i < 2 ? 0.35 : 0)
            ctx.stroke(seg, with: .color(col.color.opacity(alpha * pow(1 - k0, 1.3))),
                       style: StrokeStyle(lineWidth: width * (1 - 0.45 * CGFloat(k0)), lineCap: .butt))
        }
    }

    /// Участок замкнутого контура между долями `a` и `b` (любыми, с переходом через начало).
    private static func loop(_ path: Path, _ a: Double, _ b: Double) -> Path {
        let len = b - a
        if len >= 1 { return path }
        let fa = fract(a), fb = fa + len
        if fb <= 1 { return path.trimmedPath(from: fa, to: fb) }
        var p = path.trimmedPath(from: fa, to: 1)
        p.addPath(path.trimmedPath(from: 0, to: fb - 1))
        return p
    }

    // MARK: - Украшения по настроению

    private static func extras(_ ctx: GraphicsContext, c: CGPoint, S: CGFloat, pose p: SaturnPose) {
        switch p.mood {
        case .thinking:
            // Облачко из трёх точек над головой.
            for i in 0..<3 {
                let d = Double(i)
                let pt = CGPoint(x: c.x + S * (0.5 + 0.13 * d), y: c.y - S * (0.6 + 0.12 * d) + sin(p.t * 2 + d) * S * 0.02)
                let a = 0.3 + 0.7 * max(0, sin(p.t * 3 - d * 0.8))
                ctx.fill(circle(pt, S * (0.03 + 0.014 * d)), with: .color(.white.opacity(a)))
            }
        case .working:
            // Капля пота скатывается по виску.
            let ph = fract(p.t * 0.6)
            if ph < 0.7 {
                let k = ph / 0.7
                let pt = CGPoint(x: c.x + S * (0.5 + 0.03 * k), y: c.y - S * 0.32 + S * 0.3 * k)
                drop(ctx, at: pt, r: S * 0.045, color: RGB(0.6, 0.84, 1).color.opacity(0.9 * sin(k * .pi)))
            }
            // Искры летят от тела.
            for i in 0..<5 {
                let d = Double(i)
                let ph = fract(p.t * 1.3 + d * 0.2)
                let ang = -2.6 + hash(d + floor(p.t * 1.3 + d * 0.2)) * 2.2
                let dist = S * (0.6 + 0.3 * ph)
                let pt = CGPoint(x: c.x + cos(ang) * dist, y: c.y + sin(ang) * dist)
                ctx.fill(circle(pt, S * 0.022 * (1 - ph)), with: .color(p.accent.mix(.white, 0.3).color.opacity(1 - ph)))
            }
        case .happy:
            // Салют из звёздочек.
            for i in 0..<8 {
                let d = Double(i)
                let ph = fract(p.t * 0.8 + d * 0.125)
                let ang = d / 8 * 2 * .pi + 0.3
                let dist = S * (0.6 + 0.3 * ph)
                let pt = CGPoint(x: c.x + cos(ang) * dist, y: c.y + sin(ang) * dist * 0.85)
                ctx.fill(sparkle(pt, S * 0.07 * (1 - ph * 0.7)), with: .color(rainbow[i % rainbow.count].color.opacity(1 - ph)))
            }
        case .sleeping:
            // Улетающие «z».
            for i in 0..<3 {
                let ph = fract(p.t * 0.25 + Double(i) / 3)
                let pt = CGPoint(x: c.x + S * (0.45 + 0.2 * ph) + sin(ph * 6) * S * 0.04, y: c.y - S * (0.4 + 0.4 * ph))
                ctx.draw(Text("z").font(.system(size: S * (0.14 + 0.14 * ph), weight: .heavy, design: .rounded))
                            .foregroundColor(.white.opacity(0.7 * sin(ph * .pi))), at: pt)
            }
        case .listening:
            // Мягкие волны вокруг — внимательно слушает.
            for i in 0..<2 {
                let ph = fract(p.t * 0.9 + Double(i) * 0.5)
                ctx.stroke(circle(c, S * (0.6 + 0.3 * ph)), with: .color(p.accent.color.opacity(0.5 * (1 - ph))), lineWidth: max(0.6, S * 0.03))
            }
        case .vibing:
            // Ноты поднимаются по бокам и покачиваются в такт.
            let beat = p.beat ?? p.t
            for i in 0..<4 {
                let d = Double(i)
                let ph = fract(beat * 0.25 + d * 0.25)
                let side = i % 2 == 0 ? 1.0 : -1.0
                let pt = CGPoint(x: c.x + side * S * (0.62 + 0.12 * ph) + sin(ph * 7 + d) * S * 0.05,
                                 y: c.y - S * (0.05 + 0.6 * ph))
                let color = (i % 2 == 0 ? p.accent : p.accent.mix(.white, 0.45)).color
                ctx.draw(Text(i % 3 == 0 ? "♫" : "♪").font(.system(size: S * (0.2 + 0.06 * sin(ph * .pi)), weight: .bold))
                            .foregroundColor(color.opacity(sin(ph * .pi))), at: pt)
            }
        case .idle, .watching:
            break
        }
        // Реакции на плеер поверх настроения.
        if let react = p.reaction, p.reactionK < 1 {
            let k = p.reactionK
            switch react {
            case .wow:
                // Ноты разлетаются во все стороны.
                for i in 0..<7 {
                    let d = Double(i)
                    let ang = -.pi / 2 + (d - 3) * 0.42
                    let dist = S * (0.45 + 0.6 * (1 - pow(1 - k, 3)))
                    let pt = CGPoint(x: c.x + cos(ang) * dist, y: c.y + sin(ang) * dist * 0.8)
                    let color = rainbow[i % rainbow.count].color.opacity(1 - k)
                    // Новое видео — звёздочки вместо нот.
                    if p.mood == .watching {
                        ctx.fill(sparkle(pt, S * 0.08 * (1 - k * 0.5)), with: .color(color))
                    } else {
                        ctx.draw(Text(i % 2 == 0 ? "♪" : "♫").font(.system(size: S * 0.22, weight: .bold))
                                    .foregroundColor(color), at: pt)
                    }
                }
            case .cheer:
                for i in 0..<6 {
                    let d = Double(i)
                    let ang = d / 6 * 2 * .pi - .pi / 2
                    let dist = S * (0.55 + 0.35 * k)
                    let pt = CGPoint(x: c.x + cos(ang) * dist, y: c.y + sin(ang) * dist * 0.85)
                    ctx.fill(sparkle(pt, S * 0.07 * (1 - k * 0.6)), with: .color(rainbow[i].color.opacity(1 - k)))
                }
            case .sad:
                // Слезинка по щеке.
                let pt = CGPoint(x: c.x - S * 0.3, y: c.y + S * (0.02 + 0.3 * k))
                drop(ctx, at: pt, r: S * 0.04, color: RGB(0.6, 0.84, 1).color.opacity(0.9 * sin(k * .pi)))
            }
        }
        // Радость: расходящаяся волна при смене настроения.
        if p.mood == .happy, let k = p.change {
            ctx.stroke(circle(c, S * (0.6 + 0.4 * k)),
                       with: .color(.white.opacity(0.7 * (1 - k))), lineWidth: max(0.6, S * 0.03))
        }
    }

    /// Огонёк на кольце: в работе бегает быстро цветом агента, в раздумьях — спутник медленно плывёт.
    private static func ringMarks(_ ctx: GraphicsContext, front: Bool, ringPoint: (Double) -> CGPoint,
                                  r: CGFloat, pose p: SaturnPose, ring: RGB) {
        let marks: [(Double, CGFloat, RGB)]
        switch p.mood {
        case .working: marks = [(p.spin, r * 0.13, p.accent), (p.spin + .pi, r * 0.1, p.accent.mix(.white, 0.3))]
        case .thinking: marks = [(p.spin, r * 0.15, ring.mix(.white, 0.5))]
        case .idle, .listening: marks = [(p.spin, r * 0.1, ring.mix(.white, 0.25))]
        case .vibing: marks = [(p.spin, r * 0.09, p.accent), (p.spin + 2 * .pi / 3, r * 0.07, p.accent.mix(.white, 0.4)),
                               (p.spin + 4 * .pi / 3, r * 0.07, p.accent.mix(.white, 0.4))]
        default: marks = []
        }
        for (th, size, color) in marks {
            let a = th.truncatingRemainder(dividingBy: 2 * .pi)
            guard (sin(a) > 0) == front else { continue }
            let pt = ringPoint(a)
            if p.mood == .working {
                ctx.drawLayer { l in
                    l.addFilter(.blur(radius: size * 1.2))
                    l.fill(circle(pt, size * 2), with: .color(color.color.opacity(0.7)))
                }
            }
            // Спутник — мягкий ромбик, который неспешно кувыркается.
            let gem = Path(roundedRect: CGRect(x: -size, y: -size, width: size * 2, height: size * 2), cornerRadius: size * 0.55,
                           style: .continuous)
                .applying(CGAffineTransform(rotationAngle: .pi / 4 + sin(p.t * 1.1 + th) * 0.5)
                    .concatenating(CGAffineTransform(translationX: pt.x, y: pt.y)))
            ctx.fill(gem, with: .linearGradient(Gradient(colors: [color.mix(.white, 0.35).color, color.color]),
                                                startPoint: CGPoint(x: pt.x - size, y: pt.y - size),
                                                endPoint: CGPoint(x: pt.x + size, y: pt.y + size)))
            if !front { ctx.fill(gem, with: .color(.black.opacity(0.35))) }
        }
    }

    /// Наушники поверх головы: дужка и две чашки; надеваются сверху вниз.
    private static func headphones(_ ctx: GraphicsContext, half: CGFloat, S: CGFloat, pose p: SaturnPose) {
        let k = p.phones
        guard k > 0.01 else { return }
        var ctx = ctx
        ctx.opacity = min(1, k * 1.5)
        ctx.translateBy(x: 0, y: -(1 - k) * half * 0.9)
        let dark = RGB(0.15, 0.15, 0.19), lw = max(1.2, half * 0.14)
        // Дужка чуть шире головы.
        var band = Path()
        band.addArc(center: CGPoint(x: 0, y: half * 0.05), radius: half * 1.1,
                    startAngle: .degrees(195), endAngle: .degrees(345), clockwise: false)
        ctx.stroke(band, with: .color(dark.color), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        var hi = Path()
        hi.addArc(center: CGPoint(x: 0, y: half * 0.05), radius: half * 1.1 + lw * 0.25,
                  startAngle: .degrees(235), endAngle: .degrees(275), clockwise: false)
        ctx.stroke(hi, with: .color(.white.opacity(0.35)), style: StrokeStyle(lineWidth: lw * 0.3, lineCap: .round))
        // Чашки на висках, на подушках — цвет музыки.
        let w = half * 0.36, h = half * 0.62
        for sd in [-1.0, 1.0] {
            let cx = sd * (half + w * 0.12)
            let cup = CGRect(x: cx - w / 2, y: -h / 2 + half * 0.05, width: w, height: h)
            ctx.fill(Path(roundedRect: cup, cornerRadius: w * 0.45, style: .continuous), with: .color(dark.color))
            let pad = cup.insetBy(dx: w * 0.22, dy: h * 0.18).offsetBy(dx: sd * w * 0.08, dy: 0)
            ctx.fill(Path(roundedRect: pad, cornerRadius: pad.width / 2, style: .continuous),
                     with: .color(p.accent.color.opacity(0.85)))
        }
    }

    private static func drop(_ ctx: GraphicsContext, at pt: CGPoint, r: CGFloat, color: Color) {
        var drop = Path()
        drop.move(to: CGPoint(x: pt.x, y: pt.y - r * 2))
        drop.addQuadCurve(to: CGPoint(x: pt.x + r, y: pt.y), control: CGPoint(x: pt.x + r * 0.9, y: pt.y - r))
        drop.addArc(center: pt, radius: r, startAngle: .zero, endAngle: .degrees(180), clockwise: false)
        drop.addQuadCurve(to: CGPoint(x: pt.x, y: pt.y - r * 2), control: CGPoint(x: pt.x - r * 0.9, y: pt.y - r))
        ctx.fill(drop, with: .color(color))
    }

    // MARK: - Геометрия

    static func circle(_ c: CGPoint, _ r: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
    }

    /// Четырёхлучевая звёздочка.
    static func sparkle(_ c: CGPoint, _ r: CGFloat) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: c.x, y: c.y - r))
        p.addQuadCurve(to: CGPoint(x: c.x + r, y: c.y), control: c)
        p.addQuadCurve(to: CGPoint(x: c.x, y: c.y + r), control: c)
        p.addQuadCurve(to: CGPoint(x: c.x - r, y: c.y), control: c)
        p.addQuadCurve(to: CGPoint(x: c.x, y: c.y - r), control: c)
        return p
    }

    static func sample(_ cs: [RGB], _ k: Double) -> RGB {
        guard cs.count > 1 else { return cs.first ?? .white }
        let x = min(max(k, 0), 1) * Double(cs.count - 1)
        let i = min(Int(x), cs.count - 2)
        return cs[i].mix(cs[i + 1], x - Double(i))
    }

    static func fract(_ x: Double) -> Double { x - floor(x) }

    static func hash(_ n: Double) -> Double { fract(sin(n * 12.9898) * 43758.5453) }

    static func smoothstep(_ a: Double, _ b: Double, _ x: Double) -> Double {
        let k = min(max((x - a) / (b - a), 0), 1)
        return k * k * (3 - 2 * k)
    }
}

/// Artifact в вырезе: глаза за курсором, поза, огонёк и свет по настроению, цветная обводка на каждом этапе. Цвета — из настроек.
struct SaturnView: View {
    let mood: ActivityHub.Mood
    let accent: Color
    /// Текущий этап задачи; его смена запускает цветную обводку.
    var stage = ""
    /// Положение курсора в координатном пространстве "notch".
    let mouse: () -> CGPoint
    var onPoke: () -> Void = {}
    /// Компактный вид для свёрнутой чёлки: скруглённый квадрат с лицом.
    var compact = false
    /// Явный маскот (для превью в редакторе); иначе — собранный пользователем из настроек.
    var mascot: Mascot?
    /// Явные цвета (для превью и снапшотов); иначе — из настроек.
    var planet: Paint?
    var ring: Paint?
    /// Темп играющей музыки (уд/мин) — надевает наушники и задаёт такт; nil — тишина.
    var music: Double?
    /// Последняя реакция на плеер; смена `reactionID` проигрывает её заново.
    var reaction: MusicReaction?
    var reactionID = 0
    var greetingStarted: Date?

    @AppStorage(Paint.planetKey) private var storedPlanet = Paint.sky
    @AppStorage(Paint.ringKey) private var storedRing = Paint.violet
    @AppStorage(Mascot.key) private var storedMascot = Mascot.standard
    @State private var brain = SaturnBrain()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let accentRGB = RGB(accent)
        let planetRGB = (planet ?? storedPlanet).rgb ?? accentRGB
        let ringRGB = (ring ?? storedRing).rgb ?? accentRGB
        GeometryReader { geo in
            let frame = geo.frame(in: .named("notch"))
            TimelineView(.animation(minimumInterval: reduceMotion ? 0.25 : mood == .sleeping ? 1.0 / 15 : nil)) { tl in
                let p = reduceMotion ? MascotArt.still(mood) : pose(now: tl.date, frame: frame, accent: accentRGB)
                Canvas { ctx, size in
                    var colored = p
                    let signal = AssistantSignal.state(mood: mood, step: stage)
                    if brain.signal != signal {
                        brain.previousSignal = brain.signal
                        brain.signal = signal
                        brain.signalAt = tl.date
                    }
                    colored.activityStep = stage
                    colored.previousSignal = reduceMotion ? nil : brain.previousSignal
                    colored.signalTransition = reduceMotion ? 1 : Saturn.smoothstep(0, 0.32, tl.date.timeIntervalSince(brain.signalAt))
                    colored.planet = planetRGB; colored.ring = ringRGB; colored.accent = accentRGB
                    if reduceMotion {
                        colored.phones = music == nil ? 0 : 1
                        colored.compactness = compact ? 1 : 0
                    }
                    MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: colored,
                                   mascot: mascot ?? storedMascot, compact: compact)
                }
            }
        }
        .contentShape(Rectangle())
        .onHover { inside in
            if inside, !compact, greetingStarted == nil,
               brain.hoverAt.map({ Date().timeIntervalSince($0) > 12 }) ?? true {
                brain.greetingAt = Date()
                brain.hoverAt = Date()
            }
        }
        .onAppear {
            brain.lastFrame = Date()
            brain.compactness.value = compact ? 1 : 0
        }
        .onTapGesture {
            brain.pokeAt = Date()
            onPoke()
        }
    }

    private func pose(now: Date, frame: CGRect, accent: RGB) -> SaturnPose {
        let t = now.timeIntervalSinceReferenceDate
        let dt = max(0, min(now.timeIntervalSince(brain.lastFrame), 0.1))
        brain.lastFrame = now
        if brain.lastMood != mood {
            if brain.lastMood != nil { brain.moodAt = now }
            brain.lastMood = mood
        }

        // Взгляд: за курсором; в раздумьях — вверх, во сне — прямо.
        let target: CGPoint
        switch mood {
        case .thinking: target = CGPoint(x: 0.5 + sin(t * 0.8) * 0.2, y: -0.7)
        case .sleeping: target = .zero
        // Смотрит вправо, на превью ролика, и изредка поводит глазами; в свёрнутой чёлке превью нет — следит за курсором.
        case .watching where !compact: target = CGPoint(x: 0.75 + sin(t * 0.4) * 0.08, y: 0.18 + sin(t * 0.27) * 0.05)
        default:
            let m = mouse()
            let dx = m.x - frame.midX, dy = m.y - frame.midY
            let len = max(hypot(dx, dy), 0.001)
            let k = min(len / 180, 1)
            target = CGPoint(x: dx / len * k, y: dy / len * k)
        }
        // Взгляд на пружине: догоняет цель с лёгким перелётом и покачиванием.
        let steps = max(1, Int(ceil(dt / (1.0 / 120))))
        let h = dt / Double(steps)
        for _ in 0..<steps {
            brain.lookV.x += ((target.x - brain.look.x) * 140 - brain.lookV.x * 13) * h
            brain.lookV.y += ((target.y - brain.look.y) * 140 - brain.lookV.y * 13) * h
            brain.look.x += brain.lookV.x * h
            brain.look.y += brain.lookV.y * h
        }

        // Огонёк по кольцу.
        let speed: Double
        switch mood {
        case .working: speed = 5
        case .thinking: speed = 1.2
        case .vibing: speed = 1.8
        case .idle, .listening: speed = 0.45
        default: speed = 0
        }
        brain.speed += (speed - brain.speed) * (1 - exp(-dt * 4))
        brain.spin += brain.speed * dt

        // Музыка: такт копится, а не считается от времени — смена темпа не дёргает позу.
        if let bpm = music { brain.beat += bpm / 60 * dt }
        brain.phones += ((music == nil ? 0 : 1) - brain.phones) * (1 - exp(-dt * 6))
        // Первый кадр только запоминает реакцию: раскрытие чёлки не должно её повторять.
        if brain.reactionID != reactionID {
            if brain.reactionID != nil, reaction != nil { brain.reactionAt = now }
            brain.reactionID = reactionID
        }
        var reactionK = 1.0
        if let r0 = brain.reactionAt, let reaction {
            reactionK = now.timeIntervalSince(r0) / Self.reactionLength(reaction)
            if reactionK >= 1 { brain.reactionAt = nil }
        }

        // Моргание.
        var lid: CGFloat = 1
        if brain.blinkStart == nil, now > brain.nextBlink { brain.blinkStart = now }
        if let b = brain.blinkStart {
            let p = now.timeIntervalSince(b) / 0.16
            if p >= 1 {
                brain.blinkStart = nil
                brain.nextBlink = now.addingTimeInterval(.random(in: 2.2...5.5))
            } else {
                lid = max(0.08, abs(1 - 2 * p))
            }
        }

        // Тело: покачивание, подпрыгивания, наклон головы.
        var scale: CGFloat = 1, lift: CGFloat = 0, squash: CGFloat = 0, tilt = 0.0
        switch mood {
        case .idle:
            lift = sin(t * 1.6) * 0.02; tilt = sin(t * 0.7) * 0.05; squash = sin(t * 3.2) * 0.012
        case .sleeping:
            squash = sin(t * 1.1) * 0.035; tilt = 0.14
        case .listening:
            lift = sin(t * 2) * 0.012; tilt = -0.13 + Double(brain.look.x) * 0.06; scale = 1.04
        case .thinking:
            lift = sin(t * 1.3) * 0.02; tilt = 0.08 + sin(t * 0.6) * 0.06
        case .working:
            let b = abs(sin(t * 9))
            lift = b * 0.028; squash = (0.45 - b) * 0.07; tilt = sin(t * 4.5) * 0.04
        case .happy:
            let ph = Saturn.fract(t * 1.7), h = 4 * ph * (1 - ph)
            lift = h * 0.085; squash = 0.11 * pow(1 - h, 8) - 0.05 * h; tilt = sin(t * 5.3) * 0.09
        case .vibing:
            // Кивает на каждую долю и раскачивается из стороны в сторону.
            let b = brain.beat, bob = abs(sin(b * .pi))
            lift = bob * 0.03; squash = pow(1 - bob, 6) * 0.06 - bob * 0.015; tilt = sin(b * .pi / 2) * 0.13
        case .watching:
            // Подался к экрану и почти не двигается.
            lift = sin(t * 1.2) * 0.01; tilt = 0.08 + sin(t * 0.5) * 0.03; scale = 1.03
        }
        if reactionK < 1, let reaction {
            let k = reactionK, env = sin(k * .pi)
            switch reaction {
            case .wow: scale += sin(k * .pi * 3) * (1 - k) * 0.14; lift += env * 0.04
            case .sad: lift -= env * 0.03; tilt += env * 0.12; squash += env * 0.05
            case .cheer:
                let h = sin(min(k * 2, 1) * .pi)
                lift += h * 0.09; squash -= h * 0.05
            }
        }
        if compact { lift *= 0.5 }
        var poke: Double?
        if let p0 = brain.pokeAt {
            let p = now.timeIntervalSince(p0) / 0.8
            if p < 1 {
                poke = p
                scale += sin(p * .pi * 3) * (1 - p) * 0.12
                tilt += sin(p * .pi * 4) * (1 - p) * 0.22
            } else { brain.pokeAt = nil }
        }
        brain.bodyLift.advance(to: Double(lift), dt: dt, frequency: 20)
        brain.bodySquash.advance(to: Double(squash), dt: dt, frequency: 23)
        brain.bodyTilt.advance(to: tilt, dt: dt, frequency: 15)
        brain.bodyScale.advance(to: Double(scale), dt: dt, frequency: 18)
        brain.compactness.advance(to: compact ? 1 : 0, dt: dt, frequency: 16, damping: 0.9)
        lift = brain.bodyLift.value
        squash = brain.bodySquash.value
        tilt = brain.bodyTilt.value
        scale = brain.bodyScale.value
        // Лицо — мягкая пружина за телом: при прыжках и наклонах отстаёт и догоняет.
        for _ in 0..<steps {
            brain.faceV.x += ((tilt - brain.face.x) * 90 - brain.faceV.x * 7) * h
            brain.faceV.y += ((Double(lift) - brain.face.y) * 90 - brain.faceV.y * 7) * h
            brain.face.x += brain.faceV.x * h
            brain.face.y += brain.faceV.y * h
        }
        let lagX: Double = (brain.face.x - tilt) * 0.5
        let lagY: Double = (Double(lift) - brain.face.y) * 3
        let lag = CGPoint(x: lagX, y: lagY)

        var change: Double?
        if let m0 = brain.moodAt {
            let p = now.timeIntervalSince(m0) / 0.6
            if p < 1 {
                change = p
                scale += sin(p * .pi * 2) * (1 - p) * 0.07
            } else { brain.moodAt = nil }
        }

        // Обводка этапа: новая «комета» стартует оттуда, где была прежняя.
        let key = "\(mood.rawValue)|\(stage)"
        if brain.stageKey != key {
            let colors = Saturn.stageColors(mood: mood, step: stage, accent: accent)
            if brain.stageKey != nil, !colors.isEmpty {
                brain.stageBase = brain.stageHead
                brain.stageAt = now
                brain.stageColors = colors
            }
            brain.stageKey = key
        }
        var st: SaturnStage?
        if let s0 = brain.stageAt {
            let u = now.timeIntervalSince(s0) / SaturnStage.duration
            if u < 1 {
                brain.stageHead = brain.stageBase + SaturnStage.laps * (1 - pow(1 - u, 3))
                st = SaturnStage(u: u, head: brain.stageHead, colors: brain.stageColors)
            } else { brain.stageAt = nil }
        }

        // Желе: контур колышется — спокойно в покое, часто в работе; тык и смена настроения его встряхивают.
        let (wob, rate): (Double, Double)
        switch mood {
        case .idle: (wob, rate) = (0.03, 1)
        case .sleeping: (wob, rate) = (0.018, 0.35)
        case .listening: (wob, rate) = (0.03, 1.3)
        case .thinking: (wob, rate) = (0.04, 0.8)
        case .working: (wob, rate) = (0.05, 2.8)
        case .happy: (wob, rate) = (0.045, 2.2)
        case .vibing: (wob, rate) = (0.045, 2)
        case .watching: (wob, rate) = (0.02, 0.6)
        }
        brain.wobble += (wob - brain.wobble) * (1 - exp(-dt * 3))
        brain.jelly += rate * dt
        var wobble = brain.wobble
        if let poke { wobble += 0.16 * (1 - poke) }
        if let change { wobble += 0.08 * sin(change * .pi) }
        // Радость перетекает в сердечко на пружине с перелётом — тело «плюхается» в новую форму.
        let heartTarget: Double = mood == .happy || (reactionK < 1 && reaction == .cheer) ? 1 : 0
        for _ in 0..<steps {
            brain.heartV += ((heartTarget - brain.heart) * 110 - brain.heartV * 10) * h
            brain.heart += brain.heartV * h
        }

        let greeting = (greetingStarted ?? brain.greetingAt).flatMap { date -> Double? in
            let progress = now.timeIntervalSince(date) / CompanionGreeting.duration
            return progress >= 0 && progress < 1 ? progress : nil
        }
        return SaturnPose(mood: mood, planet: .white, ring: .black, accent: .white, t: t, look: brain.look, lid: lid,
                          spin: brain.spin, scale: scale, lift: lift, squash: squash, tilt: tilt,
                          change: change, poke: poke, greeting: greeting, compactness: brain.compactness.value, stage: st, lookV: brain.lookV, lag: lag,
                          beat: music == nil ? nil : brain.beat, phones: brain.phones,
                          reaction: reactionK < 1 ? reaction : nil, reactionK: reactionK,
                          jelly: brain.jelly, wobble: wobble, heart: min(max(brain.heart, -0.2), 1.2))
    }

    private static func reactionLength(_ r: MusicReaction) -> Double {
        switch r {
        case .wow: return 2.4
        case .sad: return 2.2
        case .cheer: return 1.1
        }
    }
}

/// Значок строки меню: шар с кольцом, шаблонное изображение под светлую и тёмную тему.
enum SaturnMenuIcon {
    static let image: NSImage = {
        let img = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
            guard let g = NSGraphicsContext.current else { return false }
            let c = NSPoint(x: rect.midX, y: rect.midY)
            var t = AffineTransform(translationByX: c.x, byY: c.y)
            t.rotate(byDegrees: 14)
            let ring = NSBezierPath(ovalIn: NSRect(x: -8.5, y: -2.6, width: 17, height: 5.2))
            ring.transform(using: t)
            let front = NSBezierPath(rect: NSRect(x: -10, y: -10, width: 20, height: 10))
            front.transform(using: t)
            NSColor.black.set()

            // Кольцо целиком, поверх — шар с просветом (прячет дальнюю половину).
            ring.lineWidth = 1.5
            ring.stroke()
            g.compositingOperation = .clear
            NSBezierPath(ovalIn: NSRect(x: c.x - 6.3, y: c.y - 6.3, width: 12.6, height: 12.6)).fill()
            g.compositingOperation = .sourceOver
            NSBezierPath(ovalIn: NSRect(x: c.x - 5, y: c.y - 5, width: 10, height: 10)).fill()

            // Ближняя половина кольца — поверх шара, тоже с просветом.
            g.saveGraphicsState()
            front.addClip()
            g.compositingOperation = .clear
            ring.lineWidth = 3.6
            ring.stroke()
            g.compositingOperation = .sourceOver
            ring.lineWidth = 1.5
            ring.stroke()
            g.restoreGraphicsState()
            return true
        }
        img.isTemplate = true
        return img
    }()
}
