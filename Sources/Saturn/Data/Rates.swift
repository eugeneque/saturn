import Foundation

/// Официальные курсы ЦБ РФ (cbr-xml-daily.ru) и биткоин (Coinbase) — для виджета «Курсы».
@MainActor
final class RatesStore: ObservableObject {
    static let shared = RatesStore()

    struct Rate: Identifiable {
        let code: String
        let name: String
        let value: Double
        let previous: Double
        var id: String { code }
        var change: Double { value - previous }
        var symbol: String {
            switch code {
            case "USD": return "dollarsign"
            case "EUR": return "eurosign"
            case "CNY": return "yensign"
            case "GBP": return "sterlingsign"
            case "TRY": return "turkishlirasign"
            case "BTC": return "bitcoinsign"
            default: return "banknote"
            }
        }
    }

    static let codes = ["USD", "EUR", "CNY", "GBP", "TRY"]

    @Published private(set) var rates: [Rate] = []
    @Published private(set) var date: Date?
    @Published private(set) var failed = false
    private var updated: Date?
    private var loading = false

    func refreshIfNeeded() {
        if let updated, Date().timeIntervalSince(updated) < 30 * 60 { return }
        Task { await refresh() }
    }

    func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        struct Raw: Decodable {
            struct V: Decodable { let CharCode: String; let Nominal: Double; let Name: String; let Value: Double; let Previous: Double }
            let Date: String
            let Valute: [String: V]
        }
        do {
            let (data, _) = try await URLSession.shared.data(from: URL(string: "https://www.cbr-xml-daily.ru/daily_json.js")!)
            let raw = try JSONDecoder().decode(Raw.self, from: data)
            var list = Self.codes.compactMap { code in
                raw.Valute[code].map { Rate(code: code, name: $0.Name, value: $0.Value / $0.Nominal, previous: $0.Previous / $0.Nominal) }
            }
            if let btc = await Self.bitcoin() { list.append(btc) }
            rates = list
            date = ISO8601DateFormatter().date(from: raw.Date)
            updated = Date()
            failed = false
        } catch {
            failed = rates.isEmpty
        }
    }

    /// BTC в долларах и изменение за сутки.
    private static func bitcoin() async -> Rate? {
        struct Spot: Decodable { struct D: Decodable { let amount: String }; let data: D }
        let day = ISO8601DateFormatter.string(from: Date().addingTimeInterval(-86_400), timeZone: .gmt, formatOptions: [.withFullDate])
        guard let (now, _) = try? await URLSession.shared.data(from: URL(string: "https://api.coinbase.com/v2/prices/BTC-USD/spot")!),
              let value = (try? JSONDecoder().decode(Spot.self, from: now)).flatMap({ Double($0.data.amount) }) else { return nil }
        var previous = value
        if let (then, _) = try? await URLSession.shared.data(from: URL(string: "https://api.coinbase.com/v2/prices/BTC-USD/spot?date=\(day)")!),
           let v = (try? JSONDecoder().decode(Spot.self, from: then)).flatMap({ Double($0.data.amount) }) {
            previous = v
        }
        return Rate(code: "BTC", name: "Биткоин, $", value: value, previous: previous)
    }
}
