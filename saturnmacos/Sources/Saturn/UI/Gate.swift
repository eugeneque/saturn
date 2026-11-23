import SwiftUI

/// Корень главного окна. Artifact в закрытой бете: без одобренного аккаунта — экран входа,
/// при первом входе в профиль — онбординг, дальше — само приложение.
struct RootView: View {
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var profiles: ProfileStore

    var body: some View {
        Group {
            if account.access != .granted {
                GateView()
            } else if profiles.current.onboarded != true {
                OnboardingView().id(profiles.current.id)
            } else {
                AppShell()
            }
        }
        .frame(minWidth: 1040, minHeight: 640)
    }
}

/// Экран входа поверх космоса: почта → кнопка «Войти» в письме (или код из него); если доступа нет — почему и что делать.
struct GateView: View {
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var profiles: ProfileStore
    @AppStorage(AccountAPI.serverKey, store: AppPaths.defaults) private var server = ""
    @State private var email = ""
    @State private var code = ""
    @State private var editServer = false

    var body: some View {
        Moment(radius: 0) {
            VStack(spacing: 0) {
                topBar
                Spacer(minLength: 24)
                VStack(spacing: 26) {
                    ArtifactBrandMark(size: 78, color: .white)
                    VStack(spacing: 12) {
                        SerifTitle(heading.0, italic: heading.1, size: 46)
                            .foregroundStyle(.white)
                            .multilineTextAlignment(.center)
                        Text(subtitle)
                            .font(Theme.text(14.5)).foregroundStyle(.white.opacity(0.62))
                            .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: 440)
                    }
                    form.frame(width: 360)
                    notice.frame(maxWidth: 420)
                }
                Spacer(minLength: 24)
                bottomBar
            }
            .padding(.horizontal, 28).padding(.top, 14).padding(.bottom, 20)
        }
        .ignoresSafeArea()
        .onAppear { if email.isEmpty { email = profiles.current.email } }
    }

    // MARK: - Тексты по состоянию

    private var heading: (String, String) {
        switch account.access {
        case .denied(let beta) where beta == "waiting": return ("Заявка", "на проверке")
        case .denied(let beta) where beta == "rejected": return ("Пока", "без доступа")
        case .denied: return ("Нужна", "заявка")
        case .unverified: return ("Нужна", "сеть")
        default:
            if case .codeSent = account.phase { return ("Проверьте", "почту") }
            return ("Вход в", "Artifact")
        }
    }

    private var subtitle: String {
        switch account.access {
        case .denied(let beta) where beta == "waiting":
            return "Мы ещё не открыли доступ для \(account.email). Напишем на почту, как только это случится, — Artifact откроется сам."
        case .denied(let beta) where beta == "rejected":
            return "Мест в бете пока мало. Мы напишем на \(account.email), когда они появятся."
        case .denied:
            return "Для \(account.email) нет одобренной заявки. Оставьте её на сайте — мы рассмотрим и напишем."
        case .unverified:
            return "Artifact не смог подтвердить доступ: давно не было связи с сервером. Подключитесь к интернету и повторите."
        default:
            if case .codeSent(let to, _) = account.phase {
                return "Письмо ушло на \(to). Нажмите в нём «Войти» — здесь или на телефоне, — и Artifact откроется сам."
            }
            return "Artifact в закрытой бете. Войдите по почте, которую указали в заявке, — пришлём письмо для входа."
        }
    }

    // MARK: - Форма

    @ViewBuilder
    private var form: some View {
        switch account.access {
        case .signedOut:
            if case .codeSent(_, let at) = account.phase {
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small).environment(\.colorScheme, .dark)
                        Text("Ждём, когда вы нажмёте «Войти» в письме").font(Theme.text(13.5)).foregroundStyle(.white.opacity(0.75))
                    }
                    .frame(height: 40)
                    MonoLabel("или введите код из письма", color: .white.opacity(0.35)).padding(.top, 6)
                    GateField(prompt: "6 цифр", text: $code, onSubmit: verify, oneTimeCode: true)
                        // Код подставила macOS или вставили целиком — входим сразу.
                        .onChange(of: code) { if digits(code).count == 6 { verify() } }
                    Button(action: verify) { busyLabel("Войти по коду") }
                        .buttonStyle(GateButtonStyle(primary: false))
                        .disabled(account.busy || digits(code).count != 6)
                    HStack {
                        TimelineView(.periodic(from: .now, by: 1)) { ctx in
                            let left = Int((60 - ctx.date.timeIntervalSince(at)).rounded(.up))
                            Button(left > 0 ? "Ещё раз через \(left) с" : "Отправить ещё раз") { code = ""; sendCode() }
                                .buttonStyle(GateLinkStyle()).disabled(left > 0 || account.busy)
                        }
                        Spacer()
                        Button("Другая почта") { code = ""; account.changeEmail() }.buttonStyle(GateLinkStyle())
                    }
                }
            } else {
                VStack(spacing: 10) {
                    GateField(prompt: "you@example.com", text: $email, onSubmit: sendCode)
                    Button(action: sendCode) { busyLabel("Продолжить") }
                        .buttonStyle(GateButtonStyle())
                        .disabled(account.busy || !email.contains("@"))
                }
            }
        case .denied(let beta):
            VStack(spacing: 10) {
                if beta != "waiting" && beta != "rejected" {
                    Button { NSWorkspace.shared.open(AccountAPI.applyURL) } label: { Label("Оставить заявку", systemImage: "arrow.up.right") }
                        .buttonStyle(GateButtonStyle())
                }
                Button { Task { await account.refresh() } } label: { busyLabel("Проверить снова") }
                    .buttonStyle(GateButtonStyle(primary: beta == "waiting" || beta == "rejected"))
                Button("Войти с другой почтой") { Task { await account.signOut() } }.buttonStyle(GateLinkStyle())
            }
        case .unverified:
            VStack(spacing: 10) {
                Button { Task { await account.refresh() } } label: { busyLabel("Повторить") }.buttonStyle(GateButtonStyle())
                Button("Выйти") { Task { await account.signOut() } }.buttonStyle(GateLinkStyle())
            }
        case .granted:
            EmptyView()
        }
    }

    /// Ошибка последнего запроса. «Нет заявки» — с кнопкой на лендинг, «на проверке» — спокойным тоном.
    @ViewBuilder
    private var notice: some View {
        if let error = account.error {
            let calm = account.errorCode == "beta_waiting"
            VStack(spacing: 10) {
                Text(error)
                    .font(Theme.text(13)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    .foregroundStyle(calm ? .white.opacity(0.75) : Color(hex: 0xFF9A8F))
                if account.errorCode == "beta_none" {
                    Button { NSWorkspace.shared.open(AccountAPI.applyURL) } label: { Label("Оставить заявку на сайте", systemImage: "arrow.up.right") }
                        .buttonStyle(GateLinkStyle())
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(0.06)))
        }
    }

    private func busyLabel(_ title: String) -> some View {
        HStack(spacing: 8) {
            if account.busy { ProgressView().controlSize(.small).tint(Theme.space) }
            Text(title)
        }
    }

    // MARK: - Края

    private var topBar: some View {
        HStack {
            MonoLabel("Artifact · закрытая бета", color: .white.opacity(0.5))
            Spacer()
            Button { editServer.toggle() } label: {
                MonoLabel(AccountAPI.server.host ?? "сервер", color: .white.opacity(0.35))
            }
            .buttonStyle(.plain)
            .help("Сервер аккаунтов")
            .popover(isPresented: $editServer, arrowEdge: .bottom) { serverEditor }
        }
        .frame(height: 30)
        .padding(.leading, 64) // светофор окна
    }

    private var serverEditor: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Сервер аккаунтов").font(Theme.text(13, weight: .semibold))
            Text("Для разработки. Пусто — \(AccountAPI.defaultServer.absoluteString).")
                .font(Theme.text(12)).foregroundStyle(Theme.muted)
            TextField("https://…", text: $server).textFieldStyle(.roundedBorder).frame(width: 280)
                .onSubmit { editServer = false; account.changeEmail() }
        }
        .padding(14)
    }

    @ViewBuilder
    private var bottomBar: some View {
        let others = profiles.profiles.filter { $0.id != profiles.current.id }
        HStack {
            MonoLabel("Ask questions.", color: .white.opacity(0.35))
            Spacer()
            if !others.isEmpty {
                Menu {
                    ForEach(others) { p in Button(p.name) { profiles.switchTo(p.id) } }
                } label: {
                    Text("Профиль: \(profiles.current.name)").font(Theme.text(12)).foregroundStyle(.white.opacity(0.6))
                }
                .menuStyle(.borderlessButton).fixedSize()
                Spacer()
            }
            MonoLabel("Get answers.", color: .white.opacity(0.35))
        }
    }

    private func sendCode() {
        guard email.contains("@"), !account.busy else { return }
        Task { await account.sendCode(to: email) }
    }

    private func digits(_ s: String) -> String { s.filter(\.isNumber) }

    private func verify() {
        guard !account.busy, digits(code).count == 6 else { return }
        Task {
            await account.verify(code: digits(code))
            if account.phase == .signedIn { code = "" }
        }
    }
}

// MARK: - Элементы на тёмном

/// Поле ввода для «моментов»: полупрозрачное на космосе.
struct GateField: View {
    let prompt: String
    @Binding var text: String
    var onSubmit: () -> Void = {}
    /// Поле кода из письма: macOS предложит подставить его из Почты.
    var oneTimeCode = false
    @FocusState private var focused: Bool

    var body: some View {
        TextField("", text: $text, prompt: Text(prompt).foregroundStyle(.white.opacity(0.32)))
            .textFieldStyle(.plain)
            .font(Theme.text(15))
            .foregroundStyle(.white)
            .textContentType(oneTimeCode ? .oneTimeCode : nil)
            .focused($focused)
            .onSubmit(onSubmit)
            .padding(.horizontal, 14)
            .frame(height: 44)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(.white.opacity(focused ? 0.45 : 0.14)))
            .onAppear { focused = true }
    }
}

/// Кнопка на космосе: основная — светлая заливка, вторичная — контур.
struct GateButtonStyle: ButtonStyle {
    var primary = true
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.text(14, weight: .medium))
            .foregroundStyle(primary ? Theme.space : .white)
            .frame(maxWidth: .infinity)
            .frame(height: 44)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(primary ? Color(hex: 0xECEAE4) : .white.opacity(configuration.isPressed ? 0.1 : 0)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(.white.opacity(primary ? 0 : 0.22)))
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.8 : 1)
            .contentShape(Rectangle())
    }
}

struct GateLinkStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.text(13))
            .foregroundStyle(.white.opacity(configuration.isPressed ? 0.4 : 0.65))
            .padding(.vertical, 4)
            .contentShape(Rectangle())
    }
}
