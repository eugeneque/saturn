import AppKit
import SwiftUI

/// Дизайн-система главного окна: нейтральные поверхности, один синий акцент и системная типографика.
/// «Моменты» — serif с курсивом на фоне космоса (см. docs/CONCEPT.md).
enum Theme {
    // MARK: Цвет

    static let bg = Color.dynamic(light: 0xF7F7F8, dark: 0x101012)
    static let surface = Color.dynamic(light: 0xFFFFFF, dark: 0x18181B)
    static let sidebar = Color.dynamic(light: 0xFAFAFA, dark: 0x101012)
    static let ink = Color.dynamic(light: 0x18181B, dark: 0xFAFAFA)
    static let muted = Color.dynamic(light: 0x71717A, dark: 0xA1A1AA)
    static let faint = Color.dynamic(light: 0xA1A1AA, dark: 0x71717A)
    static let line = Color.dynamic(light: 0xE4E4E7, dark: 0x2D2D32)
    static let hover = Color.dynamic(light: 0xF4F4F5, dark: 0x27272A)
    static let selected = Color.dynamic(light: 0xE9E9ED, dark: 0x303036)
    /// Фон «моментов» — глубокий космос в обеих темах.
    static let space = Color(hex: 0x0B0C10)
    /// Запись, удаление, непрочитанное.
    static let danger = Color(hex: 0xD9453B)

    /// Основной акцент Artifact; выбранный цвет планеты остаётся декоративной настройкой.
    static func accent(_ paint: Paint) -> Color {
        switch paint {
        case .agent: return Color(hex: 0x5B5BD6)
        case .white: return ink
        default: return paint.rgb?.color ?? Color(hex: 0x2F7BF6)
        }
    }

    // MARK: Типографика

    /// Display: системный New York — с кириллицей и настоящим курсивом.
    static func display(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }

    static func text(_ size: CGFloat = 13.5, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight)
    }

    /// Моно-подписи капсом, как углы постеров Perplexity.
    static func mono(_ size: CGFloat = 10.5) -> Font {
        .system(size: size, weight: .medium, design: .monospaced)
    }

    // MARK: Формы

    static let cardRadius: CGFloat = 12
    static let controlRadius: CGFloat = 8
    static let chipRadius: CGFloat = 6

    static let standardMotion = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.2)
    static let tactileMotion = Animation.spring(response: 0.2, dampingFraction: 0.72)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }

    static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let hex = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
            return NSColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
                           blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

// MARK: - Текст

/// Подпись капсом моноширинным шрифтом: «ИСТОЧНИК · CLAUDE CODE».
struct MonoLabel: View {
    let text: String
    var color: Color = Theme.muted

    init(_ text: String, color: Color = Theme.muted) {
        self.text = text
        self.color = color
    }

    var body: some View {
        Text(text.uppercased())
            .font(Theme.mono())
            .tracking(0.9)
            .foregroundStyle(color)
            .lineLimit(1)
    }
}

/// Serif-заголовок с курсивным акцентом: `SerifTitle("Здесь", italic: "всё", "что вы обсуждали.")`.
struct SerifTitle: View {
    let lead: String
    var italic = ""
    var tail = ""
    var size: CGFloat = 30

    init(_ lead: String, italic: String = "", _ tail: String = "", size: CGFloat = 30) {
        self.lead = lead
        self.italic = italic
        self.tail = tail
        self.size = size
    }

    var body: some View {
        let space = italic.isEmpty ? "" : " "
        (Text(lead + space) + Text(italic).italic() + Text(tail.isEmpty ? "" : " " + tail))
            .font(Theme.display(size))
            .tracking(-size * 0.025)
    }
}

// MARK: - Поверхности

struct CardModifier: ViewModifier {
    var padding: CGFloat = 14

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.line))
    }
}

extension View {
    func card(padding: CGFloat = 14) -> some View { modifier(CardModifier(padding: padding)) }
}

/// «Момент»: тёмный космос с моно-подписями по углам, содержимое — по центру.
struct Moment<Content: View>: View {
    var corners: (String, String, String) = ("", "", "")
    var radius: CGFloat = Theme.cardRadius
    var mood: ActivityHub.Mood = .idle
    var accent: Color = Theme.accent(.agent)
    @ViewBuilder var content: Content

    @State private var pointer = Pointer()
    private final class Pointer { var p = CGPoint(x: -10_000, y: -10_000) }

    var body: some View {
        ZStack {
            Theme.space
            SpaceView(mood: mood, accent: accent, mouse: { pointer.p })
            content.environment(\.colorScheme, .dark)
            if !(corners.0 + corners.1 + corners.2).isEmpty {
                VStack {
                    Spacer()
                    HStack {
                        MonoLabel(corners.0, color: .white.opacity(0.55))
                        Spacer()
                        MonoLabel(corners.1, color: .white.opacity(0.55))
                        Spacer()
                        MonoLabel(corners.2, color: .white.opacity(0.55))
                    }
                }
                .padding(16)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .coordinateSpace(name: "notch")
        .onContinuousHover(coordinateSpace: .named("notch")) { phase in
            if case .active(let p) = phase { pointer.p = p } else { pointer.p = CGPoint(x: -10_000, y: -10_000) }
        }
    }
}

// MARK: - Элементы управления

/// Чёрная (в тёмной теме — светлая) основная кнопка.
struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.text(12.5, weight: .medium))
            .foregroundStyle(Theme.bg)
            .padding(.horizontal, 12)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.ink))
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

/// Тихая кнопка: поверхность с тонкой рамкой.
struct QuietButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.text(12.5, weight: .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 11)
            .frame(height: 30)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous)
                .fill(configuration.isPressed ? Theme.hover : Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
    }
}

/// Кнопка-иконка без рамки.
/// Кнопка, которая чуть проседает при нажатии, — для строк сайдбара, панели разделов и меню.
struct PressableStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var scale: CGFloat = 0.975

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(!reduceMotion && configuration.isPressed ? scale : 1)
            .animation(reduceMotion ? nil : Theme.tactileMotion, value: configuration.isPressed)
    }
}

struct IconButtonStyle: ButtonStyle {
    var size: CGFloat = 26

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.muted)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(configuration.isPressed ? Theme.hover : .clear))
            .contentShape(Rectangle())
    }
}

struct SearchField: View {
    @Binding var text: String
    var prompt = "Поиск"

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
            TextField(prompt, text: $text)
                .textFieldStyle(.plain)
                .font(Theme.text(13))
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).foregroundStyle(Theme.faint)
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 34)
        .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
    }
}

struct Chip: View {
    let text: String
    var color: Color = Theme.muted

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 5, height: 5)
            Text(text).font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.ink.opacity(0.8)).lineLimit(1)
        }
        .padding(.horizontal, 7)
        .frame(height: 20)
        .background(RoundedRectangle(cornerRadius: Theme.chipRadius, style: .continuous).fill(color.opacity(0.1)))
        .overlay(RoundedRectangle(cornerRadius: Theme.chipRadius, style: .continuous).strokeBorder(color.opacity(0.22)))
    }
}

/// Строка сайдбара: иконка, название, счётчик; выбранная — мягкая плашка на всю ширину.
struct SidebarRow: View {
    let symbol: String
    let title: String
    var count: Int?
    var tint: Color?
    /// Эмодзи вместо значка, если задано.
    var emoji = ""
    /// Цветовая метка — кружок после названия.
    var dot: Color?
    let selected: Bool
    let action: () -> Void

    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                if emoji.isEmpty {
                    Image(systemName: symbol)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(tint ?? (selected ? Theme.ink : Theme.muted))
                        .frame(width: 18)
                } else {
                    Text(emoji).font(.system(size: 13)).frame(width: 18)
                }
                Text(title)
                    .font(Theme.text(13.5, weight: selected ? .medium : .regular))
                    .foregroundStyle(selected ? Theme.ink : Theme.ink.opacity(0.82))
                    .lineLimit(1)
                if let tint, !emoji.isEmpty {
                    Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 10)).foregroundStyle(tint)
                }
                if let dot { Circle().fill(dot).frame(width: 7, height: 7) }
                Spacer(minLength: 4)
                if let count {
                    Text("\(count)").font(Theme.mono(10.5)).foregroundStyle(Theme.faint).lineLimit(1).fixedSize()
                }
            }
            .padding(.horizontal, 9)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous)
                .fill(selected ? Theme.selected : hovering ? Theme.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// Знак Artifact: восьмилучевая звёздочка из двух контуров с узким вырезом (координаты — из SVG-логотипа, поле 108×108).
struct ArtifactBrandMark: View {
    var size: CGFloat = 32
    var color: Color = Theme.ink

    static let path: Path = {
        var p = Path()
        func poly(_ pts: [(CGFloat, CGFloat)]) { for (x, y) in pts { p.addLine(to: CGPoint(x: x, y: y)) } }
        p.move(to: CGPoint(x: 71.1, y: 26))
        poly([(81.3, 26), (81.3, 56.8289), (102.7165, 35.4124), (109.7876, 42.4835), (88.3711, 63.9), (119.2, 63.9),
              (119.2, 74.1), (88.3711, 74.1), (109.7876, 95.5165), (102.7165, 102.5876), (83.1, 82.9711), (83.1, 68.4)])
        p.addCurve(to: CGPoint(x: 76.8, y: 62.1), control1: CGPoint(x: 83.1, y: 64.9206), control2: CGPoint(x: 80.2794, y: 62.1))
        poly([(62.2289, 62.1), (42.6124, 42.4835), (49.6835, 35.4124), (71.1, 56.8289)])
        p.closeSubpath()
        p.move(to: CGPoint(x: 33.2, y: 63.9))
        p.addLine(to: CGPoint(x: 76.8, y: 63.9))
        p.addCurve(to: CGPoint(x: 81.3, y: 68.4), control1: CGPoint(x: 79.2853, y: 63.9), control2: CGPoint(x: 81.3, y: 65.9147))
        poly([(81.3, 112), (71.1, 112), (71.1, 81.1711), (49.6835, 102.5876), (42.6124, 95.5165), (64.0289, 74.1), (33.2, 74.1)])
        p.closeSubpath()
        return p.applying(CGAffineTransform(translationX: -22.2, y: -15))
    }()

    var body: some View {
        Canvas { ctx, bounds in
            let side = min(bounds.width, bounds.height)
            var mark = ctx
            mark.translateBy(x: (bounds.width - side) / 2, y: (bounds.height - side) / 2)
            mark.scaleBy(x: side / 108, y: side / 108)
            mark.fill(Self.path, with: .color(color))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Аватар — Artifact в градиентном кольце своих двух цветов.
struct SaturnAvatar: View {
    var size: CGFloat = 32
    var mood: ActivityHub.Mood = .idle
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @AppStorage(Paint.ringKey) private var ring = Paint.violet

    var body: some View {
        let a = Theme.accent(planet), b = ring.rgb?.color ?? Theme.accent(.agent)
        ZStack {
            Circle().strokeBorder(AngularGradient(colors: [a, b, a], center: .center), lineWidth: 2)
            Circle().fill(Theme.space).padding(3.5)
            SaturnView(mood: mood, accent: Theme.accent(.agent), mouse: { CGPoint(x: -10_000, y: -10_000) }, compact: true)
                .padding(size * 0.2)
                .allowsHitTesting(false)
        }
        .frame(width: size, height: size)
    }
}

/// Превращает ⟦подсветку⟧ из FTS-сниппета в жирный текст.
func highlighted(_ snippet: String) -> AttributedString {
    var out = AttributedString()
    var rest = Substring(snippet)
    while let open = rest.range(of: "⟦") {
        out += AttributedString(String(rest[..<open.lowerBound]))
        rest = rest[open.upperBound...]
        guard let close = rest.range(of: "⟧") else { break }
        var bold = AttributedString(String(rest[..<close.lowerBound]))
        bold.inlinePresentationIntent = .stronglyEmphasized
        bold.backgroundColor = Color.accentColor.opacity(0.18)
        out += bold
        rest = rest[close.upperBound...]
    }
    out += AttributedString(String(rest))
    return out
}

/// Пустое место, за которое можно таскать окно (в полосе вкладок).
struct WindowDragArea: NSViewRepresentable {
    final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
        }
    }
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}
