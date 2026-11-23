import SwiftUI

/// Приложения: каталог коннекторов — модели, почта, импорт и будущие интеграции.
struct AppsView: View {
    @EnvironmentObject var integrations: Integrations
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @State private var query = ""
    @State private var tab: Tab = .overview
    @State private var category: Connector.Category?
    @State private var opened: Connector?
    @State private var flow: ConnectorFlow?

    enum Tab: CaseIterable {
        case overview, all, connected, available

        var title: String {
            switch self {
            case .overview: return "Обзор"
            case .all: return "Все"
            case .connected: return "Подключено"
            case .available: return "Доступные"
            }
        }
    }

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: 3)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                SectionHeader(label: "Интеграции", title: "Приложения",
                              subtitle: "Подключите сервисы, чтобы Artifact мог работать с вашими данными: модели, почта и заметки из других приложений.")
                search
                filters
                if query.isEmpty && tab == .overview && category == nil {
                    section(title: "Популярные", symbol: "chart.line.uptrend.xyaxis", items: Connector.all.filter(\.popular)) {
                        tab = .all
                    }
                    ForEach(Connector.Category.allCases) { c in
                        section(title: c.title, symbol: c.symbol, items: Connector.all.filter { $0.category == c }) {
                            tab = .all
                            category = c
                        }
                    }
                } else if filtered.isEmpty {
                    Text(tab == .connected ? "Пока ничего не подключено." : "Ничего не найдено.")
                        .font(Theme.text(13)).foregroundStyle(Theme.muted)
                        .frame(maxWidth: .infinity).padding(.vertical, 60)
                } else {
                    grid(filtered)
                }
            }
            .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
            .frame(maxWidth: 1180, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .sheet(item: $opened) { ConnectorDetail(connector: $0) }
        .connectorFlows($flow)
    }

    private var search: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.muted)
            TextField("Поиск по всем коннекторам", text: $query).textFieldStyle(.plain).font(Theme.text(14))
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).foregroundStyle(Theme.faint)
            }
        }
        .padding(.horizontal, 14).frame(height: 42)
        .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
    }

    private var filters: some View {
        HStack(spacing: 8) {
            ForEach(Tab.allCases, id: \.self) { t in
                CategoryPill(title: t.title, selected: tab == t) { tab = t }
            }
            Spacer()
            Menu {
                Button("Все категории") { category = nil }
                Divider()
                ForEach(Connector.Category.allCases) { c in
                    Button { category = c } label: { Label(c.title, systemImage: c.symbol) }
                }
            } label: {
                Text(category?.title ?? "Все категории").font(Theme.text(12.5, weight: .medium))
            }
            .menuStyle(.borderlessButton).fixedSize().tint(Theme.ink)
            .padding(.horizontal, 12).frame(height: 29)
            .background(Capsule().fill(Theme.surface))
            .overlay(Capsule().strokeBorder(Theme.line))
        }
    }

    private var filtered: [Connector] {
        Connector.all.filter { c in
            guard category == nil || c.category == category else { return false }
            if !query.isEmpty, ![c.name, c.summary, c.developer].contains(where: { $0.localizedCaseInsensitiveContains(query) }) { return false }
            switch tab {
            case .connected: return isConnected(c)
            case .available: return c.available && !isConnected(c)
            case .overview, .all: return true
            }
        }
    }

    private func section(title: String, symbol: String, items: [Connector], showAll: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 7) {
                Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                Text(title).font(Theme.text(15, weight: .medium))
                Spacer()
                if items.count > 6 {
                    Button("Посмотреть все", action: showAll).buttonStyle(.plain)
                        .font(Theme.text(12.5, weight: .medium))
                }
            }
            .foregroundStyle(Theme.muted)
            grid(Array(items.prefix(6)))
        }
    }

    private func grid(_ items: [Connector]) -> some View {
        LazyVGrid(columns: columns, spacing: 14) {
            ForEach(items) { c in
                ConnectorCard(connector: c, connected: isConnected(c)) { opened = c } add: { start(c) }
            }
        }
    }

    private func isConnected(_ c: Connector) -> Bool { c.isConnected(integrations: integrations, mail: mail, calendars: calendars) }

    private func start(_ c: Connector) {
        switch c.kind {
        case .model(let p): flow = .model(p)
        case .mail(let p): flow = .mail(p)
        case .calendar(let p): flow = .calendar(p)
        case .markdown: if let space = MarkdownImport.run(into: library) { workspace.open(.space(space)) }
        case .upcoming: break
        }
    }
}

extension Connector {
    @MainActor
    func isConnected(integrations: Integrations, mail: MailCenter, calendars: CalendarCenter) -> Bool {
        switch kind {
        case .model(let p): return integrations.models.contains { $0.provider == p }
        case .mail(let p): return mail.accounts.contains { $0.provider == p }
        case .calendar(let p): return calendars.accounts.contains { $0.provider == p }
        case .markdown, .upcoming: return false
        }
    }
}

/// Какой мастер подключения открыть.
enum ConnectorFlow: Identifiable {
    case model(ModelProvider)
    case mail(MailProvider)
    case calendar(CalendarProvider)

    var id: String {
        switch self {
        case .model(let p): return "model." + p.rawValue
        case .mail(let p): return "mail." + p.rawValue
        case .calendar(let p): return "calendar." + p.rawValue
        }
    }
}

private extension View {
    func connectorFlows(_ flow: Binding<ConnectorFlow?>) -> some View {
        sheet(item: flow) { f in
            switch f {
            case .model(let p): ConnectModelSheet(provider: p)
            case .mail(let p): AddMailSheet(provider: p)
            case .calendar(let p): AddCalendarSheet(provider: p)
            }
        }
    }
}

/// Карточка каталога: логотип, название, описание и «+».
private struct ConnectorCard: View {
    let connector: Connector
    let connected: Bool
    let open: () -> Void
    let add: () -> Void
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 14) {
            ConnectorIcon(connector: connector, size: 50)
            VStack(alignment: .leading, spacing: 4) {
                ConnectorName(connector: connector, size: 15)
                Text(connector.summary).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                    .lineLimit(2, reservesSpace: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !connector.available {
                Chip(text: "Скоро", color: Theme.muted)
            } else if connected {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 16)).foregroundStyle(.green.opacity(0.8))
                    .help("Подключено")
            } else {
                Button(action: add) { Image(systemName: "plus").font(.system(size: 15, weight: .regular)) }
                    .buttonStyle(IconButtonStyle())
                    .help(connector.kind == .markdown ? "Импортировать" : "Подключить")
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 16)
        .background(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).fill(hovering ? Theme.hover : Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.line))
        .contentShape(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous))
        .onHover { hovering = $0 }
        .onTapGesture(perform: open)
        .opacity(connector.available ? 1 : 0.7)
    }
}

private struct ConnectorName: View {
    let connector: Connector
    var size: CGFloat

    var body: some View {
        HStack(spacing: 5) {
            Text(connector.name).font(Theme.text(size, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
            Image(systemName: "checkmark.seal.fill").font(.system(size: size * 0.72)).foregroundStyle(Theme.faint)
                .help("Проверенный коннектор")
        }
    }
}

// MARK: - Карточка коннектора

/// Подробности коннектора: обзор, ссылки, примеры и разрешения на действия.
private struct ConnectorDetail: View {
    @EnvironmentObject var integrations: Integrations
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    let connector: Connector
    @State private var flow: ConnectorFlow?
    @State private var toolQuery = ""
    @State private var expanded = true
    @State private var copied = false

    private var connected: Bool { connector.isConnected(integrations: integrations, mail: mail, calendars: calendars) }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.line).frame(height: 1)
            HStack(alignment: .top, spacing: 0) {
                overview.frame(width: 330)
                Rectangle().fill(Theme.line).frame(width: 1)
                ScrollView { details.padding(26) }
            }
        }
        .frame(width: 1040, height: 660)
        .background(Theme.surface)
        .connectorFlows($flow)
    }

    private var header: some View {
        HStack(spacing: 14) {
            ConnectorIcon(connector: connector, size: 48)
            VStack(alignment: .leading, spacing: 4) {
                ConnectorName(connector: connector, size: 19)
                Text(connector.about).font(Theme.text(13)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 20)
            actions
            Button {
                guard let link = connector.website ?? connector.docs else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(link, forType: .string)
                copied = true
            } label: { Image(systemName: copied ? "checkmark" : "link") }
                .buttonStyle(BorderedIconStyle())
                .disabled(connector.website == nil && connector.docs == nil)
                .help("Скопировать ссылку")
            Button { dismiss() } label: { Image(systemName: "xmark") }
                .buttonStyle(BorderedIconStyle())
                .keyboardShortcut(.cancelAction)
                .help("Закрыть")
        }
        .padding(.horizontal, 26).padding(.vertical, 20)
    }

    @ViewBuilder private var actions: some View {
        switch connector.kind {
        case .upcoming:
            Chip(text: "Скоро", color: Theme.muted)
        case .mail(let p) where !p.supported:
            Chip(text: "Скоро", color: Theme.muted)
        case .markdown:
            Button { importFolder() } label: { Label("Импортировать папку", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
        case .model(let p):
            if connected {
                Button("Отключить") { integrations.remove(provider: p) }.buttonStyle(QuietButtonStyle())
            }
            Button { flow = .model(p) } label: { Label(connected ? "Добавить модель" : "Добавить коннектор", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
        case .mail(let p):
            if connected {
                Button("Открыть почту") { dismiss(); workspace.open(.mail) }.buttonStyle(QuietButtonStyle())
            }
            Button { flow = .mail(p) } label: { Label(connected ? "Добавить ящик" : "Добавить коннектор", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
        case .calendar(let p):
            if connected {
                Button("Открыть дашборд") { dismiss(); workspace.open(.dashboard) }.buttonStyle(QuietButtonStyle())
            }
            Button { flow = .calendar(p) } label: { Label(connected ? "Добавить аккаунт" : "Добавить коннектор", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
        }
    }

    private var overview: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Обзор").font(Theme.text(14, weight: .medium)).padding(.bottom, 16)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(connector.overview, id: \.self) { line in
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "arrow.right.circle.fill").font(.system(size: 13)).foregroundStyle(Theme.faint)
                            .padding(.top, 2)
                        Text(line).font(Theme.text(13.5)).foregroundStyle(Theme.ink.opacity(0.88))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Spacer(minLength: 24)
            HStack(alignment: .top, spacing: 36) {
                let links = [("Сайт", "link", connector.website), ("Документация", "book", connector.docs),
                             ("Поддержка", "questionmark.circle", connector.support)]
                    .compactMap { t, s, u in u.flatMap(URL.init(string:)).map { (t, s, $0) } }
                if !links.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Ссылки").font(Theme.text(14, weight: .medium))
                        ForEach(links, id: \.0) { title, symbol, url in
                            Link(destination: url) { Label(title, systemImage: symbol).font(Theme.text(13.5)) }
                                .foregroundStyle(Theme.accent(.agent))
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 12) {
                    Text("Разработчик").font(Theme.text(14, weight: .medium))
                    Text(connector.developer).font(Theme.text(13.5)).foregroundStyle(Theme.muted)
                }
            }
        }
        .padding(26)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 30) {
            if !connector.examples.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Попробуйте").font(Theme.text(14, weight: .medium))
                    ForEach(connector.examples, id: \.self) { example in
                        HStack(spacing: 8) {
                            ConnectorIcon(connector: connector, size: 18)
                            Text(connector.name).font(Theme.text(13.5, weight: .semibold))
                            Text(example).font(Theme.text(13.5)).foregroundStyle(Theme.ink.opacity(0.85))
                        }
                        .padding(.horizontal, 12).frame(height: 38)
                        .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.bg))
                    }
                }
            }
            if case .model(let p) = connector.kind {
                if connected { models(p) }
                permissions(p)
            } else if case .mail(let p) = connector.kind, p.supported {
                Text(p.passwordTitle == "Пароль"
                     ? "Для входа нужен обычный пароль учётной записи. Он хранится в Связке ключей macOS."
                     : "Для входа нужен пароль приложения — его создают в настройках безопасности аккаунта. Пароль хранится в Связке ключей macOS.")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            } else if case .calendar(let p) = connector.kind {
                CalendarAccountsList(provider: p)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func models(_ p: ModelProvider) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Подключённые модели").font(Theme.text(14, weight: .medium))
            VStack(spacing: 0) {
                ForEach(Array(integrations.models.filter { $0.provider == p }.enumerated()), id: \.element.id) { i, m in
                    if i > 0 { Rectangle().fill(Theme.line).frame(height: 1) }
                    HStack(spacing: 10) {
                        Text(m.title).font(Theme.text(13.5, weight: .medium))
                        Spacer()
                        if integrations.defaultModel?.id == m.id {
                            Chip(text: "По умолчанию", color: .accentColor)
                        } else {
                            Button("Сделать основной") { integrations.setDefault(m.id) }.buttonStyle(QuietButtonStyle())
                        }
                        Button { integrations.remove(m.id) } label: { Image(systemName: "trash") }
                            .buttonStyle(IconButtonStyle()).help("Отключить")
                    }
                    .padding(.horizontal, 12).frame(height: 46)
                }
            }
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
        }
    }

    private func permissions(_ p: ModelProvider) -> some View {
        let tools = AIAction.allCases.filter {
            toolQuery.isEmpty || $0.title.localizedCaseInsensitiveContains(toolQuery) || $0.detail.localizedCaseInsensitiveContains(toolQuery)
        }
        let values = Set(AIAction.allCases.map { integrations.permission($0, for: p) })
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Управление разрешениями").font(Theme.text(14, weight: .medium))
                Spacer()
                SearchField(text: $toolQuery, prompt: "Поиск инструментов").frame(width: 240)
            }
            VStack(spacing: 0) {
                HStack {
                    Button { withAnimation(.easeOut(duration: 0.15)) { expanded.toggle() } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: expanded ? "chevron.down" : "chevron.right").font(.system(size: 10, weight: .semibold))
                                .frame(width: 10)
                            Text("Изменяющие страницу инструменты").font(Theme.text(13))
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).foregroundStyle(Theme.muted)
                    Spacer()
                    Menu {
                        ForEach(ToolPermission.allCases) { v in
                            Button(v.title) { for a in AIAction.allCases { integrations.setPermission(v, for: a, provider: p) } }
                        }
                    } label: {
                        Text(values.count == 1 ? values.first!.title : "Разные").font(Theme.text(12, weight: .medium))
                    }
                    .menuStyle(.borderlessButton).fixedSize().tint(Theme.ink)
                    .padding(.horizontal, 10).frame(height: 26)
                    .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Theme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.line))
                }
                .padding(.horizontal, 12).frame(height: 42)
                .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.bg))
                if expanded {
                    ForEach(tools) { a in
                        HStack(alignment: .center, spacing: 16) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(a.title).font(Theme.text(13.5))
                                    Image(systemName: "info.circle").font(.system(size: 11)).foregroundStyle(Theme.faint)
                                        .help(a.system)
                                }
                                Text(a.detail).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            PermissionPicker(value: Binding(get: { integrations.permission(a, for: p) },
                                                            set: { integrations.setPermission($0, for: a, provider: p) }))
                        }
                        .padding(.horizontal, 12).padding(.vertical, 12)
                        Rectangle().fill(Theme.line).frame(height: 1)
                    }
                }
            }
            Text("«Всегда спрашивать» — Artifact попросит подтверждение перед запуском. Отключённые действия не показываются в меню «Обработать» на странице.")
                .font(Theme.text(11.5)).foregroundStyle(Theme.faint).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func importFolder() {
        guard let space = MarkdownImport.run(into: library) else { return }
        dismiss()
        workspace.open(.space(space))
    }
}

/// Три положения разрешения в одну строку.
private struct PermissionPicker: View {
    @Binding var value: ToolPermission

    var body: some View {
        HStack(spacing: 2) {
            ForEach(ToolPermission.allCases) { v in
                let on = value == v
                Button { value = v } label: {
                    Text(v.title).font(Theme.text(11.5, weight: on ? .medium : .regular))
                        .foregroundStyle(on ? Theme.ink : Theme.muted)
                        .padding(.horizontal, 9).frame(height: 24)
                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? Theme.surface : .clear))
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(on ? Theme.line : .clear))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.bg))
        .fixedSize()
    }
}

/// Квадратная кнопка-иконка с рамкой — в шапке карточки коннектора.
private struct BorderedIconStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.ink)
            .frame(width: 32, height: 30)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous)
                .fill(configuration.isPressed ? Theme.hover : Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius - 2, style: .continuous).strokeBorder(Theme.line))
    }
}

private struct ConnectModelSheet: View {
    @EnvironmentObject var integrations: Integrations
    @Environment(\.dismiss) private var dismiss
    let provider: ModelProvider
    @State private var model = ""
    @State private var key = ""
    @State private var baseURL = ""
    @State private var available: [String] = []
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Модель")
                SerifTitle("Подключить", italic: provider.title, size: 28)
                Text(provider.subtitle).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            }
            if provider == .ollama {
                field("Адрес", text: $baseURL, prompt: "http://localhost:11434")
                HStack {
                    Button("Найти модели") { Task { available = await Integrations.ollamaModels(baseURL: baseURL) } }
                        .buttonStyle(QuietButtonStyle())
                    if !available.isEmpty { Text("Найдено: \(available.count)").font(Theme.text(12)).foregroundStyle(Theme.muted) }
                }
            }
            let choices = provider.models + available
            if !choices.isEmpty {
                Picker("Модель", selection: $model) {
                    ForEach(choices, id: \.self) { Text($0).tag($0) }
                }
                .pickerStyle(.menu)
            }
            field("Название модели", text: $model, prompt: provider == .openai ? "Например, из списка на platform.openai.com" : "llama3.2")
            if provider.needsKey {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Ключ API").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                    SecureField("", text: $key, prompt: Text(provider == .anthropic ? "sk-ant-…" : "sk-…"))
                        .textFieldStyle(.plain).font(Theme.text(13.5))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.bg))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                    Text("Ключ хранится в Связке ключей. Текст страницы уходит в облако только когда вы сами запускаете обработку.")
                        .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
            }
            if let error { Text(error).font(Theme.text(12)).foregroundStyle(.red) }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button { connect() } label: {
                    HStack(spacing: 6) { if busy { ProgressView().controlSize(.mini) }; Text(busy ? "Проверяю…" : "Подключить") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(busy || model.trimmingCharacters(in: .whitespaces).isEmpty || (provider.needsKey && key.isEmpty))
            }
        }
        .padding(26)
        .frame(width: 480)
        .background(Theme.surface)
        .onAppear { model = provider.models.first ?? "" }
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
        Task {
            do {
                try await integrations.add(provider: provider, model: model.trimmingCharacters(in: .whitespaces), key: key, baseURL: baseURL)
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}
