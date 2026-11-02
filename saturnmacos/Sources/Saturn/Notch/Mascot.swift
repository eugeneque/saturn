import SwiftUI

/// Маскот, которого пользователь собирает сам: фигура, цвет, лицо и аксессуар.
/// Хранится одной JSON-строкой, поэтому подходит для @AppStorage и переживает новые поля.
struct Mascot: Codable, Equatable {
    static let key = "saturn.mascot"
    static let standard = Mascot()

    var name = "Сатурн"
    var shape = MascotShape.cloud
    var palette = MascotPalette.lilac
    /// Свой цвет (r, g, b) — используется, когда palette == .custom.
    var custom = [0.36, 0.55, 1.0]
    var face = MascotFace.dots
    var accessory = MascotAccessory.none

    init() {}

    // Явные ключи и encode: иначе RawRepresentable подменил бы кодирование своим rawValue (рекурсия).
    private enum CodingKeys: String, CodingKey { case name, shape, palette, custom, face, accessory }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(shape, forKey: .shape)
        try c.encode(palette, forKey: .palette)
        try c.encode(custom, forKey: .custom)
        try c.encode(face, forKey: .face)
        try c.encode(accessory, forKey: .accessory)
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Mascot()
        name = (try? c.decode(String.self, forKey: .name)) ?? d.name
        shape = (try? c.decode(MascotShape.self, forKey: .shape)) ?? d.shape
        palette = (try? c.decode(MascotPalette.self, forKey: .palette)) ?? d.palette
        custom = (try? c.decode([Double].self, forKey: .custom)).flatMap { $0.count == 3 ? $0 : nil } ?? d.custom
        face = (try? c.decode(MascotFace.self, forKey: .face)) ?? d.face
        accessory = (try? c.decode(MascotAccessory.self, forKey: .accessory)) ?? d.accessory
    }

    var customRGB: RGB {
        get { RGB(custom[0], custom[1], custom[2]) }
        set { custom = [newValue.r, newValue.g, newValue.b] }
    }

    /// Три цвета мягкого градиента: основной, перелив и светлое пятно.
    var colors: [RGB] { palette == .custom ? MascotPalette.derive(customRGB) : palette.colors }

    var displayName: String {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return n.isEmpty ? Mascot.standard.name : n
    }

    static func random() -> Mascot {
        var m = Mascot()
        m.shape = MascotShape.allCases.randomElement()!
        m.palette = MascotPalette.allCases.filter { $0 != .custom }.randomElement()!
        m.face = MascotFace.allCases.randomElement()!
        m.accessory = Double.random(in: 0...1) < 0.3 ? .none : MascotAccessory.allCases.randomElement()!
        return m
    }
}

extension Mascot: RawRepresentable {
    init?(rawValue: String) {
        guard let data = rawValue.data(using: .utf8),
              let m = try? JSONDecoder().decode(Mascot.self, from: data) else { return nil }
        self = m
    }
    /// Ключи сортируются: одна и та же настройка всегда даёт одну строку (её же сравнивает ==).
    var rawValue: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return (try? encoder.encode(self)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }
}

enum MascotShape: String, CaseIterable, Codable, Identifiable {
    case cloud, circle, squircle, heart, gumdrop, flower, star, blob
    var id: String { rawValue }

    var title: String {
        switch self {
        case .cloud: return "Облачко"
        case .circle: return "Шарик"
        case .squircle: return "Кубик"
        case .heart: return "Сердце"
        case .gumdrop: return "Мармелад"
        case .flower: return "Цветок"
        case .star: return "Звезда"
        case .blob: return "Капля"
        }
    }

    /// Точка контура в единичных координатах (y вниз); a = −π/2 — макушка, обход по часовой.
    func point(_ a: Double) -> CGPoint {
        let c = cos(a), s = sin(a)
        switch self {
        case .circle:
            return CGPoint(x: 0.9 * c, y: 0.9 * s)
        case .squircle:
            func sp(_ v: Double) -> Double { (v < 0 ? -1 : 1) * pow(abs(v), 0.5) }
            return CGPoint(x: 0.84 * sp(c), y: 0.84 * sp(s))
        case .cloud:
            // Три пухлых бугорка сверху, плоское донышко.
            let upper = s < 0
            let k = (a.truncatingRemainder(dividingBy: 2 * .pi) + 2 * .pi).truncatingRemainder(dividingBy: 2 * .pi)
            let u = upper ? (k - .pi) / .pi : 0
            let r = 0.78 + (upper ? 0.15 * abs(sin(3 * .pi * u)) : 0)
            return CGPoint(x: 1.08 * r * c, y: r * s * (upper ? 1 : 0.86) + 0.06)
        case .heart:
            let t = a + .pi / 2
            let x = 16 * pow(sin(t), 3)
            let y = 13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t)
            return CGPoint(x: x / 17 * 0.98, y: -y / 17 * 0.98 + 0.02)
        case .gumdrop:
            let w = 0.56 + 0.44 * (1 + s) / 2
            return CGPoint(x: 0.95 * c * w, y: s > 0 ? 0.8 * s + 0.08 : 0.98 * s + 0.08)
        case .flower:
            let r = 0.72 + 0.18 * abs(cos(3 * (a + .pi / 2)))
            return CGPoint(x: r * c, y: r * s)
        case .star:
            let r = 0.6 + 0.34 * pow(0.5 + 0.5 * cos(5 * (a + .pi / 2)), 1.6)
            return CGPoint(x: r * c, y: r * s + 0.05)
        case .blob:
            let r = 0.86 + 0.06 * sin(2 * a + 0.6) + 0.04 * cos(3 * a)
            return CGPoint(x: r * c * 1.04, y: r * s * 0.96)
        }
    }

    /// Высота глаз: у узких и острых фигур лицо ниже.
    var faceY: Double {
        switch self {
        case .cloud: return 0.10
        case .gumdrop: return 0.24
        case .star: return 0.14
        case .heart: return 0.0
        default: return 0.0
        }
    }

    var eyeGap: Double {
        switch self {
        case .gumdrop, .star: return 0.2
        default: return 0.26
        }
    }
}

enum MascotPalette: String, CaseIterable, Codable, Identifiable {
    case sunset, peach, lilac, ice, sky, mint, lagoon, mango, lemon, honey, bubblegum, fuchsia, cobalt, graphite, custom
    var id: String { rawValue }

    var title: String {
        switch self {
        case .sunset: return "Закат"
        case .peach: return "Персик"
        case .lilac: return "Сирень"
        case .ice: return "Лёд"
        case .sky: return "Небо"
        case .mint: return "Мята"
        case .lagoon: return "Лагуна"
        case .mango: return "Манго"
        case .lemon: return "Лимон"
        case .honey: return "Мёд"
        case .bubblegum: return "Жвачка"
        case .fuchsia: return "Фуксия"
        case .cobalt: return "Кобальт"
        case .graphite: return "Графит"
        case .custom: return "Свой"
        }
    }

    var colors: [RGB] {
        switch self {
        case .sunset: return [RGB(1.0, 0.36, 0.33), RGB(1.0, 0.6, 0.27), RGB(0.8, 0.88, 0.48)]
        case .peach: return [RGB(1.0, 0.42, 0.38), RGB(1.0, 0.62, 0.56), RGB(1.0, 0.9, 0.88)]
        case .lilac: return [RGB(0.52, 0.48, 0.98), RGB(0.62, 0.56, 1.0), RGB(0.42, 0.86, 0.74)]
        case .ice: return [RGB(0.32, 0.62, 1.0), RGB(0.55, 0.84, 1.0), RGB(0.86, 0.96, 1.0)]
        case .sky: return [RGB(0.25, 0.72, 0.94), RGB(0.56, 0.6, 1.0), RGB(0.74, 0.7, 1.0)]
        case .mint: return [RGB(0.18, 0.74, 0.48), RGB(0.34, 0.8, 0.62), RGB(0.78, 0.86, 0.4)]
        case .lagoon: return [RGB(0.22, 0.78, 0.8), RGB(0.28, 0.74, 0.58), RGB(0.62, 0.86, 0.96)]
        case .mango: return [RGB(1.0, 0.72, 0.2), RGB(1.0, 0.5, 0.26), RGB(0.9, 0.96, 0.82)]
        case .lemon: return [RGB(1.0, 0.84, 0.4), RGB(0.66, 0.56, 1.0), RGB(1.0, 0.95, 0.74)]
        case .honey: return [RGB(1.0, 0.8, 0.28), RGB(1.0, 0.68, 0.48), RGB(1.0, 0.92, 0.76)]
        case .bubblegum: return [RGB(1.0, 0.45, 0.8), RGB(1.0, 0.68, 0.9), RGB(1.0, 0.9, 0.96)]
        case .fuchsia: return [RGB(0.9, 0.3, 0.85), RGB(0.68, 0.5, 1.0), RGB(1.0, 0.56, 0.76)]
        case .cobalt: return [RGB(0.12, 0.42, 1.0), RGB(0.2, 0.52, 1.0), RGB(0.5, 0.74, 1.0)]
        case .graphite: return [RGB(0.36, 0.38, 0.46), RGB(0.5, 0.52, 0.62), RGB(0.72, 0.74, 0.82)]
        case .custom: return MascotPalette.derive(Mascot.standard.customRGB)
        }
    }

    /// Градиент из одного выбранного цвета: тот же оттенок, сдвинутый перелив и светлое пятно.
    static func derive(_ base: RGB) -> [RGB] {
        let ns = NSColor(srgbRed: base.r, green: base.g, blue: base.b, alpha: 1)
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        ns.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        let shifted = NSColor(hue: (h + 0.07).truncatingRemainder(dividingBy: 1), saturation: s * 0.85,
                              brightness: min(1, b * 1.08 + 0.05), alpha: 1).usingColorSpace(.sRGB) ?? ns
        let second = RGB(Double(shifted.redComponent), Double(shifted.greenComponent), Double(shifted.blueComponent))
        return [base, second, base.mix(.white, 0.62)]
    }
}

enum MascotFace: String, CaseIterable, Codable, Identifiable {
    case dots, tongue, calm, googly, shy
    var id: String { rawValue }
    var title: String {
        switch self {
        case .dots: return "Точки"
        case .tongue: return "Озорной"
        case .calm: return "Спокойный"
        case .googly: return "Глазастый"
        case .shy: return "Стеснительный"
        }
    }
}

enum MascotAccessory: String, CaseIterable, Codable, Identifiable {
    case none, beret, curl, glasses, shades, bow, sprout, crown
    var id: String { rawValue }
    var title: String {
        switch self {
        case .none: return "Без"
        case .beret: return "Берет"
        case .curl: return "Вихор"
        case .glasses: return "Очки"
        case .shades: return "Тёмные очки"
        case .bow: return "Бантик"
        case .sprout: return "Росток"
        case .crown: return "Корона"
        }
    }
    /// Вещь на макушке: холсту нужно место сверху.
    var onTop: Bool { [.beret, .curl, .bow, .sprout, .crown].contains(self) }
}

/// Отрисовка маскота. Анимация целиком берётся из SaturnPose: взгляд, моргание, желе, реакции, этапы.
enum MascotArt {
    static let samples = 72

    /// Поза без движения — для плиток редактора и снимков.
    static func still(_ mood: ActivityHub.Mood = .idle) -> SaturnPose {
        SaturnPose(mood: mood, planet: .white, ring: .black, accent: RGB(0.6, 0.6, 1), t: 0, wobble: 0)
    }

    static func outline(_ shape: MascotShape, pose p: SaturnPose) -> Path {
        let n = samples
        let points: [CGPoint] = (0..<n).map { i in
            let a = -Double.pi / 2 + 2 * .pi * Double(i) / Double(n)
            let q = shape.point(a)
            let phase = p.jelly * 2 * .pi
            let k = 1 + p.wobble * (0.6 * sin(phase * 0.8 + 3 * a) + 0.4 * sin(phase * 1.3 - 2 * a))
            return CGPoint(x: q.x * k, y: q.y * k)
        }
        // Catmull–Rom: мягкий замкнутый контур без углов.
        var path = Path()
        path.move(to: points[0])
        for i in points.indices {
            let a = points[(i + n - 1) % n], b = points[i], c = points[(i + 1) % n], d = points[(i + 2) % n]
            path.addCurve(to: c, control1: CGPoint(x: b.x + (c.x - a.x) / 6, y: b.y + (c.y - a.y) / 6),
                          control2: CGPoint(x: c.x - (d.x - b.x) / 6, y: c.y - (d.y - b.y) / 6))
        }
        path.closeSubpath()
        return path
    }

    /// Макушка фигуры: самая высокая точка в средней части — туда садятся шапки.
    static func top(_ shape: MascotShape) -> CGPoint {
        var best = CGPoint(x: 0, y: 0)
        for i in 0..<samples {
            let q = shape.point(2 * .pi * Double(i) / Double(samples))
            if abs(q.x) < 0.55, q.y < best.y { best = q }
        }
        return CGPoint(x: 0, y: best.y)
    }

    static func draw(_ context: GraphicsContext, in box: CGRect, pose p: SaturnPose, mascot m: Mascot, compact: Bool = false) {
        let side = min(box.width, box.height)
        let roomy = m.accessory.onTop
        let unit = side * (compact ? (roomy ? 0.36 : 0.42) : (roomy ? 0.3 : 0.33)) * p.scale
        var lift = Double(p.lift), tilt = p.tilt
        if let g = p.greeting { lift += sin(g * .pi) * 0.06; tilt += sin(g * .pi * 2) * 0.1 }
        var squash = Double(p.squash)
        if let k = p.poke { squash += sin(k * .pi * 4) * (1 - k) * 0.08 }
        let center = CGPoint(x: box.midX, y: box.midY + (roomy ? side * 0.07 : side * 0.02) - lift * side)
        let transform = CGAffineTransform(translationX: center.x, y: center.y)
            .rotated(by: tilt * 0.7)
            .scaledBy(x: unit * (1 + squash), y: unit * (1 - squash))
        var u = context
        u.concatenate(transform)

        let c = m.colors
        let body = outline(m.shape, pose: p)
        let sleep = p.mood == .sleeping
        let luma: Double = c.reduce(0.0) { (acc: Double, col) -> Double in
            let r: Double = 0.3 * Double(col.r), g: Double = 0.59 * Double(col.g), b: Double = 0.11 * Double(col.b)
            return acc + r + g + b
        } / 3.0
        let ink = luma < 0.38 ? Color(red: 1, green: 0.97, blue: 0.92) : Color(red: 0.07, green: 0.07, blue: 0.1)
        let lw = compact ? 0.085 : 0.05

        // Мягкое свечение своим цветом — тёмная шторка не «съедает» силуэт.
        if !compact {
            var glow = context
            glow.addFilter(.blur(radius: unit * 0.32))
            glow.opacity = sleep ? 0.18 : 0.38
            glow.fill(body.applying(transform), with: .color(c[0].color))
        }

        // Тело: мягкая «сетка» из трёх цветов, блик сверху и объём к краю.
        var fill = u
        fill.clip(to: body)
        fill.fill(body, with: .linearGradient(Gradient(colors: [c[0].color, c[1].color]),
                                              startPoint: CGPoint(x: -0.8, y: -0.9), endPoint: CGPoint(x: 0.8, y: 0.9)))
        fill.fill(body, with: .radialGradient(Gradient(colors: [c[2].color, c[2].color.opacity(0)]),
                                              center: CGPoint(x: 0.5, y: 0.62), startRadius: 0, endRadius: 0.95))
        fill.fill(body, with: .radialGradient(Gradient(colors: [c[0].color.opacity(0.7), c[0].color.opacity(0)]),
                                              center: CGPoint(x: -0.55, y: -0.15), startRadius: 0, endRadius: 0.75))
        fill.fill(body, with: .radialGradient(Gradient(colors: [.white.opacity(0.5), .white.opacity(0)]),
                                              center: CGPoint(x: -0.32, y: -0.5), startRadius: 0, endRadius: 0.6))
        fill.fill(body, with: .radialGradient(Gradient(colors: [.black.opacity(0), .black.opacity(0.13)]),
                                              center: CGPoint(x: -0.1, y: -0.2), startRadius: 0.55, endRadius: 1.25))
        if p.mood == .watching {
            fill.fill(body, with: .linearGradient(Gradient(colors: [.clear, Color.cyan.opacity(0.2 + 0.05 * sin(p.t * 2))]),
                                                  startPoint: CGPoint(x: -0.3, y: 0), endPoint: CGPoint(x: 1, y: 0)))
        }
        if sleep { fill.fill(body, with: .color(.black.opacity(0.18))) }

        face(u, pose: p, mascot: m, ink: ink, lw: lw, compact: compact)
        accessory(u, pose: p, mascot: m, ink: ink, lw: lw)

        // Наушники: появляются под музыку и во время записи встречи.
        let phones = max(p.phones, p.mood == .listening ? 1 : 0)
        if phones > 0.05 {
            var h = u
            h.opacity = min(1, phones)
            let t = top(m.shape)
            var band = Path()
            band.move(to: CGPoint(x: -0.86, y: m.shape.faceY - 0.02))
            band.addCurve(to: CGPoint(x: 0.86, y: m.shape.faceY - 0.02),
                          control1: CGPoint(x: -0.86, y: t.y - 0.42), control2: CGPoint(x: 0.86, y: t.y - 0.42))
            h.stroke(band, with: .color(Color(white: 0.16)), style: StrokeStyle(lineWidth: compact ? 0.12 : 0.08, lineCap: .round))
            for sign in [-1.0, 1.0] {
                let cup = CGRect(x: sign * 0.88 - 0.13, y: m.shape.faceY - 0.2, width: 0.26, height: 0.38)
                h.fill(Path(roundedRect: cup, cornerRadius: 0.12), with: .color(Color(white: 0.14)))
                h.fill(Path(roundedRect: cup.insetBy(dx: 0.05, dy: 0.07), cornerRadius: 0.07), with: .color(p.accent.color.opacity(0.85)))
            }
        }

        // Знаки состояния — только в большой шторке.
        if !compact {
            let mark = c[1].mix(.white, 0.45).color
            switch p.mood {
            case .working:
                var arc = Path()
                arc.addArc(center: .zero, radius: 1.18, startAngle: .radians(p.spin), endAngle: .radians(p.spin + 1.3), clockwise: false)
                u.stroke(arc, with: .color(p.accent.mix(.white, 0.45).color.opacity(0.75)), style: StrokeStyle(lineWidth: 0.035, lineCap: .round))
            case .thinking:
                for i in 0..<3 {
                    let k = Double(i)
                    let r = 0.05 + 0.03 * k
                    let pulse = 0.5 + 0.5 * sin(p.t * 3 - k)
                    var dot = u
                    dot.opacity = 0.4 + 0.6 * pulse
                    dot.fill(Path(ellipseIn: CGRect(x: 0.82 + k * 0.17 - r, y: -0.8 - k * 0.2 - r, width: 2 * r, height: 2 * r)), with: .color(mark))
                }
            case .sleeping:
                for i in 0..<2 {
                    let k = Double(i)
                    let rise = (p.t * 0.4 + k * 0.5).truncatingRemainder(dividingBy: 1)
                    let s = 0.1 + 0.05 * k
                    let o = CGPoint(x: 0.8 + k * 0.22 + rise * 0.1, y: -0.7 - k * 0.25 - rise * 0.25)
                    var z = Path()
                    z.move(to: CGPoint(x: o.x - s, y: o.y - s)); z.addLine(to: CGPoint(x: o.x + s, y: o.y - s))
                    z.addLine(to: CGPoint(x: o.x - s, y: o.y + s)); z.addLine(to: CGPoint(x: o.x + s, y: o.y + s))
                    var zc = u
                    zc.opacity = sin(rise * .pi)
                    zc.stroke(z, with: .color(mark), style: StrokeStyle(lineWidth: 0.04, lineCap: .round, lineJoin: .round))
                }
            case .happy:
                for (i, o) in [CGPoint(x: 1.05, y: -0.7), CGPoint(x: -1.02, y: -0.45)].enumerated() {
                    let s = 0.09 * (0.7 + 0.3 * sin(p.t * 4 + Double(i) * 2))
                    var spark = Path()
                    spark.move(to: CGPoint(x: o.x - s, y: o.y)); spark.addLine(to: CGPoint(x: o.x + s, y: o.y))
                    spark.move(to: CGPoint(x: o.x, y: o.y - s)); spark.addLine(to: CGPoint(x: o.x, y: o.y + s))
                    u.stroke(spark, with: .color(c[2].mix(.white, 0.5).color), style: StrokeStyle(lineWidth: 0.035, lineCap: .round))
                }
            default: break
            }
        }
        if let stage = p.stage {
            Saturn.comet(u, along: body, width: compact ? 0.08 : 0.05, stage: stage)
        }
    }

    private static func face(_ ctx: GraphicsContext, pose p: SaturnPose, mascot m: Mascot, ink: Color, lw: Double, compact: Bool) {
        let reacting = p.reaction != nil && p.reactionK < 1
        let sleep = p.mood == .sleeping
        let joy = p.mood == .happy || (reacting && p.reaction == .cheer)
        let sad = reacting && p.reaction == .sad
        let wow = p.poke != nil || (reacting && p.reaction == .wow)
        let grow = compact ? 1.3 : 1.0
        let look = sleep ? CGPoint.zero : p.look
        let ox = Double(look.x) * 0.1 - Double(p.lag.x) * 0.1
        let oy = m.shape.faceY + Double(look.y) * 0.07 + (sad ? 0.04 : 0)
        let gap = m.shape.eyeGap
        let lid = max(0.1, Double(p.lid))
        let pink = Color(red: 1, green: 0.45, blue: 0.55)

        func arc(_ x: Double, _ y: Double, _ w: Double, _ bend: Double) {
            var a = Path()
            a.move(to: CGPoint(x: x - w, y: y))
            a.addQuadCurve(to: CGPoint(x: x + w, y: y), control: CGPoint(x: x, y: y + bend))
            ctx.stroke(a, with: .color(ink), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        }
        func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ tint: Color, _ into: GraphicsContext? = nil) {
            (into ?? ctx).fill(Path(ellipseIn: CGRect(x: x - rx, y: y - ry, width: 2 * rx, height: 2 * ry)), with: .color(tint))
        }

        // Глаза. Сон и радость важнее выбранного лица; «удивление» раскрывает любые глаза.
        let hidden = m.accessory == .shades
        for sign in [-1.0, 1.0] where !hidden {
            let x = ox + sign * gap, y = oy
            if sleep || (m.face == .calm && !wow && !joy) {
                arc(x, y, 0.075 * grow, 0.065 * grow)
            } else if joy {
                arc(x, y + 0.02, 0.075 * grow, -0.11 * grow)
            } else if m.face == .googly {
                let r = (wow ? 0.18 : 0.155) * grow
                let white = Path(ellipseIn: CGRect(x: x - r, y: y - r * lid, width: 2 * r, height: 2 * r * lid))
                ctx.fill(white, with: .color(.white))
                var pupil = ctx
                pupil.clip(to: white)
                oval(x + Double(look.x) * r * 0.4, y + Double(look.y) * r * 0.35, r * 0.5, r * 0.5, Color(red: 0.07, green: 0.07, blue: 0.1), pupil)
                ctx.stroke(white, with: .color(ink.opacity(0.6)), lineWidth: lw * 0.5)
            } else {
                let focus = p.mood == .working ? 0.8 : 1.0
                let s = (wow ? 1.35 : 1.0) * grow
                oval(x, y, 0.07 * s, 0.1 * s * lid * focus, ink)
            }
        }
        if m.face == .shy || joy {
            for sign in [-1.0, 1.0] {
                var cheek = ctx
                cheek.opacity = m.face == .shy ? 0.55 : 0.35
                oval(ox + sign * (gap + 0.13), oy + 0.15, 0.1, 0.06, pink, cheek)
            }
        }

        // Рот.
        let my = oy + (m.face == .googly ? 0.27 : 0.21)
        let mx = ox + (m.face == .dots || m.face == .tongue ? 0.03 : 0)
        func openMouth(width w: Double, depth: Double, tongue: Bool) {
            let shape = Path { q in
                q.move(to: CGPoint(x: mx - w, y: my))
                q.addQuadCurve(to: CGPoint(x: mx + w, y: my), control: CGPoint(x: mx, y: my + depth))
                q.closeSubpath()
            }
            ctx.fill(shape, with: .color(ink))
            if tongue {
                var t = ctx
                t.clip(to: shape)
                oval(mx + w * 0.2, my + depth * 0.5, w * 0.55, depth * 0.35, pink, t)
            }
        }
        if sleep {
            let r = (0.035 + 0.01 * sin(p.t * 1.1)) * grow
            oval(mx, my + 0.02, r, r, ink)
        } else if wow {
            oval(mx, my + 0.03, 0.06 * grow, 0.08 * grow, ink)
        } else if sad {
            arc(mx, my + 0.05, 0.08 * grow, -0.07 * grow)
        } else if joy {
            openMouth(width: 0.12 * grow, depth: 0.2 * grow, tongue: true)
        } else if p.mood == .thinking {
            var line = Path()
            line.move(to: CGPoint(x: mx - 0.04, y: my + 0.03)); line.addLine(to: CGPoint(x: mx + 0.06, y: my + 0.01))
            ctx.stroke(line, with: .color(ink), style: StrokeStyle(lineWidth: lw, lineCap: .round))
        } else {
            switch m.face {
            case .tongue: openMouth(width: 0.085 * grow, depth: 0.16 * grow, tongue: true)
            case .shy:
                var w = Path()
                let s = 0.04 * grow
                w.move(to: CGPoint(x: mx - 2 * s, y: my))
                w.addQuadCurve(to: CGPoint(x: mx, y: my), control: CGPoint(x: mx - s, y: my + 1.3 * s))
                w.addQuadCurve(to: CGPoint(x: mx + 2 * s, y: my), control: CGPoint(x: mx + s, y: my + 1.3 * s))
                ctx.stroke(w, with: .color(ink), style: StrokeStyle(lineWidth: lw, lineCap: .round, lineJoin: .round))
            default:
                arc(mx, my, (p.mood == .working ? 0.06 : 0.085) * grow, (p.mood == .working ? 0.03 : 0.08) * grow)
            }
        }
    }

    private static func accessory(_ ctx: GraphicsContext, pose p: SaturnPose, mascot m: Mascot, ink: Color, lw: Double) {
        let t = top(m.shape)
        let gap = m.shape.eyeGap
        let look = p.mood == .sleeping ? CGPoint.zero : p.look
        let ex = Double(look.x) * 0.1 - Double(p.lag.x) * 0.1
        let ey = m.shape.faceY + Double(look.y) * 0.07
        let dark = Color(red: 0.1, green: 0.1, blue: 0.12)
        switch m.accessory {
        case .none:
            break
        case .beret:
            var b = ctx
            b.translateBy(x: -0.08, y: t.y + 0.06)
            b.rotate(by: .radians(-0.16))
            let cap = Path(ellipseIn: CGRect(x: -0.6, y: -0.24, width: 1.2, height: 0.42))
            b.fill(cap, with: .color(dark))
            b.fill(cap, with: .radialGradient(Gradient(colors: [.white.opacity(0.16), .clear]),
                                              center: CGPoint(x: -0.2, y: -0.15), startRadius: 0, endRadius: 0.5))
            b.fill(Path(ellipseIn: CGRect(x: -0.06, y: -0.36, width: 0.13, height: 0.15)), with: .color(dark))
        case .curl:
            var q = Path()
            let y = t.y + 0.08
            q.move(to: CGPoint(x: -0.36, y: y + 0.08))
            q.addCurve(to: CGPoint(x: -0.12, y: y - 0.02), control1: CGPoint(x: -0.38, y: y - 0.16), control2: CGPoint(x: -0.16, y: y - 0.2))
            q.addCurve(to: CGPoint(x: 0.12, y: y - 0.02), control1: CGPoint(x: -0.12, y: y - 0.22), control2: CGPoint(x: 0.1, y: y - 0.22))
            q.addCurve(to: CGPoint(x: 0.34, y: y + 0.06), control1: CGPoint(x: 0.14, y: y - 0.2), control2: CGPoint(x: 0.36, y: y - 0.16))
            ctx.stroke(q, with: .color(ink), style: StrokeStyle(lineWidth: lw * 1.1, lineCap: .round, lineJoin: .round))
        case .glasses, .shades:
            let r = 0.15
            var bridge = Path()
            bridge.move(to: CGPoint(x: ex - gap + r, y: ey - 0.02))
            bridge.addQuadCurve(to: CGPoint(x: ex + gap - r, y: ey - 0.02), control: CGPoint(x: ex, y: ey - 0.08))
            ctx.stroke(bridge, with: .color(dark), style: StrokeStyle(lineWidth: lw * 0.8, lineCap: .round))
            for sign in [-1.0, 1.0] {
                let lens = Path(ellipseIn: CGRect(x: ex + sign * gap - r, y: ey - r, width: 2 * r, height: 2 * r))
                if m.accessory == .shades {
                    ctx.fill(lens, with: .color(dark))
                    ctx.fill(Path(ellipseIn: CGRect(x: ex + sign * gap - 0.08, y: ey - 0.09, width: 0.06, height: 0.05)), with: .color(.white.opacity(0.5)))
                } else {
                    ctx.fill(lens, with: .color(.white.opacity(0.12)))
                    ctx.stroke(lens, with: .color(dark), lineWidth: lw * 0.75)
                }
            }
        case .bow:
            var b = ctx
            b.translateBy(x: 0.42, y: t.y + 0.16)
            b.rotate(by: .radians(0.35))
            let red = Color(red: 1, green: 0.3, blue: 0.45)
            for sign in [-1.0, 1.0] {
                let wing = Path { q in
                    q.move(to: .zero)
                    q.addCurve(to: .zero, control1: CGPoint(x: sign * 0.3, y: -0.24), control2: CGPoint(x: sign * 0.32, y: 0.22))
                }
                b.fill(wing, with: .color(red))
            }
            b.fill(Path(ellipseIn: CGRect(x: -0.055, y: -0.055, width: 0.11, height: 0.11)), with: .color(Color(red: 0.85, green: 0.15, blue: 0.3)))
        case .sprout:
            var s = ctx
            s.translateBy(x: 0.02, y: t.y + 0.04)
            s.rotate(by: .radians(sin(p.t * 1.8) * 0.12))
            let green = Color(red: 0.36, green: 0.76, blue: 0.32)
            var stem = Path()
            stem.move(to: .zero); stem.addQuadCurve(to: CGPoint(x: 0, y: -0.22), control: CGPoint(x: 0.04, y: -0.1))
            s.stroke(stem, with: .color(green), style: StrokeStyle(lineWidth: 0.045, lineCap: .round))
            for sign in [-1.0, 1.0] {
                let leaf = Path { q in
                    q.move(to: CGPoint(x: 0, y: -0.22))
                    q.addQuadCurve(to: CGPoint(x: sign * 0.26, y: -0.32), control: CGPoint(x: sign * 0.1, y: -0.44))
                    q.addQuadCurve(to: CGPoint(x: 0, y: -0.22), control: CGPoint(x: sign * 0.18, y: -0.18))
                }
                s.fill(leaf, with: .color(green))
            }
        case .crown:
            let gold = Color(red: 1, green: 0.8, blue: 0.25)
            let y = t.y + 0.08
            let crown = Path { q in
                q.move(to: CGPoint(x: -0.24, y: y))
                q.addLine(to: CGPoint(x: -0.28, y: y - 0.26))
                q.addLine(to: CGPoint(x: -0.12, y: y - 0.12))
                q.addLine(to: CGPoint(x: 0, y: y - 0.3))
                q.addLine(to: CGPoint(x: 0.12, y: y - 0.12))
                q.addLine(to: CGPoint(x: 0.28, y: y - 0.26))
                q.addLine(to: CGPoint(x: 0.24, y: y))
                q.closeSubpath()
            }
            ctx.fill(crown, with: .color(gold))
            ctx.stroke(crown, with: .color(Color(red: 0.85, green: 0.6, blue: 0.1)), style: StrokeStyle(lineWidth: 0.025, lineJoin: .round))
        }
    }
}
