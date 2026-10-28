import SwiftUI

/// Палитра содержимого виджета. Карточка всегда тёмная и спокойная: в цветном стиле цвет есть только у акцентов
/// (числа, иконки, шкалы, иллюстрации), в монохромном — графит, белый и один красный «сигнал», как у Nothing.
struct WidgetPalette {
    let style: DashboardWidgetStyle
    let primary: Color
    let secondary: Color
    let tertiary: Color
    let field: Color
    /// Заливка кнопок, шкал и колец.
    let accent: Color
    let accentForeground: Color
    /// Цвет крупных чисел.
    let number: Color
    /// Единственный яркий цвет монохрома: сегодня, запись, непрочитанное.
    let signal: Color
    let symbol: String

    init(style: DashboardWidgetStyle, accent: Color, symbol: String = "circle") {
        self.style = style
        self.symbol = symbol
        primary = .white
        secondary = .white.opacity(0.6)
        tertiary = .white.opacity(0.34)
        field = .white.opacity(0.075)
        switch style {
        case .color:
            self.accent = accent
            accentForeground = Color(hex: 0x111113)
            number = accent
            signal = accent
        case .monochrome:
            self.accent = .white
            accentForeground = Color(hex: 0x141416)
            number = .white
            signal = WidgetPalette.red
        }
    }

    /// Цвет иконок: в монохроме — белый.
    var icon: Color { style == .color ? accent : primary }
    /// Цвет шкал и колец: в монохроме — красный сигнал.
    var meter: Color { style == .color ? accent : signal }

    static let red = Color(hex: 0xE8322B)
}

private struct WidgetPaletteKey: EnvironmentKey {
    static let defaultValue = WidgetPalette(style: .color, accent: Theme.accent(.agent))
}

private struct WidgetSizeKey: EnvironmentKey {
    static let defaultValue = WidgetSize.standard
}

extension EnvironmentValues {
    var widgetPalette: WidgetPalette {
        get { self[WidgetPaletteKey.self] }
        set { self[WidgetPaletteKey.self] = newValue }
    }

    /// Вариант, в котором виджет сейчас рисуется: каждый виджет сам решает, что показать в нём.
    var widgetSize: WidgetSize {
        get { self[WidgetSizeKey.self] }
        set { self[WidgetSizeKey.self] = newValue }
    }
}

// MARK: - Поверхность

struct DashboardWidgetSurface: ViewModifier {
    let style: DashboardWidgetStyle
    var padding: CGFloat = 16

    static let radius: CGFloat = 24

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Self.radius, style: .continuous)
        content
            .padding(padding)
            .background {
                shape.fill(Color(hex: style == .color ? 0x151517 : 0x1C1C1F))
                    .overlay(shape.fill(LinearGradient(colors: [.white.opacity(0.05), .clear], startPoint: .top, endPoint: .center)))
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(.white.opacity(0.07), lineWidth: 1))
            .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
    }
}

extension View {
    func dashboardWidgetSurface(_ style: DashboardWidgetStyle, padding: CGFloat = 16) -> some View {
        modifier(DashboardWidgetSurface(style: style, padding: padding))
    }

    /// Появление по очереди: строки и плитки выезжают снизу с небольшой задержкой.
    func widgetReveal(_ index: Int) -> some View { modifier(WidgetReveal(index: index)) }
}

private struct WidgetReveal: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let index: Int
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .opacity(shown || reduceMotion ? 1 : 0)
            .offset(y: shown || reduceMotion ? 0 : 8)
            .onAppear {
                withAnimation(.spring(response: 0.45, dampingFraction: 0.8).delay(0.05 * Double(index))) { shown = true }
            }
    }
}

// MARK: - Типографика виджетов

/// Подпись в углу виджета: иконка в цвете акцента, моноширинные капсы, справа — значение.
/// `signal` — пульсирующая точка: есть непрочитанное, таймер запущен, агент работает.
struct WidgetCaption: View {
    @Environment(\.widgetPalette) private var palette
    let text: String
    var trailing: String?
    var signal = false
    var icon = false

    init(_ text: String, trailing: String? = nil, signal: Bool = false, icon: Bool = false) {
        self.text = text
        self.trailing = trailing
        self.signal = signal
        self.icon = icon
    }

    var body: some View {
        HStack(spacing: 6) {
            if icon {
                Image(systemName: palette.symbol).font(.system(size: 11, weight: .bold)).foregroundStyle(palette.icon)
            }
            Text(text.uppercased()).tracking(1)
            if signal { WidgetPulse(color: palette.signal, size: 6) }
            Spacer(minLength: 4)
            if let trailing { Text(trailing.uppercased()).tracking(0.6) }
        }
        .font(.system(size: 10, weight: .semibold, design: .monospaced))
        .foregroundStyle(palette.secondary)
        .lineLimit(1)
    }
}

/// Крупное число: в монохроме — точечная матрица, в цвете — округлый гротеск цвета акцента; цифры прокручиваются.
struct WidgetNumber: View {
    @Environment(\.widgetPalette) private var palette
    let text: String
    var size: CGFloat = 40
    var color: Color?

    init(_ text: String, size: CGFloat = 40, color: Color? = nil) {
        self.text = text
        self.size = size
        self.color = color
    }

    var body: some View {
        switch palette.style {
        case .monochrome:
            DotMatrixText(text, dot: size * 0.105, color: color ?? palette.number)
        case .color:
            Text(text)
                .font(.system(size: size, weight: .bold, design: .rounded)).monospacedDigit()
                .tracking(-size * 0.03)
                .foregroundStyle(color ?? palette.number)
                .lineLimit(1).minimumScaleFactor(0.5)
                .contentTransition(.numericText())
                .animation(.snappy, value: text)
        }
    }
}

/// Точечный шрифт 5×7 для цифр — как на экранах и виджетах Nothing.
struct DotMatrixText: View {
    let text: String
    var dot: CGFloat = 3.5
    var color: Color = .white

    init(_ text: String, dot: CGFloat = 3.5, color: Color = .white) {
        self.text = text
        self.dot = dot
        self.color = color
    }

    var body: some View {
        let glyphs = text.map(DotFont.glyph)
        let pitch = dot * 1.16
        let columns = glyphs.reduce(0) { $0 + $1.width } + max(glyphs.count - 1, 0)
        Canvas { ctx, _ in
            var x = 0
            for glyph in glyphs {
                for (r, row) in glyph.rows.enumerated() {
                    for (c, ch) in row.enumerated() where ch == "#" {
                        let rect = CGRect(x: CGFloat(x + c) * pitch, y: CGFloat(r) * pitch, width: dot, height: dot)
                        ctx.fill(Path(ellipseIn: rect), with: .color(color))
                    }
                }
                x += glyph.width + 1
            }
        }
        .frame(width: max(CGFloat(columns) * pitch - (pitch - dot), 1), height: 7 * pitch - (pitch - dot))
        .accessibilityElement()
        .accessibilityLabel(text)
    }
}

private enum DotFont {
    struct Glyph {
        let rows: [[Character]]
        var width: Int { rows.first?.count ?? 0 }
    }

    static func glyph(_ ch: Character) -> Glyph {
        Glyph(rows: (table[ch] ?? table[" "]!).map(Array.init))
    }

    private static let table: [Character: [String]] = [
        "0": [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
        "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
        "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
        "3": [" ### ", "#   #", "    #", "  ## ", "    #", "#   #", " ### "],
        "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
        "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
        "6": [" ### ", "#    ", "#    ", "#### ", "#   #", "#   #", " ### "],
        "7": ["#####", "    #", "   # ", "  #  ", "  #  ", "  #  ", "  #  "],
        "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
        "9": [" ### ", "#   #", "#   #", " ####", "    #", "    #", " ### "],
        ":": [" ", " ", "#", " ", "#", " ", " "],
        ".": [" ", " ", " ", " ", " ", " ", "#"],
        "%": ["##  #", "##  #", "   # ", "  #  ", " #   ", "#  ##", "#  ##"],
        "-": ["   ", "   ", "   ", "###", "   ", "   ", "   "],
        "−": ["   ", "   ", "   ", "###", "   ", "   ", "   "],
        "+": ["   ", "   ", " # ", "###", " # ", "   ", "   "],
        "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
        "°": ["###", "# #", "###", "   ", "   ", "   ", "   "],
        "K": ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
        " ": ["  ", "  ", "  ", "  ", "  ", "  ", "  "],
    ]
}

/// Часы с мигающим двоеточием.
struct BlinkingClock: View {
    var size: CGFloat = 52

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let c = Calendar.current.dateComponents([.hour, .minute, .second], from: context.date)
            HStack(spacing: size * 0.06) {
                WidgetNumber(String(format: "%02d", c.hour ?? 0), size: size)
                WidgetNumber(":", size: size).opacity((c.second ?? 0) % 2 == 0 ? 1 : 0.15)
                    .animation(.easeInOut(duration: 0.3), value: c.second)
                WidgetNumber(String(format: "%02d", c.minute ?? 0), size: size)
            }
        }
    }
}

// MARK: - Живые элементы

/// Точка с расходящимся кольцом.
struct WidgetPulse: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let color: Color
    var size: CGFloat = 8
    @State private var pulse = false

    var body: some View {
        Circle().fill(color)
            .frame(width: size, height: size)
            .background(
                Circle().stroke(color, lineWidth: 1.5)
                    .scaleEffect(pulse ? 2.6 : 1)
                    .opacity(pulse ? 0 : 0.8)
            )
            .shadow(color: color.opacity(0.8), radius: 3)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true }
            }
    }
}

/// Кольцо прогресса с рисками, как спидометр: наливается при появлении, на конце — светящийся бегунок.
struct WidgetGauge<Center: View>: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let progress: Double
    var lineWidth: CGFloat = 7
    var ticks = true
    @ViewBuilder var center: Center
    @State private var shown = false

    var body: some View {
        let value = min(max(progress, 0), 1) * (shown || reduceMotion ? 1 : 0)
        let color = palette.meter
        ZStack {
            Circle().trim(from: 0, to: 0.75)
                .stroke(palette.field, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(135))
            Circle().trim(from: 0, to: 0.75 * value)
                .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(135))
                .shadow(color: color.opacity(0.55), radius: 6)
            GeometryReader { geo in
                let r = min(geo.size.width, geo.size.height) / 2
                let c = CGPoint(x: geo.size.width / 2, y: geo.size.height / 2)
                if ticks {
                    Path { p in
                        for i in 0...24 {
                            let a = Angle.degrees(135 + 270 * Double(i) / 24).radians
                            let outer = r - lineWidth - 5, inner = outer - (i % 6 == 0 ? 5 : 2.5)
                            p.move(to: CGPoint(x: c.x + cos(a) * outer, y: c.y + sin(a) * outer))
                            p.addLine(to: CGPoint(x: c.x + cos(a) * inner, y: c.y + sin(a) * inner))
                        }
                    }
                    .stroke(palette.tertiary, lineWidth: 1)
                }
                if value > 0 {
                    let a = Angle.degrees(135 + 270 * value).radians
                    let ring = r - lineWidth / 2
                    Circle().fill(.white)
                        .frame(width: lineWidth * 0.7, height: lineWidth * 0.7)
                        .shadow(color: color, radius: 4)
                        .position(x: c.x + cos(a) * ring, y: c.y + sin(a) * ring)
                }
            }
            center
        }
        .animation(.spring(response: 1.1, dampingFraction: 0.85), value: value)
        .onAppear { shown = true }
    }
}

/// Сегментная шкала «▮▮▮▮▯▯▯», как запас хода; `live` — по горящим сегментам бежит волна света.
struct SegmentBar: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let progress: Double
    var segments = 12
    var height: CGFloat = 14
    var live = false
    @State private var shown = false

    var body: some View {
        let lit = shown || reduceMotion ? Int((min(max(progress, 0), 1) * Double(segments)).rounded()) : 0
        let color = palette.meter
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !live || reduceMotion)) { context in
            let head = (context.date.timeIntervalSinceReferenceDate * 10).truncatingRemainder(dividingBy: Double(max(lit, 1) + 6))
            HStack(spacing: 3) {
                ForEach(0..<segments, id: \.self) { i in
                    let wave = live ? 0.5 + 0.5 * max(0, 1 - abs(Double(i) - head) / 2.5) : 1
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(i < lit ? color.opacity(wave) : palette.field)
                        .shadow(color: i < lit ? color.opacity(0.4 * wave) : .clear, radius: 4)
                        .animation(.easeOut(duration: 0.3).delay(0.03 * Double(i)), value: lit)
                }
            }
        }
        .frame(height: height)
        .onAppear { shown = true }
        .accessibilityElement()
        .accessibilityValue("\(Int(progress * 100))%")
    }
}

/// Линейка с рисками: прошедшая часть дня подсвечена, на «сейчас» пульсирует бегунок.
struct TickRuler: View {
    @Environment(\.widgetPalette) private var palette
    let progress: Double
    var ticks = 48

    var body: some View {
        GeometryReader { geo in
            let step = geo.size.width / CGFloat(ticks - 1)
            let x = geo.size.width * min(max(progress, 0), 1)
            ZStack(alignment: .leading) {
                Path { p in
                    for i in 0..<ticks {
                        let tx = CGFloat(i) * step
                        let h: CGFloat = i % 6 == 0 ? geo.size.height : geo.size.height * 0.55
                        p.move(to: CGPoint(x: tx, y: (geo.size.height - h) / 2))
                        p.addLine(to: CGPoint(x: tx, y: (geo.size.height + h) / 2))
                    }
                }
                .stroke(palette.tertiary, lineWidth: 1)
                Rectangle().fill(palette.meter.opacity(0.55)).frame(width: x)
                    .mask(alignment: .leading) {
                        Path { p in
                            for i in 0..<ticks {
                                let tx = CGFloat(i) * step
                                let h: CGFloat = i % 6 == 0 ? geo.size.height : geo.size.height * 0.55
                                p.move(to: CGPoint(x: tx, y: (geo.size.height - h) / 2))
                                p.addLine(to: CGPoint(x: tx, y: (geo.size.height + h) / 2))
                            }
                        }
                        .stroke(lineWidth: 1.5)
                    }
                WidgetPulse(color: palette.meter, size: 7).offset(x: x - 3.5)
            }
        }
    }
}

/// Дуга дня, как «золотой час»: светящаяся точка ползёт по дуге, пройденное залито.
struct DayArc: View {
    @Environment(\.widgetPalette) private var palette
    let progress: Double
    @State private var shown = false

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width, h = geo.size.height
            let color = palette.meter
            let p = min(max(progress, 0), 1) * (shown ? 1 : 0)
            let arc = Path { path in
                path.move(to: Self.point(0, w: w, h: h))
                path.addQuadCurve(to: Self.point(1, w: w, h: h), control: CGPoint(x: w / 2, y: -h * 0.7))
            }
            ZStack {
                arc.stroke(palette.field, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                arc.trim(from: 0, to: p)
                    .stroke(LinearGradient(colors: [color.opacity(0.1), color], startPoint: .leading, endPoint: .trailing),
                            style: StrokeStyle(lineWidth: 5, lineCap: .round))
                    .shadow(color: color.opacity(0.6), radius: 8)
                WidgetPulse(color: .white, size: 11)
                    .shadow(color: color, radius: 8)
                    .position(Self.point(p, w: w, h: h))
            }
            .animation(.easeInOut(duration: 1.2), value: p)
        }
        .onAppear { shown = true }
    }

    /// Точка на квадратичной кривой Безье.
    static func point(_ t: Double, w: CGFloat, h: CGFloat) -> CGPoint {
        let p0 = CGPoint(x: 8, y: h - 4), p1 = CGPoint(x: w / 2, y: -h * 0.7), p2 = CGPoint(x: w - 8, y: h - 4)
        let t = CGFloat(t), u = 1 - t
        return CGPoint(x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y)
    }
}

/// Столбики по дням: растут при появлении; последний — сегодня, светится.
struct WidgetBars: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let values: [Int]
    var labels: [String] = []
    @State private var shown = false

    var body: some View {
        let top = max(values.max() ?? 1, 1)
        HStack(alignment: .bottom, spacing: 4) {
            ForEach(values.indices, id: \.self) { i in
                let today = i == values.count - 1
                VStack(spacing: 4) {
                    GeometryReader { geo in
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(today ? palette.meter : values[i] > 0 ? palette.meter.opacity(0.4) : palette.field)
                                .frame(height: max(4, geo.size.height * CGFloat(values[i]) / CGFloat(top) * (shown || reduceMotion ? 1 : 0.05)))
                                .shadow(color: today ? palette.meter.opacity(0.6) : .clear, radius: 6)
                                .animation(.spring(response: 0.6, dampingFraction: 0.75).delay(0.04 * Double(i)), value: shown)
                        }
                    }
                    if i < labels.count {
                        Text(labels[i]).font(.system(size: 8.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(today ? palette.primary : palette.tertiary)
                    }
                }
            }
        }
        .onAppear { shown = true }
    }
}

/// Тепловая карта активности, как у GitHub: столбец — неделя, яркость квадратика — правки за день.
struct HeatGrid: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let values: [Int]
    var rows = 7
    @State private var shown = false

    var body: some View {
        let top = max(values.max() ?? 1, 1)
        let columns = (values.count + rows - 1) / rows
        HStack(spacing: 3) {
            ForEach(0..<columns, id: \.self) { c in
                VStack(spacing: 3) {
                    ForEach(0..<rows, id: \.self) { r in
                        let i = c * rows + r
                        let v = i < values.count ? values[i] : -1
                        RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                            .fill(v > 0 ? palette.meter.opacity(0.3 + 0.7 * Double(v) / Double(top)) : palette.field.opacity(v < 0 ? 0 : 1))
                            .shadow(color: i == values.count - 1 ? palette.meter.opacity(0.8) : .clear, radius: 4)
                            .aspectRatio(1, contentMode: .fit)
                            .scaleEffect(shown || reduceMotion ? 1 : 0.3)
                            .opacity(shown || reduceMotion ? 1 : 0)
                            .animation(.spring(response: 0.4, dampingFraction: 0.7).delay(0.012 * Double(i)), value: shown)
                    }
                }
            }
        }
        .onAppear { shown = true }
    }
}

/// Эквалайзер: столбики качаются, пока играет музыка.
struct Equalizer: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let playing: Bool
    var bars = 5
    var spacing: CGFloat = 2

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 24, paused: !playing || reduceMotion)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            GeometryReader { geo in
                HStack(alignment: .center, spacing: spacing) {
                    ForEach(0..<bars, id: \.self) { i in
                        let d = Double(i)
                        let level = playing
                            ? 0.2 + 0.8 * abs(sin(t * (2.1 + d.truncatingRemainder(dividingBy: 3) * 0.7) + d * 1.3) * cos(t * 0.9 + d * 0.6))
                            : 0.12
                        Capsule().fill(palette.meter.opacity(0.55 + 0.45 * level))
                            .frame(height: max(3, geo.size.height * level))
                            .frame(maxHeight: .infinity)
                    }
                }
            }
        }
    }
}

/// Полоса доли: наливается при появлении.
struct ShareBar: View {
    @Environment(\.widgetPalette) private var palette
    let fraction: Double
    var height: CGFloat = 3
    @State private var shown = false

    var body: some View {
        GeometryReader { geo in
            Capsule().fill(palette.field.opacity(2))
                .overlay(alignment: .leading) {
                    Capsule().fill(palette.meter)
                        .frame(width: max(height, geo.size.width * min(max(fraction, 0), 1) * (shown ? 1 : 0)))
                        .shadow(color: palette.meter.opacity(0.5), radius: 3)
                }
        }
        .frame(height: height)
        .onAppear { withAnimation(.spring(response: 0.8, dampingFraction: 0.8).delay(0.15)) { shown = true } }
    }
}

/// Круглая кнопка: залитая — цвет акцента с тёмным знаком; пустая — знак цвета акцента на тёмном.
struct WidgetCircleButton: View {
    @Environment(\.widgetPalette) private var palette
    let symbol: String
    var size: CGFloat = 34
    var filled = true
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size * 0.38, weight: .bold))
                .foregroundStyle(filled ? palette.accentForeground : palette.icon)
                .frame(width: size, height: size)
                .background(Circle().fill(filled ? palette.accent : palette.field.opacity(hovering ? 2 : 1)))
                .contentShape(Circle())
                .scaleEffect(hovering ? 1.08 : 1)
                .animation(.spring(response: 0.25, dampingFraction: 0.6), value: hovering)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

struct WidgetEmptyState: View {
    @Environment(\.widgetPalette) private var palette
    let symbol: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: symbol).font(.system(size: 22, weight: .medium)).foregroundStyle(palette.icon)
                .symbolEffect(.pulse, options: .repeating)
            Text(text).font(Theme.text(12)).foregroundStyle(palette.secondary)
                .fixedSize(horizontal: false, vertical: true).lineLimit(4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }
}

struct WidgetActionButton: View {
    @Environment(\.widgetPalette) private var palette
    let title: String
    let symbol: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Text(title).font(Theme.text(11.5, weight: .semibold))
                Image(systemName: symbol).font(.system(size: 9, weight: .bold))
                    .offset(x: hovering ? 2 : 0)
            }
            .foregroundStyle(palette.accentForeground)
            .padding(.horizontal, 12).frame(height: 28)
            .background(Capsule().fill(palette.accent))
            .contentShape(Capsule())
            .animation(.spring(response: 0.25, dampingFraction: 0.6), value: hovering)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}
