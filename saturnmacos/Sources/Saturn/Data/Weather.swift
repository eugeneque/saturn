import CoreLocation
import SwiftUI

/// Погода из Open-Meteo (без ключа): город выбирается вручную или по геопозиции, обновление — раз в 20 минут.
@MainActor
final class WeatherStore: NSObject, ObservableObject, CLLocationManagerDelegate {
    static let shared = WeatherStore()

    struct Place: Codable, Hashable, Identifiable {
        var name: String
        var region: String
        var latitude: Double
        var longitude: Double
        /// Определён по геопозиции — у названия стрелка.
        var here: Bool?
        var id: String { "\(latitude),\(longitude)" }

        static let moscow = Place(name: "Москва", region: "Россия", latitude: 55.7520, longitude: 37.6178)
    }

    struct Hour: Identifiable { let date: Date; let temp: Double; let code: Int; let rain: Int; var id: Date { date } }
    struct Day: Identifiable { let date: Date; let min: Double; let max: Double; let code: Int; var id: Date { date } }

    struct Forecast {
        let temp: Double
        let feels: Double
        let code: Int
        let isDay: Bool
        let wind: Double
        let humidity: Int
        let hours: [Hour]
        let days: [Day]
        let sunrise: Date?
        let sunset: Date?
        let updated: Date
    }

    @Published private(set) var place: Place
    @Published private(set) var forecast: Forecast?
    @Published private(set) var failed = false
    @Published private(set) var locating = false

    private static let placeKey = "saturn.weather.place"
    private var loading = false
    private var location: CLLocationManager?

    override init() {
        if let data = AppPaths.defaults.data(forKey: Self.placeKey), let p = try? JSONDecoder().decode(Place.self, from: data) {
            place = p
        } else {
            place = .moscow
        }
        super.init()
        Timer.scheduledTimer(withTimeInterval: 20 * 60, repeats: true) { _ in
            Task { @MainActor in await WeatherStore.shared.refresh() }
        }
    }

    func refreshIfNeeded() {
        if let f = forecast, Date().timeIntervalSince(f.updated) < 15 * 60 { return }
        Task { await refresh() }
    }

    func choose(_ p: Place) {
        place = p
        forecast = nil
        if let data = try? JSONEncoder().encode(p) { AppPaths.defaults.set(data, forKey: Self.placeKey) }
        Task { await refresh() }
    }

    func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        var c = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        c.queryItems = [
            .init(name: "latitude", value: String(place.latitude)),
            .init(name: "longitude", value: String(place.longitude)),
            .init(name: "current", value: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day"),
            .init(name: "hourly", value: "temperature_2m,weather_code,precipitation_probability"),
            .init(name: "daily", value: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset"),
            .init(name: "timezone", value: "auto"),
            .init(name: "forecast_days", value: "6"),
            .init(name: "wind_speed_unit", value: "ms"),
            .init(name: "timeformat", value: "unixtime"),
        ]
        do {
            let (data, _) = try await URLSession.shared.data(from: c.url!)
            forecast = try Self.parse(data)
            failed = false
        } catch {
            failed = forecast == nil
        }
    }

    private static func parse(_ data: Data) throws -> Forecast {
        struct Raw: Decodable {
            struct Current: Decodable {
                let temperature_2m: Double, apparent_temperature: Double, weather_code: Int
                let wind_speed_10m: Double, relative_humidity_2m: Int, is_day: Int
            }
            struct Hourly: Decodable {
                let time: [Double], temperature_2m: [Double?], weather_code: [Int?], precipitation_probability: [Int?]
            }
            struct Daily: Decodable {
                let time: [Double], weather_code: [Int?], temperature_2m_max: [Double?], temperature_2m_min: [Double?]
                let sunrise: [Double?], sunset: [Double?]
            }
            let current: Current, hourly: Hourly, daily: Daily
        }
        let raw = try JSONDecoder().decode(Raw.self, from: data)
        let now = Date().addingTimeInterval(-3600)
        let hours = raw.hourly.time.indices.compactMap { i -> Hour? in
            let d = Date(timeIntervalSince1970: raw.hourly.time[i])
            guard d > now, let t = raw.hourly.temperature_2m[i] else { return nil }
            return Hour(date: d, temp: t, code: raw.hourly.weather_code[i] ?? 0, rain: raw.hourly.precipitation_probability[i] ?? 0)
        }
        let days = raw.daily.time.indices.compactMap { i -> Day? in
            guard let lo = raw.daily.temperature_2m_min[i], let hi = raw.daily.temperature_2m_max[i] else { return nil }
            return Day(date: Date(timeIntervalSince1970: raw.daily.time[i]), min: lo, max: hi, code: raw.daily.weather_code[i] ?? 0)
        }
        let cur = raw.current
        return Forecast(temp: cur.temperature_2m, feels: cur.apparent_temperature, code: cur.weather_code, isDay: cur.is_day == 1,
                        wind: cur.wind_speed_10m, humidity: cur.relative_humidity_2m,
                        hours: Array(hours.prefix(24)), days: days,
                        sunrise: raw.daily.sunrise.first.flatMap { $0 }.map { Date(timeIntervalSince1970: $0) },
                        sunset: raw.daily.sunset.first.flatMap { $0 }.map { Date(timeIntervalSince1970: $0) },
                        updated: Date())
    }

    // MARK: Поиск города

    static func search(_ query: String) async -> [Place] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { return [] }
        var c = URLComponents(string: "https://geocoding-api.open-meteo.com/v1/search")!
        c.queryItems = [.init(name: "name", value: q), .init(name: "count", value: "6"), .init(name: "language", value: "ru")]
        struct Raw: Decodable {
            struct R: Decodable { let name: String; let latitude: Double; let longitude: Double; let country: String?; let admin1: String? }
            let results: [R]?
        }
        guard let (data, _) = try? await URLSession.shared.data(from: c.url!),
              let raw = try? JSONDecoder().decode(Raw.self, from: data) else { return [] }
        return (raw.results ?? []).map { r in
            let region = [r.admin1, r.country].compactMap { $0 }.filter { $0 != r.name }.joined(separator: ", ")
            return Place(name: r.name, region: region, latitude: r.latitude, longitude: r.longitude)
        }
    }

    // MARK: Геопозиция

    func locate() {
        let m = location ?? CLLocationManager()
        location = m
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyKilometer
        locating = true
        if m.authorizationStatus == .notDetermined { m.requestWhenInUseAuthorization() } else { m.requestLocation() }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            guard self.locating else { return }
            switch status {
            case .authorized, .authorizedAlways: manager.requestLocation()
            case .notDetermined: break
            default: self.locating = false
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        Task { @MainActor in
            let name = (try? await CLGeocoder().reverseGeocodeLocation(loc, preferredLocale: Locale(identifier: "ru_RU")))?.first
            self.locating = false
            self.choose(Place(name: name?.locality ?? "Здесь", region: name?.country ?? "",
                              latitude: loc.coordinate.latitude, longitude: loc.coordinate.longitude, here: true))
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.locating = false }
    }
}

/// Коды погоды WMO → значок SF Symbols и подпись.
enum WeatherCode {
    static func symbol(_ code: Int, day: Bool = true) -> String {
        switch code {
        case 0: return day ? "sun.max.fill" : "moon.stars.fill"
        case 1, 2: return day ? "cloud.sun.fill" : "cloud.moon.fill"
        case 3: return "cloud.fill"
        case 45, 48: return "cloud.fog.fill"
        case 51, 53, 55, 56, 57: return "cloud.drizzle.fill"
        case 61, 63, 80, 81: return "cloud.rain.fill"
        case 65, 82: return "cloud.heavyrain.fill"
        case 66, 67: return "cloud.sleet.fill"
        case 71, 73, 75, 77, 85, 86: return "cloud.snow.fill"
        case 95, 96, 99: return "cloud.bolt.rain.fill"
        default: return "cloud.fill"
        }
    }

    static func title(_ code: Int) -> String {
        switch code {
        case 0: return "Ясно"
        case 1: return "Преимущественно ясно"
        case 2: return "Переменная облачность"
        case 3: return "Пасмурно"
        case 45, 48: return "Туман"
        case 51, 53, 55: return "Морось"
        case 56, 57: return "Ледяная морось"
        case 61: return "Небольшой дождь"
        case 63: return "Дождь"
        case 65: return "Сильный дождь"
        case 66, 67: return "Ледяной дождь"
        case 71: return "Небольшой снег"
        case 73: return "Снег"
        case 75: return "Сильный снег"
        case 77: return "Снежная крупа"
        case 80, 81: return "Ливень"
        case 82: return "Сильный ливень"
        case 85, 86: return "Снегопад"
        case 95: return "Гроза"
        case 96, 99: return "Гроза с градом"
        default: return "—"
        }
    }

    static func temp(_ t: Double) -> String {
        let v = Int(t.rounded())
        return (v > 0 ? "+" : "") + "\(v)°"
    }

    /// Без плюса, как в Погоде Apple: «7°», «−3°».
    static func degrees(_ t: Double) -> String {
        let v = Int(t.rounded())
        return (v < 0 ? "−" : "") + "\(abs(v))°"
    }

    /// Цвет полоски температуры: мороз — голубой, прохладно — бирюзовый, тепло — жёлтый, жара — оранжевый.
    static func color(_ t: Double) -> Color {
        switch t {
        case ..<(-10): return Color(hex: 0x7FB8FF)
        case ..<0: return Color(hex: 0x5AC8FA)
        case ..<10: return Color(hex: 0x63E6BE)
        case ..<18: return Color(hex: 0xB5E06A)
        case ..<26: return Color(hex: 0xFFD23F)
        default: return Color(hex: 0xFF9500)
        }
    }
}
