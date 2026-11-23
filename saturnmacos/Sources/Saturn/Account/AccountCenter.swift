import AppKit

/// Аккаунт Artifact у текущего профиля: вход по письму (кнопка или код) и подписка.
/// Artifact в закрытой бете: пока аккаунт не одобрен в админке, вместо приложения — экран входа (`GateView`).
/// Сеанс и токен подписки — в Связке ключей под "<профиль>/account.*". План профиля (`Profile.plan`)
/// и доступ выставляются только из проверенного токена: при старте, при смене профиля и при каждом обновлении.
@MainActor
final class AccountCenter: ObservableObject {
    enum Phase: Equatable { case signedOut, codeSent(email: String, at: Date), signedIn }

    /// Что показать вместо приложения, пока доступа нет.
    enum Access: Equatable {
        case granted
        /// Нужно войти: почта → кнопка в письме или код.
        case signedOut
        /// Вошли, но заявку ещё не одобрили или доступ закрыли (beta: waiting | rejected | none).
        case denied(beta: String)
        /// Токен устарел (больше 14 дней без сети) или его не удалось проверить.
        case unverified
    }

    @Published private(set) var phase: Phase = .signedOut
    @Published private(set) var license: License?
    /// Профиль на сервере (ник, имя) — приходит при входе и обновлении.
    @Published private(set) var user: AccountAPI.User?
    /// Только для `--snapshot-tasks`: подставить пользователя без входа.
    func previewUser(_ u: AccountAPI.User) { user = u }
    struct Invitation: Decodable, Identifiable {
        let id, spaceId, spaceName, senderName, senderEmail: String
        let created: Double
    }
    private struct InvitationList: Decodable { let invitations: [Invitation] }
    /// Ответ на ваш комментарий в обсуждении страницы (saturnadmin/src/discussion.ts).
    struct CommentReply: Decodable, Identifiable, Equatable {
        struct Actor: Decodable, Equatable { let id, name: String }
        let id, kind, pageId, pageTitle, commentId, preview: String
        let actor: Actor
        let created: Double
        var read: Bool
    }
    private struct CommentReplyList: Decodable { let notifications: [CommentReply] }
    @Published private(set) var commentReplies: [CommentReply] = []
    private var knownReplies: Set<String>?
    @Published private(set) var invitations: [Invitation] = []
    private var invitationTimer: Timer?
    @Published private(set) var busy = false
    @Published var error: String?
    /// Код последней ошибки сервера: по нему экран входа предлагает оставить заявку.
    @Published private(set) var errorCode: String?

    /// none | waiting | approved | rejected
    var beta: String { license?.payload.beta ?? "none" }
    var email: String { license?.payload.email ?? "" }

    var access: Access {
        guard phase == .signedIn else { return .signedOut }
        guard let license else { return .unverified }
        if license.payload.beta != "approved" { return .denied(beta: license.payload.beta) }
        return license.isFresh ? .granted : .unverified
    }

    private weak var profiles: ProfileStore?
    private var profileID = ""
    private var timer: Timer?
    /// Ждёт, пока в письме нажмут «Войти».
    private var pollTask: Task<Void, Never>?

    private var sessionKey: String { "\(profileID)/account.token" }
    private var licenseKey: String { "\(profileID)/account.license" }

    /// Сеанс для синхронизации данных с сервером — только с открытым доступом.
    var syncAuth: SyncCenter.Auth? {
        guard access == .granted, let token = Keychain.get(sessionKey), let user = license?.payload.sub else { return nil }
        return SyncCenter.Auth(token: token, user: user)
    }

    func attach(profiles: ProfileStore) {
        self.profiles = profiles
        profileID = profiles.current.id
        error = nil
        errorCode = nil
        user = nil
        invitations = []
        commentReplies = []
        knownReplies = nil
        stopPolling()
        let stored = Keychain.get(licenseKey).flatMap { License(token: $0, server: AccountAPI.server) }
        license = stored
        phase = Keychain.get(sessionKey) == nil ? .signedOut : .signedIn
        applyPlan()
        // Раз в 6 часов: свежий токен (он живёт 14 дней) и новости вроде «пустили в бету».
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
        invitationTimer?.invalidate()
        invitationTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refreshInvitations(); await self?.refreshCommentReplies() }
        }
        Task { await refresh(); await refreshInvitations(); await refreshCommentReplies() }
    }

    func sendCode(to email: String) async {
        let email = email.trimmingCharacters(in: .whitespaces).lowercased()
        guard !email.isEmpty else { return }
        await run {
            try await self.pinServerKey()
            let r: AccountAPI.LoginRequest = try await AccountAPI.call("POST", "v1/auth/request", body: [
                "email": email, "device": AccountAPI.deviceName, "platform": "macos",
            ])
            self.phase = .codeSent(email: email, at: Date())
            if let poll = r.poll { self.startPolling(poll) }
        }
    }

    func verify(code: String) async {
        guard case .codeSent(let email, _) = phase else { return }
        await run {
            let me: AccountAPI.Me = try await AccountAPI.call("POST", "v1/auth/verify", body: self.deviceFields.merging([
                "email": email, "code": code.trimmingCharacters(in: .whitespaces),
            ]) { $1 })
            self.signedIn(me)
        }
    }

    /// Вернуться к вводу почты, не дожидаясь письма.
    func changeEmail() {
        stopPolling()
        phase = .signedOut
        error = nil
        errorCode = nil
    }

    /// Раз в две секунды спрашиваем сервер, нажали ли кнопку в письме. Без сети — просто пробуем дальше.
    private func startPolling(_ poll: String) {
        stopPolling()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard let self, !Task.isCancelled, case .codeSent = self.phase else { return }
                do {
                    let r: AccountAPI.PollResult = try await AccountAPI.call("POST", "v1/auth/poll", body: self.deviceFields.merging(["poll": poll]) { $1 })
                    guard !Task.isCancelled, let me = r.me else { continue }
                    self.signedIn(me)
                    // Кнопку могли нажать на телефоне — показываем Artifact.
                    NSApp.activate()
                    return
                } catch let e as AccountAPI.Failure where e.status == 410 || e.status == 403 {
                    // Запросили новое письмо — этот опрос уже не нужен.
                    guard !Task.isCancelled else { return }
                    // Ссылка устарела или доступ закрыли — код из письма тоже не поможет, начинаем заново.
                    self.changeEmail()
                    self.error = e.message
                    self.errorCode = e.code
                    return
                } catch {}
            }
        }
    }

    private func stopPolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    private var deviceFields: [String: String] {
        ["device": AccountAPI.deviceName, "platform": "macos", "appVersion": AccountAPI.appVersion, "osVersion": AccountAPI.osVersion]
    }

    private func signedIn(_ me: AccountAPI.Me) {
        stopPolling()
        if let token = me.token { Keychain.set(token, for: sessionKey) }
        user = me.user
        phase = .signedIn
        store(me.license)
        if profiles?.current.email.isEmpty == true { profiles?.update { $0.email = me.user.email } }
    }

    /// Профиль из онбординга и настроек: имя и ник уходят на сервер (ник там уникален). true — сохранено.
    func saveProfile(name: String, nickname: String) async -> Bool {
        guard let token = Keychain.get(sessionKey) else {
            error = "Сеанс не найден — войдите заново"
            return false
        }
        var ok = false
        await run {
            let me: AccountAPI.Me = try await AccountAPI.call("POST", "v1/me/profile", body: ["name": name, "nickname": nickname], token: token)
            self.user = me.user
            self.store(me.license)
            ok = true
        }
        return ok
    }

    func refresh() async {
        guard let token = Keychain.get(sessionKey) else { return }
        do {
            try await pinServerKey()
            let me: AccountAPI.Me = try await AccountAPI.call("GET", "v1/me", token: token)
            user = me.user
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

    func refreshInvitations() async {
        guard let auth = syncAuth else { invitations = []; return }
        do {
            let result: InvitationList = try await AccountAPI.call("GET", "v1/w/invites", token: auth.token)
            guard syncAuth?.user == auth.user, syncAuth?.token == auth.token else { return }
            invitations = result.invitations
        } catch { /* Оставляем последний список до восстановления связи. */ }
    }

    /// Уведомления об ответах: новые непрочитанные — ещё и системным уведомлением.
    func refreshCommentReplies() async {
        guard let auth = syncAuth else { commentReplies = []; return }
        do {
            let result: CommentReplyList = try await AccountAPI.call("GET", "v1/w/notifications", token: auth.token)
            guard syncAuth?.user == auth.user, syncAuth?.token == auth.token else { return }
            if let known = knownReplies {
                let fresh = result.notifications.filter { !$0.read && !known.contains($0.id) }
                SystemNotice.post(fresh.count == 1
                    ? (fresh[0].actor.name + " ответил(а) на ваш комментарий", "«\(fresh[0].preview)» · \(fresh[0].pageTitle)")
                    : fresh.isEmpty ? nil : ("Новые ответы на ваши комментарии", "Ответов: \(fresh.count)"))
            }
            knownReplies = Set(result.notifications.map(\.id))
            if result.notifications != commentReplies { commentReplies = result.notifications }
        } catch { /* Оставляем последний список до восстановления связи. */ }
    }

    /// Отметить прочитанными: перечисленные или все.
    func markCommentRepliesRead(_ ids: [String]? = nil) {
        guard let auth = syncAuth else { return }
        let targets = commentReplies.filter { !$0.read && (ids?.contains($0.id) ?? true) }.map(\.id)
        guard !targets.isEmpty else { return }
        commentReplies = commentReplies.map { var r = $0; if targets.contains(r.id) { r.read = true }; return r }
        Task {
            let body: [String: Any] = ids.map { ["ids": $0] } ?? [:]
            _ = try? await AccountAPI.json("POST", "v1/w/notifications/read", body: body, token: auth.token)
        }
    }

    func respondToInvitation(_ id: String, accept: Bool) async throws {
        guard let auth = syncAuth else { throw AccountAPI.Failure(message: "Войдите в аккаунт Artifact", status: 401) }
        struct Response: Decodable { let ok: Bool }
        let _: Response = try await AccountAPI.call("POST", "v1/w/invites/\(id)/respond", body: ["action": accept ? "accept" : "decline"], token: auth.token)
        await refreshInvitations()
        if accept { NotificationCenter.default.post(name: .saturnInvitationAccepted, object: nil) }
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
        stopPolling()
        Keychain.delete(sessionKey)
        Keychain.delete(licenseKey)
        license = nil
        user = nil
        invitations = []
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
        errorCode = nil
        defer { busy = false }
        do {
            try await work()
        } catch {
            self.error = error.localizedDescription
            errorCode = (error as? AccountAPI.Failure)?.code
        }
    }
}
