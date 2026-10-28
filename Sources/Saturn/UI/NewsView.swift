import AppKit
import SwiftUI

/// Новости в духе Perplexity Discover: главная история, карточки и широкие истории вперемешку,
/// справа — выбор ленты, погода и обзор рынка.
struct NewsView: View {
    @ObservedObject private var news = NewsStore.shared
    @ObservedObject private var weather = WeatherStore.shared
    @ObservedObject private var markets = MarketsStore.shared
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @State private var region: NewsSource.Region?
    @State private var source: String?
    @State private var query = ""

    private var filtered: [NewsItem] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return news.visible.filter { item in
            (region == nil || item.feed?.region == region) &&
            (source == nil || item.source == source) &&
            (q.isEmpty || item.title.localizedCaseInsensitiveContains(q) || item.summary.localizedCaseInsensitiveContains(q))
        }
    }

    var body: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 30) {
                    header
                    if geo.size.width >= 1080 {
                        HStack(alignment: .top, spacing: 32) {
                            main.frame(maxWidth: .infinity, alignment: .topLeading)
                            side.frame(width: 330)
                        }
                    } else {
                        main
                        side
                    }
                }
                .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
                .frame(maxWidth: 1360, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
        .onAppear {
            news.refreshIfNeeded()
            weather.refreshIfNeeded()
            markets.refreshIfNeeded()
        }
    }

    // MARK: Шапка

    private var header: some View {
        HStack(alignment: .bottom, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                MonoLabel(news.updated.map { "Обновлено " + $0.formatted(date: .omitted, time: .shortened) } ?? "Собираю ленты…")
                SerifTitle("Новости", italic: "дня", size: 34)
            }
            Spacer()
            SearchField(text: $query, prompt: "Поиск по заголовкам").frame(width: 240)
            Menu {
                ForEach(NewsSource.Region.allCases) { r in
                    Section(r.flag + " " + r.title) {
                        ForEach(NewsSource.all.filter { $0.region == r }) { s in
                            Toggle(s.name + (news.failed.contains(s.id) ? " — не ответил" : ""), isOn: Binding(
                                get: { !news.disabled.contains(s.id) }, set: { _ in news.toggle(s) }))
                        }
                    }
                }
            } label: { Label("Источники", systemImage: "line.3.horizontal.decrease.circle") }
            .menuStyle(.borderlessButton).fixedSize()
            .padding(.horizontal, 11).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous).strokeBorder(Theme.line))
            Button {
                Task { await news.refresh() }
                Task { await markets.refresh() }
            } label: {
                HStack(spacing: 6) {
                    if news.loading { ProgressView().controlSize(.small) } else { Image(systemName: "arrow.clockwise") }
                    Text("Обновить")
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(news.loading)
            .keyboardShortcut("r")
        }
    }

    // MARK: Лента

    private enum Block: Identifiable {
        case hero(NewsItem), trio([NewsItem]), wide(NewsItem, flipped: Bool)
        var id: String {
            switch self {
            case .hero(let i): return "h" + i.id
            case .trio(let items): return "t" + (items.first?.id ?? "")
            case .wide(let i, _): return "w" + i.id
            }
        }
    }

    /// Истории с картинками: главная, затем по очереди тройка карточек и широкая история.
    private func blocks(_ items: [NewsItem]) -> [Block] {
        guard let first = items.first else { return [] }
        var out: [Block] = [.hero(first)]
        var rest = items.dropFirst()
        var wide = 0
        while !rest.isEmpty {
            out.append(.trio(Array(rest.prefix(3))))
            rest = rest.dropFirst(3)
            if let next = rest.first {
                out.append(.wide(next, flipped: wide % 2 == 1))
                wide += 1
                rest = rest.dropFirst()
            }
        }
        return out
    }

    @ViewBuilder private var main: some View {
        let items = filtered
        if items.isEmpty {
            empty
        } else if !query.isEmpty {
            list(items)
        } else {
            let stories = Array(items.prefix(80).filter { $0.image != nil }.prefix(41))
            let others = items.filter { item in !stories.contains { $0.id == item.id } }
            VStack(alignment: .leading, spacing: 36) {
                ForEach(blocks(stories)) { block in
                    switch block {
                    case .hero(let item): HeroStory(item: item, save: save)
                    case .trio(let items):
                        HStack(alignment: .top, spacing: 18) {
                            ForEach(items) { StoryCard(item: $0, save: save) }
                            ForEach(items.count..<3, id: \.self) { _ in Color.clear.frame(maxWidth: .infinity) }
                        }
                    case .wide(let item, let flipped): WideStory(item: item, flipped: flipped, save: save)
                    }
                }
                if !others.isEmpty {
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Ещё новости").font(Theme.display(24)).tracking(-0.5)
                        list(others)
                    }
                }
            }
        }
    }

    private var empty: some View {
        VStack(spacing: 12) {
            if news.loading {
                ProgressView()
                Text("Собираю свежие заголовки…").font(Theme.text(13)).foregroundStyle(Theme.muted)
            } else {
                Image(systemName: "newspaper").font(.system(size: 30, weight: .light)).foregroundStyle(Theme.faint)
                Text(query.isEmpty ? "Новостей нет — проверьте сеть или включите источники." : "Ничего не найдено.")
                    .font(Theme.text(13)).foregroundStyle(Theme.muted)
            }
        }
        .frame(maxWidth: .infinity).padding(.vertical, 80)
    }

    private func list(_ items: [NewsItem]) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            ForEach(groups(items), id: \.title) { group in
                VStack(alignment: .leading, spacing: 6) {
                    MonoLabel(group.title)
                    LazyVStack(spacing: 0) {
                        ForEach(group.items.prefix(120)) { item in
                            NewsRow(item: item, save: save)
                            Rectangle().fill(Theme.line).frame(height: 1)
                        }
                    }
                }
            }
        }
    }

    private struct Group { let title: String; let items: [NewsItem] }

    private func groups(_ items: [NewsItem]) -> [Group] {
        let now = Date(), cal = Calendar.current
        let buckets: [(String, (Date) -> Bool)] = [
            ("Последний час", { now.timeIntervalSince($0) < 3600 }),
            ("Сегодня", { cal.isDateInToday($0) }),
            ("Вчера", { cal.isDateInYesterday($0) }),
            ("Раньше", { _ in true }),
        ]
        var left = items
        return buckets.compactMap { title, match in
            let part = left.filter { match($0.date) }
            left.removeAll { match($0.date) }
            return part.isEmpty ? nil : Group(title: title, items: part)
        }
    }

    // MARK: Правая колонка

    private var side: some View {
        VStack(alignment: .leading, spacing: 26) {
            feedCard
            if let f = weather.forecast { WeatherPanel(place: weather.place, forecast: f) }
            if !markets.indices.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Обзор рынка").font(Theme.text(15, weight: .medium)).padding(.leading, 4)
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                        ForEach(markets.indices) { MarketTile(quote: $0) }
                    }
                }
            }
            if !markets.stocks.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Популярные компании").font(Theme.text(15, weight: .medium)).padding(.leading, 4)
                    VStack(spacing: 4) {
                        ForEach(markets.stocks) { CompanyRow(quote: $0) }
                    }
                    .padding(.vertical, 10)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
                }
            }
        }
    }

    /// «Выберите свой стиль»: регион и издание.
    private var feedCard: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Ваша лента").font(Theme.text(17, weight: .medium))
                Text("\(news.sources.count) изданий · \(news.visible.count) новостей. Выберите регион или одно издание.")
                    .font(Theme.text(13)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            FlowLayout(spacing: 8) {
                TopicPill(title: "Все", symbol: "globe", selected: region == nil && source == nil) { region = nil; source = nil }
                ForEach(NewsSource.Region.allCases) { r in
                    TopicPill(title: r.flag + " " + r.title, symbol: nil, selected: region == r && source == nil) { region = r; source = nil }
                }
            }
            Rectangle().fill(Theme.line).frame(height: 1)
            FlowLayout(spacing: 6) {
                ForEach(news.sources.filter { region == nil || $0.region == region }) { s in
                    Button { source = source == s.id ? nil : s.id } label: {
                        HStack(spacing: 6) {
                            Circle().fill(Color(hex: s.color)).frame(width: 7, height: 7)
                            Text(s.name).font(Theme.text(12, weight: source == s.id ? .semibold : .regular))
                            if news.failed.contains(s.id) { Text("!").font(Theme.mono(10)).foregroundStyle(.orange) }
                        }
                        .padding(.horizontal, 10).frame(height: 26)
                        .background(Capsule().fill(source == s.id ? Theme.selected : Theme.bg))
                        .overlay(Capsule().strokeBorder(source == s.id ? Theme.ink.opacity(0.3) : Theme.line))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help(news.failed.contains(s.id) ? "Источник не ответил при последнем обновлении" : s.name)
                }
            }
        }
        .padding(22)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
    }

    /// Сохраняет новость страницей в первое пространство — заголовок, ссылка и краткое содержание.
    private func save(_ item: NewsItem) {
        let space = library.spaces.first?.id ?? library.createSpace(name: "Личное", icon: "🪐")
        let md = """
        \(item.summary)

        [\(item.feed?.name ?? "Источник") · \(item.date.formatted(date: .abbreviated, time: .shortened))](\(item.link.absoluteString))
        """
        workspace.open(.page(library.createPage(space: space, folder: nil, title: item.title, content: Blocks.json(Blocks.fromMarkdown(md)))))
    }
}

// MARK: - Истории

@MainActor
private func openNews(_ item: NewsItem) {
    NewsStore.shared.markRead(item)
    NSWorkspace.shared.open(item.link)
}

private struct SourceLine: View {
    let item: NewsItem
    var light = false

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(Color(hex: item.feed?.color ?? 0x888888)).frame(width: 7, height: 7)
            Text((item.feed?.name ?? "").uppercased()).font(Theme.mono(10)).tracking(0.6)
            Text("·")
            Text(item.date, format: .relative(presentation: .named)).font(Theme.text(11.5))
        }
        .foregroundStyle(light ? .white.opacity(0.75) : Theme.muted)
        .lineLimit(1)
    }
}

private struct NewsMenu: View {
    let item: NewsItem
    let save: (NewsItem) -> Void

    var body: some View {
        Button("Открыть в браузере") { openNews(item) }
        Button("Скопировать ссылку") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(item.link.absoluteString, forType: .string)
        }
        Divider()
        Button("Сохранить как страницу") { save(item) }
    }
}

/// Картинка, которая заполняет отведённую рамку и не влияет на её размер.
private struct Cover: View {
    let url: URL?
    var zoomed = false

    var body: some View {
        Theme.hover.overlay {
            AsyncImage(url: url) { img in img.resizable().scaledToFill() } placeholder: { Theme.hover }
                .scaleEffect(zoomed ? 1.04 : 1)
        }
        .clipped()
        .animation(.easeOut(duration: 0.4), value: zoomed)
    }
}

/// «Опубликовано 4 часа назад».
private struct Published: View {
    let date: Date

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "clock").font(.system(size: 11.5))
            Text("Опубликовано ") + Text(date, format: .relative(presentation: .named))
        }
        .font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(1)
    }
}

/// Источник слева, «сохранить» и меню справа.
private struct StoryFooter: View {
    let item: NewsItem
    let save: (NewsItem) -> Void
    @State private var saved = false

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(Color(hex: item.feed?.color ?? 0x888888)).frame(width: 16, height: 16)
                .overlay(Text(String(item.feed?.name.prefix(1) ?? "")).font(.system(size: 9, weight: .bold)).foregroundStyle(.white))
            Text(item.feed?.name ?? "").font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(1)
            Spacer(minLength: 4)
            Button { saved = true; save(item) } label: { Image(systemName: saved ? "heart.fill" : "heart") }
                .buttonStyle(IconButtonStyle()).help("Сохранить как страницу")
            Menu { NewsMenu(item: item, save: save) } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .foregroundStyle(Theme.muted).frame(width: 26, height: 26)
        }
    }
}

/// Главная история: крупный serif-заголовок и пересказ слева, картинка справа.
private struct HeroStory: View {
    let item: NewsItem
    let save: (NewsItem) -> Void
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .top, spacing: 30) {
            VStack(alignment: .leading, spacing: 14) {
                Text(item.title).font(Theme.display(36)).tracking(-0.9).lineLimit(3)
                    .foregroundStyle(hovering ? Theme.ink.opacity(0.8) : Theme.ink)
                Published(date: item.date)
                if !item.summary.isEmpty, item.summary != item.title {
                    Text(item.summary).font(Theme.text(15.5)).lineSpacing(4).foregroundStyle(Theme.ink.opacity(0.85)).lineLimit(5)
                }
                Spacer(minLength: 0)
                StoryFooter(item: item, save: save)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onTapGesture { openNews(item) }
            Cover(url: item.image, zoomed: hovering)
                .frame(maxWidth: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .onTapGesture { openNews(item) }
        }
        .frame(height: 360)
        .onHover { hovering = $0 }
        .contextMenu { NewsMenu(item: item, save: save) }
    }
}

/// Карточка в тройке: картинка сверху, заголовок и подвал снизу.
private struct StoryCard: View {
    let item: NewsItem
    let save: (NewsItem) -> Void
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Cover(url: item.image, zoomed: hovering).frame(height: 170)
            VStack(alignment: .leading, spacing: 10) {
                Text(item.title).font(Theme.text(16.5)).lineSpacing(2).lineLimit(3, reservesSpace: true)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                StoryFooter(item: item, save: save)
            }
            .padding(.horizontal, 18).padding(.top, 16).padding(.bottom, 12)
        }
        .frame(maxWidth: .infinity)
        .frame(height: 320)
        .background(Theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
        .contentShape(Rectangle())
        .onTapGesture { openNews(item) }
        .onHover { hovering = $0 }
        .contextMenu { NewsMenu(item: item, save: save) }
    }
}

/// Широкая история: картинка и serif-заголовок рядом; стороны чередуются.
private struct WideStory: View {
    let item: NewsItem
    let flipped: Bool
    let save: (NewsItem) -> Void
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .top, spacing: 30) {
            if !flipped { cover }
            VStack(alignment: .leading, spacing: 12) {
                Text(item.title).font(Theme.display(29)).tracking(-0.6).lineLimit(3)
                    .foregroundStyle(hovering ? Theme.ink.opacity(0.8) : Theme.ink)
                Published(date: item.date)
                if !item.summary.isEmpty, item.summary != item.title {
                    Text(item.summary).font(Theme.text(14.5)).lineSpacing(3).foregroundStyle(Theme.muted).lineLimit(3)
                }
                Spacer(minLength: 0)
                StoryFooter(item: item, save: save)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onTapGesture { openNews(item) }
            if flipped { cover }
        }
        .frame(height: 270)
        .onHover { hovering = $0 }
        .contextMenu { NewsMenu(item: item, save: save) }
    }

    private var cover: some View {
        Cover(url: item.image, zoomed: hovering)
            .frame(maxWidth: .infinity)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .onTapGesture { openNews(item) }
    }
}

/// Строка списка: источник и время, заголовок, пара строк текста, превью справа.
private struct NewsRow: View {
    @ObservedObject private var news = NewsStore.shared
    let item: NewsItem
    let save: (NewsItem) -> Void
    @State private var hovering = false

    var body: some View {
        let read = news.read.contains(item.id)
        Button { openNews(item) } label: {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 5) {
                    SourceLine(item: item)
                    Text(item.title).font(Theme.text(15, weight: .semibold))
                        .foregroundStyle(read ? Theme.muted : Theme.ink)
                        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    if !item.summary.isEmpty, item.summary != item.title {
                        Text(item.summary).font(Theme.text(13)).foregroundStyle(Theme.muted).lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let image = item.image {
                    Cover(url: image)
                        .frame(width: 112, height: 76)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .opacity(read ? 0.6 : 1)
                }
            }
            .padding(.vertical, 14).padding(.horizontal, 10)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(hovering ? Theme.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .contextMenu { NewsMenu(item: item, save: save) }
    }
}

// MARK: - Правая колонка

private struct TopicPill: View {
    let title: String
    let symbol: String?
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                if let symbol { Image(systemName: symbol).font(.system(size: 12)) }
                Text(title).font(Theme.text(13.5))
            }
            .padding(.horizontal, 13).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(selected ? Theme.selected : Theme.bg))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(selected ? Theme.ink.opacity(0.3) : Theme.line))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Погода: сейчас, место, макс./мин. и пять точек прогноза через каждые три часа.
private struct WeatherPanel: View {
    let place: WeatherStore.Place
    let forecast: WeatherStore.Forecast

    var body: some View {
        let hours = stride(from: 3, to: forecast.hours.count, by: 3).prefix(5).map { forecast.hours[$0] }
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 10) {
                Image(systemName: WeatherCode.symbol(forecast.code, day: forecast.isDay)).font(.system(size: 20))
                Text(WeatherCode.degrees(forecast.temp)).font(Theme.text(24))
                Spacer(minLength: 6)
                Text(WeatherCode.title(forecast.code)).font(Theme.text(13)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            HStack {
                Text(place.name).lineLimit(1)
                Spacer(minLength: 6)
                if let today = forecast.days.first {
                    Text("Макс.: \(WeatherCode.degrees(today.max))  Мин.: \(WeatherCode.degrees(today.min))")
                }
            }
            .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            HStack {
                ForEach(Array(hours.enumerated()), id: \.offset) { i, h in
                    if i > 0 { Spacer(minLength: 0) }
                    VStack(spacing: 7) {
                        Text(h.date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)))).font(Theme.mono(10)).foregroundStyle(Theme.faint)
                        Image(systemName: WeatherCode.symbol(h.code, day: isDay(h.date))).font(.system(size: 16)).frame(height: 20)
                        Text(WeatherCode.degrees(h.temp)).font(Theme.text(13))
                    }
                }
            }
        }
        .padding(22)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
    }

    private func isDay(_ d: Date) -> Bool {
        guard let rise = forecast.sunrise, let set = forecast.sunset else { return true }
        let cal = Calendar.current
        let m = { (x: Date) in cal.component(.hour, from: x) * 60 + cal.component(.minute, from: x) }
        return (m(rise)..<m(set)).contains(m(d))
    }
}

private enum Market {
    static let up = Color(hex: 0x5DB075)
    static let down = Color(hex: 0xE5675F)

    static func number(_ v: Double, _ currency: String = "", sign: Bool = false) -> String {
        let s = abs(v).formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "ru_RU")))
        let prefix = sign ? (v < 0 ? "−" : "+") : (v < 0 ? "−" : "")
        return prefix + s + (currency.isEmpty ? "" : " " + currency)
    }

    static func percent(_ v: Double) -> String {
        abs(v).formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "ru_RU"))) + " %"
    }
}

/// Плитка индекса: название и изменение, цена, график дня относительно вчерашнего закрытия.
private struct MarketTile: View {
    let quote: MarketsStore.Quote

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text(quote.name).font(Theme.text(13.5, weight: .medium)).lineLimit(1)
                    Spacer(minLength: 2)
                    Image(systemName: quote.change >= 0 ? "arrow.up.right" : "arrow.down.right").font(.system(size: 10, weight: .semibold))
                    Text(Market.percent(quote.percent)).font(Theme.text(12.5)).lineLimit(1).fixedSize()
                }
                .foregroundStyle(Theme.ink)
                HStack {
                    Text(Market.number(quote.price, quote.currency)).lineLimit(1)
                    Spacer(minLength: 2)
                    Text(Market.number(quote.change, quote.currency, sign: true)).lineLimit(1)
                }
                .font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 12).padding(.top, 12)
            Sparkline(points: quote.points, baseline: quote.previous)
                .frame(height: 54)
                .padding(.top, 6)
        }
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
    }
}

/// Линия цены: выше вчерашнего закрытия — зелёная, ниже — красная; пунктир — само закрытие.
private struct Sparkline: View {
    let points: [Double]
    let baseline: Double

    var body: some View {
        GeometryReader { g in
            if points.count > 1 {
                let lo = min(points.min()!, baseline), hi = max(points.max()!, baseline)
                let span = max(hi - lo, .ulpOfOne)
                let h = g.size.height - 6
                let y = { (v: Double) in 3 + h * (1 - (v - lo) / span) }
                let x = { (i: Int) in g.size.width * Double(i) / Double(points.count - 1) }
                let base = y(baseline)
                let line = Path { p in
                    for (i, v) in points.enumerated() {
                        i == 0 ? p.move(to: CGPoint(x: x(i), y: y(v))) : p.addLine(to: CGPoint(x: x(i), y: y(v)))
                    }
                }
                let area = Path { p in
                    p.addPath(line)
                    p.addLine(to: CGPoint(x: g.size.width, y: base))
                    p.addLine(to: CGPoint(x: 0, y: base))
                    p.closeSubpath()
                }
                ZStack(alignment: .topLeading) {
                    area.fill(LinearGradient(colors: [Market.up.opacity(0.28), Market.up.opacity(0.02)], startPoint: .top, endPoint: .init(x: 0.5, y: base / g.size.height)))
                        .mask(alignment: .top) { Rectangle().frame(height: base) }
                    area.fill(LinearGradient(colors: [Market.down.opacity(0.02), Market.down.opacity(0.28)], startPoint: .init(x: 0.5, y: base / g.size.height), endPoint: .bottom))
                        .mask(alignment: .bottom) { Rectangle().frame(height: max(g.size.height - base, 0)) }
                    Path { p in p.move(to: CGPoint(x: 0, y: base)); p.addLine(to: CGPoint(x: g.size.width, y: base)) }
                        .stroke(Theme.faint, style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                    line.stroke(Market.up, lineWidth: 1.5)
                        .mask(alignment: .top) { Rectangle().frame(height: base) }
                    line.stroke(Market.down, lineWidth: 1.5)
                        .mask(alignment: .bottom) { Rectangle().frame(height: max(g.size.height - base, 0)) }
                }
            }
        }
    }
}

private struct CompanyRow: View {
    let quote: MarketsStore.Quote

    var body: some View {
        HStack(spacing: 12) {
            logo.frame(width: 36, height: 36).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(quote.name).font(Theme.text(14)).lineLimit(1)
                Text("\(quote.ticker) · \(quote.exchange)").font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Market.number(quote.price, quote.currency)).font(Theme.text(13)).foregroundStyle(Theme.muted)
                Text((quote.change < 0 ? "−" : "+") + Market.percent(quote.percent)).font(Theme.text(13.5))
                    .foregroundStyle(quote.change >= 0 ? Market.up : Market.down)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 7)
    }

    /// Фирменный цвет и буква — логотипы компаний не тянем из сети.
    @ViewBuilder private var logo: some View {
        switch quote.ticker {
        case "AAPL": Color.white.overlay(Image(systemName: "apple.logo").font(.system(size: 17)).foregroundStyle(.black))
        default:
            let (color, letter): (UInt32, String) = switch quote.ticker {
            case "SBER": (0x21A038, "С")
            case "YDEX": (0xFC3F1D, "Я")
            case "GAZP": (0x0079C2, "Г")
            case "NVDA": (0x76B900, "N")
            default: (0x555555, String(quote.name.prefix(1)))
            }
            Color(hex: color).overlay(Text(letter).font(.system(size: 17, weight: .bold)).foregroundStyle(.white))
        }
    }
}

/// Перенос элементов по строкам, как текст.
private struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width { x = 0; y += row + spacing; row = 0 }
            x += size.width + spacing
            widest = max(widest, x - spacing)
            row = max(row, size.height)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX { x = bounds.minX; y += row + spacing; row = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
