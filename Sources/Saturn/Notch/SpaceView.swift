import SwiftUI

/// Космос в раскрытой чёлке: мерцающие звёзды с параллаксом за курсором, туманности и редкие падающие звёзды.
struct SpaceView: View {
    let mood: ActivityHub.Mood
    let accent: Color
    /// Положение курсора в координатном пространстве "notch".
    let mouse: () -> CGPoint

    private struct Star {
        var x, y, r, depth, phase, speed: Double
    }

    private static let stars: [Star] = (0..<110).map { i in
        let d = Double(i)
        return Star(x: Saturn.hash(d * 1.7 + 0.3), y: Saturn.hash(d * 3.3 + 1.1),
                    r: 0.35 + 1.0 * pow(Saturn.hash(d * 5.9 + 2.7), 3),
                    depth: 0.25 + 0.75 * Saturn.hash(d * 7.1 + 4.2),
                    phase: Saturn.hash(d * 9.4) * 6.28, speed: 0.6 + 2.2 * Saturn.hash(d * 2.3 + 8))
    }

    @State private var glow = Glow()

    var body: some View {
        GeometryReader { geo in
            let frame = geo.frame(in: .named("notch"))
            TimelineView(.animation(minimumInterval: 1.0 / 30)) { tl in
                Canvas { ctx, size in
                    draw(ctx, size: size, t: tl.date.timeIntervalSinceReferenceDate, frame: frame)
                }
            }
        }
        .allowsHitTesting(false)
    }

    private func draw(_ ctx: GraphicsContext, size: CGSize, t: Double, frame: CGRect) {
        let w = size.width, h = size.height
        let asleep = mood == .sleeping
        let m = mouse()
        let px = min(max((m.x - frame.midX) / max(frame.width, 1), -1), 1)
        let py = min(max((m.y - frame.midY) / max(frame.height, 1), -1), 1)

        Self.drawLight(ctx, size: size, t: t, px: px, py: py, glow: glow, mood: mood, accent: accent)

        // Звёзды плывут влево, ближние — быстрее и сильнее сдвигаются за курсором.
        let drift = asleep ? 0.002 : mood == .working ? 0.012 : mood == .vibing ? 0.008 : 0.005
        for s in Self.stars {
            let x = Saturn.fract(s.x - t * drift * s.depth) * (w + 20) - 10 - px * s.depth * 10
            let y = s.y * h - py * s.depth * 5
            let tw = 0.5 + 0.5 * sin(t * s.speed + s.phase)
            let a = (0.25 + 0.75 * tw) * s.depth * (asleep ? 0.5 : 1)
            let r = s.r * (0.8 + 0.25 * tw)
            ctx.fill(Saturn.circle(CGPoint(x: x, y: y), r), with: .color(.white.opacity(a)))
            if s.r > 1.0 {
                ctx.fill(Saturn.sparkle(CGPoint(x: x, y: y), r * 3.2), with: .color(.white.opacity(a * 0.45)))
            }
        }

        // Падающая звезда раз в несколько секунд.
        guard !asleep else { return }
        let period = 5.5
        let n = floor(t / period), ph = t / period - n
        guard ph < 0.14 else { return }
        let q = ph / 0.14
        let start = CGPoint(x: w * (0.3 + 0.65 * Saturn.hash(n)), y: h * (0.05 + 0.3 * Saturn.hash(n + 17)))
        let dir = CGPoint(x: -0.86, y: 0.5)
        let travel = w * 0.35
        let head = CGPoint(x: start.x + dir.x * travel * q, y: start.y + dir.y * travel * q)
        let len = 60 * sin(q * .pi) + 4
        let tail = CGPoint(x: head.x - dir.x * len, y: head.y - dir.y * len)
        var line = Path()
        line.move(to: tail)
        line.addLine(to: head)
        let a = sin(q * .pi)
        ctx.stroke(line, with: .linearGradient(Gradient(colors: [.white.opacity(0), .white.opacity(0.9 * a)]),
                                               startPoint: tail, endPoint: head),
                   style: StrokeStyle(lineWidth: 1.4, lineCap: .round))
        ctx.fill(Saturn.circle(head, 1.3), with: .color(.white.opacity(a)))
    }
}

/// Текущая палитра света; плавно догоняет целевую при смене настроения, а не перескакивает.
final class Glow {
    var colors: [RGB] = []
    var power: Double = 0
    var last: Double = 0
}

extension SpaceView {
    /// Игра света, как на LCD-панели: размытые цветные пятна справа, мягкий диск-«солнце»,
    /// к левому краю — затухание в черноту; поверх — сетка пикселей и зерно, только там, где есть свет.
    static func drawLight(_ ctx: GraphicsContext, size: CGSize, t: Double, px: Double, py: Double,
                          glow: Glow, mood: ActivityHub.Mood, accent: Color) {
        let w = size.width, h = size.height
        let (target, power) = palette(mood, accent: accent)
        let dt = min(max(t - glow.last, 0), 0.1)
        glow.last = t
        if glow.colors.count != target.count {
            glow.colors = target
            glow.power = power
        } else {
            let k = 1 - exp(-dt * 2.5)
            glow.colors = zip(glow.colors, target).map { $0.mix($1, k) }
            glow.power += (power - glow.power) * k
        }
        var p = glow.power
        switch mood {
        case .working: p *= 0.88 + 0.12 * sin(t * 2.6)
        case .thinking: p *= 0.85 + 0.15 * sin(t * 1.1)
        // Свет экрана от ролика: неровное мерцание.
        case .watching: p *= 0.8 + 0.1 * sin(t * 3.1) + 0.1 * sin(t * 7.3 + 1)
        default: break
        }
        guard p > 0.01 else { return }
        let c = glow.colors
        // Свет тянется за курсором.
        let dx = px * w * 0.04, dy = py * h * 0.08

        // Блик: раз в несколько секунд в случайном месте справа мягко разгорается и гаснет.
        let period = mood.isBusy ? 7.0 : 10.0, life = 3.4
        let n = floor(t / period), age = t - n * period
        let q = min(age / life, 1)
        let flare = pow(sin(q * .pi), 2) * p
        let fc = Saturn.hash(n + 5) > 0.5 ? c[2] : c[0]
        let spot = CGPoint(x: w * (0.5 + 0.4 * Saturn.hash(n + 1) + 0.04 * q) + dx,
                           y: h * (0.15 + 0.7 * Saturn.hash(n + 9)) + dy)

        ctx.drawLayer { l in
            l.blendMode = .plusLighter
            // Фон — едва заметное дыхание цвета, чтобы чёрный не был мёртвым.
            blob(l, CGPoint(x: w * (0.80 + 0.05 * sin(t * 0.13)) + dx, y: h * (0.78 + 0.14 * cos(t * 0.11)) + dy),
                 rx: w * 0.30, ry: h * 0.85, c[0], 0.2 * p)
            blob(l, CGPoint(x: w * (0.60 + 0.06 * cos(t * 0.09)) + dx * 0.6, y: h * (0.30 + 0.18 * sin(t * 0.15))),
                 rx: w * 0.24, ry: h * 0.7, c[1], 0.14 * p)
            if flare > 0.005 {
                // Мягкий диск, как солнце/капля на референсе: плотный центр, размытый край.
                let sr = h * 0.5
                l.fill(Saturn.circle(spot, sr), with: .radialGradient(
                    Gradient(stops: [.init(color: fc.color.opacity(0.26 * flare), location: 0),
                                     .init(color: fc.color.opacity(0.18 * flare), location: 0.65),
                                     .init(color: fc.color.opacity(0), location: 1)]),
                    center: spot, startRadius: 0, endRadius: sr))
                blob(l, spot, rx: w * 0.16, ry: h * 0.6, fc.mix(.white, 0.15), 0.4 * flare)
            }

            // Сетка пикселей и зерно вырезаются из света: на чёрном их не видно.
            l.blendMode = .destinationOut
            l.fill(Path(CGRect(origin: .zero, size: size)), with: .tiledImage(grid, sourceRect: CGRect(x: 0, y: 0, width: 1, height: 1), scale: 0.5))
            l.fill(Path(CGRect(origin: .zero, size: size)), with: .tiledImage(grain, sourceRect: CGRect(x: 0, y: 0, width: 1, height: 1), scale: 0.5))
            // Слева — темнота, чтобы маскот и текст читались.
            l.blendMode = .destinationIn
            l.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(
                Gradient(stops: [.init(color: .white.opacity(0.08), location: 0),
                                 .init(color: .white.opacity(0.3), location: 0.35),
                                 .init(color: .white, location: 0.7)]),
                startPoint: .zero, endPoint: CGPoint(x: w, y: 0)))
        }
    }

    /// Эллиптическое мягкое пятно.
    private static func blob(_ ctx: GraphicsContext, _ c: CGPoint, rx: CGFloat, ry: CGFloat, _ color: RGB, _ a: Double) {
        var g = ctx
        g.translateBy(x: c.x, y: c.y)
        g.scaleBy(x: rx / ry, y: 1)
        g.fill(Saturn.circle(.zero, ry), with: .radialGradient(
            Gradient(stops: [.init(color: color.color.opacity(a), location: 0),
                             .init(color: color.color.opacity(a * 0.45), location: 0.45),
                             .init(color: color.color.opacity(0), location: 1)]),
            center: .zero, startRadius: 0, endRadius: ry))
    }

    /// Три цвета (основа, второй план, ядро) и яркость под настроение.
    private static func palette(_ mood: ActivityHub.Mood, accent: Color) -> ([RGB], Double) {
        switch mood {
        case .working: return (family(accent), 1)
        case .vibing: return (family(accent), 0.85)
        case .watching: return (family(accent), 0.7)
        case .thinking: return ([RGB(0.32, 0.28, 0.95), RGB(0.28, 0.55, 1), RGB(0.72, 0.62, 1)], 0.8)
        case .listening: return ([RGB(1, 0.42, 0.12), RGB(0.85, 0.18, 0.22), RGB(1, 0.75, 0.3)], 0.85)
        case .happy: return ([RGB(0.15, 0.8, 0.5), RGB(0.12, 0.55, 0.55), RGB(0.55, 1, 0.78)], 1)
        case .idle: return ([RGB(0.55, 0.25, 0.95), RGB(0.85, 0.28, 0.72), RGB(0.45, 0.4, 1)], 0.55)
        case .sleeping: return ([RGB(0.3, 0.22, 0.7), RGB(0.4, 0.2, 0.55), RGB(0.3, 0.3, 0.75)], 0.18)
        }
    }

    /// Соседи акцента по цветовому кругу: глубже и теплее, сам акцент, светлее — как переход красного в персиковый.
    private static func family(_ accent: Color) -> [RGB] {
        let n = NSColor(accent).usingColorSpace(.sRGB) ?? .orange
        var hue: CGFloat = 0, sat: CGFloat = 0, bri: CGFloat = 0, a: CGFloat = 0
        n.getHue(&hue, saturation: &sat, brightness: &bri, alpha: &a)
        func make(_ dh: CGFloat, _ s: CGFloat, _ b: CGFloat) -> RGB {
            RGB(Color(hue: Double(Saturn.fract(Double(hue + dh))), saturation: Double(min(s, 1)), brightness: Double(min(b, 1))))
        }
        return [make(-0.06, sat * 1.2 + 0.1, bri), make(0, sat, bri), make(0.05, sat * 0.6, bri * 1.1 + 0.1)]
    }

    private static let grid: Image = tile(4) { ctx in
        // Ячейка 2 pt, между ячейками — тёмная щель в полпункта.
        ctx.setFillColor(CGColor(gray: 0, alpha: 0.3))
        ctx.fill(CGRect(x: 3, y: 0, width: 1, height: 4))
        ctx.fill(CGRect(x: 0, y: 3, width: 3, height: 1))
    }

    private static let grain: Image = tile(128) { ctx in
        for i in 0..<128 * 128 {
            let n = Saturn.hash(Double(i) * 0.731 + 3.1)
            ctx.setFillColor(CGColor(gray: 0, alpha: 0.28 * n * n))
            ctx.fill(CGRect(x: i % 128, y: i / 128, width: 1, height: 1))
        }
    }

    private static func tile(_ side: Int, _ draw: (CGContext) -> Void) -> Image {
        let ctx = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        draw(ctx)
        return Image(decorative: ctx.makeImage()!, scale: 1)
    }
}
