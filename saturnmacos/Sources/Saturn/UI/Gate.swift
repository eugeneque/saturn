import SwiftUI

/// Корень главного окна. Без входа — экран входа,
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

/// Экран входа поверх космоса: логин и пароль.
struct GateView: View {
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var profiles: ProfileStore
    @AppStorage(AccountAPI.serverKey, store: AppPaths.defaults) private var server = ""
    @State private var login = ""
    @State private var password = ""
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
        .onAppear { if login.isEmpty { login = profiles.current.email } }
    }

    // MARK: - Тексты по состоянию

    private var heading: (String, String) {
        account.access == .unverified ? ("Нужна", "сеть") : ("Вход в", "Artifact")
    }

    private var subtitle: String {
        account.access == .unverified
            ? "Artifact не смог подтвердить доступ: давно не было связи с сервером. Подключитесь к интернету и повторите."
            : "Введите логин или почту и пароль. Нет доступа или забыли пароль — обратитесь к администратору."
    }

    // MARK: - Форма

    @ViewBuilder
    private var form: some View {
        switch account.access {
        case .signedOut:
            VStack(spacing: 10) {
                GateField(prompt: "Логин или почта", text: $login, onSubmit: signIn)
                GateField(prompt: "Пароль", text: $password, onSubmit: signIn, secure: true)
                Button(action: signIn) { busyLabel("Войти") }
                    .buttonStyle(GateButtonStyle())
                    .disabled(!canSignIn)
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

    /// Ошибка последнего запроса.
    @ViewBuilder
    private var notice: some View {
        if let error = account.error {
            Text(error)
                .font(Theme.text(13)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                .foregroundStyle(Color(hex: 0xFF9A8F))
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
            MonoLabel("Artifact", color: .white.opacity(0.5))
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
                .onSubmit { editServer = false; account.clearError() }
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

    private var canSignIn: Bool {
        !account.busy && !login.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    private func signIn() {
        guard canSignIn else { return }
        Task {
            await account.login(login, password: password)
            if account.phase == .signedIn { password = "" }
        }
    }
}

// MARK: - Элементы на тёмном

/// Поле ввода для «моментов»: полупрозрачное на космосе.
struct GateField: View {
    let prompt: String
    @Binding var text: String
    var onSubmit: () -> Void = {}
    /// Пароль: вводится точками. Фокус при появлении остаётся у логина.
    var secure = false
    @FocusState private var focused: Bool

    var body: some View {
        let label = Text(prompt).foregroundStyle(.white.opacity(0.32))
        Group {
            if secure { SecureField("", text: $text, prompt: label) } else { TextField("", text: $text, prompt: label) }
        }
            .textFieldStyle(.plain)
            .font(Theme.text(15))
            .foregroundStyle(.white)
            .textContentType(secure ? .password : .username)
            .focused($focused)
            .onSubmit(onSubmit)
            .padding(.horizontal, 14)
            .frame(height: 44)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(.white.opacity(focused ? 0.45 : 0.14)))
            .onAppear { if !secure { focused = true } }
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
