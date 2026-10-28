import Foundation

/// Котировки для «Обзора рынка» в новостях: МосБиржа (ISS, официальное открытое API) и Yahoo Finance (без ключа).
@MainActor
final class MarketsStore: ObservableObject {
    static let shared = MarketsStore()

    struct Quote: Identifiable {
        let id: String
        let name: String
        let ticker: String
        let exchange: String
        let price: Double
        let previous: Double
        /// «$», «₽» или пусто для индексов.
        let currency: String
        /// Цены за последнюю торговую сессию — для графика.
        var points: [Double] = []
        var change: Double { price - previous }
        var percent: Double { previous == 0 ? 0 : change / previous * 100 }
    }

    private enum Source { case yahoo(String), moexIndex(String), moexShare(String) }

    private static let overview: [(String, String, String, Source)] = [
        ("Индекс МосБиржи", "IMOEX", "", .moexIndex("IMOEX")),
        ("S&P 500, фьючерс", "ES=F", "$", .yahoo("ES=F")),
        ("Биткоин", "BTC", "$", .yahoo("BTC-USD")),
        ("Доллар / рубль", "USD/RUB", "₽", .yahoo("RUB=X")),
    ]

    private static let companies: [(String, String, String, Source)] = [
        ("Сбербанк", "SBER", "₽", .moexShare("SBER")),
        ("Яндекс", "YDEX", "₽", .moexShare("YDEX")),
        ("Газпром", "GAZP", "₽", .moexShare("GAZP")),
        ("NVIDIA", "NVDA", "$", .yahoo("NVDA")),
        ("Apple", "AAPL", "$", .yahoo("AAPL")),
    ]

    @Published private(set) var indices: [Quote] = []
    @Published private(set) var stocks: [Quote] = []
    private var updated: Date?
    private var loading = false

    func refreshIfNeeded() {
        if let updated, Date().timeIntervalSince(updated) < 10 * 60 { return }
        Task { await refresh() }
    }

    func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        async let a = Self.load(Self.overview)
        async let b = Self.load(Self.companies)
        let (i, s) = await (a, b)
        if !i.isEmpty { indices = i }
        if !s.isEmpty { stocks = s }
        updated = Date()
    }

    private nonisolated static func load(_ list: [(String, String, String, Source)]) async -> [Quote] {
        await withTaskGroup(of: (Int, Quote?).self) { group in
            for (i, item) in list.enumerated() {
                group.addTask {
                    let (name, ticker, currency, source) = item
                    switch source {
                    case .yahoo(let s): return (i, await yahoo(s, name: name, ticker: ticker, currency: currency))
                    case .moexIndex(let s): return (i, await moexIndex(s, name: name, currency: currency))
                    case .moexShare(let s): return (i, await moexShare(s, name: name, currency: currency))
                    }
                }
            }
            var out: [(Int, Quote)] = []
            for await (i, q) in group { if let q { out.append((i, q)) } }
            return out.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    // MARK: - Источники

    private nonisolated static func json(_ url: String) async -> [String: Any]? {
        guard let u = URL(string: url) else { return nil }
        var req = URLRequest(url: u)
        req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 15
        guard let (data, _) = try? await URLSession.shared.data(for: req) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private nonisolated static func yahoo(_ symbol: String, name: String, ticker: String, currency: String) async -> Quote? {
        let s = symbol.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? symbol
        guard let root = await json("https://query1.finance.yahoo.com/v8/finance/chart/\(s)?range=1d&interval=5m"),
              let result = ((root["chart"] as? [String: Any])?["result"] as? [[String: Any]])?.first,
              let meta = result["meta"] as? [String: Any],
              let price = meta["regularMarketPrice"] as? Double else { return nil }
        let previous = (meta["chartPreviousClose"] as? Double) ?? (meta["previousClose"] as? Double) ?? price
        let quote = ((result["indicators"] as? [String: Any])?["quote"] as? [[String: Any]])?.first
        let closes = (quote?["close"] as? [Any] ?? []).compactMap { $0 as? Double }
        let exchange = switch meta["exchangeName"] as? String ?? "" {
        case "NMS", "NGM", "NCM": "NASDAQ"
        case "NYQ": "NYSE"
        case let e: e
        }
        return Quote(id: symbol, name: name, ticker: ticker, exchange: exchange, price: price, previous: previous,
                     currency: currency, points: closes)
    }

    /// Строки ISS-таблицы: `{"columns": [...], "data": [[...]]}` → словари.
    private nonisolated static func rows(_ root: [String: Any]?, _ table: String) -> [[String: Any]] {
        guard let t = root?[table] as? [String: Any], let cols = t["columns"] as? [String], let data = t["data"] as? [[Any]] else { return [] }
        return data.map { Dictionary(uniqueKeysWithValues: zip(cols, $0)) }
    }

    private nonisolated static func moexIndex(_ secid: String, name: String, currency: String) async -> Quote? {
        let base = "https://iss.moex.com/iss/engines/stock/markets/index/securities/\(secid)"
        let md = rows(await json(base + ".json?iss.meta=off&iss.only=marketdata&marketdata.columns=CURRENTVALUE,LASTCHANGEPRC"), "marketdata").first
        guard let price = md?["CURRENTVALUE"] as? Double else { return nil }
        let pct = md?["LASTCHANGEPRC"] as? Double ?? 0
        // Свечи за последний торговый день: идём назад от сегодня, пока не найдём.
        var points: [Double] = []
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        for back in 0..<6 where points.isEmpty {
            let day = f.string(from: Date().addingTimeInterval(Double(-back) * 86_400))
            points = rows(await json(base + "/candles.json?iss.meta=off&interval=10&from=\(day)&till=\(day)"), "candles")
                .compactMap { $0["close"] as? Double }
        }
        return Quote(id: secid, name: name, ticker: secid, exchange: "MOEX", price: price, previous: price / (1 + pct / 100),
                     currency: currency, points: points)
    }

    private nonisolated static func moexShare(_ secid: String, name: String, currency: String) async -> Quote? {
        let root = await json("https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities/\(secid).json?iss.meta=off"
                              + "&iss.only=marketdata,securities&marketdata.columns=LAST,MARKETPRICE&securities.columns=PREVPRICE")
        let md = rows(root, "marketdata").first
        guard let prev = rows(root, "securities").first?["PREVPRICE"] as? Double else { return nil }
        let price = (md?["LAST"] as? Double) ?? (md?["MARKETPRICE"] as? Double) ?? prev
        return Quote(id: secid, name: name, ticker: secid, exchange: "MOEX", price: price, previous: prev, currency: currency)
    }
}
