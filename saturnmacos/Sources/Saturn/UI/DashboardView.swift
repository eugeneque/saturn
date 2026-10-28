import SwiftUI

/// Дашборд: собственная сетка виджетов из четырёх колонок.
struct DashboardView: View {
    @EnvironmentObject var library: Library
    @State private var editing = false
    @State private var showingGallery = false

    var body: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header
                    AIBanner()

                    if library.widgets.isEmpty {
                        VStack(spacing: 12) {
                            Image(systemName: "square.grid.2x2").font(.system(size: 30, weight: .medium)).foregroundStyle(Theme.accent(.agent))
                            SerifTitle("Пустой", italic: "холст", size: 24)
                            Text("Соберите свой дашборд из \(WidgetKind.allCases.count) виджетов.").font(Theme.text(13)).foregroundStyle(Theme.muted)
                            Button("Открыть библиотеку") { showingGallery = true }.buttonStyle(PrimaryButtonStyle())
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 60).card()
                    } else {
                        WidgetGrid(width: min(geo.size.width, 1180) - 80, editing: editing) { showingGallery = true }
                    }
                }
                .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
                .frame(maxWidth: 1180, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
        .sheet(isPresented: $showingGallery) { WidgetGallery() }
    }

    private var header: some View {
        HStack(alignment: .bottom, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                MonoLabel(Date().formatted(.dateTime.weekday(.wide).day().month(.wide)))
                SerifTitle("Дашборд", size: 34)
            }
            Spacer()
            if editing {
                Menu {
                    ForEach(DashboardWidgetStyle.allCases) { style in
                        Button { withAnimation(.easeOut(duration: 0.25)) { library.setAllWidgetsStyle(style) } } label: {
                            Label(style.title, systemImage: style.symbol)
                        }
                    }
                } label: { Label("Стиль для всех", systemImage: "paintpalette") }
                .menuStyle(.borderlessButton).fixedSize()
                .padding(.horizontal, 11).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous).fill(Theme.surface))
                .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous).strokeBorder(Theme.line))
            }
            Button { showingGallery = true } label: { Label("Добавить виджет", systemImage: "plus") }
                .buttonStyle(QuietButtonStyle())
                .accessibilityIdentifier("open-widget-gallery")
            Button(editing ? "Готово" : "Настроить") { withAnimation(.easeOut(duration: 0.2)) { editing.toggle() } }
                .buttonStyle(PrimaryButtonStyle())
        }
    }
}

// MARK: - Раскладка

/// Виджеты идут по строкам в порядке пользователя; что не помещается в строку — переносится, в строке остаётся пустое место.
struct WidgetPacking {
    struct Slot { let column: Int, row: Int, span: Int }
    struct Gap: Identifiable { let column: Int, row: Int; var id: String { "\(column):\(row)" } }

    let slots: [Slot]
    let rows: Int
    let gaps: [Gap]

    init(spans: [Int], columns: Int) {
        var slots: [Slot] = [], row = 0, column = 0
        for span in spans {
            if column + span > columns { row += 1; column = 0 }
            slots.append(Slot(column: column, row: row, span: span))
            column += span
        }
        self.slots = slots
        rows = slots.isEmpty ? 0 : row + 1
        gaps = (0..<rows).flatMap { r -> [Gap] in
            let used = slots.filter { $0.row == r }.reduce(0) { $0 + $1.span }
            return (used..<columns).map { Gap(column: $0, row: r) }
        }
    }
}

/// Сетка с редактором: перетаскивание меняет порядок вживую, ручка справа растягивает виджет до 1, 2 или 4 колонок.
struct WidgetGrid: View {
    @EnvironmentObject var library: Library
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let width: CGFloat
    let editing: Bool
    let openGallery: () -> Void

    static let rowHeight: CGFloat = 172
    static let spacing: CGFloat = 14

    /// Растягивание за ручку: виджет стоит на месте, за курсором тянется сетка; размер меняется на отпускании.
    struct Resize: Equatable {
        let id: String
        let frame: CGRect
        let column: Int
        var width: CGFloat
        var target: WidgetSize
    }

    /// Порядок, пока пользователь тянет; на отпускании записывается в базу.
    @State private var order: [String]?
    @State private var dragging: String?
    @State private var dragStart: CGRect = .zero
    @State private var translation: CGSize = .zero
    @State private var resizing: Resize?

    private var columns: Int { width >= 700 ? 4 : 2 }
    private var cell: CGFloat { (width - Self.spacing * CGFloat(columns - 1)) / CGFloat(columns) }

    private var items: [Widget] {
        guard let order else { return library.widgets }
        let byID = Dictionary(uniqueKeysWithValues: library.widgets.map { ($0.id, $0) })
        return order.compactMap { byID[$0] }
    }

    private func size(_ w: Widget) -> WidgetSize { w.size }
    /// Широкий в двух колонках рисуется стандартным.
    private func shown(_ w: Widget) -> WidgetSize { size(w).columns > columns ? .standard : size(w) }

    private var packing: WidgetPacking {
        WidgetPacking(spans: items.map { min(size($0).columns, columns) }, columns: columns)
    }

    private func frame(column: Int, row: Int, span: Int) -> CGRect {
        CGRect(x: CGFloat(column) * (cell + Self.spacing), y: CGFloat(row) * (Self.rowHeight + Self.spacing),
               width: cell * CGFloat(span) + Self.spacing * CGFloat(span - 1), height: Self.rowHeight)
    }

    private var spring: Animation { reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.34, dampingFraction: 0.82) }

    var body: some View {
        let pack = packing
        let list = items
        let height = max(CGFloat(pack.rows) * (Self.rowHeight + Self.spacing) - Self.spacing, 0)
        ZStack(alignment: .topLeading) {
            if editing {
                ForEach(pack.gaps) { gap in
                    let f = frame(column: gap.column, row: gap.row, span: 1)
                    Button(action: openGallery) {
                        RoundedRectangle(cornerRadius: DashboardWidgetSurface.radius, style: .continuous)
                            .strokeBorder(Theme.faint.opacity(0.7), style: StrokeStyle(lineWidth: 1.5, dash: [5, 5]))
                            .overlay(Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(Theme.faint))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(width: f.width, height: f.height)
                    .offset(x: f.minX, y: f.minY)
                    .transition(.opacity)
                    .help("Добавить виджет")
                }
            }

            ForEach(Array(list.enumerated()), id: \.element.id) { index, w in
                let slot = pack.slots[index]
                let f = frame(column: slot.column, row: slot.row, span: slot.span)
                let lifted = dragging == w.id
                WidgetCard(widget: w, size: shown(w))
                    .allowsHitTesting(!editing)
                    .frame(width: f.width, height: f.height)
                    .opacity(resizing?.id == w.id ? 0.55 : 1)
                    .overlay { if editing { editChrome(w, frame: f, column: slot.column) } }
                    .contentShape(RoundedRectangle(cornerRadius: DashboardWidgetSurface.radius, style: .continuous))
                    .scaleEffect(lifted ? 1.03 : 1)
                    .shadow(color: .black.opacity(lifted ? 0.25 : 0), radius: 22, y: 12)
                    .offset(x: lifted ? dragStart.minX + translation.width : f.minX,
                            y: lifted ? dragStart.minY + translation.height : f.minY)
                    .zIndex(lifted ? 10 : 0)
                    .gesture(reorder(w, frame: f), including: editing ? .all : .subviews)
                    .contextMenu { if !editing { menu(w) } }
                    .accessibilityAction(named: "Переместить раньше") { move(w, by: -1) }
                    .accessibilityAction(named: "Переместить позже") { move(w, by: 1) }
            }

            if let r = resizing {
                resizeGuide(r)
                    .allowsHitTesting(false)
                    .zIndex(20)
                    .transition(.opacity)
            }
        }
        .frame(width: width, height: height, alignment: .topLeading)
        .coordinateSpace(name: "widget-grid")
        .animation(spring, value: layoutSignature)
        .animation(.easeOut(duration: 0.2), value: editing)
    }

    private var layoutSignature: String {
        items.map { "\($0.id):\(size($0).rawValue)" }.joined(separator: ",") + "|\(columns)"
    }

    // MARK: Перестановка

    private func reorder(_ w: Widget, frame: CGRect) -> some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .named("widget-grid"))
            .onChanged { value in
                if dragging == nil {
                    dragging = w.id
                    dragStart = frame
                    order = library.widgets.map(\.id)
                }
                translation = value.translation
                retarget(w.id, at: value.location)
            }
            .onEnded { _ in
                withAnimation(spring) {
                    if let order { library.reorderWidgets(order) }
                    dragging = nil
                    order = nil
                    translation = .zero
                }
            }
    }

    /// Под курсором чужой виджет — перетаскиваемый встаёт на его место; ниже всех — в конец.
    private func retarget(_ id: String, at point: CGPoint) {
        guard var current = order else { return }
        let pack = packing
        let list = items
        var target: Int?
        for (i, item) in list.enumerated() where item.id != id {
            let s = pack.slots[i]
            if frame(column: s.column, row: s.row, span: s.span).contains(point) { target = i; break }
        }
        if target == nil, point.y > CGFloat(pack.rows) * (Self.rowHeight + Self.spacing) - Self.spacing {
            target = list.count - 1
        }
        guard let target, let from = current.firstIndex(of: id), from != target else { return }
        current.remove(at: from)
        current.insert(id, at: min(target, current.count))
        order = current
    }

    private func move(_ w: Widget, by delta: Int) {
        var ids = library.widgets.map(\.id)
        guard let i = ids.firstIndex(of: w.id) else { return }
        let j = min(max(i + delta, 0), ids.count - 1)
        ids.swapAt(i, j)
        withAnimation(spring) { library.reorderWidgets(ids) }
    }

    // MARK: Редактор

    @ViewBuilder
    private func editChrome(_ w: Widget, frame: CGRect, column: Int) -> some View {
        let shape = RoundedRectangle(cornerRadius: DashboardWidgetSurface.radius, style: .continuous)
        let current = resizing?.id == w.id ? resizing!.target : size(w)
        ZStack {
            shape.strokeBorder(Theme.accent(.agent).opacity(dragging == w.id || resizing?.id == w.id ? 0.9 : 0), lineWidth: 2)

            // Удалить — красный кружок в углу, как на iOS.
            Button { withAnimation(spring) { library.removeWidget(w.id) } } label: {
                Image(systemName: "minus")
                    .font(.system(size: 11, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(WidgetPalette.red))
                    .overlay(Circle().strokeBorder(.white.opacity(0.9), lineWidth: 1.5))
                    .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
            }
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .offset(x: -7, y: -7)
            .help("Убрать виджет")
            .accessibilityLabel("Убрать \(w.kind.title)")

            // Размер и стиль.
            HStack(spacing: 2) {
                ForEach(WidgetSize.allCases) { s in
                    Button { withAnimation(spring) { library.setWidgetSize(w.id, s) } } label: {
                        Image(systemName: s.symbol).font(.system(size: 11, weight: .semibold))
                            .frame(width: 26, height: 24)
                            .background(Capsule().fill(current == s ? .white.opacity(0.22) : .clear))
                    }
                    .buttonStyle(.plain)
                    .help(s.title)
                    .accessibilityLabel("Размер: \(s.title)")
                    .accessibilityIdentifier("size-\(s.rawValue)-widget-\(w.id)")
                }
                Rectangle().fill(.white.opacity(0.2)).frame(width: 1, height: 14).padding(.horizontal, 3)
                Button {
                    withAnimation(.easeOut(duration: 0.25)) {
                        library.setWidgetStyle(w.id, w.style == .color ? .monochrome : .color)
                    }
                } label: {
                    Image(systemName: w.style == .color ? "circle.lefthalf.filled" : "paintpalette")
                        .font(.system(size: 11, weight: .semibold)).frame(width: 26, height: 24)
                }
                .buttonStyle(.plain)
                .help(w.style == .color ? "Сделать монохромным" : "Сделать цветным")
                .accessibilityIdentifier("style-widget-\(w.id)")
            }
            .foregroundStyle(.white)
            .padding(3)
            .background(Capsule().fill(Color.black.opacity(0.72)))
            .overlay(Capsule().strokeBorder(.white.opacity(0.14)))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            .padding(.bottom, 10)

            // Ручка: тянуть вправо — шире, влево — уже.
            Capsule()
                .fill(.white)
                .frame(width: 6, height: 38)
                .shadow(color: .black.opacity(0.3), radius: 3)
                .padding(.horizontal, 8).padding(.vertical, 20)
                .contentShape(Rectangle())
                .onHover { inside in if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() } }
                .gesture(resize(w, frame: frame, column: column))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                .offset(x: 11)
                .help("Потяните, чтобы изменить ширину")
                .accessibilityHidden(true)
        }
    }

    private func resize(_ w: Widget, frame: CGRect, column: Int) -> some Gesture {
        DragGesture(minimumDistance: 1, coordinateSpace: .named("widget-grid"))
            .onChanged { value in
                NSCursor.resizeLeftRight.set()
                let start = resizing?.id == w.id ? resizing!.frame : frame
                let live = start.width + value.translation.width
                let span = (live + Self.spacing) / (cell + Self.spacing)
                let candidates = WidgetSize.allCases.filter { $0.columns <= columns }
                let target = candidates.min { abs(CGFloat($0.columns) - span) < abs(CGFloat($1.columns) - span) } ?? .standard
                if resizing?.id != w.id {
                    withAnimation(.easeOut(duration: 0.15)) {
                        resizing = Resize(id: w.id, frame: frame, column: column, width: live, target: target)
                    }
                } else {
                    resizing?.width = live
                    resizing?.target = target
                }
            }
            .onEnded { _ in
                guard let r = resizing else { return }
                withAnimation(spring) {
                    if r.target != w.size { library.setWidgetSize(w.id, r.target) }
                    resizing = nil
                }
            }
    }

    /// Тонкая сетка за курсором: колонки ряда, живой край под курсором и контур размера, к которому виджет прилипнет.
    private func resizeGuide(_ r: Resize) -> some View {
        let accent = Theme.accent(.agent)
        let radius = DashboardWidgetSurface.radius
        let live = min(max(r.width, cell * 0.5), width - r.frame.minX)
        let span = min(r.target.columns, columns)
        let snap = frame(column: min(r.column, columns - span), row: 0, span: span)
        return ZStack(alignment: .topLeading) {
            ForEach(0..<columns, id: \.self) { c in
                let f = frame(column: c, row: 0, span: 1)
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(Theme.faint.opacity(0.55), style: StrokeStyle(lineWidth: 0.75, dash: [3, 4]))
                    .frame(width: f.width, height: f.height)
                    .offset(x: f.minX)
            }

            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(accent.opacity(0.08))
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(accent.opacity(0.9), lineWidth: 1.5))
                .overlay(alignment: .bottomTrailing) {
                    Text(r.target.title)
                        .font(Theme.text(11).weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8).frame(height: 20)
                        .background(Capsule().fill(accent))
                        .padding(10)
                }
                .frame(width: snap.width, height: snap.height)
                .offset(x: snap.minX)
                .animation(spring, value: r.target)

            GridMesh(color: accent.opacity(0.35))
                .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(accent.opacity(0.6), lineWidth: 1))
                .overlay(alignment: .trailing) {
                    Capsule().fill(accent).frame(width: 2, height: Self.rowHeight * 0.5).offset(x: 1)
                }
                .frame(width: live, height: Self.rowHeight)
                .offset(x: r.frame.minX)
        }
        .frame(width: width, height: Self.rowHeight, alignment: .topLeading)
        .offset(y: r.frame.minY)
    }

    @ViewBuilder
    private func menu(_ w: Widget) -> some View {
        Picker("Размер", selection: Binding(get: { w.size }, set: { s in withAnimation(spring) { library.setWidgetSize(w.id, s) } })) {
            ForEach(WidgetSize.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
        }
        Picker("Стиль", selection: Binding(get: { w.style }, set: { library.setWidgetStyle(w.id, $0) })) {
            ForEach(DashboardWidgetStyle.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
        }
        Divider()
        Button("Переместить раньше") { move(w, by: -1) }
        Button("Переместить позже") { move(w, by: 1) }
        Divider()
        Button("Убрать с дашборда", role: .destructive) { withAnimation(spring) { library.removeWidget(w.id) } }
    }
}

/// Мелкая сетка из волосяных линий; растягивается вместе с рамкой, новые линии появляются у края.
struct GridMesh: View {
    var color: Color
    var pitch: CGFloat = 12

    var body: some View {
        Canvas { ctx, size in
            var path = Path()
            for x in stride(from: pitch, to: size.width, by: pitch) {
                path.move(to: CGPoint(x: x, y: 0)); path.addLine(to: CGPoint(x: x, y: size.height))
            }
            for y in stride(from: pitch, to: size.height, by: pitch) {
                path.move(to: CGPoint(x: 0, y: y)); path.addLine(to: CGPoint(x: size.width, y: y))
            }
            ctx.stroke(path, with: .color(color), lineWidth: 0.5)
        }
    }
}

// MARK: - Карточка

/// Поверхность и палитра виджета; что внутри — решает сам виджет по `widgetSize`.
struct WidgetCard: View {
    @EnvironmentObject var music: MusicHub
    let widget: Widget
    let size: WidgetSize

    var body: some View {
        let kind = widget.kind
        // У музыки акцент — цвет обложки.
        let tint = kind == .music && music.track != nil ? music.tint : nil
        let palette = WidgetPalette(style: widget.style, accent: tint ?? Color(hex: kind.accentHex), symbol: kind.symbol)
        WidgetContent(kind: kind)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .environment(\.widgetPalette, palette)
            .environment(\.widgetSize, size)
            .dashboardWidgetSurface(widget.style, padding: kind == .saturn ? 0 : 16)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("\(kind.title), \(size.title.lowercased())")
    }
}

struct WidgetContent: View {
    let kind: WidgetKind

    var body: some View {
        switch kind {
        case .greeting: GreetingWidget()
        case .recent: RecentWidget()
        case .quickNote: QuickNoteWidget()
        case .mail: MailWidget()
        case .spaces: SpacesWidget()
        case .calendar: CalendarWidget()
        case .saturn: SaturnWidget()
        case .stats: StatsWidget()
        case .tasks: TasksDashboardWidget()
        case .search: SearchDashboardWidget()
        case .dailyNote: DailyNoteDashboardWidget()
        case .focus: FocusDashboardWidget()
        case .quickActions: QuickActionsDashboardWidget()
        case .discovery: DiscoveryDashboardWidget()
        case .music: MusicDashboardWidget()
        case .weather: WeatherWidget()
        case .rates: RatesWidget()
        case .worldClock: WorldClockWidget()
        case .news: NewsWidget()
        case .system: SystemWidget()
        }
    }
}
