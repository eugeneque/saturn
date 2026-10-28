import SwiftUI

/// Карточка аккаунта на странице Pro: вход по коду, запись на тестирование, состояние подписки.
struct AccountPanel: View {
    @EnvironmentObject var account: AccountCenter
    @State private var email = ""
    @State private var code = ""
    @State private var comment = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                MonoLabel("Аккаунт Saturn")
                Spacer()
                if account.busy { ProgressView().controlSize(.small) }
            }
            switch account.phase {
            case .signedOut: signIn
            case .codeSent(let to): enterCode(to)
            case .signedIn: signedIn
            }
            if let error = account.error {
                Text(error).font(Theme.text(12.5)).foregroundStyle(.red)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
    }

    private var signIn: some View {
        VStack(alignment: .leading, spacing: 10) {
            hint("Войдите по почте — так можно записаться на тестирование, а Pro будет работать на всех ваших Mac.")
            HStack {
                TextField("Почта", text: $email).textFieldStyle(.roundedBorder).frame(maxWidth: 300)
                    .onSubmit(sendCode)
                Button("Получить код", action: sendCode).buttonStyle(PrimaryButtonStyle())
                    .disabled(account.busy || !email.contains("@"))
            }
        }
    }

    private func enterCode(_ to: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            hint("Код отправлен на \(to). Он действует 10 минут.")
            HStack {
                TextField("Код из письма", text: $code).textFieldStyle(.roundedBorder).frame(maxWidth: 160)
                    .onSubmit(verify)
                Button("Войти", action: verify).buttonStyle(PrimaryButtonStyle())
                    .disabled(account.busy || code.trimmingCharacters(in: .whitespaces).count != 6)
                Button("Другая почта") { code = ""; account.changeEmail() }.buttonStyle(QuietButtonStyle())
            }
        }
    }

    private var signedIn: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(account.email.isEmpty ? "Аккаунт" : account.email).font(Theme.text(14, weight: .medium))
                    Text(Self.planLine(account.license)).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button("Обновить") { Task { await account.refresh() } }.buttonStyle(QuietButtonStyle())
                Button("Выйти") { Task { await account.signOut() } }.buttonStyle(QuietButtonStyle())
            }
            Rectangle().fill(Theme.line).frame(height: 1)
            beta
        }
    }

    @ViewBuilder
    private var beta: some View {
        switch account.beta {
        case "waiting":
            status("hourglass", "Заявка на тестирование отправлена", "Напишем на \(account.email), когда откроем доступ.")
        case "approved":
            status("checkmark.seal", "Вы в бете", "Спасибо, что тестируете Saturn. Ошибки и идеи — в ответ на любое наше письмо.")
        case "rejected":
            status("clock", "Пока не можем открыть доступ", "Мест в бете мало — напишем, как только они появятся.")
        default:
            VStack(alignment: .leading, spacing: 10) {
                Text("Тестирование").font(Theme.text(14, weight: .medium))
                hint("Saturn в закрытой бете. Расскажите, чем будете пользоваться, — мы откроем доступ и подключим Pro.")
                TextField("Что хотите попробовать (необязательно)", text: $comment, axis: .vertical)
                    .textFieldStyle(.roundedBorder).lineLimit(2...4).frame(maxWidth: 520)
                Button("Записаться на тестирование") { Task { await account.applyBeta(comment: comment) } }
                    .buttonStyle(PrimaryButtonStyle()).disabled(account.busy)
            }
        }
    }

    private func status(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).frame(width: 32, height: 32).background(Circle().fill(Theme.bg))
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Theme.text(14, weight: .medium))
                hint(text)
            }
        }
    }

    private func hint(_ s: String) -> some View {
        Text(s).font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
    }

    private func sendCode() {
        guard email.contains("@"), !account.busy else { return }
        Task { await account.sendCode(to: email) }
    }

    private func verify() {
        guard !account.busy else { return }
        Task {
            await account.verify(code: code)
            if account.phase == .signedIn { code = "" }
        }
    }

    static func planLine(_ license: License?) -> String {
        guard let license else { return "Бесплатный план" }
        if license.isPro {
            guard let until = license.until else { return "Saturn Pro бессрочно" }
            return "Saturn Pro до " + until.formatted(.dateTime.day().month(.wide).year())
        }
        if license.payload.plan == "pro" && !license.isFresh { return "Pro не подтверждён — нужна сеть" }
        return "Бесплатный план"
    }
}
