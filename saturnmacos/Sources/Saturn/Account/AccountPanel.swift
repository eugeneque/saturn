import SwiftUI

/// Карточка аккаунта на странице Pro: кто вошёл, подписка, бета. Вход — на экране `GateView`, до приложения.
struct AccountPanel: View {
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var profiles: ProfileStore

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                MonoLabel("Аккаунт Artifact")
                Spacer()
                if account.busy { ProgressView().controlSize(.small) }
            }
            HStack(spacing: 12) {
                ProfileAvatar(profile: profiles.current, size: 36)
                VStack(alignment: .leading, spacing: 3) {
                    Text(account.email.isEmpty ? "Аккаунт" : account.email).font(Theme.text(14, weight: .medium))
                    Text([profiles.current.nickname.map { "@" + $0 }, Self.planLine(account.license)].compactMap { $0 }.joined(separator: " · "))
                        .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button("Обновить") { Task { await account.refresh() } }.buttonStyle(QuietButtonStyle())
                Button("Выйти") { Task { await account.signOut() } }.buttonStyle(QuietButtonStyle())
            }
            Rectangle().fill(Theme.line).frame(height: 1)
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "checkmark.seal").font(.system(size: 15)).frame(width: 32, height: 32).background(Circle().fill(Theme.bg))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Вы в бете").font(Theme.text(14, weight: .medium))
                    Text("Спасибо, что тестируете Artifact. Ошибки и идеи — в ответ на любое наше письмо.")
                        .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let error = account.error {
                Text(error).font(Theme.text(12.5)).foregroundStyle(.red)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    static func planLine(_ license: License?) -> String {
        guard let license else { return "Бесплатный план" }
        if license.isPro {
            guard let until = license.until else { return "Artifact Pro бессрочно" }
            return "Artifact Pro до " + until.formatted(.dateTime.day().month(.wide).year())
        }
        if license.payload.plan == "pro" && !license.isFresh { return "Pro не подтверждён — нужна сеть" }
        return "Бесплатный план"
    }
}
