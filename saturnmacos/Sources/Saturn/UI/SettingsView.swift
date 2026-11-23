import AppKit
import ServiceManagement
import SwiftUI
import UniformTypeIdentifiers

enum SettingsSection: String, CaseIterable, Identifiable {
    case general, profile, saturn, ai, models, mail, mcp, privacy, subscription, about

    var id: String { rawValue }

    var title: String {
        switch self {
        case .general: return "Общее"
        case .profile: return "Профиль"
        case .saturn: return "Artifact"
        case .ai: return "Автоматизация и ИИ"
        case .models: return "Модели"
        case .mail: return "Почта"
        case .mcp: return "Агенты и MCP"
        case .privacy: return "Данные и приватность"
        case .subscription: return "Подписка"
        case .about: return "О приложении"
        }
    }

    var symbol: String {
        switch self {
        case .general: return "gearshape"
        case .profile: return "person.crop.circle"
        case .saturn: return "sparkles"
        case .ai: return "wand.and.stars"
        case .models: return "cpu"
        case .mail: return "envelope"
        case .mcp: return "point.3.connected.trianglepath.dotted"
        case .privacy: return "lock.shield"
        case .subscription: return "creditcard"
        case .about: return "info.circle"
        }
    }

    var group: String {
        switch self {
        case .general, .profile, .saturn, .ai: return "Предпочтения"
        case .models, .mail, .mcp: return "Подключения"
        case .privacy, .subscription, .about: return "Аккаунт"
        }
    }
}

enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark
    static let key = "saturn.appearance"
    var id: String { rawValue }
    var title: String { ["system": "Как в системе", "light": "Светлая", "dark": "Тёмная"][rawValue]! }

    @MainActor
    func apply() {
        switch self {
        case .system: NSApp.appearance = nil
        case .light: NSApp.appearance = NSAppearance(named: .aqua)
        case .dark: NSApp.appearance = NSAppearance(named: .darkAqua)
        }
    }
}

/// Настройки в духе референса: список разделов с поиском слева, строки «название — описание — контрол» справа.
struct SettingsView: View {
    @EnvironmentObject var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        HStack(spacing: 0) {
            // Между пунктами — воздух: длинные названия («Данные и приватность») не слипаются с соседями.
            VStack(alignment: .leading, spacing: 4) {
                SearchField(text: $search, prompt: "Поиск").padding(.bottom, 12)
                let visible = SettingsSection.allCases.filter { search.isEmpty || $0.title.localizedCaseInsensitiveContains(search) }
                ForEach(["Предпочтения", "Подключения", "Аккаунт"], id: \.self) { group in
                    let items = visible.filter { $0.group == group }
                    if !items.isEmpty {
                        MonoLabel(group).padding(.horizontal, 9).padding(.top, 16).padding(.bottom, 6)
                        ForEach(items) { s in
                            SidebarRow(symbol: s.symbol, title: s.title, selected: workspace.settingsSection == s) { workspace.settingsSection = s }
                        }
                    }
                }
                Spacer()
            }
            .padding(14)
            .frame(width: 240)
            .background(Theme.sidebar)
            Rectangle().fill(Theme.line).frame(width: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(workspace.settingsSection.title).font(Theme.display(28)).tracking(-0.5).padding(.bottom, 20)
                    section(workspace.settingsSection)
                }
                .padding(.horizontal, 36).padding(.vertical, 30)
                .frame(maxWidth: 820, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay(alignment: .topTrailing) {
                Button { dismiss() } label: { Image(systemName: "xmark") }
                    .buttonStyle(IconButtonStyle())
                    .keyboardShortcut(.cancelAction)
                    .help("Закрыть")
                    .padding(16)
            }
        }
        .frame(width: 1040, height: 660)
        .background(Theme.surface)
    }

    @ViewBuilder
    private func section(_ s: SettingsSection) -> some View {
        switch s {
        case .general: GeneralSettings()
        case .profile: ProfileSettings()
        case .saturn: SaturnSettings()
        case .ai: AISettings()
        case .models: ModelSettings()
        case .mail: MailSettings()
        case .mcp: MCPSettings()
        case .privacy: PrivacySettings()
        case .subscription: SubscriptionSettings()
        case .about: AboutSettings()
        }
    }
}

/// Строка настройки: заголовок и пояснение слева, контрол справа, линия снизу.
struct SettingRow<Control: View>: View {
    let title: String
    var subtitle = ""
    @ViewBuilder var control: Control

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 24) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(Theme.text(14, weight: .medium))
                    if !subtitle.isEmpty {
                        Text(subtitle).font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer()
                control
            }
            .padding(.vertical, 16)
            Rectangle().fill(Theme.line).frame(height: 1)
        }
    }
}

struct SettingsGroup<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(Theme.text(15, weight: .semibold)).padding(.top, 32).padding(.bottom, 6)
            content
        }
    }
}

// MARK: - Разделы

private struct GeneralSettings: View {
    @AppStorage(Appearance.key) private var appearance = Appearance.system
    @State private var launchAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginError: String?

    var body: some View {
        SettingRow(title: "Тема", subtitle: "Светлая, тёмная или как в системе.") {
            Picker("", selection: $appearance) { ForEach(Appearance.allCases) { Text($0.title).tag($0) } }
                .labelsHidden().fixedSize()
                .onChange(of: appearance) { appearance.apply() }
        }
        SettingRow(title: "Открывать при входе", subtitle: loginError ?? "Artifact запустится вместе с macOS и сразу появится в вырезе.") {
            Toggle("", isOn: Binding(get: { launchAtLogin }, set: { on in
                do {
                    if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
                    launchAtLogin = on
                    loginError = nil
                } catch {
                    loginError = "Не получилось: \(error.localizedDescription)"
                }
            }))
            .toggleStyle(.switch).labelsHidden()
        }
        SettingRow(title: "Горячие клавиши", subtitle: "⌘T — новая вкладка, ⌘W — закрыть, ⌃Tab — следующая, «/» в редакторе — блоки.") { EmptyView() }
    }
}

private struct ProfileSettings: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var account: AccountCenter
    @State private var name = ""
    @State private var email = ""
    @State private var nickname = ""
    @State private var nicknameSaved = false
    @State private var newProfile = false
    @State private var pendingDelete: Profile?

    var body: some View {
        HStack(spacing: 16) {
            ProfileAvatar(profile: profiles.current, size: 56)
            VStack(alignment: .leading, spacing: 3) {
                Text(profiles.current.name).font(Theme.display(22))
                Text(profiles.current.email.isEmpty ? "Почта не указана" : profiles.current.email).font(Theme.text(13)).foregroundStyle(Theme.muted)
            }
        }
        .padding(.bottom, 10)
        SettingRow(title: "Аватар", subtitle: "Фото хранится только на этом Mac.") {
            HStack {
                Button("Выбрать фото…", action: pickPhoto).buttonStyle(QuietButtonStyle())
                if profiles.current.avatar != nil {
                    Button("Убрать") { profiles.setAvatar(nil) }.buttonStyle(QuietButtonStyle())
                }
            }
        }
        SettingRow(title: "Никнейм", subtitle: nicknameSaved ? "Сохранено" : account.error ?? "Ваш адрес в Artifact. Латиница, цифры, точка и подчёркивание.") {
            TextField("", text: $nickname, prompt: Text("nickname")).textFieldStyle(.roundedBorder).frame(width: 240)
                .onSubmit(saveNickname)
        }
        SettingRow(title: "Имя", subtitle: "Так Artifact обращается к вам на дашборде.") {
            TextField("", text: $name).textFieldStyle(.roundedBorder).frame(width: 240)
                .onSubmit { profiles.update { $0.name = name } }
        }
        SettingRow(title: "Почта", subtitle: "Для аккаунта и подписки. Не путать с подключёнными ящиками.") {
            TextField("", text: $email, prompt: Text("you@example.com")).textFieldStyle(.roundedBorder).frame(width: 240)
                .onSubmit { profiles.update { $0.email = email } }
        }
        SettingRow(title: "Цвет профиля") {
            HStack(spacing: 6) {
                ForEach(Paint.allCases.filter { $0 != .agent }) { p in
                    Button { profiles.update { $0.color = p.rawValue } } label: {
                        Circle().fill(Theme.accent(p)).frame(width: 18, height: 18)
                            .overlay(Circle().strokeBorder(Theme.ink.opacity(profiles.current.color == p.rawValue ? 0.8 : 0), lineWidth: 2).padding(-3))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        SettingsGroup(title: "Профили на этом Mac") {
            ForEach(profiles.profiles) { p in
                SettingRow(title: p.name, subtitle: p.id == profiles.current.id ? "Открыт сейчас" : "Свои пространства, почта и интеграции") {
                    HStack {
                        if p.id != profiles.current.id {
                            Button("Открыть") { profiles.switchTo(p.id) }.buttonStyle(QuietButtonStyle())
                            Button { pendingDelete = p } label: { Image(systemName: "trash") }.buttonStyle(IconButtonStyle())
                        }
                    }
                }
            }
            Button { newProfile = true } label: { Label("Новый профиль", systemImage: "plus") }
                .buttonStyle(QuietButtonStyle()).padding(.top, 14)
        }
        .onAppear(perform: load)
        .onChange(of: profiles.current.id) { load() }
        .sheet(isPresented: $newProfile) { NewProfileSheet() }
        .alert("Удалить профиль «\(pendingDelete?.name ?? "")»?", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button("Удалить", role: .destructive) { if let p = pendingDelete { profiles.delete(p.id) } }
            Button("Отмена", role: .cancel) {}
        } message: { Text("Все страницы, ящики и ключи этого профиля будут удалены.") }
    }

    private func load() {
        name = profiles.current.name
        email = profiles.current.email
        nickname = profiles.current.nickname ?? ""
        nicknameSaved = false
    }

    private func saveNickname() {
        let nick = nickname.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "@", with: "").lowercased()
        guard nick != profiles.current.nickname else { return }
        Task {
            if await account.saveProfile(name: profiles.current.name, nickname: nick) {
                profiles.update { $0.nickname = account.user?.nickname ?? nick }
                nickname = profiles.current.nickname ?? nick
                nicknameSaved = true
            }
        }
    }

    private func pickPhoto() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.message = "Фото для аватара"
        if panel.runModal() == .OK, let url = panel.url, let image = NSImage(contentsOf: url) { profiles.setAvatar(image) }
    }
}

private struct SaturnSettings: View {
    @EnvironmentObject var app: AppDelegate
    @AppStorage(AppDelegate.agentsKey) private var agents = true
    @AppStorage(MeetingRecorder.offerKey) private var offerMeetings = true

    var body: some View {
        SettingRow(title: "Маскот в шторке", subtitle: "Живёт над камерой: реагирует на агентов, музыку и встречи, открывает быстрые действия.") {
            Toggle("", isOn: Binding(get: { app.notchVisible }, set: { if $0 != app.notchVisible { app.toggleNotch() } }))
                .toggleStyle(.switch).labelsHidden()
        }
        SettingRow(title: "Реагировать на агентов",
                   subtitle: "Artifact следит за Claude Code и Codex только ради настроения — история никуда не сохраняется.") {
            Toggle("", isOn: $agents).toggleStyle(.switch).labelsHidden()
                .onChange(of: agents) { app.setAgentWatching(agents) }
        }
        SettingRow(title: "Предлагать запись встреч",
                   subtitle: "Когда начинается звонок в Телемосте, Zoom, Discord, Compass или Element, Artifact предложит записать его. Расшифровка — на устройстве, страница появится в пространстве «Встречи».") {
            Toggle("", isOn: $offerMeetings).toggleStyle(.switch).labelsHidden()
        }
        SettingsGroup(title: "Маскот") {
            MascotStudio().padding(.top, 10)
        }
    }
}

private struct ModelSettings: View {
    @EnvironmentObject var integrations: Integrations
    @EnvironmentObject var workspace: Workspace

    var body: some View {
        SettingRow(title: "Модель по умолчанию", subtitle: "Ей уходит обработка страниц из меню «Обработать».") {
            if integrations.models.isEmpty {
                Button("Подключить") { workspace.open(.apps) }.buttonStyle(QuietButtonStyle())
            } else {
                Picker("", selection: Binding(get: { integrations.defaultModel?.id ?? "" }, set: { integrations.setDefault($0) })) {
                    ForEach(integrations.models) { Text($0.title).tag($0.id) }
                }
                .labelsHidden().fixedSize()
            }
        }
        SettingRow(title: "Подключённые модели", subtitle: "\(integrations.models.count) · управлять — в «Приложениях».") {
            Button("Открыть") { workspace.open(.apps) }.buttonStyle(QuietButtonStyle())
        }
    }
}

private struct MailSettings: View {
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var workspace: Workspace

    var body: some View {
        SettingRow(title: "Проверка почты", subtitle: "Каждые 5 минут, пока Artifact запущен. Письма только читаются — на сервере ничего не меняется.") {
            Button("Проверить сейчас") { mail.syncAll() }.buttonStyle(QuietButtonStyle())
        }
        ForEach(mail.accounts) { a in
            SettingRow(title: a.email, subtitle: a.error.isEmpty ? a.provider.title : a.error) {
                Button("Отключить") { mail.remove(a.id) }.buttonStyle(QuietButtonStyle())
            }
        }
        Button { workspace.open(.mail) } label: { Label("Подключить ящик", systemImage: "plus") }
            .buttonStyle(QuietButtonStyle()).padding(.top, 14)
    }
}

private struct MCPSettings: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace

    var body: some View {
        SettingRow(title: "Доступ агентов", subtitle: "MCP-сервер Artifact отвечает агентам только когда включено.") {
            Toggle("", isOn: Binding(get: { library.setting("mcp.enabled") != "0" }, set: { library.setSetting("mcp.enabled", $0 ? "1" : "0") }))
                .toggleStyle(.switch).labelsHidden()
        }
        SettingRow(title: "Разрешить запись", subtitle: "Создание страниц и дописывание в существующие.") {
            Toggle("", isOn: Binding(get: { library.setting("mcp.write") == "1" }, set: { library.setSetting("mcp.write", $0 ? "1" : "0") }))
                .toggleStyle(.switch).labelsHidden()
        }
        SettingRow(title: "Подключить агента", subtitle: "Команды для Claude Code, Codex и Cursor.") {
            Button("Artifact MCP") { workspace.open(.mcp) }.buttonStyle(QuietButtonStyle())
        }
    }
}

private struct PrivacySettings: View {
    @EnvironmentObject var library: Library
    @State private var exported: String?

    var body: some View {
        SettingRow(title: "Где лежат данные", subtitle: library.directory.path) {
            Button("Показать в Finder") { NSWorkspace.shared.activateFileViewerSelecting([library.directory]) }.buttonStyle(QuietButtonStyle())
        }
        SettingRow(title: "Пароли и ключи", subtitle: "Пароли почты и ключи API хранятся в Связке ключей macOS, а не в базе.") { EmptyView() }
        SettingRow(title: "Экспорт в Markdown", subtitle: exported ?? "Все страницы профиля — папками, как в сайдбаре.") {
            Button("Экспортировать…") { export() }.buttonStyle(QuietButtonStyle())
        }
    }

    private func export() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Экспортировать сюда"
        guard panel.runModal() == .OK, let root = panel.url else { return }
        let fm = FileManager.default
        func safe(_ s: String) -> String { s.replacingOccurrences(of: "/", with: "–").replacingOccurrences(of: ":", with: "–") }
        for p in library.pages {
            var dir = root.appendingPathComponent(safe(library.space(p.spaceId)?.name ?? "Без пространства"))
            for f in library.path(of: p.folderId) { dir.appendPathComponent(safe(f.name)) }
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let md = "# \(p.displayTitle)\n\n" + Blocks.markdown(library.content(of: p.id))
            try? md.write(to: dir.appendingPathComponent(safe(p.displayTitle) + ".md"), atomically: true, encoding: .utf8)
        }
        exported = "Готово: \(library.pages.count) \(plural(library.pages.count, "страница", "страницы", "страниц")) в \(root.lastPathComponent)"
    }
}

private struct SubscriptionSettings: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    @AppStorage(AccountAPI.serverKey, store: AppPaths.defaults) private var server = ""

    var body: some View {
        SettingRow(title: "Аккаунт", subtitle: account.email) {
            Button("Выйти") { Task { await account.signOut() } }.buttonStyle(QuietButtonStyle())
        }
        SettingRow(title: "План", subtitle: AccountPanel.planLine(account.license)) {
            Button(profiles.current.plan == .pro ? "Управлять" : "Узнать о Pro") { workspace.open(.pro) }.buttonStyle(PrimaryButtonStyle())
        }
        SettingRow(title: "Сервер аккаунтов", subtitle: "Для разработки. Пусто — \(AccountAPI.defaultServer.absoluteString). После смены войдите заново.") {
            TextField("https://…", text: $server).textFieldStyle(.roundedBorder).frame(width: 240)
        }
    }
}

private struct AboutSettings: View {
    var body: some View {
        SettingRow(title: "Artifact", subtitle: "Версия \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev")") { EmptyView() }
        SettingRow(title: "Редактор", subtitle: "Editor.js и его плагины (Apache License 2.0), встроены в приложение и работают без сети.") { EmptyView() }
    }
}

// MARK: - Новый профиль

struct NewProfileSheet: View {
    @EnvironmentObject var profiles: ProfileStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var email = ""
    @State private var color = Paint.violet

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Профиль")
                SerifTitle("Новый", italic: "профиль", size: 28)
                Text("Отдельные пространства, почта, модели и подписка. Переключаться — в меню профиля в сайдбаре.")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            TextField("Имя", text: $name).textFieldStyle(.roundedBorder)
            TextField("Почта (необязательно)", text: $email).textFieldStyle(.roundedBorder)
            HStack(spacing: 6) {
                ForEach(Paint.allCases.filter { $0 != .agent }) { p in
                    Button { color = p } label: {
                        Circle().fill(Theme.accent(p)).frame(width: 20, height: 20)
                            .overlay(Circle().strokeBorder(Theme.ink.opacity(color == p ? 0.8 : 0), lineWidth: 2).padding(-3))
                    }
                    .buttonStyle(.plain)
                }
            }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button("Создать") {
                    profiles.create(name: name.trimmingCharacters(in: .whitespaces), email: email, color: color)
                    dismiss()
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(26)
        .frame(width: 420)
        .background(Theme.surface)
    }
}
