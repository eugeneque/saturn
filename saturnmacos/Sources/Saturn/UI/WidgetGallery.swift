import SwiftUI

/// Каталог всех виджетов: живые превью в выбранном размере и стиле, поиск и категории.
struct WidgetGallery: View {
    @EnvironmentObject var library: Library
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var category: WidgetCategory?
    @State private var style: DashboardWidgetStyle = .color
    @State private var size: WidgetSize = .compact
    @State private var newMetric = false

    private var filtered: [WidgetKind] {
        WidgetKind.defaults.filter { kind in
            (category == nil || kind.category == category) &&
            (query.isEmpty || kind.title.localizedCaseInsensitiveContains(query) || kind.subtitle.localizedCaseInsensitiveContains(query))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Библиотека виджетов").font(.system(size: 26, weight: .bold, design: .rounded))
                    Text("\(WidgetKind.defaults.count) виджета, у каждого три размера и два стиля").font(Theme.text(13)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark.circle.fill").font(.system(size: 24)) }
                    .buttonStyle(.plain).foregroundStyle(Theme.faint)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityLabel("Закрыть библиотеку")
            }

            HStack(spacing: 12) {
                SearchField(text: $query, prompt: "Найти виджет").frame(maxWidth: 260)
                Spacer()
                Picker("Размер", selection: $size) {
                    ForEach(WidgetSize.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
                }
                .pickerStyle(.segmented).fixedSize()
                .accessibilityIdentifier("new-widget-size")
                Picker("Стиль", selection: $style) {
                    ForEach(DashboardWidgetStyle.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented).fixedSize()
                .accessibilityIdentifier("new-widget-style")
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    CategoryPill(title: "Все", selected: category == nil) { category = nil }
                    ForEach(WidgetCategory.allCases) { item in
                        CategoryPill(title: item.title, selected: category == item) { category = item }
                    }
                }
            }

            ScrollView {
                if filtered.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").font(.system(size: 26)).foregroundStyle(Theme.faint)
                        Text("Ничего не найдено").font(Theme.text(15, weight: .semibold))
                        Text("Попробуйте другое название или категорию.").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 80)
                } else {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16), count: size == .wide ? 1 : size == .standard ? 2 : 3),
                              spacing: 18) {
                        ForEach(filtered) { kind in
                            GalleryCard(kind: kind, size: size, style: style,
                                        added: library.widgets.contains { $0.kind == kind }) {
                                if kind == .metric { newMetric = true } else { library.addWidget(kind, size: size, style: style) }
                            }
                        }
                    }
                    .padding(2)
                }
            }
        }
        .padding(26)
        .frame(width: 980, height: 700)
        .background(Theme.bg)
        .sheet(isPresented: $newMetric) { MetricEditor(widget: nil, size: size, style: style) }
    }
}

struct CategoryPill: View {
    let title: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action)
        {
            Text(title)
                .font(Theme.text(12, weight: selected ? .semibold : .regular))
                .foregroundStyle(selected ? Theme.bg : Theme.ink)
                .padding(.horizontal, 13).frame(height: 29)
                .background(Capsule().fill(selected ? Theme.ink : Theme.surface))
                .overlay(Capsule().strokeBorder(selected ? .clear : Theme.line))
        }
        .buttonStyle(.plain)
    }
}

private struct GalleryCard: View {
    let kind: WidgetKind
    let size: WidgetSize
    let style: DashboardWidgetStyle
    let added: Bool
    let add: () -> Void

    /// Превью рисуется в настоящем размере сетки (колонка 210 pt) и уменьшается под карточку.
    private var natural: CGSize {
        let cols = CGFloat(size.columns)
        return CGSize(width: 210 * cols + WidgetGrid.spacing * (cols - 1), height: WidgetGrid.rowHeight)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            GeometryReader { geo in
                let scale = min(geo.size.width / natural.width, 1)
                WidgetCard(widget: Widget(id: "preview-\(kind.rawValue)", kind: kind, span: size.rawValue, config: style.rawValue), size: size)
                    .frame(width: natural.width, height: natural.height)
                    .allowsHitTesting(false)
                    .scaleEffect(scale, anchor: .topLeading)
                    .frame(width: natural.width * scale, height: natural.height * scale, alignment: .topLeading)
                    .frame(maxWidth: .infinity)
            }
            .frame(height: natural.height * min(1, previewScale))
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(kind.title).font(Theme.text(13.5, weight: .semibold))
                    Text(kind.subtitle).font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(2)
                }
                Spacer()
                Button(action: add) {
                    Label(added ? "Ещё раз" : "Добавить", systemImage: "plus")
                }
                .buttonStyle(QuietButtonStyle())
                .help("Добавить: \(size.title.lowercased()), \(style.title.lowercased())")
                .accessibilityIdentifier("add-widget-\(kind.rawValue)")
            }
        }
    }

    /// Карточки в одной колонке галереи примерно 290 pt (компактные), 450 pt (стандартные), 920 pt (широкие).
    private var previewScale: CGFloat {
        switch size {
        case .compact: return 290 / natural.width
        case .standard: return 450 / natural.width
        case .wide: return 920 / natural.width
        }
    }
}
