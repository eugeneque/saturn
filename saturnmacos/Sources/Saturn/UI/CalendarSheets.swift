import SwiftUI

/// «Подключите календарь к Artifact» — выбор сервиса, как окно календаря в Notion; дальше — форма выбранного сервиса.
struct ConnectCalendarSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var provider: CalendarProvider?

    var body: some View {
        if let provider {
            AddCalendarSheet(provider: provider)
        } else {
            chooser
        }
    }

    private var chooser: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                tile { ArtifactBrandMark(size: 28) }
                Image(systemName: "arrow.left.arrow.right").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.muted)
                tile {
                    Text("\(Calendar.current.component(.day, from: Date()))").font(.system(size: 20, weight: .bold)).padding(.top, 7)
                }
                .overlay(alignment: .top) { UnevenRoundedRectangle(topLeadingRadius: 12, topTrailingRadius: 12, style: .continuous).fill(Theme.ink).frame(height: 9) }
            }
            .padding(.bottom, 20)
            Text("Подключите календарь к Artifact").font(Theme.text(22, weight: .bold)).tracking(-0.4)
            Text("Встречи появятся в сайдбаре и на Главной, записи разговоров подпишутся названием события, а даты из заметок можно будет сверять с расписанием.")
                .font(Theme.text(13.5)).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: 360).padding(.top, 8).padding(.bottom, 22)
            VStack(spacing: 10) {
                ForEach([CalendarProvider.google, .icloud, .outlook, .yandex]) { p in
                    ChoiceButton(provider: p) { withAnimation(.easeOut(duration: 0.18)) { provider = p } }
                }
            }
            Button("Другой сервер CalDAV") { provider = .custom }
                .buttonStyle(.plain).font(Theme.text(12.5)).foregroundStyle(Theme.muted).padding(.top, 16)
        }
        .padding(.horizontal, 28).padding(.top, 36).padding(.bottom, 24)
        .frame(width: 460)
        .background(Theme.surface)
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: { Image(systemName: "xmark") }
                .buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction).help("Закрыть").padding(12)
        }
    }

    private func tile<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .foregroundStyle(Theme.ink)
            .frame(width: 48, height: 48)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.ink, lineWidth: 2))
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.ink).offset(x: 3, y: 3))
    }

    private struct ChoiceButton: View {
        let provider: CalendarProvider
        let action: () -> Void
        @State private var hovering = false

        var body: some View {
            Button(action: action) {
                ZStack {
                    HStack {
                        if let logo = provider.logo, let img = ConnectorIcons.image(logo) {
                            // Одноцветные знаки (как в «Приложениях») красятся в цвет сервиса.
                            let tint: Color? = provider == .icloud ? Color(hex: 0x3693F3) : provider == .yandex ? Color(hex: 0xFC3F1D) : nil
                            if let tint {
                                Image(nsImage: img).renderingMode(.template).resizable().scaledToFit().foregroundStyle(tint).frame(width: 20, height: 20)
                            } else {
                                Image(nsImage: img).resizable().scaledToFit().frame(width: 20, height: 20)
                            }
                        }
                        Spacer()
                    }
                    Text("Продолжить с \(provider == .google ? "Google" : provider == .yandex ? "Яндекс" : provider.title)")
                        .font(Theme.text(14.5, weight: .medium)).foregroundStyle(Theme.ink)
                }
                .padding(.horizontal, 16)
                .frame(height: 46)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(hovering ? Theme.hover : Theme.surface))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.line))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { hovering = $0 }
        }
    }
}

/// Подключение календаря: по CalDAV — адрес, пароль приложения и (для своего сервера) адрес сервера;
/// Google и Outlook — по секретной ссылке iCal.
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
                    Text(provider.isICS ? "Секретный адрес в формате iCal" : "Пароль приложения").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                    SecureField("", text: $password, prompt: Text(provider.isICS ? "https://…/basic.ics" : "••••••••"))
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
                    if let url = provider.helpURL { Link(provider.isICS ? "Открыть настройки календаря" : "Открыть страницу паролей", destination: url).font(Theme.text(12, weight: .medium)) }
                    Text(provider.isICS ? "Ссылка хранится в Связке ключей macOS, в базу Artifact она не попадает. Календарь только читается."
                         : "Пароль хранится в Связке ключей macOS, в базу Artifact он не попадает.")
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
        // Пароли приложений Яндекс и Apple показывают группами — пробелы в них не значимы.
        let secret = provider.isICS ? password.trimmingCharacters(in: .whitespacesAndNewlines) : password.replacingOccurrences(of: " ", with: "")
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
            Text(provider.isICS ? "Календарь читается по секретной ссылке iCal, она хранится в Связке ключей macOS. Встречи появятся в сайдбаре и на виджете «Календарь»."
                 : "Для входа нужен пароль приложения для календаря. Он хранится в Связке ключей macOS. Встречи появятся в сайдбаре и на виджете «Календарь».")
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
