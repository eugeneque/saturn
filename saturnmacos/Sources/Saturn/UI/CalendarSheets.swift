import SwiftUI

/// Подключение календаря по CalDAV: адрес, пароль приложения и (для своего сервера) адрес сервера.
struct AddCalendarSheet: View {
    @EnvironmentObject var calendars: CalendarCenter
    @Environment(\.dismiss) private var dismiss
    let provider: CalendarProvider
    @State private var email = ""
    @State private var password = ""
    @State private var server = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Календарь")
                SerifTitle("Подключить", italic: provider.title, size: 28)
            }
            VStack(alignment: .leading, spacing: 10) {
                field("Адрес", text: $email, prompt: provider.placeholder)
                if provider == .custom {
                    field("Сервер CalDAV", text: $server, prompt: "https://caldav.example.com/")
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text("Пароль приложения").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                    SecureField("", text: $password, prompt: Text("••••••••"))
                        .textFieldStyle(.plain).font(Theme.text(13.5))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.bg))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                }
            }
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "key").foregroundStyle(Theme.muted)
                VStack(alignment: .leading, spacing: 4) {
                    Text(provider.hint).font(Theme.text(12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    if let url = provider.helpURL { Link("Открыть страницу паролей", destination: url).font(Theme.text(12, weight: .medium)) }
                    Text("Пароль хранится в Связке ключей macOS, в базу Saturn он не попадает. Календарь только читается.")
                        .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 10).fill(Theme.bg))
            if let error { Text(error).font(Theme.text(12)).foregroundStyle(.red) }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button { connect() } label: {
                    HStack(spacing: 6) { if busy { ProgressView().controlSize(.mini) }; Text(busy ? "Ищу календари…" : "Подключить") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(busy || email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty
                          || (provider == .custom && server.isEmpty))
            }
        }
        .padding(26)
        .frame(width: 520)
        .background(Theme.surface)
    }

    private func field(_ title: String, text: Binding<String>, prompt: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
            TextField("", text: text, prompt: Text(prompt))
                .textFieldStyle(.plain).font(Theme.text(13.5))
                .padding(.horizontal, 10).frame(height: 32)
                .background(RoundedRectangle(cornerRadius: 8).fill(Theme.bg))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
        }
    }

    private func connect() {
        busy = true
        error = nil
        let address = email.trimmingCharacters(in: .whitespaces)
        // Пароли приложений Яндекс показывает группами — пробелы в них не значимы.
        let secret = password.replacingOccurrences(of: " ", with: "")
        Task {
            do {
                try await calendars.add(email: address, provider: provider,
                                        server: provider == .custom ? server.trimmingCharacters(in: .whitespaces) : provider.server,
                                        password: secret)
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

/// Подключённые аккаунты в карточке коннектора: когда обновлялись, ошибка, «Обновить» и «Отключить».
struct CalendarAccountsList: View {
    @EnvironmentObject var calendars: CalendarCenter
    let provider: CalendarProvider

    var body: some View {
        let accounts = calendars.accounts.filter { $0.provider == provider }
        VStack(alignment: .leading, spacing: 10) {
            if !accounts.isEmpty {
                Text("Подключено").font(Theme.text(14, weight: .medium))
                ForEach(accounts) { a in
                    HStack(spacing: 10) {
                        Image(systemName: provider.symbol).foregroundStyle(Theme.muted)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.email).font(Theme.text(13.5, weight: .medium))
                            Text(status(a)).font(Theme.text(11.5)).foregroundStyle(a.error.isEmpty ? Theme.muted : .red).lineLimit(2)
                        }
                        Spacer()
                        if calendars.syncing.contains(a.id) { ProgressView().controlSize(.small) }
                        Button("Обновить") { calendars.sync(a.id) }.buttonStyle(QuietButtonStyle())
                            .disabled(calendars.syncing.contains(a.id))
                        Button("Отключить") { calendars.remove(a.id) }.buttonStyle(QuietButtonStyle())
                    }
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.bg))
                }
            }
            Text("Для входа нужен пароль приложения для календаря. Он хранится в Связке ключей macOS. Встречи появятся на виджете «Календарь» на дашборде.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func status(_ a: CalendarAccount) -> String {
        if !a.error.isEmpty { return a.error }
        let count = calendars.events.filter { $0.accountId == a.id }.count
        guard let last = a.lastSync else { return "Синхронизация…" }
        return "\(count) " + plural(count, "событие", "события", "событий") + " на 8 недель · обновлено "
            + last.formatted(.relative(presentation: .named))
    }
}
