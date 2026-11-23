import SwiftUI

/// «Что нового?»: шапка и лента выпусков по образцу notion.com/releases (дата с версией слева прилипает
/// при прокрутке, справа — заголовок, обложка, текст и подразделы), а над лентой — презентация свежей версии
/// плитками, как итоговый слайд Apple Keynote: плитки выезжают по очереди при каждом открытии.
struct WhatsNewView: View {
    @EnvironmentObject var workspace: Workspace
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seen = ""
    /// Меняется — презентация проигрывается заново.
    @State private var take = 0

    var body: some View {
        ScrollViewReader { reader in ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header.padding(.bottom, 44)

                KeynoteSlide(release: Changelog.latest).id(take)
                    .padding(.bottom, 72)

                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Changelog.releases) { release in
                        ReleaseEntry(release: release) { open(release) }.id(release.version)
                    }
                }
            }
            .frame(maxWidth: 1080)
            .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 120)
            .frame(maxWidth: .infinity)
        }
        .coordinateSpace(name: ReleaseEntry.space)
        .onAppear { seen = Changelog.latest.version; scroll(reader) }
        .onChange(of: workspace.whatsNewFocus) { scroll(reader) }
        }
    }

    /// Шапка как у Notion: крупный гротеск, подзаголовок, ссылка и рисунок справа.
    private var header: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 14) {
                Text("Что нового?")
                    .font(.system(size: 60, weight: .bold))
                    .tracking(-2)
                Text("Новые функции, улучшения и исправления Artifact.")
                    .font(Theme.text(18)).foregroundStyle(Theme.ink.opacity(0.8))
                Button { withAnimation { take += 1 } } label: {
                    Label("Показать презентацию \(Changelog.latest.version)", systemImage: "play.fill")
                        .font(Theme.text(14.5))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Color(hex: 0x2F80ED))
            }
            Spacer()
            GiftSketch().frame(width: 150, height: 150)
        }
    }

    private func scroll(_ reader: ScrollViewProxy) {
        guard let version = workspace.whatsNewFocus else { return }
        workspace.whatsNewFocus = nil
        // После того как сетка презентации разложится, иначе прокрутка промахивается.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { reader.scrollTo(version, anchor: .top) }
    }

    private func open(_ release: Release) {
        switch release.link?.target {
        case .route(let route): workspace.open(route)
        case .customizeSidebar: workspace.customizeSidebar = true
        case nil: break
        }
    }
}

// MARK: - Презентация

/// Итоговый слайд: в центре — название версии, вокруг — плитки нововведений.
private struct KeynoteSlide: View {
    let release: Release
    @State private var shown = false

    var body: some View {
        BentoLayout(columns: 6, spacing: 12) {
            HeroTile(release: release)
                .bento(span: (2, 2), pin: (2, 0))
                .modifier(Build(shown: shown, delay: 0, from: 1.06))
            ForEach(Array(release.highlights.enumerated()), id: \.element.id) { i, h in
                HighlightTile(highlight: h)
                    .bento(span: h.size.span)
                    .modifier(Build(shown: shown, delay: 0.25 + Double(i) * 0.07, from: 0.9))
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 30, style: .continuous).fill(Theme.bg))
        .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(Theme.line))
        .onAppear { shown = true }
    }
}

/// Появление плитки: из лёгкого размытия и масштаба, с задержкой по порядку.
private struct Build: ViewModifier {
    let shown: Bool
    let delay: Double
    let from: CGFloat

    func body(content: Content) -> some View {
        content
            .opacity(shown ? 1 : 0)
            .scaleEffect(shown ? 1 : from)
            .blur(radius: shown ? 0 : 10)
            .offset(y: shown ? 0 : 14)
            .animation(.spring(response: 0.7, dampingFraction: 0.82).delay(delay), value: shown)
    }
}

private struct HeroTile: View {
    let release: Release

    var body: some View {
        Moment(corners: ("Artifact", release.dateTitle, ""), radius: 22, mood: .happy) {
            VStack(spacing: 6) {
                MonoLabel("Что нового", color: .white.opacity(0.6))
                (Text("Artifact ") + Text(release.version).italic())
                    .font(Theme.display(64))
                    .tracking(-1.5)
                    .foregroundStyle(LinearGradient(colors: [.white, Color(hex: 0xB9C8FF), Color(hex: 0xF6B4E0)],
                                                    startPoint: .topLeading, endPoint: .bottomTrailing))
                    .minimumScaleFactor(0.5)
                    .lineLimit(1)
                Text(release.title)
                    .font(Theme.text(14))
                    .foregroundStyle(.white.opacity(0.7))
                    .multilineTextAlignment(.center)
            }
            .padding(24)
        }
    }
}

private struct HighlightTile: View {
    let highlight: Highlight

    private var tint: Color { Color(hex: highlight.tint) }
    private var big: Bool { highlight.size == .large }

    var body: some View {
        ZStack {
            background
            VStack(spacing: big ? 14 : 8) {
                if highlight.stat.isEmpty {
                    Image(systemName: highlight.symbol)
                        .font(.system(size: big ? 64 : highlight.size == .small ? 26 : 32, weight: .medium))
                        .symbolRenderingMode(.hierarchical)
                        .foregroundStyle(highlight.style == .light ? AnyShapeStyle(iconGradient) : AnyShapeStyle(.white))
                } else {
                    Text(highlight.stat)
                        .font(.system(size: 48, weight: .bold, design: .rounded))
                        .foregroundStyle(iconGradient)
                }
                VStack(spacing: 3) {
                    Text(highlight.title)
                        .font(Theme.text(big ? 24 : 14.5, weight: .semibold))
                        .tracking(big ? -0.5 : 0)
                    if !highlight.detail.isEmpty {
                        Text(highlight.detail)
                            .font(Theme.text(big ? 14 : 12))
                            .opacity(0.65)
                    }
                }
                .multilineTextAlignment(.center)
                .foregroundStyle(highlight.style == .light ? Theme.ink : .white)
            }
            .padding(14)
        }
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    private var iconGradient: LinearGradient {
        LinearGradient(colors: [tint, tint.opacity(0.65)], startPoint: .top, endPoint: .bottom)
    }

    @ViewBuilder
    private var background: some View {
        switch highlight.style {
        case .light:
            Theme.surface
        case .gradient:
            LinearGradient(colors: [tint, Color(hex: 0x6D28D9)], startPoint: .topLeading, endPoint: .bottomTrailing)
        case .dark:
            Moment(radius: 0, accent: tint) { Color.clear }
        }
    }
}

// MARK: - Сетка плиток

private struct BentoSpan: LayoutValueKey { static let defaultValue = (1, 1) }
private struct BentoPin: LayoutValueKey { static let defaultValue: (Int, Int)? = nil }

private extension View {
    /// `span` — ширина и высота в клетках; `pin` — колонка и строка, если место плитки задано заранее.
    func bento(span: (Int, Int), pin: (Int, Int)? = nil) -> some View {
        layoutValue(key: BentoSpan.self, value: span).layoutValue(key: BentoPin.self, value: pin)
    }
}

/// Сетка «бенто»: закреплённые плитки — на свои места, остальные плотно заполняют свободные клетки по порядку.
private struct BentoLayout: Layout {
    let columns: Int
    let spacing: CGFloat

    private func cell(_ width: CGFloat) -> CGSize {
        let w = (width - spacing * CGFloat(columns - 1)) / CGFloat(columns)
        return CGSize(width: w, height: max(120, w * 0.82))
    }

    /// Клетки (колонка, строка) каждой плитки.
    private func place(_ subviews: Subviews) -> [(Int, Int)] {
        var taken = Set<[Int]>()
        func fits(_ c: Int, _ r: Int, _ s: (Int, Int)) -> Bool {
            guard c + s.0 <= columns else { return false }
            for x in c..<c + s.0 { for y in r..<r + s.1 where taken.contains([x, y]) { return false } }
            return true
        }
        func take(_ c: Int, _ r: Int, _ s: (Int, Int)) {
            for x in c..<c + s.0 { for y in r..<r + s.1 { taken.insert([x, y]) } }
        }
        var out = Array(repeating: (0, 0), count: subviews.count)
        for (i, v) in subviews.enumerated() {
            if let pin = v[BentoPin.self] { take(pin.0, pin.1, v[BentoSpan.self]); out[i] = pin }
        }
        for (i, v) in subviews.enumerated() where v[BentoPin.self] == nil {
            let s = v[BentoSpan.self]
            var r = 0
            search: while true {
                for c in 0..<columns where fits(c, r, s) { take(c, r, s); out[i] = (c, r); break search }
                r += 1
            }
        }
        return out
    }

    private func rows(_ subviews: Subviews, _ spots: [(Int, Int)]) -> Int {
        zip(subviews, spots).map { $1.1 + $0[BentoSpan.self].1 }.max() ?? 0
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 900
        let n = CGFloat(rows(subviews, place(subviews)))
        return CGSize(width: width, height: n * cell(width).height + max(0, n - 1) * spacing)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let unit = cell(bounds.width)
        for (v, spot) in zip(subviews, place(subviews)) {
            let s = v[BentoSpan.self]
            let size = CGSize(width: unit.width * CGFloat(s.0) + spacing * CGFloat(s.0 - 1),
                              height: unit.height * CGFloat(s.1) + spacing * CGFloat(s.1 - 1))
            let origin = CGPoint(x: bounds.minX + CGFloat(spot.0) * (unit.width + spacing),
                                 y: bounds.minY + CGFloat(spot.1) * (unit.height + spacing))
            v.place(at: origin, proposal: ProposedViewSize(size))
        }
    }
}

// MARK: - Лента выпусков

/// Выпуск в ленте: над ним тонкая линия; слева дата и версия (прилипают к верху, пока виден выпуск),
/// справа — заголовок, обложка, текст, ссылка и подразделы с собственными иллюстрациями.
private struct ReleaseEntry: View {
    static let space = "whats-new"
    let release: Release
    let follow: () -> Void

    /// Ширина левой колонки — треть, как у Notion.
    private let meta: CGFloat = 300

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Text(release.title)
                .font(.system(size: 38, weight: .bold))
                .tracking(-1.3)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            ReleaseCover(release: release)
                .aspectRatio(16 / 9, contentMode: .fit)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(release.lead, id: \.self) { Paragraph(text: $0) }
                let list = release.highlights.filter { $0.about.isEmpty }
                if !list.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(list) { h in
                            Text(Self.arrow(h))
                                .font(Theme.text(16.5)).foregroundStyle(Theme.ink.opacity(0.88))
                        }
                    }
                    .padding(.top, 4)
                }
                if let link = release.link {
                    Button(action: follow) {
                        Text("\(link.title) →").font(Theme.text(16.5)).underline()
                    }
                    .buttonStyle(.plain)
                }
            }
            ForEach(release.highlights.filter { !$0.about.isEmpty }) { h in
                VStack(alignment: .leading, spacing: 18) {
                    Text(h.title)
                        .font(.system(size: 25, weight: .bold))
                        .tracking(-0.6)
                    FeatureMedia(highlight: h)
                        .aspectRatio(16 / 9, contentMode: .fit)
                    Paragraph(text: h.about)
                }
                .padding(.top, 30)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, meta)
        .padding(.top, 40).padding(.bottom, 96)
        .background(alignment: .topLeading) {
            GeometryReader { geo in
                let top = geo.frame(in: .named(Self.space)).minY
                // Как `position: sticky; top: 24px`: держится у верха, пока выпуск не кончится.
                let shift = min(max(0, 24 - top + 40), max(0, geo.size.height - 180))
                dateRow.offset(y: 40 + shift)
            }
        }
        .overlay(alignment: .top) { Rectangle().fill(Theme.ink.opacity(0.08)).frame(height: 1) }
    }

    /// Строка списка, как у Notion: «→ Автообновление (через Sparkle)».
    private static func arrow(_ h: Highlight) -> String {
        guard let first = h.detail.first else { return "→ " + h.title }
        let detail: String = first.lowercased() + h.detail.dropFirst()
        return "→ \(h.title) (\(detail))"
    }

    private var dateRow: some View {
        HStack(spacing: 8) {
            Text(release.dateTitle).font(Theme.text(14.5)).foregroundStyle(Theme.ink.opacity(0.6))
            Text(release.version)
                .font(Theme.text(11, weight: .medium))
                .padding(.horizontal, 7).padding(.vertical, 2.5)
                .overlay(Capsule().strokeBorder(Theme.ink.opacity(0.9), lineWidth: 1))
        }
        .padding(.top, 8)
    }
}

private struct Paragraph: View {
    let text: String

    var body: some View {
        Text(text)
            .font(Theme.text(16.5))
            .lineSpacing(6)
            .foregroundStyle(Theme.ink.opacity(0.9))
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Иллюстрация подраздела: мягкий фон цвета нововведения и крупный значок в окне-карточке.
private struct FeatureMedia: View {
    let highlight: Highlight

    var body: some View {
        let tint = Color(hex: highlight.tint)
        ZStack {
            LinearGradient(colors: [tint.opacity(0.22), tint.opacity(0.08)], startPoint: .topLeading, endPoint: .bottomTrailing)
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(Theme.surface)
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
                .shadow(color: .black.opacity(0.08), radius: 18, y: 8)
                .overlay {
                    VStack(spacing: 14) {
                        Image(systemName: highlight.symbol)
                            .font(.system(size: 58, weight: .regular))
                            .symbolRenderingMode(.hierarchical)
                            .foregroundStyle(tint)
                        Text(highlight.detail.isEmpty ? highlight.title : highlight.detail)
                            .font(Theme.text(15, weight: .medium)).foregroundStyle(Theme.muted)
                    }
                }
                .padding(.horizontal, 70).padding(.vertical, 40)
        }
    }
}

/// Рисунок в шапке: открытая коробка, из которой вылетают искры, — штрихом, как у Notion.
private struct GiftSketch: View {
    var body: some View {
        ZStack {
            Image(systemName: "shippingbox")
                .font(.system(size: 92, weight: .ultraLight))
                .offset(y: 26)
            Image(systemName: "sparkle").font(.system(size: 26, weight: .light)).offset(x: -26, y: -48)
            Image(systemName: "sparkles").font(.system(size: 30, weight: .light)).offset(x: 22, y: -62)
            Image(systemName: "star").font(.system(size: 16, weight: .light)).offset(x: 46, y: -24)
            Image(systemName: "sparkle").font(.system(size: 14, weight: .light)).offset(x: -48, y: -10)
        }
        .foregroundStyle(Theme.ink)
    }
}

/// Обложка записи: живописные мазки цветами версии и стеклянная капсула со значками, как у Notion.
private struct ReleaseCover: View {
    let release: Release

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color(hex: release.palette[0])
                ForEach(Array(strokes(in: geo.size).enumerated()), id: \.offset) { _, s in
                    Capsule()
                        .fill(Color(hex: s.color).opacity(s.opacity))
                        .frame(width: s.size.width, height: s.size.height)
                        .rotationEffect(.degrees(s.angle))
                        .position(s.center)
                        .blur(radius: s.blur)
                }
                HStack(spacing: 18) {
                    ForEach(release.cover, id: \.self) { symbol in
                        Image(systemName: symbol)
                            .font(.system(size: 30, weight: .medium))
                            .foregroundStyle(Color(hex: 0x1A1A1A))
                            .frame(width: 64, height: 64)
                            .background(RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .fill(LinearGradient(colors: [.white, Color(hex: 0xE9E9EE)], startPoint: .top, endPoint: .bottom)))
                            .shadow(color: .black.opacity(0.25), radius: 6, y: 3)
                    }
                }
                .padding(.horizontal, 26).padding(.vertical, 16)
                .background(Capsule().fill(.ultraThinMaterial))
                .overlay(Capsule().strokeBorder(.white.opacity(0.55), lineWidth: 1.5))
                .environment(\.colorScheme, .light)
            }
        }
        .clipped()
    }

    private struct Stroke {
        let center: CGPoint, size: CGSize, angle: Double, color: UInt32, opacity: Double, blur: CGFloat
    }

    /// Одни и те же мазки для версии: генератор засевается её номером.
    private func strokes(in size: CGSize) -> [Stroke] {
        var seed = release.version.unicodeScalars.reduce(UInt64(1469598103)) { ($0 ^ UInt64($1.value)) &* 1099511628211 }
        func next() -> Double {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            return Double(seed >> 33) / Double(1 << 31)
        }
        let colors = release.palette.dropFirst()
        return (0..<26).map { i in
            let wide = i < 8
            return Stroke(center: CGPoint(x: next() * size.width, y: next() * size.height),
                          size: CGSize(width: (wide ? 0.35 : 0.12) * size.width * (0.6 + next()),
                                       height: (wide ? 0.22 : 0.05) * size.height * (0.6 + next())),
                          angle: next() * 180 - 90,
                          color: colors[colors.startIndex + i % colors.count],
                          opacity: 0.45 + next() * 0.5,
                          blur: wide ? 26 : 5 + next() * 8)
        }
    }
}
