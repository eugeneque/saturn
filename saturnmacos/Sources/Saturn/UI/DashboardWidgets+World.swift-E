import AppKit
import SwiftUI

// MARK: - Погода

/// Погода в духе Apple Weather: небо по состоянию и времени суток, тонкая крупная температура, почасовая строка
/// и полоски температур по дням. В монохроме — тот же макет на графите.
struct WeatherWidget: View {
    @ObservedObject private var weather = WeatherStore.shared
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var picking = false

    private var sky: Bool { palette.style == .color }

    var body: some View {
        Group {
            if let f = weather.forecast {
                switch size {
                case .compact: compact(f)
                case .standard: standard(f)
                case .wide:
                    HStack(spacing: 22) {
                        standard(f)
                        Rectangle().fill(.white.opacity(0.22)).frame(width: 1)
                        days(f).frame(width: 360)
                    }
                }
            } else {
                VStack(alignment: .leading) {
                    city
                    WidgetEmptyState(symbol: weather.failed ? "wifi.exclamationmark" : "cloud.sun",
                                     text: weather.failed ? "Не удалось загрузить прогноз. Проверьте сеть." : "Загружаю прогноз…")
                }
            }
        }
        .foregroundStyle(.white)
        .background {
            if sky, let f = weather.forecast {
                WeatherSky(code: f.code, day: f.isDay).padding(-16)
            }
        }
        .onAppear { weather.refreshIfNeeded() }
    }

    // MARK: Части

    /// Город — по клику выбор другого; стрелка, если город определён по геопозиции.
    private var city: some View {
        Button { picking = true } label: {
            HStack(spacing: 4) {
                Text(weather.place.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                if weather.place.here == true { Image(systemName: "location.fill").font(.system(size: 9, weight: .bold)) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Выбрать город")
        .popover(isPresented: $picking, arrowEdge: .bottom) { CityPicker { picking = false } }
    }

    private func temperature(_ t: Double, size: CGFloat) -> some View {
        Group {
            if sky {
                Text(WeatherCode.degrees(t)).font(.system(size: size, weight: .light)).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.6)
                    .contentTransition(.numericText()).animation(.snappy, value: Int(t.rounded()))
            } else {
                WidgetNumber(WeatherCode.degrees(t), size: size * 0.8)
            }
        }
    }

    private func icon(_ code: Int, day: Bool = true, size: CGFloat) -> some View {
        Image(systemName: WeatherCode.symbol(code, day: day))
            .symbolRenderingMode(sky ? .multicolor : .hierarchical)
            .font(.system(size: size, weight: .medium))
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(sky ? 0.12 : 0), radius: 2, y: 1)
    }

    private func highLow(_ f: WeatherStore.Forecast) -> String {
        guard let d = f.days.first else { return "" }
        return "Макс.: \(WeatherCode.degrees(d.max)) Мин.: \(WeatherCode.degrees(d.min))"
    }

    private var dim: Color { .white.opacity(sky ? 0.72 : 0.5) }

    // MARK: Размеры

    private func compact(_ f: WeatherStore.Forecast) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 0) {
                    city
                    temperature(f.temp, size: 42)
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 3) {
                    icon(f.code, day: f.isDay, size: 16)
                    if let d = f.days.first {
                        Text("↑" + WeatherCode.degrees(d.max)).font(.system(size: 12.5, weight: .semibold))
                        Text("↓" + WeatherCode.degrees(d.min)).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(dim)
                    }
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 4)
            Text("Осадки").font(.system(size: 11.5, weight: .semibold))
            Text(precipitation(f)).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(dim).lineLimit(1)
            Text("Ветер").font(.system(size: 11.5, weight: .semibold)).padding(.top, 2)
            Text("\(Int(f.wind.rounded())) м/с · ощущается \(WeatherCode.degrees(f.feels))")
                .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(dim).lineLimit(1)
        }
    }

    private func standard(_ f: WeatherStore.Forecast) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: -2) {
                    city
                    temperature(f.temp, size: 48)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    icon(f.code, day: f.isDay, size: 15).padding(.bottom, 6)
                    Text(WeatherCode.title(f.code)).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
                    Text(highLow(f)).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
            hourly(f)
        }
    }

    private struct Slot: Identifiable {
        let label: String, symbol: String, temp: Double
        var id: String { label + symbol }
    }

    /// Шесть ближайших часов; если в них садится или встаёт солнце — отдельной ячейкой, как у Apple.
    private func slots(_ f: WeatherStore.Forecast) -> [Slot] {
        let hours = Array(f.hours.prefix(6))
        guard let first = hours.first, let last = hours.last else { return [] }
        var list: [(Date, Slot)] = hours.enumerated().map { i, h in
            (h.date, Slot(label: i == 0 ? "Сейчас" : h.date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted))),
                          symbol: WeatherCode.symbol(h.code, day: isDay(h.date, f)), temp: i == 0 ? f.temp : h.temp))
        }
        for (event, symbol) in [(f.sunrise, "sunrise.fill"), (f.sunset, "sunset.fill")] {
            guard let e = event, e > first.date, e < last.date,
                  let i = list.firstIndex(where: { $0.0 > e }) else { continue }
            list.insert((e, Slot(label: e.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute()), symbol: symbol,
                                 temp: list[i - 1].1.temp)), at: i)
        }
        return Array(list.prefix(6).map(\.1))
    }

    private func hourly(_ f: WeatherStore.Forecast) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(slots(f).enumerated()), id: \.element.id) { i, slot in
                VStack(spacing: 5) {
                    Text(slot.label).font(.system(size: 11, weight: .semibold)).foregroundStyle(dim).lineLimit(1)
                    Image(systemName: slot.symbol)
                        .symbolRenderingMode(sky ? .multicolor : .hierarchical)
                        .font(.system(size: 15, weight: .medium)).foregroundStyle(.white)
                        .frame(height: 18)
                    Text(WeatherCode.degrees(slot.temp)).font(.system(size: 13, weight: .semibold))
                }
                .frame(maxWidth: .infinity)
                .widgetReveal(i)
            }
        }
    }

    /// Пять дней: полоса от минимума до максимума на общей шкале, цвет — по температуре.
    private func days(_ f: WeatherStore.Forecast) -> some View {
        let list = Array(f.days.prefix(5))
        let lo = list.map(\.min).min() ?? 0, hi = list.map(\.max).max() ?? 1
        return VStack(spacing: 0) {
            ForEach(Array(list.enumerated()), id: \.element.id) { i, d in
                HStack(spacing: 10) {
                    Text(i == 0 ? "Сегодня" : d.date.formatted(.dateTime.weekday(.abbreviated)).capitalized)
                        .font(.system(size: 12.5, weight: .semibold)).frame(width: 62, alignment: .leading)
                    icon(d.code, size: 13).frame(width: 22)
                    Text(WeatherCode.degrees(d.min)).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(dim)
                        .frame(width: 34, alignment: .trailing)
                    GeometryReader { geo in
                        let span = max(hi - lo, 1)
                        let x0 = geo.size.width * (d.min - lo) / span, x1 = geo.size.width * (d.max - lo) / span
                        Capsule().fill(.black.opacity(0.18))
                            .overlay(alignment: .leading) {
                                Capsule()
                                    .fill(sky ? AnyShapeStyle(LinearGradient(colors: [WeatherCode.color(d.min), WeatherCode.color(d.max)],
                                                                             startPoint: .leading, endPoint: .trailing))
                                              : AnyShapeStyle(palette.meter))
                                    .frame(width: max(x1 - x0, 5)).offset(x: x0)
                            }
                    }
                    .frame(height: 4)
                    Text(WeatherCode.degrees(d.max)).font(.system(size: 12.5, weight: .semibold)).frame(width: 34, alignment: .leading)
                }
                .frame(maxHeight: .infinity)
                .widgetReveal(i)
            }
        }
    }

    private func isDay(_ d: Date, _ f: WeatherStore.Forecast) -> Bool {
        guard let rise = f.sunrise, let set = f.sunset else { return true }
        let cal = Calendar.current
        let m = cal.component(.hour, from: d) * 60 + cal.component(.minute, from: d)
        let r = cal.component(.hour, from: rise) * 60 + cal.component(.minute, from: rise)
        let s = cal.component(.hour, from: set) * 60 + cal.component(.minute, from: set)
        return m >= r && m < s
    }

    /// «Не ожидаются» или «Дождь около 15:00».
    private func precipitation(_ f: WeatherStore.Forecast) -> String {
        guard let h = f.hours.first(where: { $0.rain >= 40 }) else { return "Не ожидаются" }
        let what = (71...86).contains(h.code) ? "Снег" : "Дождь"
        let when = h.date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute())
        return h.date.timeIntervalSinceNow < 3600 ? "\(what) сейчас, \(h.rain)%" : "\(what) около \(when), \(h.rain)%"
    }
}

/// Небо за виджетом погоды: ясный день — синий, облачно — серо-голубой, дождь — графит, ночь — тёмно-синяя.
struct WeatherSky: View {
    let code: Int
    let day: Bool

    var body: some View {
        let (top, bottom): (UInt32, UInt32) = {
            switch (code, day) {
            case (0...1, true): return (0x2E6BC6, 0x6AA8E8)
            case (2, true): return (0x3A6CA8, 0x7FA6CF)
            case (_, false) where code <= 2: return (0x0A1430, 0x2A3D6B)
            case (45...48, _): return (0x6D7A86, 0x9AA5AE)
            case (51...67, true), (80...82, true), (95...99, true): return (0x40505F, 0x6C7C8C)
            case (71...77, true), (85...86, true): return (0x7D8FA3, 0xB3C1CF)
            case (_, true): return (0x51708F, 0x8AA1B8)
            default: return (0x111A2E, 0x334159)
            }
        }()
        LinearGradient(colors: [Color(hex: top), Color(hex: bottom)], startPoint: .top, endPoint: .bottom)
            .overlay(LinearGradient(colors: [.white.opacity(0.08), .clear], startPoint: .top, endPoint: .center))
    }
}

/// Поиск города для погоды (Open-Meteo geocoding) и «по геопозиции».
struct CityPicker: View {
    @ObservedObject private var weather = WeatherStore.shared
    let done: () -> Void
    @State private var query = ""
    @State private var results: [WeatherStore.Place] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Город для погоды").font(Theme.text(13, weight: .semibold))
            SearchField(text: $query, prompt: "Москва, New York…")
            Button {
                weather.locate()
                done()
            } label: {
                Label(weather.locating ? "Определяю…" : "По геопозиции", systemImage: "location.fill")
                    .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain).font(Theme.text(12.5)).foregroundStyle(Color.accentColor)
            if !results.isEmpty {
                Divider()
                ForEach(results) { p in
                    Button {
                        weather.choose(p)
                        done()
                    } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(p.name).font(Theme.text(12.5, weight: .medium))
                            if !p.region.isEmpty { Text(p.region).font(Theme.text(11)).foregroundStyle(Theme.muted) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .frame(width: 270)
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            results = await WeatherStore.search(query)
        }
    }
}

// MARK: - Курсы

struct RatesWidget: View {
    @ObservedObject private var store = RatesStore.shared
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        Group {
            if store.rates.isEmpty {
                VStack(alignment: .leading) {
                    WidgetCaption("Курсы ЦБ", icon: true)
                    WidgetEmptyState(symbol: store.failed ? "wifi.exclamationmark" : "rublesign",
                                     text: store.failed ? "ЦБ не ответил. Попробуем позже." : "Загружаю курсы…")
                }
            } else {
                switch size {
                case .compact: compact
                case .standard:
                    VStack(alignment: .leading, spacing: 6) {
                        WidgetCaption("Курсы ЦБ", trailing: dateText, icon: true)
                        VStack(spacing: 0) {
                            ForEach(Array(store.rates.filter { $0.code != "GBP" && $0.code != "TRY" }.prefix(4).enumerated()), id: \.element.id) { i, r in
                                row(r).frame(maxHeight: .infinity).widgetReveal(i)
                            }
                        }
                    }
                case .wide:
                    VStack(alignment: .leading, spacing: 8) {
                        WidgetCaption("Курсы ЦБ", trailing: dateText, icon: true)
                        HStack(spacing: 8) {
                            ForEach(Array(store.rates.enumerated()), id: \.element.id) { i, r in tile(r).widgetReveal(i) }
                        }
                    }
                }
            }
        }
        .onAppear { store.refreshIfNeeded() }
    }

    private var dateText: String? { store.date?.formatted(.dateTime.day().month(.abbreviated)) }

    private var compact: some View {
        let usd = store.rates.first { $0.code == "USD" }
        let eur = store.rates.first { $0.code == "EUR" }
        return VStack(alignment: .leading, spacing: 4) {
            WidgetCaption("Доллар", icon: true)
            Spacer(minLength: 0)
            if let usd {
                WidgetNumber(Self.value(usd), size: 34)
                change(usd)
            }
            if let eur {
                HStack(spacing: 4) {
                    Text("€").font(Theme.text(11.5, weight: .bold)).foregroundStyle(palette.icon)
                    Text(Self.value(eur)).font(Theme.text(12, weight: .semibold)).foregroundStyle(palette.primary)
                    Spacer(minLength: 0)
                    change(eur, small: true)
                }
            }
        }
    }

    private func row(_ r: RatesStore.Rate) -> some View {
        HStack(spacing: 10) {
            Image(systemName: r.symbol).font(.system(size: 12, weight: .bold)).foregroundStyle(palette.icon).frame(width: 18)
            Text(r.code).font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(palette.secondary).frame(width: 34, alignment: .leading)
            Text(r.name).font(Theme.text(11.5)).foregroundStyle(palette.tertiary).lineLimit(1)
            Spacer(minLength: 4)
            Text(Self.value(r)).font(.system(size: 15, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(palette.primary)
            change(r, small: true).frame(width: 64, alignment: .trailing)
        }
    }

    private func tile(_ r: RatesStore.Rate) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 5) {
                Image(systemName: r.symbol).font(.system(size: 11, weight: .bold)).foregroundStyle(palette.icon)
                Text(r.code).font(.system(size: 10.5, weight: .semibold, design: .monospaced)).foregroundStyle(palette.secondary)
            }
            Spacer(minLength: 0)
            WidgetNumber(Self.value(r), size: 22)
            change(r, small: true)
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(palette.field))
    }

    @ViewBuilder
    private func change(_ r: RatesStore.Rate, small: Bool = false) -> some View {
        let up = r.change >= 0
        let pct = r.previous > 0 ? abs(r.change) / r.previous * 100 : 0
        // Рост рубля к валюте — зелёный, падение — красный; в монохроме — белый и красный сигнал.
        let color: Color = palette.style == .monochrome ? (up ? palette.signal : palette.secondary) : (up ? Color(hex: 0xFF6B5E) : Color(hex: 0x4CD964))
        HStack(spacing: 2) {
            Image(systemName: up ? "arrowtriangle.up.fill" : "arrowtriangle.down.fill").font(.system(size: small ? 7 : 8))
            Text(String(format: "%.2f%%", pct)).font(.system(size: small ? 10 : 11, weight: .semibold, design: .monospaced))
        }
        .foregroundStyle(r.code == "BTC" ? (up ? Color(hex: 0x4CD964) : Color(hex: 0xFF6B5E)) : color)
    }

    static func value(_ r: RatesStore.Rate) -> String {
        if r.code == "BTC" { return "$" + r.value.formatted(.number.precision(.fractionLength(0)).locale(Locale(identifier: "ru_RU"))) }
        return r.value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "ru_RU")))
    }
}

// MARK: - Мировое время

struct WorldClockWidget: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    struct City: Identifiable { let name: String; let zone: TimeZone; var id: String { zone.identifier } }

    static let cities: [City] = [
        ("Москва", "Europe/Moscow"), ("Нью-Йорк", "America/New_York"), ("Лондон", "Europe/London"),
        ("Лос-Анджелес", "America/Los_Angeles"), ("Дубай", "Asia/Dubai"), ("Токио", "Asia/Tokyo"),
    ].compactMap { name, id in TimeZone(identifier: id).map { City(name: name, zone: $0) } }

    var body: some View {
        TimelineView(.everyMinute) { context in
            let now = context.date
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("Время", icon: true)
                    Spacer(minLength: 0)
                    ForEach(Array(Self.cities.prefix(3).enumerated()), id: \.element.id) { i, c in
                        HStack(alignment: .firstTextBaseline) {
                            Text(c.name).font(Theme.text(12, weight: .medium)).foregroundStyle(palette.secondary).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(time(now, c.zone)).font(.system(size: 17, weight: .bold, design: .rounded)).monospacedDigit()
                                .foregroundStyle(i == 0 ? palette.number : palette.primary)
                        }
                        .widgetReveal(i)
                    }
                }
            case .standard, .wide:
                VStack(alignment: .leading, spacing: 8) {
                    WidgetCaption("Мировое время", trailing: "Здесь " + time(now, .current), icon: true)
                    HStack(spacing: 6) {
                        ForEach(Array(Self.cities.prefix(size == .wide ? 6 : 4).enumerated()), id: \.element.id) { i, c in
                            VStack(spacing: 5) {
                                ClockFace(date: now, zone: c.zone).frame(width: 52, height: 52)
                                Text(c.name).font(Theme.text(11, weight: .semibold)).foregroundStyle(palette.primary).lineLimit(1).minimumScaleFactor(0.8)
                                Text(time(now, c.zone) + " · " + offset(now, c.zone)).font(Theme.mono(9.5)).foregroundStyle(palette.tertiary)
                            }
                            .frame(maxWidth: .infinity)
                            .widgetReveal(i)
                        }
                    }
                    .frame(maxHeight: .infinity)
                }
            }
        }
    }

    private func time(_ d: Date, _ zone: TimeZone) -> String {
        var f = Date.FormatStyle.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)
        f.timeZone = zone
        return d.formatted(f)
    }

    /// Разница с местным временем: «+8 ч», «−1 ч», «сейчас».
    private func offset(_ d: Date, _ zone: TimeZone) -> String {
        let diff = Double(zone.secondsFromGMT(for: d) - TimeZone.current.secondsFromGMT(for: d)) / 3600
        if diff == 0 { return "здесь" }
        let h = diff.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(abs(diff))) : String(format: "%.1f", abs(diff))
        return (diff > 0 ? "+" : "−") + h + " ч"
    }
}

/// Циферблат: ночью — тёмный, днём — светлый; секундной стрелки нет.
struct ClockFace: View {
    @Environment(\.widgetPalette) private var palette
    let date: Date
    let zone: TimeZone

    var body: some View {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let c = cal.dateComponents([.hour, .minute], from: date)
        let h = Double(c.hour ?? 0), m = Double(c.minute ?? 0)
        let day = (7..<20).contains(Int(h))
        return Canvas { ctx, size in
            let r = min(size.width, size.height) / 2
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            ctx.fill(Path(ellipseIn: CGRect(origin: .zero, size: size)), with: .color(day ? .white.opacity(0.92) : .white.opacity(0.08)))
            let ink: Color = day ? Color(hex: 0x111113) : .white
            for i in 0..<12 {
                let a = Double(i) / 12 * 2 * .pi
                let outer = r - 3, inner = outer - (i % 3 == 0 ? 4 : 2)
                var p = Path()
                p.move(to: CGPoint(x: center.x + sin(a) * outer, y: center.y - cos(a) * outer))
                p.addLine(to: CGPoint(x: center.x + sin(a) * inner, y: center.y - cos(a) * inner))
                ctx.stroke(p, with: .color(ink.opacity(0.4)), lineWidth: 1)
            }
            func hand(_ angle: Double, _ length: CGFloat, _ width: CGFloat, _ color: Color) {
                var p = Path()
                p.move(to: center)
                p.addLine(to: CGPoint(x: center.x + CGFloat(sin(angle)) * length, y: center.y - CGFloat(cos(angle)) * length))
                ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
            }
            hand((h.truncatingRemainder(dividingBy: 12) + m / 60) / 12 * 2 * .pi, r * 0.5, 2.6, ink)
            hand(m / 60 * 2 * .pi, r * 0.76, 1.8, ink)
            ctx.fill(Path(ellipseIn: CGRect(x: center.x - 2.5, y: center.y - 2.5, width: 5, height: 5)), with: .color(palette.meter))
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Новости

struct NewsWidget: View {
    @ObservedObject private var news = NewsStore.shared
    @EnvironmentObject var workspace: Workspace
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        let items = news.visible
        Group {
            if items.isEmpty {
                VStack(alignment: .leading) {
                    WidgetCaption("Новости", icon: true)
                    WidgetEmptyState(symbol: "newspaper", text: news.loading ? "Собираю ленты…" : "Лент пока нет — проверьте сеть.")
                }
            } else {
                switch size {
                case .compact:
                    VStack(alignment: .leading, spacing: 6) {
                        WidgetCaption("Новости", signal: news.loading, icon: true)
                        Spacer(minLength: 0)
                        if let first = items.first {
                            Button { open(first) } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    source(first)
                                    Text(first.title).font(Theme.text(12.5, weight: .semibold)).foregroundStyle(palette.primary)
                                        .lineLimit(4).multilineTextAlignment(.leading)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                case .standard:
                    VStack(alignment: .leading, spacing: 6) {
                        caption(items)
                        list(Array(items.prefix(4)))
                    }
                case .wide:
                    HStack(spacing: 16) {
                        if let lead = items.first(where: { $0.image != nil }) ?? items.first {
                            leadCard(lead).frame(width: 300)
                            VStack(alignment: .leading, spacing: 6) {
                                caption(items)
                                list(Array(items.filter { $0.id != lead.id }.prefix(4)))
                            }
                        }
                    }
                }
            }
        }
        .onAppear { news.refreshIfNeeded() }
    }

    private func caption(_ items: [NewsItem]) -> some View {
        Button { workspace.open(.news) } label: {
            WidgetCaption("Новости", trailing: "все →", signal: news.loading, icon: true).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func source(_ item: NewsItem) -> some View {
        HStack(spacing: 5) {
            Circle().fill(Color(hex: item.feed?.color ?? 0x888888)).frame(width: 6, height: 6)
            Text(item.feed?.name ?? "").font(.system(size: 9.5, weight: .semibold, design: .monospaced)).foregroundStyle(palette.secondary).lineLimit(1)
            Text(item.date, format: .relative(presentation: .named)).font(Theme.text(10)).foregroundStyle(palette.tertiary).lineLimit(1)
        }
    }

    private func list(_ items: [NewsItem]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                Button { open(item) } label: {
                    HStack(spacing: 8) {
                        Text(item.feed?.region.flag ?? "").font(.system(size: 10))
                        Text(item.title).font(Theme.text(12.5, weight: .medium)).lineLimit(1)
                            .foregroundStyle(news.read.contains(item.id) ? palette.tertiary : palette.primary)
                        Spacer(minLength: 4)
                        Text(item.feed?.name ?? "").font(.system(size: 9, weight: .semibold, design: .monospaced)).foregroundStyle(palette.tertiary).lineLimit(1)
                            .fixedSize()
                    }
                    .frame(maxHeight: .infinity).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .widgetReveal(i)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func leadCard(_ item: NewsItem) -> some View {
        Button { open(item) } label: {
            ZStack(alignment: .bottomLeading) {
                AsyncImage(url: item.image) { img in img.resizable().scaledToFill() } placeholder: { palette.field }
                    .frame(maxWidth: .infinity, maxHeight: .infinity).clipped()
                LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .top, endPoint: .bottom)
                VStack(alignment: .leading, spacing: 4) {
                    source(item)
                    Text(item.title).font(Theme.text(13, weight: .semibold)).foregroundStyle(.white).lineLimit(3).multilineTextAlignment(.leading)
                }
                .padding(10)
            }
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func open(_ item: NewsItem) {
        news.markRead(item)
        NSWorkspace.shared.open(item.link)
    }
}

// MARK: - Система

struct SystemWidget: View {
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size

    var body: some View {
        TimelineView(.periodic(from: .now, by: 5)) { _ in
            let s = SystemStats.read()
            switch size {
            case .compact:
                VStack(alignment: .leading, spacing: 4) {
                    WidgetCaption(s.battery != nil ? "Батарея" : "Память", signal: s.charging, icon: true)
                    let value = s.battery ?? s.memoryFraction
                    WidgetGauge(progress: value) {
                        VStack(spacing: 0) {
                            WidgetNumber("\(Int(value * 100))%", size: 22)
                            Text(s.battery == nil ? SystemStats.bytes(s.memoryUsed) : s.charging ? "заряжается" : "от батареи")
                                .font(Theme.text(10)).foregroundStyle(palette.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            case .standard:
                VStack(alignment: .leading, spacing: 8) {
                    WidgetCaption("Mac", trailing: "в работе " + uptime(s.uptime), signal: s.charging, icon: true)
                    VStack(spacing: 0) {
                        ForEach(Array(rows(s).enumerated()), id: \.offset) { i, r in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Image(systemName: r.symbol).font(.system(size: 10, weight: .bold)).foregroundStyle(palette.icon).frame(width: 14)
                                    Text(r.title).font(Theme.text(11.5, weight: .medium)).foregroundStyle(palette.primary)
                                    Spacer()
                                    Text(r.detail).font(Theme.mono(10)).foregroundStyle(palette.secondary)
                                }
                                ShareBar(fraction: r.value, height: 4)
                            }
                            .frame(maxHeight: .infinity)
                            .widgetReveal(i)
                        }
                    }
                }
            case .wide:
                VStack(alignment: .leading, spacing: 6) {
                    WidgetCaption("Mac", trailing: "в работе " + uptime(s.uptime), signal: s.charging, icon: true)
                    HStack(spacing: 10) {
                        ForEach(Array(rows(s).enumerated()), id: \.offset) { i, r in
                            HStack(spacing: 10) {
                                WidgetGauge(progress: r.value, lineWidth: 6, ticks: false) {
                                    Image(systemName: r.symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(palette.icon)
                                }
                                .frame(width: 70, height: 70)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(r.title).font(Theme.text(11.5, weight: .medium)).foregroundStyle(palette.secondary)
                                    WidgetNumber("\(Int(r.value * 100))%", size: 22)
                                    Text(r.detail).font(Theme.mono(9.5)).foregroundStyle(palette.tertiary).lineLimit(1)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .widgetReveal(i)
                        }
                    }
                    .frame(maxHeight: .infinity)
                }
            }
        }
    }

    private struct Row { let title: String; let symbol: String; let value: Double; let detail: String }

    private func rows(_ s: SystemStats) -> [Row] {
        var list: [Row] = []
        if let b = s.battery {
            list.append(Row(title: "Батарея", symbol: s.charging ? "battery.100.bolt" : "battery.75", value: b, detail: s.charging ? "заряжается" : "\(Int(b * 100))%"))
        }
        list.append(Row(title: "Память", symbol: "memorychip", value: s.memoryFraction,
                        detail: "\(SystemStats.bytes(s.memoryUsed)) из \(SystemStats.bytes(s.memoryTotal))"))
        list.append(Row(title: "Диск", symbol: "internaldrive", value: s.diskUsedFraction, detail: "свободно \(SystemStats.bytes(s.diskFree))"))
        list.append(Row(title: "Нагрузка", symbol: "cpu", value: s.cpu, detail: "\(Int(s.cpu * 100))% ЦП"))
        return list
    }

    private func uptime(_ t: TimeInterval) -> String {
        let h = Int(t) / 3600
        return h >= 24 ? "\(h / 24) д \(h % 24) ч" : "\(h) ч \(Int(t) % 3600 / 60) мин"
    }
}
