import AppKit
import CryptoKit
import Foundation

/// Клиент сервера аккаунтов (saturnadmin): вход по коду, запись на тест, подписка.
/// Описание API — saturnadmin/README.md.
enum AccountAPI {
    static let serverKey = "saturn.server"
    private static let fallback = URL(string: "http://localhost:8787")!

    /// Адрес сервера: из Настроек → Подписка, иначе defaultServer.
    static var server: URL { parse(AppPaths.defaults.string(forKey: serverKey) ?? "") ?? defaultServer }

    /// SaturnServer из Info.plist (его задаёт сборка: SATURN_SERVER=… ./scripts/build-app.sh), иначе локальный.
    static var defaultServer: URL { parse(Bundle.main.object(forInfoDictionaryKey: "SaturnServer") as? String ?? "") ?? fallback }

    private static func parse(_ s: String) -> URL? {
        let s = s.trimmingCharacters(in: .whitespaces)
        guard !s.isEmpty, let url = URL(string: s), url.scheme == "https" || url.scheme == "http", url.host != nil else { return nil }
        return url
    }

    struct Failure: LocalizedError {
        let message: String
        let status: Int
        /// Машинный код ошибки от сервера: beta_waiting, beta_none, nickname_taken…
        var code: String?
        var errorDescription: String? { message }
    }

    struct User: Decodable {
        let id, email, name: String
        let nickname: String?
        let onboarded: Bool?
    }
    struct Me: Decodable {
        let user: User
        let beta: String
        let license: String
        /// Только в ответе на вход.
        let token: String?
    }
    /// Ответ на запрос входа: `poll` — секрет, с которым ждём нажатия кнопки в письме.
    struct LoginRequest: Decodable { let poll: String? }
    /// Ответ опроса: `{pending: true}`, пока кнопку в письме не нажали, потом — как у входа по коду.
    struct PollResult: Decodable {
        let me: Me?
        init(from decoder: Decoder) throws {
            struct Pending: Decodable { let pending: Bool? }
            me = try Pending(from: decoder).pending == true ? nil : Me(from: decoder)
        }
    }
    struct Empty: Decodable {}
    struct BetaStatus: Decodable { let status: String }
    struct PublicKey: Decodable { let alg, key: String }

    static func call<T: Decodable>(_ method: String, _ path: String, body: [String: String]? = nil, token: String? = nil) async throws -> T {
        var req = URLRequest(url: server.appendingPathComponent(path), timeoutInterval: 20)
        req.httpMethod = method
        req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
        req.setValue(appVersion, forHTTPHeaderField: "X-Saturn-Version")
        req.setValue(osVersion, forHTTPHeaderField: "X-Saturn-OS")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw Failure(message: "Нет связи с сервером Artifact", status: 0)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let err = try? JSONDecoder().decode([String: String].self, from: data)
            throw Failure(message: err?["error"] ?? "Сервер ответил \(status)", status: status, code: err?["code"])
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Запрос с произвольным JSON в теле и ответе — для данных, которые приложение передаёт редактору как есть.
    static func json(_ method: String, _ path: String, body: [String: Any]? = nil, token: String? = nil) async throws -> Any {
        var req = URLRequest(url: server.appendingPathComponent(path), timeoutInterval: 20)
        req.httpMethod = method
        req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
        req.setValue(appVersion, forHTTPHeaderField: "X-Saturn-Version")
        req.setValue(osVersion, forHTTPHeaderField: "X-Saturn-OS")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw Failure(message: "Нет связи с сервером Artifact", status: 0)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let object = try? JSONSerialization.jsonObject(with: data)
        guard (200..<300).contains(status) else {
            let err = object as? [String: Any]
            throw Failure(message: err?["error"] as? String ?? "Сервер ответил \(status)", status: status, code: err?["code"] as? String)
        }
        return object ?? [:]
    }

    static var appVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev" }
    static var osVersion: String {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return "macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
    }
    static var deviceName: String { Host.current().localizedName ?? "Mac" }

    /// Лендинг с анкетой на тест: на боевом сервере он на том же домене, что и API.
    static var applyURL: URL { URL(string: "#apply", relativeTo: server)?.absoluteURL ?? server }
}

/// Токен подписки от сервера: `base64url(JSON).base64url(подпись Ed25519)`.
/// Проверяется на устройстве, поэтому Pro работает без сети до `exp`, а правка локальных данных его не включит.
struct License {
    struct Payload: Decodable {
        let sub, email, plan, beta: String
        /// Миллисекунды Unix; nil — бессрочно.
        let until: Double?
        let iat, exp: Double
    }

    let token: String
    let payload: Payload

    private static let pinPrefix = "saturn.licenseKey."

    /// Ключ сервера: вшитый при сборке (SATURN_LICENSE_KEY) или — для своего сервера в разработке —
    /// полученный при первом входе и закреплённый за его адресом.
    static var embeddedKey: String? {
        (Bundle.main.object(forInfoDictionaryKey: "SaturnLicenseKey") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }
    private static func pinKey(_ server: URL) -> String { pinPrefix + (server.host ?? "") + ":\(server.port ?? 0)" }
    static func publicKey(for server: URL) -> String? { embeddedKey ?? AppPaths.defaults.string(forKey: pinKey(server)) }
    static func pin(_ key: String, for server: URL) { AppPaths.defaults.set(key, forKey: pinKey(server)) }
    static func unpin(_ server: URL) { AppPaths.defaults.removeObject(forKey: pinKey(server)) }

    /// nil — подпись не сошлась или токен испорчен.
    init?(token: String, server: URL) {
        let parts = token.split(separator: ".")
        guard parts.count == 2,
              let keyB64 = License.publicKey(for: server), let raw = Data(base64Encoded: keyB64),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw),
              let signature = Data(base64URL: String(parts[1])), let body = Data(base64URL: String(parts[0])),
              key.isValidSignature(signature, for: Data(parts[0].utf8)),
              let payload = try? JSONDecoder().decode(Payload.self, from: body) else { return nil }
        self.token = token
        self.payload = payload
    }

    /// Токен ещё свежий: после exp нужен новый с сервера.
    var isFresh: Bool { Date().timeIntervalSince1970 * 1000 < payload.exp }

    var isPro: Bool {
        let now = Date().timeIntervalSince1970 * 1000
        return isFresh && payload.plan == "pro" && (payload.until.map { now < $0 } ?? true)
    }

    var until: Date? { payload.until.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

extension Data {
    init?(base64URL s: String) {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        b += String(repeating: "=", count: (4 - b.count % 4) % 4)
        self.init(base64Encoded: b)
    }
}
