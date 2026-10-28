import Foundation

/// Аккаунт Saturn у текущего профиля: вход по коду на почту, заявка на тест и подписка.
/// Сеанс и токен подписки — в Связке ключей под "<профиль>/account.*". План профиля (`Profile.plan`)
/// выставляется только из проверенного токена: при старте, при смене профиля и при каждом обновлении.
@MainActor
final class AccountCenter: ObservableObject {
    enum Phase: Equatable { case signedOut, codeSent(email: String), signedIn }

    @Published private(set) var phase: Phase = .signedOut
    @Published private(set) var license: License?
    @Published private(set) var busy = false
    @Published var error: String?

    /// none | waiting | approved | rejected
    var beta: String { license?.payload.beta ?? "none" }
    var email: String { license?.payload.email ?? "" }

    private weak var profiles: ProfileStore?
    private var profileID = ""
    private var timer: Timer?

    private var sessionKey: String { "\(profileID)/account.token" }
    private var licenseKey: String { "\(profileID)/account.license" }

    func attach(profiles: ProfileStore) {
        self.profiles = profiles
        profileID = profiles.current.id
        error = nil
        let stored = Keychain.get(licenseKey).flatMap { License(token: $0, server: AccountAPI.server) }
        license = stored
        phase = Keychain.get(sessionKey) == nil ? .signedOut : .signedIn
        applyPlan()
        // Раз в 6 часов: свежий токен (он живёт 14 дней) и новости вроде «пустили в бету».
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
        Task { await refresh() }
    }

    func sendCode(to email: String) async {
        let email = email.trimmingCharacters(in: .whitespaces).lowercased()
        guard !email.isEmpty else { return }
        await run {
            try await self.pinServerKey()
            let _: AccountAPI.Empty = try await AccountAPI.call("POST", "v1/auth/request", body: ["email": email])
            self.phase = .codeSent(email: email)
        }
    }

    func verify(code: String) async {
        guard case .codeSent(let email) = phase else { return }
        await run {
            let me: AccountAPI.Me = try await AccountAPI.call("POST", "v1/auth/verify", body: [
                "email": email, "code": code.trimmingCharacters(in: .whitespaces),
                "name": self.profiles?.current.name ?? "", "device": AccountAPI.deviceName, "platform": "macos",
                "appVersion": AccountAPI.appVersion, "osVersion": AccountAPI.osVersion,
            ])
            if let token = me.token { Keychain.set(token, for: self.sessionKey) }
            self.phase = .signedIn
            self.store(me.license)
            if self.profiles?.current.email.isEmpty == true { self.profiles?.update { $0.email = me.user.email } }
        }
    }

    /// Вернуться к вводу почты, не дожидаясь кода.
    func changeEmail() {
        phase = .signedOut
        error = nil
    }

    func refresh() async {
        guard let token = Keychain.get(sessionKey) else { return }
        do {
            try await pinServerKey()
            let me: AccountAPI.Me = try await AccountAPI.call("GET", "v1/me", token: token)
            store(me.license)
        } catch let e as AccountAPI.Failure where e.status == 401 || e.status == 403 {
            // Сеанс завершили в админке или аккаунт заблокирован.
            forget()
            error = e.status == 403 ? e.message : "Сеанс завершён — войдите заново"
        } catch {
            // Нет сети — живём на сохранённом токене до его exp.
            applyPlan()
        }
    }

    func applyBeta(comment: String) async {
        guard let token = Keychain.get(sessionKey) else { return }
        await run {
            let _: AccountAPI.BetaStatus = try await AccountAPI.call("POST", "v1/beta/apply",
                body: ["platform": "macos", "comment": comment.trimmingCharacters(in: .whitespacesAndNewlines)], token: token)
            await self.refresh()
        }
    }

    func signOut() async {
        if let token = Keychain.get(sessionKey) {
            let _: AccountAPI.Empty? = try? await AccountAPI.call("POST", "v1/auth/logout", token: token)
        }
        forget()
        if License.embeddedKey == nil { License.unpin(AccountAPI.server) }
    }

    // MARK: -

    private func forget() {
        Keychain.delete(sessionKey)
        Keychain.delete(licenseKey)
        license = nil
        phase = .signedOut
        applyPlan()
    }

    private func store(_ token: String) {
        guard let l = License(token: token, server: AccountAPI.server) else {
            error = "Сервер прислал подписку, которую не удалось проверить"
            return
        }
        Keychain.set(token, for: licenseKey)
        license = l
        error = nil
        applyPlan()
    }

    private func applyPlan() {
        let plan: Profile.Plan = license?.isPro == true ? .pro : .free
        if let profiles, profiles.current.id == profileID, profiles.current.plan != plan { profiles.update { $0.plan = plan } }
    }

    /// Без вшитого ключа (разработка, свой сервер) берём ключ у сервера при первом входе и закрепляем.
    private func pinServerKey() async throws {
        guard License.publicKey(for: AccountAPI.server) == nil else { return }
        let k: AccountAPI.PublicKey = try await AccountAPI.call("GET", "v1/license/public-key")
        License.pin(k.key, for: AccountAPI.server)
    }

    private func run(_ work: @escaping () async throws -> Void) async {
        busy = true
        error = nil
        defer { busy = false }
        do { try await work() } catch { self.error = error.localizedDescription }
    }
}
