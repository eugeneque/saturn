import AppKit
import Foundation
import Security

/// Личный профиль: свои пространства, почта, интеграции и подписка. Данные — в Profiles/<id>/.
struct Profile: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var email: String
    /// Цвет аватара (Paint.rawValue).
    var color: String
    var plan: Plan
    var created: Date
    /// Ник в аккаунте Artifact (без @). Поля ниже — опциональные, чтобы читались profiles.json старых версий.
    var nickname: String?
    /// Файл аватара в папке профиля (имя меняется при каждой замене — так кэш картинок не путается).
    var avatar: String?
    /// Первый вход пройден: профиль заполнен, пространства созданы.
    var onboarded: Bool?

    enum Plan: String, Codable {
        case free, pro
        /// Из старых версий (ключ после оплаты). Читается как бесплатный, при входе в аккаунт заменяется.
        case pending
    }

    var avatarURL: URL? { avatar.map { AppPaths.profileDirectory(id).appendingPathComponent($0) } }

    var initials: String {
        let parts = name.split(separator: " ").prefix(2)
        let s = parts.compactMap(\.first).map(String.init).joined()
        return s.isEmpty ? "S" : s.uppercased()
    }
}

/// Общие пути и ключи; ими же пользуется MCP-сервер в отдельном процессе.
enum AppPaths {
    static let defaults = UserDefaults(suiteName: "local.saturn.app") ?? .standard
    static let currentProfileKey = "saturn.profile"

    static var support: URL {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return root.appendingPathComponent("Saturn", isDirectory: true)
    }

    static var profilesFile: URL { support.appendingPathComponent("profiles.json") }

    static func profileDirectory(_ id: String) -> URL {
        support.appendingPathComponent("Profiles", isDirectory: true).appendingPathComponent(id, isDirectory: true)
    }

    static func loadProfiles() -> [Profile] {
        guard let data = try? Data(contentsOf: profilesFile) else { return [] }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .secondsSince1970
        return (try? dec.decode([Profile].self, from: data)) ?? []
    }

    static var currentProfileID: String? { defaults.string(forKey: currentProfileKey) }
}

@MainActor
final class ProfileStore: ObservableObject {
    @Published private(set) var profiles: [Profile] = []
    @Published private(set) var current: Profile
    @Published private(set) var library: Library

    init() throws {
        var list = AppPaths.loadProfiles()
        if list.isEmpty {
            let name = NSFullUserName().isEmpty ? "Я" : NSFullUserName()
            list = [Profile(id: UUID().uuidString, name: name, email: "", color: Paint.sky.rawValue, plan: .free, created: Date())]
        }
        let id = AppPaths.currentProfileID
        let profile = list.first { $0.id == id } ?? list[0]
        profiles = list
        current = profile
        library = try Library(directory: AppPaths.profileDirectory(profile.id))
        AppPaths.defaults.set(profile.id, forKey: AppPaths.currentProfileKey)
        save()
    }

    func switchTo(_ id: String) {
        guard id != current.id, let p = profiles.first(where: { $0.id == id }),
              let lib = try? Library(directory: AppPaths.profileDirectory(id)) else { return }
        current = p
        library = lib
        AppPaths.defaults.set(id, forKey: AppPaths.currentProfileKey)
    }

    @discardableResult
    func create(name: String, email: String, color: Paint) -> String {
        let p = Profile(id: UUID().uuidString, name: name, email: email, color: color.rawValue, plan: .free, created: Date())
        profiles.append(p)
        save()
        switchTo(p.id)
        return p.id
    }

    func update(_ change: (inout Profile) -> Void) {
        change(&current)
        if let i = profiles.firstIndex(where: { $0.id == current.id }) { profiles[i] = current }
        save()
    }

    /// Новый аватар текущего профиля: квадрат по центру, 512 px, PNG в папке профиля; nil — вернуть инициалы.
    func setAvatar(_ image: NSImage?) {
        let dir = AppPaths.profileDirectory(current.id)
        if let old = current.avatarURL { try? FileManager.default.removeItem(at: old) }
        var name: String?
        if let image, let png = Self.squarePNG(image, side: 512) {
            let file = "avatar-\(Int(Date().timeIntervalSince1970)).png"
            if (try? png.write(to: dir.appendingPathComponent(file), options: .atomic)) != nil { name = file }
        }
        update { $0.avatar = name }
    }

    private static func squarePNG(_ image: NSImage, side: CGFloat) -> Data? {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let w = CGFloat(cg.width), h = CGFloat(cg.height), s = min(w, h)
        guard let crop = cg.cropping(to: CGRect(x: (w - s) / 2, y: (h - s) / 2, width: s, height: s)),
              let ctx = CGContext(data: nil, width: Int(side), height: Int(side), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(crop, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let out = ctx.makeImage() else { return nil }
        return NSBitmapImageRep(cgImage: out).representation(using: .png, properties: [:])
    }

    /// Удаляет профиль вместе с его данными; текущий профиль удалить нельзя.
    func delete(_ id: String) {
        guard id != current.id else { return }
        profiles.removeAll { $0.id == id }
        try? FileManager.default.removeItem(at: AppPaths.profileDirectory(id))
        Keychain.deleteAll(prefix: id)
        save()
    }

    private func save() {
        try? FileManager.default.createDirectory(at: AppPaths.support, withIntermediateDirectories: true)
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .secondsSince1970
        enc.outputFormatting = .prettyPrinted
        if let data = try? enc.encode(profiles) { try? data.write(to: AppPaths.profilesFile, options: .atomic) }
    }
}

/// Секреты (пароли почты, ключи API) — только в Связке ключей. Ключ: "<профиль>/<что>".
enum Keychain {
    private static let service = "Saturn"

    static func set(_ value: String, for key: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }

    static func get(_ key: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: key, kSecReturnData as String: true,
                                kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(_ key: String) {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                       kSecAttrAccount as String: key] as CFDictionary)
    }

    static func deleteAll(prefix: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecReturnAttributes as String: true, kSecMatchLimit as String: kSecMatchLimitAll]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return }
        for item in items {
            if let account = item[kSecAttrAccount as String] as? String, account.hasPrefix(prefix + "/") { delete(account) }
        }
    }
}
