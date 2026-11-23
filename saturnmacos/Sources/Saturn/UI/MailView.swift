import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// Что открыто в левой колонке: «Входящие» (все или одного ящика) или локальная папка.
private enum MailBox: Hashable {
    case inbox(String?)
    case folder(String)
}

/// Окно ввода названия папки: новая (и, возможно, сразу переложить туда письмо) или переименование.
private struct FolderPrompt: Identifiable {
    var id: String { rename ?? "new" }
    var rename: String?
    var moving: Int64?
}

/// Какой ящик настраиваем и надо ли сразу проверить соединение.
private struct MailboxEdit: Identifiable {
    let id: String
    var test = false
}

/// Почта: ящики и папки слева, список писем, письмо справа.
struct MailView: View {
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @State private var box: MailBox = .inbox(nil)
    @State private var query = ""
    @State private var adding = false
    @State private var prompt: FolderPrompt?
    @State private var folderName = ""
    @State private var remoteImages: Set<Int64> = []
    @State private var editing: MailboxEdit?

    private var visible: [MailMessage] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return mail.messages.filter { m in
            let inBox: Bool
            switch box {
            case .inbox(let account): inBox = m.folderId == nil && (account == nil || m.accountId == account)
            case .folder(let f): inBox = m.folderId == f
            }
            return inBox &&
                (q.isEmpty || m.subject.lowercased().contains(q) || m.fromDisplay.lowercased().contains(q) || m.snippet.lowercased().contains(q))
        }
    }

    private var isFolder: Bool {
        if case .folder = box { return true }
        return false
    }

    private var title: String {
        switch box {
        case .folder(let f): return mail.folders.first { $0.id == f }?.name ?? "Папка"
        case .inbox(let a?): return mail.accounts.first { $0.id == a }.map { ($0.icon.isEmpty ? "" : $0.icon + " ") + $0.displayName } ?? "Почта"
        case .inbox(nil): return "Почта"
        }
    }

    private func unread(_ match: (MailMessage) -> Bool) -> Int? {
        mail.messages.filter { !$0.seen && match($0) }.count.nonZero
    }

    var body: some View {
        if mail.accounts.isEmpty {
            emptyState
        } else {
            HStack(spacing: 0) {
                accountsColumn.frame(width: 220)
                Rectangle().fill(Theme.line).frame(width: 1)
                listColumn.frame(width: 360)
                Rectangle().fill(Theme.line).frame(width: 1)
                reader.frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .sheet(isPresented: $adding) { AddMailSheet() }
            .sheet(item: $editing) { e in
                if let a = mail.accounts.first(where: { $0.id == e.id }) { MailboxSheet(account: a, testOnOpen: e.test) }
            }
            .alert(prompt?.rename == nil ? "Новая папка" : "Переименовать папку", isPresented: Binding(
                get: { prompt != nil }, set: { if !$0 { prompt = nil } }
            ), presenting: prompt) { p in
                TextField("Название", text: $folderName)
                Button(p.rename == nil ? "Создать" : "Сохранить") { commit(p) }
                Button("Отмена", role: .cancel) {}
            } message: { _ in
                Text("Папки живут только в Artifact — на сервере письма остаются во «Входящих».")
            }
        }
    }

    private func askFolder(rename: MailFolder? = nil, moving: Int64? = nil) {
        folderName = rename?.name ?? ""
        prompt = FolderPrompt(rename: rename?.id, moving: moving)
    }

    private func commit(_ p: FolderPrompt) {
        if let id = p.rename {
            mail.renameFolder(id, to: folderName)
        } else if let id = mail.createFolder(folderName), let m = p.moving {
            mail.move([m], to: id)
        }
    }

    // MARK: - Пусто

    private var emptyState: some View {
        ScrollView {
            VStack(spacing: 26) {
                Moment(corners: ("Миртек", "Яндекс", "IMAP")) {
                    VStack(spacing: 12) {
                        Image(systemName: "envelope.open").font(.system(size: 30, weight: .light)).foregroundStyle(.white)
                        SerifTitle("Вся почта —", italic: "в одном месте.", size: 36).foregroundStyle(.white)
                        Text("Подключите несколько адресов: письма из всех ящиков соберутся в единый список.")
                            .font(Theme.text(13.5)).foregroundStyle(.white.opacity(0.6))
                    }
                    .padding(40)
                }
                .frame(height: 300)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
                    ForEach(MailProvider.allCases) { p in
                        Button { adding = true } label: { ProviderTile(provider: p) }.buttonStyle(.plain)
                    }
                }
                Button("Подключить почту") { adding = true }.buttonStyle(PrimaryButtonStyle())
            }
            .padding(40)
            .frame(maxWidth: 900)
            .frame(maxWidth: .infinity)
        }
        .sheet(isPresented: $adding) { AddMailSheet() }
    }

    // MARK: - Колонки

    private var accountsColumn: some View {
        VStack(alignment: .leading, spacing: 2) {
            MonoLabel("Ящики").padding(.horizontal, 9).padding(.top, 16).padding(.bottom, 6)
            SidebarRow(symbol: "tray.2", title: "Все входящие", count: unread { $0.folderId == nil },
                       selected: box == .inbox(nil)) { box = .inbox(nil) }
                .modifier(MailDrop { mail.move($0, to: nil) })
            ForEach(mail.accounts) { a in
                SidebarRow(symbol: a.provider.symbol, title: a.displayName,
                           count: unread { $0.accountId == a.id && $0.folderId == nil },
                           tint: a.error.isEmpty ? nil : .red, emoji: a.icon, dot: a.tag?.color,
                           selected: box == .inbox(a.id)) { box = .inbox(a.id) }
                    .help([a.name.isEmpty ? nil : a.email,
                           a.error.isEmpty ? a.lastSync.map { "Обновлено \($0.formatted(.relative(presentation: .named)))" } : a.error]
                        .compactMap { $0 }.joined(separator: "\n"))
                    .modifier(MailDrop { mail.move($0, to: nil) })
                    .contextMenu { accountMenu(a) }
            }
            HStack {
                MonoLabel("Папки")
                Spacer()
                Button { askFolder() } label: { Image(systemName: "plus") }
                    .buttonStyle(IconButtonStyle()).help("Новая папка")
            }
            .padding(.leading, 9).padding(.top, 18).padding(.bottom, 2)
            if mail.folders.isEmpty {
                Text("Создайте папку и перетащите в неё письма — они уйдут из «Входящих» только в Artifact.")
                    .font(Theme.text(11.5)).foregroundStyle(Theme.faint).padding(.horizontal, 9)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ScrollView {
                VStack(spacing: 2) {
                    ForEach(mail.folders) { f in
                        SidebarRow(symbol: box == .folder(f.id) ? "folder.fill" : "folder", title: f.name,
                                   count: unread { $0.folderId == f.id }, selected: box == .folder(f.id)) { box = .folder(f.id) }
                            .modifier(MailDrop { mail.move($0, to: f.id) })
                            .contextMenu {
                                Button("Переименовать…") { askFolder(rename: f) }
                                Button("Удалить папку", role: .destructive) {
                                    mail.deleteFolder(f.id)
                                    if box == .folder(f.id) { box = .inbox(nil) }
                                }
                            }
                    }
                }
            }
            Spacer(minLength: 0)
            if let a = mail.accounts.first(where: { !$0.error.isEmpty }) {
                Text("\(a.email): \(a.error)").font(Theme.text(11.5)).foregroundStyle(.red).padding(.horizontal, 9).lineLimit(3)
            }
            HStack {
                Button { adding = true } label: { Label("Ящик", systemImage: "plus") }.buttonStyle(QuietButtonStyle())
                Spacer()
                Button { mail.syncAll() } label: {
                    Image(systemName: "arrow.clockwise").rotationEffect(.degrees(mail.syncing.isEmpty ? 0 : 180))
                }
                .buttonStyle(IconButtonStyle())
                .help("Проверить почту")
            }
            .padding(.horizontal, 6).padding(.bottom, 12)
        }
        .padding(.horizontal, 8)
        .background(Theme.sidebar)
    }

    private var listColumn: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    SerifTitle(title, size: 28).lineLimit(1)
                    Spacer()
                    if !mail.syncing.isEmpty { ProgressView().controlSize(.small) }
                }
                SearchField(text: $query, prompt: "Поиск по письмам")
            }
            .padding(16)
            Rectangle().fill(Theme.line).frame(height: 1)
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(visible) { m in
                        MailRow(message: m, account: mail.accounts.first { $0.id == m.accountId }, selected: mail.selected == m.id)
                            .onTapGesture { mail.selected = m.id; mail.markSeen(m.id) }
                            .draggable(String(m.id))
                            .contextMenu { moveMenu(m) }
                    }
                }
                .padding(8)
            }
            .overlay {
                if visible.isEmpty {
                    Text(!mail.syncing.isEmpty ? "Загружаю письма…" : isFolder && query.isEmpty ? "Перетащите сюда письма" : "Писем нет").font(Theme.text(13)).foregroundStyle(Theme.muted)
                }
            }
        }
        .background(Theme.bg)
    }

    @ViewBuilder
    private func accountMenu(_ a: MailAccount) -> some View {
        Button("Настроить ящик…") { editing = MailboxEdit(id: a.id) }
        Button("Переименовать…") { editing = MailboxEdit(id: a.id) }
        Menu("Цветовая метка") {
            ForEach(MailTag.allCases) { t in
                Toggle(isOn: Binding(get: { a.tag == t }, set: { mail.setTag(a.id, $0 ? t : nil) })) {
                    Label { Text(t.title) } icon: { Image(nsImage: Self.dot(t)) }
                }
            }
            if a.tag != nil {
                Divider()
                Button("Без метки") { mail.setTag(a.id, nil) }
            }
        }
        Divider()
        Button("Проверить соединение") { editing = MailboxEdit(id: a.id, test: true) }
        Button("Обновить") { mail.sync(a.id) }
        Divider()
        Button("Отключить ящик", role: .destructive) { mail.remove(a.id); if box == .inbox(a.id) { box = .inbox(nil) } }
    }

    /// Цветной кружок для пункта меню: SwiftUI-фигуры в NSMenu не рисуются, нужна картинка.
    private static func dot(_ tag: MailTag) -> NSImage {
        let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
            NSColor(tag.color).setFill()
            NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
            return true
        }
        image.isTemplate = false
        return image
    }

    @ViewBuilder
    private func moveMenu(_ m: MailMessage) -> some View {
        Menu("Переместить в папку") {
            ForEach(mail.folders.filter { $0.id != m.folderId }) { f in
                Button(f.name) { mail.move([m.id], to: f.id) }
            }
            if !mail.folders.isEmpty { Divider() }
            Button("Новая папка…") { askFolder(moving: m.id) }
        }
        if m.folderId != nil {
            Button("Вернуть во «Входящие»") { mail.move([m.id], to: nil) }
        }
        Divider()
        Button("Сохранить страницей") { saveToPage(m) }
    }

    @ViewBuilder
    private var reader: some View {
        if let m = mail.messages.first(where: { $0.id == mail.selected }) {
            let content = mail.contents[m.id]
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        MonoLabel(m.date.formatted(.dateTime.day().month(.wide).year().hour().minute()))
                        if let f = mail.folders.first(where: { $0.id == m.folderId }) {
                            Label(f.name, systemImage: "folder").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        }
                    }
                    Text(m.subject).font(Theme.display(28)).tracking(-0.6).textSelection(.enabled).lineLimit(3)
                    HStack(spacing: 10) {
                        Circle().fill(Theme.accent(.agent).opacity(0.15)).frame(width: 32, height: 32)
                            .overlay(Text(String(m.fromDisplay.prefix(1)).uppercased()).font(Theme.text(13, weight: .semibold)))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(m.fromDisplay).font(Theme.text(13.5, weight: .medium))
                            Text(m.fromAddr).font(Theme.text(12)).foregroundStyle(Theme.muted).textSelection(.enabled)
                        }
                        Spacer()
                        Menu { moveMenu(m) } label: { Label("В папку", systemImage: "folder") }
                            .menuStyle(.borderlessButton).fixedSize()
                            .help("Разложить письмо по папкам Artifact")
                        Button { saveToPage(m) } label: { Label("В страницу", systemImage: "doc.badge.plus") }
                            .buttonStyle(QuietButtonStyle())
                            .help("Сохранить письмо страницей в базе")
                    }
                    if let files = content?.attachments, !files.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) { ForEach(files, id: \.self) { AttachmentChip(part: $0) } }
                        }
                    }
                    if let error = mail.contentErrors[m.id] {
                        Text(error).font(Theme.text(12)).foregroundStyle(Theme.muted)
                    }
                }
                .padding(.horizontal, 36).padding(.top, 30).padding(.bottom, 18)
                .frame(maxWidth: 860, alignment: .leading)
                Rectangle().fill(Theme.line).frame(height: 1)
                if let html = content?.renderedHTML {
                    let remote = remoteImages.contains(m.id)
                    ZStack(alignment: .topTrailing) {
                        MailHTMLView(html: html, remote: remote)
                        if !remote, MailHTMLView.hasRemoteImages(html) {
                            Button { remoteImages.insert(m.id) } label: { Label("Показать картинки", systemImage: "photo") }
                                .buttonStyle(QuietButtonStyle())
                                .background(Capsule().fill(Theme.surface)).padding(12)
                                .help("Внешние картинки скрыты: по ним отправитель узнаёт, что письмо открыто")
                        }
                    }
                } else if content == nil && mail.loading.contains(m.id) && m.body.isEmpty {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        let text = content.map { $0.text.isEmpty ? m.body : $0.text } ?? m.body
                        Text(text.isEmpty ? m.snippet : text)
                            .font(Theme.text(14)).lineSpacing(3).textSelection(.enabled)
                            .frame(maxWidth: 760, alignment: .leading)
                            .padding(.horizontal, 36).padding(.vertical, 24)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .overlay(alignment: .topTrailing) {
                        if mail.loading.contains(m.id) { ProgressView().controlSize(.small).padding(14) }
                    }
                }
            }
            .task(id: m.id) { mail.loadContent(m.id) }
        } else {
            VStack(spacing: 6) {
                SerifTitle("Выберите", italic: "письмо", size: 24)
                Text("\(mail.messages.count) \(plural(mail.messages.count, "письмо", "письма", "писем")) из \(mail.accounts.count) \(plural(mail.accounts.count, "ящика", "ящиков", "ящиков"))")
                    .font(Theme.text(13)).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func saveToPage(_ m: MailMessage) {
        guard let space = library.spaces.first?.id else { return }
        let md = "> **От:** \(m.fromDisplay) <\(m.fromAddr)>, \(m.date.formatted(.dateTime.day().month().year().hour().minute()))\n\n" + m.body
        workspace.open(.page(library.createPage(space: space, folder: nil, title: m.subject, content: Blocks.json(Blocks.fromMarkdown(md)))))
    }
}

private extension Int {
    var nonZero: Int? { self == 0 ? nil : self }
}

/// Принимает перетащенные письма: подсвечивает строку и отдаёт их id.
private struct MailDrop: ViewModifier {
    let action: ([Int64]) -> Void
    @State private var targeted = false

    func body(content: Content) -> some View {
        content
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.accentColor, lineWidth: targeted ? 1.5 : 0))
            .dropDestination(for: String.self) { items, _ in
                let ids = items.compactMap(Int64.init)
                action(ids)
                return !ids.isEmpty
            } isTargeted: { targeted = $0 }
    }
}

/// Вложение: значок, имя и размер; по клику — сохранить.
private struct AttachmentChip: View {
    let part: MIME.Part
    @State private var hovering = false

    var body: some View {
        Button(action: save) {
            HStack(spacing: 7) {
                Image(nsImage: NSWorkspace.shared.icon(for: UTType(mimeType: part.type) ?? .data))
                    .resizable().frame(width: 18, height: 18)
                VStack(alignment: .leading, spacing: 0) {
                    Text(part.name).font(Theme.text(12, weight: .medium)).lineLimit(1)
                    Text(ByteCountFormatter.string(fromByteCount: Int64(part.data.count), countStyle: .file))
                        .font(Theme.mono(9.5)).foregroundStyle(Theme.faint)
                }
                Image(systemName: "arrow.down.circle").foregroundStyle(hovering ? Theme.ink : Theme.faint)
            }
            .padding(.horizontal, 10).frame(height: 38)
            .frame(maxWidth: 240)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(hovering ? Theme.hover : Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Theme.line))
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help("Сохранить «\(part.name)»")
    }

    private func save() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = part.name
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        if panel.runModal() == .OK, let url = panel.url { try? part.data.write(to: url) }
    }
}

/// HTML письма на белом «листе»: без скриптов, внешние картинки — только по кнопке, ссылки — в браузере.
private struct MailHTMLView: NSViewRepresentable {
    let html: String
    let remote: Bool

    static func hasRemoteImages(_ html: String) -> Bool {
        html.range(of: "(src|background)=[\"']?https?:|url\\(['\"]?https?:", options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Блокирует любые загрузки из сети. Компилируется один раз на запуск.
    @MainActor private static var blocker: WKContentRuleList?

    @MainActor private static func withBlocker(_ done: @escaping (WKContentRuleList?) -> Void) {
        if let blocker { return done(blocker) }
        let rules = #"[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}}]"#
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "saturn.mail.remote", encodedContentRuleList: rules) { list, _ in
            blocker = list
            done(list)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        let key = "\(remote)/\(html.hashValue)"
        guard context.coordinator.loaded != key else { return }
        context.coordinator.loaded = key
        Self.withBlocker { list in
            let rules = view.configuration.userContentController
            rules.removeAllContentRuleLists()
            // Без правила внешние картинки не грузим вовсе — лучше пустой лист, чем трекер.
            guard remote || list != nil else { return }
            if !remote, let list { rules.add(list) }
            view.loadHTMLString(Self.document(html), baseURL: nil)
        }
    }

    private static func document(_ html: String) -> String {
        """
        <!doctype html><html><head><meta charset="utf-8"><base target="_self">
        <style>
        html, body { margin: 0; background: #fff; color: #1d1d1f; }
        body { padding: 24px 36px; font: 14px/1.5 -apple-system, system-ui, sans-serif; overflow-wrap: break-word; }
        img { max-width: 100%; height: auto; }
        table { max-width: 100%; }
        blockquote { margin-left: 0; padding-left: 12px; border-left: 2px solid #ddd; color: #555; }
        </style></head><body>\(html)</body></html>
        """
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var loaded = ""

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            let url = action.request.url
            if action.navigationType == .linkActivated, let url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
                return decisionHandler(.cancel)
            }
            // Пускаем только сам документ письма: никаких переходов и автообновлений.
            decisionHandler(url == nil || url?.scheme == "about" ? .allow : .cancel)
        }
    }
}

private struct MailRow: View {
    let message: MailMessage
    let account: MailAccount?
    let selected: Bool
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 7) {
                Circle().fill(message.seen ? .clear : Color.accentColor).frame(width: 7, height: 7)
                Text(message.fromDisplay).font(Theme.text(13.5, weight: message.seen ? .regular : .semibold)).lineLimit(1)
                Spacer()
                Text(message.date, format: Calendar.current.isDateInToday(message.date)
                     ? .dateTime.hour().minute() : .dateTime.day().month(.abbreviated))
                    .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
            }
            Text(message.subject).font(Theme.text(13, weight: .medium)).lineLimit(1).padding(.leading, 14)
            Text(message.snippet).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(2).padding(.leading, 14)
            if let account {
                HStack(spacing: 5) {
                    if let tag = account.tag { Circle().fill(tag.color).frame(width: 6, height: 6) }
                    Text((account.icon.isEmpty ? "" : account.icon + " ") + account.displayName)
                        .font(Theme.mono(9.5)).foregroundStyle(Theme.faint).lineLimit(1)
                }
                .padding(.leading, 14)
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(selected ? Theme.selected : hovering ? Theme.hover : .clear))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

private struct ProviderTile: View {
    let provider: MailProvider
    var selected = false

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: provider.symbol).font(.system(size: 22)).foregroundStyle(Theme.ink.opacity(0.8))
            Text(provider.title).font(Theme.text(12.5, weight: .medium))
            if !provider.supported { Text("скоро").font(Theme.mono(9.5)).foregroundStyle(Theme.faint) }
        }
        .frame(maxWidth: .infinity).frame(height: 92)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(selected ? Theme.selected : Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(selected ? Theme.ink.opacity(0.5) : Theme.line))
        .opacity(provider.supported ? 1 : 0.55)
    }
}

/// Подключение ящика: сервис → адрес и пароль приложения → проверка входа.
struct AddMailSheet: View {
    @EnvironmentObject var mail: MailCenter
    @Environment(\.dismiss) private var dismiss
    @State private var provider: MailProvider
    @State private var email = ""
    @State private var password = ""
    @State private var host = ""
    @State private var port = "993"
    @State private var username = ""
    @State private var busy = false
    @State private var error: String?

    init(provider: MailProvider = .mirtek) {
        _provider = State(initialValue: provider)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Почта")
                SerifTitle("Подключить", italic: "ящик", size: 28)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                ForEach(MailProvider.allCases) { p in
                    Button { provider = p } label: { ProviderTile(provider: p, selected: provider == p) }
                        .buttonStyle(.plain).disabled(!p.supported)
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                field("Адрес", text: $email, prompt: provider.placeholder)
                    .onChange(of: email) { let g = MailProvider.guess(email); if g != .custom && g.supported { provider = g } }
                if provider == .custom {
                    HStack {
                        field("Сервер IMAP", text: $host, prompt: "imap.example.com")
                        field("Порт", text: $port, prompt: "993").frame(width: 90)
                    }
                    field("Логин", text: $username, prompt: "Обычно — адрес целиком")
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text(provider.passwordTitle).font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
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
                    Text("Пароль хранится в Связке ключей macOS, в базу Artifact он не попадает.").font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 10).fill(Theme.bg))
            if let error { Text(error).font(Theme.text(12)).foregroundStyle(.red) }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button { connect() } label: {
                    HStack(spacing: 6) { if busy { ProgressView().controlSize(.mini) }; Text(busy ? "Проверяю…" : "Подключить") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(busy || !email.contains("@") || password.isEmpty || (provider == .custom && host.isEmpty))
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
        let (h, p) = provider == .custom ? (host, Int(port) ?? 993) : provider.imap
        var user = provider == .custom && !username.isEmpty ? username : email
        if provider == .icloud, let local = email.split(separator: "@").first { user = String(local) }
        Task {
            do {
                // Пароли приложений часто копируют группами через пробел — пробелы в них не значимы.
                let secret = provider.passwordTitle == "Пароль" ? password : password.replacingOccurrences(of: " ", with: "")
                try await mail.add(email: email.trimmingCharacters(in: .whitespaces), name: "", provider: provider,
                                   host: h, port: p, username: user.trimmingCharacters(in: .whitespaces), password: secret)
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

/// Настройка ящика: эмодзи, название и метка, а ниже — параметры входа с проверкой соединения.
struct MailboxSheet: View {
    let account: MailAccount
    var testOnOpen = false
    @EnvironmentObject var mail: MailCenter
    @Environment(\.dismiss) private var dismiss
    @State private var icon = ""
    @State private var name = ""
    @State private var tag: MailTag?
    @State private var host = ""
    @State private var port = ""
    @State private var username = ""
    @State private var password = ""
    @State private var testing = false
    @State private var result: Result<Int, Error>?
    @FocusState private var iconFocused: Bool

    private static let suggestions = ["📮", "📬", "💼", "🏢", "🏠", "⭐️", "🔥", "🚀", "💰", "📦", "🛠️", "🎓", "❤️", "🌿", "🔒", "🧾"]

    private var serverChanged: Bool {
        host != account.imapHost || Int(port) != account.imapPort || username != account.username || !password.isEmpty
    }

    private var testedOK: Bool {
        if case .success = result { return true }
        return false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel(account.email)
                SerifTitle("Настройка", italic: "ящика", size: 28)
            }

            HStack(alignment: .top, spacing: 14) {
                VStack(spacing: 6) {
                    TextField("", text: $icon, prompt: Text(Image(systemName: account.provider.symbol)))
                        .textFieldStyle(.plain).font(.system(size: 30)).multilineTextAlignment(.center)
                        .focused($iconFocused)
                        .frame(width: 64, height: 64)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.bg))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
                        .onChange(of: icon) { if icon.count > 1, let last = icon.last { icon = String(last) } }
                    Button("Все эмодзи") { iconFocused = true; NSApp.orderFrontCharacterPalette(nil) }
                        .buttonStyle(.plain).font(Theme.text(11)).foregroundStyle(Theme.muted)
                }
                VStack(alignment: .leading, spacing: 10) {
                    field("Название", text: $name, prompt: account.email)
                    LazyVGrid(columns: Array(repeating: GridItem(.fixed(24), spacing: 4), count: 9), alignment: .leading, spacing: 4) {
                        ForEach(Self.suggestions, id: \.self) { e in
                            Button { icon = e } label: {
                                Text(e).font(.system(size: 15)).frame(width: 24, height: 24)
                                    .background(RoundedRectangle(cornerRadius: 6).fill(icon == e ? Theme.selected : .clear))
                            }
                            .buttonStyle(.plain)
                        }
                        Button { icon = "" } label: {
                            Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.muted)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain).help("Без эмодзи — значок сервиса")
                    }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Цветовая метка").font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                HStack(spacing: 10) {
                    Button { tag = nil } label: {
                        Circle().strokeBorder(Theme.line, lineWidth: 1.5).frame(width: 20, height: 20)
                            .overlay(Rectangle().fill(Theme.faint).frame(width: 1.5, height: 18).rotationEffect(.degrees(45)))
                            .padding(3)
                            .overlay(Circle().strokeBorder(tag == nil ? Theme.ink : .clear, lineWidth: 1.5))
                    }
                    .buttonStyle(.plain).help("Без метки")
                    ForEach(MailTag.allCases) { t in
                        Button { tag = t } label: {
                            Circle().fill(t.color).frame(width: 20, height: 20).padding(3)
                                .overlay(Circle().strokeBorder(tag == t ? Theme.ink : .clear, lineWidth: 1.5))
                        }
                        .buttonStyle(.plain).help(t.title)
                    }
                }
            }

            Rectangle().fill(Theme.line).frame(height: 1)

            VStack(alignment: .leading, spacing: 10) {
                MonoLabel("Подключение · \(account.provider.title)")
                HStack {
                    field("Сервер IMAP", text: $host, prompt: "imap.example.com")
                    field("Порт", text: $port, prompt: "993").frame(width: 90)
                }
                field("Логин", text: $username, prompt: account.email)
                VStack(alignment: .leading, spacing: 5) {
                    Text(account.provider.passwordTitle).font(Theme.text(12, weight: .medium)).foregroundStyle(Theme.muted)
                    SecureField("", text: $password, prompt: Text(mail.hasPassword(account.id) ? "Сохранён в Связке ключей — оставьте пустым" : "••••••••"))
                        .textFieldStyle(.plain).font(Theme.text(13.5))
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.bg))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                }
                HStack(spacing: 10) {
                    Button { test() } label: {
                        HStack(spacing: 6) {
                            if testing { ProgressView().controlSize(.mini) } else { Image(systemName: "bolt.horizontal") }
                            Text(testing ? "Проверяю…" : "Проверить соединение")
                        }
                    }
                    .buttonStyle(QuietButtonStyle())
                    .disabled(testing || host.isEmpty || Int(port) == nil)
                    status
                }
                if let last = account.lastSync, result == nil {
                    Text("Последняя синхронизация \(last.formatted(.relative(presentation: .named)))")
                        .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
            }

            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle()).keyboardShortcut(.cancelAction)
                Button { save() } label: {
                    HStack(spacing: 6) {
                        if testing { ProgressView().controlSize(.mini) }
                        Text(serverChanged && !testedOK ? "Проверить и сохранить" : "Сохранить")
                    }
                }
                .buttonStyle(PrimaryButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(testing || host.isEmpty || Int(port) == nil || username.isEmpty)
            }
        }
        .padding(26)
        .frame(width: 520)
        .background(Theme.surface)
        .onAppear {
            icon = account.icon
            name = account.name
            tag = account.tag
            host = account.imapHost
            port = String(account.imapPort)
            username = account.username
            if testOnOpen { test() }
        }
        .onChange(of: host) { result = nil }
        .onChange(of: port) { result = nil }
        .onChange(of: username) { result = nil }
        .onChange(of: password) { result = nil }
    }

    @ViewBuilder
    private var status: some View {
        switch result {
        case .success(let count):
            Label("Вход выполнен · \(count) \(plural(count, "письмо", "письма", "писем")) во «Входящих»", systemImage: "checkmark.circle.fill")
                .font(Theme.text(12)).foregroundStyle(.green)
        case .failure(let error):
            Label(error.localizedDescription, systemImage: "xmark.octagon.fill")
                .font(Theme.text(12)).foregroundStyle(.red).lineLimit(3).fixedSize(horizontal: false, vertical: true)
        case nil:
            if !account.error.isEmpty {
                Label(account.error, systemImage: "exclamationmark.triangle.fill")
                    .font(Theme.text(12)).foregroundStyle(.orange).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
        }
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

    @discardableResult
    private func check() async -> Bool {
        testing = true
        defer { testing = false }
        do {
            let count = try await mail.testConnection(account: account.id, host: host.trimmingCharacters(in: .whitespaces),
                                                      port: Int(port) ?? 993, username: username, password: password)
            result = .success(count)
            return true
        } catch {
            result = .failure(error)
            return false
        }
    }

    private func test() { Task { await check() } }

    /// Оформление сохраняем сразу, а новые параметры входа — только после удачной проверки.
    private func save() {
        Task {
            if serverChanged {
                if !testedOK { guard await check() else { return } }
                mail.reconfigure(account.id, host: host.trimmingCharacters(in: .whitespaces), port: Int(port) ?? 993,
                                 username: username, password: password)
            }
            mail.customize(account.id, name: name, icon: icon, tag: tag)
            dismiss()
        }
    }
}
