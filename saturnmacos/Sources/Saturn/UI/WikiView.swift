import SwiftUI
import UniformTypeIdentifiers

/// Artifact Wiki в приложении — как в вебе (saturnweb/src/wiki.js): список вики проекта или пространства, главная вики
/// с поиском и фильтром по тегам, дерево разделов слева, статья из блоков и её правка. Ссылки на страницы вики —
/// [текст](wiki:id); у статьи видно, кто на неё ссылается. Данные — `WikiStore` (напрямую с сервером).
struct WikiRouteView: View {
    let route: Route
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @ObservedObject private var store = WikiStore.shared

    var body: some View {
        Group {
            if !store.loaded && account.syncAuth == nil {
                note("Вики хранится на сервере Artifact", "Войдите в аккаунт, чтобы читать и править вики.")
            } else if !store.loaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                switch route {
                case .wikis(let place): WikiHubView(placeID: place)
                case .wiki(let id): WikiShell(wikiID: id, pageID: nil)
                case .wikiPage(let id):
                    if let p = store.page(id) { WikiShell(wikiID: p.wikiId, pageID: id) } else { note("Страница вики удалена или недоступна", "") }
                default: EmptyView()
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let e = store.error {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle").foregroundStyle(Color(hex: 0xE0A21B))
                    Text(e).font(Theme.text(12.5))
                    Button { store.error = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(Theme.faint)
                }
                .padding(.horizontal, 14).frame(height: 34)
                .background(Capsule().fill(Theme.surface).shadow(color: .black.opacity(0.12), radius: 8, y: 2))
                .padding(.bottom, 16)
            }
        }
        .task(id: account.user?.id) {
            store.auth = { [weak account] in account?.syncAuth }
            store.me = { [weak account] in account?.user.map { ($0.id, $0.name.isEmpty ? $0.email : $0.name) } }
            await store.refresh(force: !store.loaded)
        }
        .task {
            // Правки соавторов: перечитываем раз в 30 с, пока раздел открыт.
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                await store.refresh()
            }
        }
        .onDisappear { store.flush() }
    }

    private func note(_ title: String, _ sub: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: "books.vertical").font(.system(size: 28, weight: .light)).foregroundStyle(Theme.faint)
            Text(title).font(Theme.text(15, weight: .semibold))
            if !sub.isEmpty { Text(sub).font(Theme.text(13)).foregroundStyle(Theme.muted) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// ScrollView, а в рендере для снимков — просто содержимое.
private struct WikiScroll<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        if TasksView.rendering { content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top) } else { ScrollView { content } }
    }
}

// MARK: - Строчная разметка

/// **жирный**, *курсив*, `код`, [ссылка](https://…) и [ссылка](wiki:id) — это подмножество Markdown.
func wikiInline(_ s: String) -> AttributedString {
    var a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    for run in a.runs where run.link?.scheme == "wiki" { a[run.range].foregroundColor = Color(hex: 0x1F8A8A) }
    return a
}

/// Переход по ссылке wiki:id внутри приложения.
private struct WikiLinks: ViewModifier {
    @EnvironmentObject var workspace: Workspace
    func body(content: Content) -> some View {
        content.environment(\.openURL, OpenURLAction { url in
            if url.scheme == "wiki" {
                let id = url.absoluteString.replacingOccurrences(of: "wiki:", with: "")
                if WikiStore.shared.page(id) != nil { workspace.open(.wikiPage(id)) }
                return .handled
            }
            return .systemAction
        })
    }
}

private func ruPlural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
    let a = abs(n) % 100, b = a % 10
    return a > 10 && a < 20 ? many : b == 1 ? one : b >= 2 && b <= 4 ? few : many
}

private func relative(_ d: Date?) -> String {
    d.map { $0.formatted(.relative(presentation: .named).locale(Locale(identifier: "ru"))) } ?? ""
}

// MARK: - Список вики

private struct WikiHubView: View {
    let placeID: String
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var store = WikiStore.shared
    @State private var creating = false

    var body: some View {
        let project = library.folder(placeID).flatMap { $0.isProject ? $0 : nil }
        let spaceID = project?.spaceId ?? placeID
        let name = project?.name ?? library.space(placeID)?.name ?? ""
        let list = store.wikis(space: spaceID, project: project?.id)
        WikiScroll {
            VStack(alignment: .leading, spacing: 14) {
                MonoLabel("Artifact Wiki · \(name)")
                SerifTitle("Вики", italic: "", size: 38)
                Text("Базы знаний \(project == nil ? "пространства" : "проекта"): руководства, справка и ответы на частые вопросы. Отдельно от документации и задач.")
                    .font(Theme.text(14)).foregroundStyle(Theme.muted).frame(maxWidth: 620, alignment: .leading)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 260, maximum: 340), spacing: 14, alignment: .top)], alignment: .leading, spacing: 14) {
                    ForEach(list) { w in
                        let pages = store.pages(of: w.id)
                        let last = ([w.updated] + pages.map(\.updated)).compactMap { $0 }.max()
                        Button { workspace.open(.wiki(w.id)) } label: {
                            card(icon: w.icon.isEmpty ? "📘" : w.icon, title: w.name, desc: w.description,
                                 meta: "\(pages.count) \(ruPlural(pages.count, "страница", "страницы", "страниц"))" + (last.map { " · " + relative($0) } ?? "") + (w.readOnly ? " · только чтение" : ""))
                        }
                        .buttonStyle(.plain)
                    }
                    Button { creating = true } label: {
                        card(icon: "＋", title: "Новая вики", desc: "Справочный центр, онбординг, регламенты — сколько угодно отдельных вики.", meta: "", dashed: true)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.top, 10)
            }
            .padding(40).frame(maxWidth: 1100, alignment: .leading)
        }
        .sheet(isPresented: $creating) { WikiDialog(wiki: nil, spaceID: spaceID, projectID: project?.id) }
    }

    private func card(icon: String, title: String, desc: String, meta: String, dashed: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(icon).font(.system(size: 26))
            Text(title).font(Theme.text(16, weight: .semibold)).foregroundStyle(Theme.ink)
            if !desc.isEmpty { Text(desc).font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(3).multilineTextAlignment(.leading) }
            Spacer(minLength: 0)
            if !meta.isEmpty { Text(meta).font(Theme.text(11.5)).foregroundStyle(Theme.faint) }
        }
        .padding(18).frame(maxWidth: .infinity, minHeight: 170, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(dashed ? Color.clear : Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line, style: StrokeStyle(lineWidth: 1, dash: dashed ? [5, 4] : [])))
        .contentShape(Rectangle())
    }
}

/// Создание и настройка вики: значок, название, описание; при создании — заготовка справочного центра.
private struct WikiDialog: View {
    let wiki: Wiki?
    var spaceID = ""
    var projectID: String?
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject var workspace: Workspace
    @State private var name = ""
    @State private var description = ""
    @State private var icon = "📘"
    @State private var help = true
    private let icons = ["📘", "📚", "🧭", "🛠️", "🚀", "💡", "🧪", "📐", "🗂️", "🪐"]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(wiki == nil ? "Новая вики" : "Настройки вики").font(Theme.text(16, weight: .semibold))
            HStack(spacing: 6) {
                ForEach(icons, id: \.self) { i in
                    Button { icon = i } label: { Text(i).font(.system(size: 18)).frame(width: 32, height: 32)
                        .background(RoundedRectangle(cornerRadius: 8).fill(icon == i ? Theme.hover : .clear)) }
                    .buttonStyle(.plain)
                }
            }
            TextField("Например, «Справочный центр»", text: $name).textFieldStyle(.roundedBorder)
            TextField("Коротко: о чём эта вики и для кого", text: $description, axis: .vertical).lineLimit(3...5).textFieldStyle(.roundedBorder)
            if wiki == nil {
                Picker("", selection: $help) {
                    Text("Справочный центр — разделы «Начало работы» и «Вопросы и ответы»").tag(true)
                    Text("Пустая вики").tag(false)
                }
                .pickerStyle(.radioGroup).labelsHidden()
            }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(wiki == nil ? "Создать" : "Сохранить") { submit() }.buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(22).frame(width: 460)
        .onAppear { if let w = wiki { name = w.name; description = w.description; icon = w.icon.isEmpty ? "📘" : w.icon } }
    }

    private func submit() {
        let n = name.trimmingCharacters(in: .whitespaces), d = description.trimmingCharacters(in: .whitespacesAndNewlines)
        if var w = wiki {
            w.name = n; w.description = d; w.icon = icon
            WikiStore.shared.updateWiki(w)
        } else {
            let w = WikiStore.shared.createWiki(space: spaceID, project: projectID, name: n, description: d, icon: icon, helpCenter: help)
            workspace.open(.wiki(w.id))
        }
        dismiss()
    }
}

// MARK: - Вики: дерево и содержимое

private struct WikiShell: View {
    let wikiID: String
    let pageID: String?
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var store = WikiStore.shared

    var body: some View {
        if let w = store.wiki(wikiID) {
            HStack(spacing: 0) {
                WikiTree(wiki: w, current: pageID)
                    .frame(width: 250)
                    .background(Theme.sidebar.opacity(0.5))
                Rectangle().fill(Theme.line).frame(width: 1)
                Group {
                    if let pageID, store.page(pageID) != nil { WikiArticle(pageID: pageID, wiki: w).id(pageID) }
                    else { WikiHome(wiki: w) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .modifier(WikiLinks())
        } else {
            Text("Вики удалена или недоступна").foregroundStyle(Theme.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

private struct WikiTree: View {
    let wiki: Wiki
    let current: String?
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var library: Library
    @ObservedObject private var store = WikiStore.shared
    @State private var folded: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Button { workspace.open(.wikis(wiki.projectId ?? wiki.spaceId)) } label: { Image(systemName: "arrow.left") }
                    .buttonStyle(IconButtonStyle(size: 24)).help("К списку вики")
                VStack(alignment: .leading, spacing: 1) {
                    Text((wiki.icon.isEmpty ? "" : wiki.icon + " ") + wiki.name).font(Theme.text(13, weight: .semibold)).lineLimit(1)
                    Text("Wiki · " + (wiki.projectId.flatMap { library.folder($0)?.name } ?? library.space(wiki.spaceId)?.name ?? "")).font(Theme.text(11)).foregroundStyle(Theme.faint).lineLimit(1)
                }
                Spacer()
                if !wiki.readOnly {
                    Button { newPage(parent: nil) } label: { Image(systemName: "plus") }.buttonStyle(IconButtonStyle(size: 24)).help("Новая страница вики")
                }
            }
            .padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 10)
            WikiScroll {
                VStack(alignment: .leading, spacing: 1) {
                    row(title: "Главная", icon: "", symbol: "house", selected: current == nil, depth: 0, id: nil)
                    nodes(parent: nil, depth: 0)
                }
                .padding(.horizontal, 6).padding(.bottom, 20)
            }
        }
    }

    private func newPage(parent: String?) {
        if let p = store.createPage(wiki: wiki.id, parent: parent) { workspace.open(.wikiPage(p.id)); WikiArticle.editNext = p.id }
    }

    private func nodes(parent: String?, depth: Int) -> AnyView {
        AnyView(ForEach(store.children(of: wiki.id, parent: parent)) { p in
            let kids = !store.children(of: wiki.id, parent: p.id).isEmpty
            row(title: p.displayTitle, icon: p.icon, symbol: "doc.text", selected: current == p.id, depth: depth, id: p.id, kids: kids)
            if kids && !folded.contains(p.id) && depth < 10 { nodes(parent: p.id, depth: depth + 1) }
        })
    }

    private func row(title: String, icon: String, symbol: String, selected: Bool, depth: Int, id: String?, kids: Bool = false) -> some View {
        HStack(spacing: 6) {
            if kids, let id {
                Button { if folded.contains(id) { folded.remove(id) } else { folded.insert(id) } } label: {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(folded.contains(id) ? 0 : 90)).frame(width: 12)
                }
                .buttonStyle(.plain).foregroundStyle(Theme.faint)
            } else { Color.clear.frame(width: 12, height: 1) }
            if icon.isEmpty { Image(systemName: symbol).font(.system(size: 11)).foregroundStyle(Theme.muted).frame(width: 16) }
            else { Text(icon).font(.system(size: 12)).frame(width: 16) }
            Text(title).font(Theme.text(12.5, weight: selected ? .semibold : .regular)).lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.leading, 6 + CGFloat(depth) * 14).padding(.trailing, 6).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(selected ? Theme.hover : .clear))
        .contentShape(Rectangle())
        .onTapGesture { workspace.open(id.map { .wikiPage($0) } ?? .wiki(wiki.id)) }
        .contextMenu {
            if let id, !wiki.readOnly, let p = store.page(id) {
                Button("Новая подстраница") { newPage(parent: id) }
                Button("Удалить страницу", role: .destructive) { store.deletePage(p); if current.map(store.descendants(p).contains) ?? false { workspace.open(.wiki(wiki.id)) } }
            }
        }
    }
}

// MARK: - Главная вики

private struct WikiHome: View {
    let wiki: Wiki
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var store = WikiStore.shared
    @State private var tag = ""
    @State private var query = ""
    @State private var settings = false
    @State private var confirmDelete = false

    /// Порядок «как в дереве»: раздел, затем его статьи.
    private func order(_ p: WikiPage) -> Double {
        (store.path(p) + [p]).enumerated().reduce(0) { acc, x in
            let i = store.children(of: x.element.wikiId, parent: x.element.parentId).firstIndex { $0.id == x.element.id } ?? 0
            return acc + Double(i + 1) / pow(64, Double(x.offset))
        }
    }

    var body: some View {
        let pages = store.pages(of: wiki.id)
        let tags = Array(Set(pages.flatMap(\.tags))).sorted { $0.localizedCompare($1) == .orderedAscending }
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        let shown = pages.filter { (tag.isEmpty || $0.tags.contains(tag)) && (words.isEmpty || words.allSatisfy($0.plain.lowercased().contains)) }
            .sorted { query.isEmpty && tag.isEmpty ? order($0) < order($1) : ($0.updated ?? .distantPast) > ($1.updated ?? .distantPast) }
        return WikiScroll {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    MonoLabel("Artifact Wiki")
                    Spacer()
                    if wiki.readOnly {
                        Label("Только чтение", systemImage: "eye").font(Theme.text(12)).foregroundStyle(Theme.muted)
                    } else {
                        Button {
                            if let p = store.createPage(wiki: wiki.id, parent: nil) { WikiArticle.editNext = p.id; workspace.open(.wikiPage(p.id)) }
                        } label: { Label("Страница", systemImage: "plus") }.buttonStyle(QuietButtonStyle())
                        Menu {
                            Button("Настройки вики…") { settings = true }
                            Divider()
                            Button("Удалить вики", role: .destructive) { confirmDelete = true }
                        } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                    }
                }
                Text((wiki.icon.isEmpty ? "" : wiki.icon + " ") + wiki.name).font(Theme.text(34, weight: .bold))
                if !wiki.description.isEmpty { Text(wiki.description).font(Theme.text(15)).foregroundStyle(Theme.muted) }
                HStack(spacing: 6) {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Theme.faint)
                        TextField("Поиск по вики", text: $query).textFieldStyle(.plain)
                    }
                    .font(Theme.text(13)).padding(.horizontal, 10).frame(width: 240, height: 30)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                    chip("Все", on: tag.isEmpty) { tag = "" }
                    ForEach(tags, id: \.self) { t in chip(t, on: tag == t) { tag = tag == t ? "" : t } }
                    if !tag.isEmpty || !query.isEmpty { Button("Сбросить") { tag = ""; query = "" }.buttonStyle(.plain).font(Theme.text(12)).foregroundStyle(Theme.muted) }
                    Spacer()
                    Text("\(shown.count) \(ruPlural(shown.count, "страница", "страницы", "страниц"))").font(Theme.text(12)).foregroundStyle(Theme.faint)
                }
                .padding(.top, 8)
                VStack(spacing: 0) {
                    ForEach(shown) { p in WikiRow(page: p).onTapGesture { workspace.open(.wikiPage(p.id)) }; Divider() }
                }
                if pages.isEmpty {
                    VStack(spacing: 6) {
                        Text("В вики пока нет страниц").font(Theme.text(15, weight: .semibold))
                        Text(wiki.readOnly ? "Авторы ещё не добавили статьи." : "Создайте первую статью — разделы появятся слева, а здесь будет их список.")
                            .font(Theme.text(13)).foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 40)
                } else if shown.isEmpty {
                    Text("Ничего не нашлось").foregroundStyle(Theme.muted).frame(maxWidth: .infinity).padding(.vertical, 40)
                }
            }
            .padding(.horizontal, 48).padding(.vertical, 32).frame(maxWidth: 920, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .sheet(isPresented: $settings) { WikiDialog(wiki: wiki) }
        .alert("Удалить вики «\(wiki.name)»?", isPresented: $confirmDelete) {
            Button("Удалить", role: .destructive) { store.deleteWiki(wiki.id); workspace.open(.wikis(wiki.projectId ?? wiki.spaceId)) }
            Button("Отмена", role: .cancel) {}
        } message: { Text("Удалятся все её страницы (\(store.pages(of: wiki.id).count)). Восстановить их не получится.") }
    }

    private func chip(_ t: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(t).font(Theme.text(12, weight: .medium)).foregroundStyle(on ? Theme.ink : Theme.muted)
                .padding(.horizontal, 10).frame(height: 26).background(Capsule().fill(on ? Theme.hover : Theme.surface))
                .overlay(Capsule().strokeBorder(Theme.line))
        }
        .buttonStyle(.plain)
    }
}

private struct WikiRow: View {
    let page: WikiPage
    @ObservedObject private var store = WikiStore.shared
    @State private var hovering = false

    var body: some View {
        let path = store.path(page)
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 5) {
                Text(page.label.isEmpty ? (path.isEmpty ? "Статья" : path.map(\.displayTitle).joined(separator: " › ")) : page.label)
                    .font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.faint)
                Text((page.icon.isEmpty ? "" : page.icon + " ") + page.displayTitle).font(Theme.text(16, weight: .semibold))
                if !page.summary.isEmpty { Text(page.summary).font(Theme.text(13)).foregroundStyle(Theme.muted).lineLimit(2) }
                WikiMeta(page: page, updated: false)
            }
            Spacer(minLength: 0)
            if !page.thumb.isEmpty { WikiImage(src: page.thumb).frame(width: 120, height: 76).clipShape(RoundedRectangle(cornerRadius: 10)) }
        }
        .padding(.vertical, 16).padding(.horizontal, 10)
        .background(RoundedRectangle(cornerRadius: 12).fill(hovering ? Theme.hover.opacity(0.5) : .clear))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

private struct WikiMeta: View {
    let page: WikiPage
    var updated = true
    var body: some View {
        HStack(spacing: 8) {
            if updated && !page.label.isEmpty { tag(page.label, strong: true) }
            ForEach(page.tags, id: \.self) { tag($0) }
            Label("\(page.readMinutes) мин чтения", systemImage: "clock")
            if updated, let u = page.updated { Text("Обновлено \(relative(u))" + (page.updatedBy.isEmpty ? "" : " · " + page.updatedBy)) }
        }
        .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
    }
    private func tag(_ t: String, strong: Bool = false) -> some View {
        Text(t).font(Theme.text(11, weight: .medium)).foregroundStyle(strong ? Theme.ink : Theme.muted)
            .padding(.horizontal, 7).frame(height: 20).background(Capsule().fill(Theme.hover))
    }
}

/// Картинка вики с загрузкой через токен (файлы Artifact) или по прямой ссылке.
struct WikiImage: View {
    let src: String
    @State private var image: NSImage?
    @State private var failed = false
    var body: some View {
        ZStack {
            if let image { Image(nsImage: image).resizable().aspectRatio(contentMode: .fill) }
            else { Rectangle().fill(Theme.hover).overlay { if failed { Image(systemName: "photo").foregroundStyle(Theme.faint) } else { ProgressView().controlSize(.small) } } }
        }
        .clipped()
        .task(id: src) { image = await WikiStore.shared.image(src); failed = image == nil }
    }
}

// MARK: - Статья

private struct WikiArticle: View {
    /// Только что созданная страница открывается сразу в правке.
    static var editNext: String?
    let pageID: String
    let wiki: Wiki
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var store = WikiStore.shared
    @State private var editing = false
    @State private var confirmDelete = false

    var body: some View {
        if let p = store.page(pageID) {
            WikiScroll {
                VStack(alignment: .leading, spacing: 18) {
                    crumbs(p)
                    if editing && !wiki.readOnly { WikiEditor(pageID: pageID, wiki: wiki) } else { view(p); footer(p) }
                }
                .padding(.horizontal, 48).padding(.vertical, 28).frame(maxWidth: 860, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .onAppear { if Self.editNext == pageID { editing = true; Self.editNext = nil } }
            .onDisappear { store.flush() }
            .alert("Удалить «\(p.displayTitle)»?", isPresented: $confirmDelete) {
                Button("Удалить", role: .destructive) {
                    workspace.open(p.parentId.map { .wikiPage($0) } ?? .wiki(p.wikiId))
                    store.deletePage(p)
                }
                Button("Отмена", role: .cancel) {}
            } message: {
                let kids = store.descendants(p).count - 1
                Text(kids > 0 ? "Вместе с ней удалятся вложенные страницы (\(kids)). Ссылки на них станут неактивными." : "Ссылки на неё станут неактивными.")
            }
        }
    }

    private func crumbs(_ p: WikiPage) -> some View {
        HStack(spacing: 6) {
            Button((wiki.icon.isEmpty ? "" : wiki.icon + " ") + wiki.name) { workspace.open(.wiki(wiki.id)) }.buttonStyle(.plain).foregroundStyle(Theme.muted)
            ForEach(store.path(p)) { x in
                Image(systemName: "chevron.right").font(.system(size: 9)).foregroundStyle(Theme.faint)
                Button(x.displayTitle) { workspace.open(.wikiPage(x.id)) }.buttonStyle(.plain).foregroundStyle(Theme.muted)
            }
            Spacer()
            if !wiki.readOnly {
                Button { if editing { store.flush() }; editing.toggle() } label: {
                    Label(editing ? "Готово" : "Редактировать", systemImage: editing ? "checkmark" : "pencil")
                }
                .buttonStyle(editing ? AnyButtonStyle(PrimaryButtonStyle()) : AnyButtonStyle(QuietButtonStyle()))
                Menu {
                    Button("Новая подстраница") { if let n = store.createPage(wiki: wiki.id, parent: p.id) { Self.editNext = n.id; workspace.open(.wikiPage(n.id)) } }
                    Menu("Переместить в…") {
                        Button("Верхний уровень") { store.move(p, parent: nil) }
                        let skip = store.descendants(p)
                        ForEach(store.pages(of: wiki.id).filter { !skip.contains($0.id) }) { x in Button(x.displayTitle) { store.move(p, parent: x.id) } }
                    }
                    Divider()
                    Button("Удалить страницу", role: .destructive) { confirmDelete = true }
                } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            }
        }
        .font(Theme.text(12.5))
    }

    private func view(_ p: WikiPage) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text((p.icon.isEmpty ? "" : p.icon + " ") + p.displayTitle).font(Theme.text(32, weight: .bold)).textSelection(.enabled)
            if !p.summary.isEmpty { Text(p.summary).font(Theme.text(16)).foregroundStyle(Theme.muted).textSelection(.enabled) }
            WikiMeta(page: p)
            if !p.cover.isEmpty { WikiImage(src: p.cover).frame(maxWidth: .infinity).frame(height: 280).clipShape(RoundedRectangle(cornerRadius: 14)) }
            ForEach(p.blocks) { b in WikiBlockView(block: b) }
            if p.blocks.isEmpty { Text("Страница пока пустая.").foregroundStyle(Theme.muted) }
        }
    }

    /// Низ статьи: вложенные страницы, обратные ссылки, соседние статьи.
    private func footer(_ p: WikiPage) -> some View {
        let kids = store.children(of: p.wikiId, parent: p.id)
        let back = store.backlinks(p)
        let sibs = store.children(of: p.wikiId, parent: p.parentId)
        let i = sibs.firstIndex { $0.id == p.id } ?? 0
        let prev = i > 0 ? sibs[i - 1] : nil, next = i + 1 < sibs.count ? sibs[i + 1] : nil
        return VStack(alignment: .leading, spacing: 18) {
            Divider().padding(.top, 10)
            if !kids.isEmpty {
                MonoLabel("В этом разделе")
                WikiCards(ids: kids.map(\.id))
            }
            if !back.isEmpty {
                MonoLabel("Ссылаются на эту страницу · \(back.count)")
                ForEach(back) { x in
                    Button { workspace.open(.wikiPage(x.id)) } label: {
                        HStack { Text(x.icon.isEmpty ? "📄" : x.icon); Text(x.displayTitle); Spacer(); Text(store.path(x).map(\.displayTitle).joined(separator: " › ")).foregroundStyle(Theme.faint) }
                            .font(Theme.text(13)).padding(.horizontal, 10).frame(height: 32)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover.opacity(0.5)))
                    }
                    .buttonStyle(.plain)
                }
            }
            if prev != nil || next != nil {
                HStack {
                    if let prev { pager(prev, "← Назад", .leading) }
                    Spacer()
                    if let next { pager(next, "Далее →", .trailing) }
                }
            }
        }
    }

    private func pager(_ x: WikiPage, _ hint: String, _ a: HorizontalAlignment) -> some View {
        Button { workspace.open(.wikiPage(x.id)) } label: {
            VStack(alignment: a, spacing: 3) { Text(hint).font(Theme.text(11.5)).foregroundStyle(Theme.faint); Text(x.displayTitle).font(Theme.text(14, weight: .medium)) }
                .padding(14).frame(width: 260, alignment: a == .leading ? .leading : .trailing)
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
        }
        .buttonStyle(.plain)
    }
}

struct AnyButtonStyle: ButtonStyle {
    private let make: (Configuration) -> AnyView
    init<S: ButtonStyle>(_ s: S) { make = { AnyView(s.makeBody(configuration: $0)) } }
    func makeBody(configuration: Configuration) -> some View { make(configuration) }
}

private struct WikiCards: View {
    let ids: [String]
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var store = WikiStore.shared
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
            ForEach(ids.compactMap(store.page)) { p in
                Button { workspace.open(.wikiPage(p.id)) } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        if !p.thumb.isEmpty { WikiImage(src: p.thumb).frame(height: 100).clipShape(RoundedRectangle(cornerRadius: 8)) }
                        Text(p.label.isEmpty ? "Статья" : p.label).font(Theme.text(11, weight: .medium)).foregroundStyle(Theme.faint)
                        Text((p.icon.isEmpty ? "" : p.icon + " ") + p.displayTitle).font(Theme.text(14, weight: .semibold)).foregroundStyle(Theme.ink)
                        if !p.summary.isEmpty { Text(p.summary).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(2).multilineTextAlignment(.leading) }
                        Label("\(p.readMinutes) мин", systemImage: "clock").font(Theme.text(11)).foregroundStyle(Theme.faint)
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .topLeading)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Theme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// Блок статьи в режиме чтения.
private struct WikiBlockView: View {
    let block: WikiBlock
    @State private var open: Set<String> = []

    private func paragraphs(_ s: String) -> [String] {
        s.components(separatedBy: "\n\n").map { $0.trimmingCharacters(in: .newlines) }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var body: some View {
        let b = block
        switch b.type {
        case "text":
            VStack(alignment: .leading, spacing: 10) { ForEach(Array(paragraphs(b.text).enumerated()), id: \.offset) { Text(wikiInline($1)).font(Theme.text(15)).lineSpacing(4) } }
                .textSelection(.enabled)
        case "h2": Text(wikiInline(b.text)).font(Theme.text(22, weight: .bold)).padding(.top, 10)
        case "h3": Text(wikiInline(b.text)).font(Theme.text(17, weight: .semibold)).padding(.top, 6)
        case "bullets", "numbers":
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(b.items.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.enumerated()), id: \.offset) { i, x in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(b.type == "bullets" ? "•" : "\(i + 1).").foregroundStyle(Theme.muted).frame(minWidth: 16, alignment: .trailing)
                        Text(wikiInline(x)).lineSpacing(3)
                    }
                }
            }
            .font(Theme.text(15)).textSelection(.enabled)
        case "quote":
            HStack(spacing: 12) {
                Rectangle().fill(Theme.muted.opacity(0.5)).frame(width: 3)
                VStack(alignment: .leading, spacing: 8) { ForEach(Array(paragraphs(b.text).enumerated()), id: \.offset) { Text(wikiInline($1)).italic() } }
            }
            .font(Theme.text(15)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        case "callout":
            let tone = WikiBlock.tones.first { $0.id == b.tone } ?? WikiBlock.tones[0]
            let color = ["info": Color(hex: 0x4DA8FF), "tip": Color(hex: 0x30A46C), "warning": Color(hex: 0xE0A21B), "note": Color(hex: 0x8F80FF)][b.tone] ?? Color(hex: 0x4DA8FF)
            HStack(alignment: .top, spacing: 10) {
                Text(b.icon.isEmpty ? tone.icon : b.icon)
                VStack(alignment: .leading, spacing: 8) { ForEach(Array(paragraphs(b.text).enumerated()), id: \.offset) { Text(wikiInline($1)) } }
                Spacer(minLength: 0)
            }
            .font(Theme.text(14.5)).padding(14)
            .background(RoundedRectangle(cornerRadius: 12).fill(color.opacity(0.1)))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(color.opacity(0.35)))
        case "code":
            VStack(alignment: .leading, spacing: 6) {
                if !b.lang.isEmpty { Text(b.lang).font(Theme.mono(10.5)).foregroundStyle(Theme.faint) }
                ScrollView(.horizontal) { Text(b.text).font(Theme.mono(12.5)).textSelection(.enabled).fixedSize() }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12).fill(Theme.ink.opacity(0.05)))
        case "image":
            if !b.url.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    WikiImage(src: b.url).frame(maxWidth: b.size == "normal" ? 640 : .infinity).frame(height: b.size == "full" ? 420 : 320)
                        .clipShape(RoundedRectangle(cornerRadius: 12)).help(b.alt)
                    if !b.caption.isEmpty { Text(wikiInline(b.caption)).font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
                }
            }
        case "divider": Divider().padding(.vertical, 8)
        case "faq":
            VStack(alignment: .leading, spacing: 8) {
                if !b.title.isEmpty { Text(b.title).font(Theme.text(22, weight: .bold)).padding(.top, 10) }
                ForEach(b.faq.filter { !$0.q.isEmpty }) { x in
                    VStack(alignment: .leading, spacing: 8) {
                        Button { if open.contains(x.id) { open.remove(x.id) } else { open.insert(x.id) } } label: {
                            HStack { Text(x.q).font(Theme.text(15, weight: .medium)); Spacer(); Image(systemName: "chevron.down").rotationEffect(.degrees(open.contains(x.id) ? 180 : 0)) }
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if open.contains(x.id) {
                            VStack(alignment: .leading, spacing: 8) { ForEach(Array(paragraphs(x.a).enumerated()), id: \.offset) { Text(wikiInline($1)) } }
                                .font(Theme.text(14)).foregroundStyle(Theme.muted).textSelection(.enabled)
                        }
                    }
                    .padding(14)
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
                }
            }
        case "table":
            let rows = b.rows.filter { $0.contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty } }
            if !rows.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                            GridRow {
                                ForEach(Array(r.enumerated()), id: \.offset) { _, x in
                                    Text(wikiInline(x)).font(Theme.text(13.5, weight: i == 0 && b.header ? .semibold : .regular))
                                        .padding(.horizontal, 10).padding(.vertical, 7).frame(maxWidth: .infinity, alignment: .leading)
                                        .background(i == 0 && b.header ? Theme.hover : .clear)
                                        .overlay(Rectangle().strokeBorder(Theme.line, lineWidth: 0.5))
                                }
                            }
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
                    if !b.caption.isEmpty { Text(wikiInline(b.caption)).font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
                }
            }
        case "cards":
            VStack(alignment: .leading, spacing: 10) {
                if !b.title.isEmpty { Text(b.title).font(Theme.text(17, weight: .semibold)) }
                WikiCards(ids: b.pages)
            }
        default: EmptyView()
        }
    }
}

// MARK: - Правка статьи

private struct WikiEditor: View {
    let pageID: String
    let wiki: Wiki
    @ObservedObject private var store = WikiStore.shared
    @State private var tagText = ""
    @State private var picking = false

    private var page: WikiPage? { store.page(pageID) }
    private func set(_ change: (inout WikiPage) -> Void) { guard var p = page else { return }; change(&p); store.update(p) }
    private func setBlock(_ id: String, _ change: (inout WikiBlock) -> Void) {
        set { p in if let i = p.blocks.firstIndex(where: { $0.id == id }) { change(&p.blocks[i]) } }
    }
    private func insert(_ type: String, at i: Int) { set { $0.blocks.insert(WikiBlock(type: type), at: min(i, $0.blocks.count)) } }

    var body: some View {
        if let p = page {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 6) {
                    Text("**жирный**, *курсив*, `код`, [текст](https://…) — ссылки на страницы вики добавляет кнопка «Ссылка» у блока")
                        .font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                    Spacer()
                    Text("Сохраняется автоматически").font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
                HStack(spacing: 8) {
                    TextField("📄", text: Binding(get: { p.icon }, set: { v in set { $0.icon = String(v.prefix(4)) } }))
                        .textFieldStyle(.plain).font(.system(size: 26)).frame(width: 44)
                    TextField("Название страницы", text: Binding(get: { p.title }, set: { v in set { $0.title = v.replacingOccurrences(of: "\n", with: " ") } }))
                        .textFieldStyle(.plain).font(Theme.text(28, weight: .bold))
                }
                TextField("Вводная: одно-два предложения о том, что внутри", text: Binding(get: { p.summary }, set: { v in set { $0.summary = v } }), axis: .vertical)
                    .textFieldStyle(.plain).font(Theme.text(15)).foregroundStyle(Theme.muted)
                HStack(alignment: .bottom, spacing: 12) {
                    field("Метка") { TextField("Руководство, Статья, FAQ…", text: Binding(get: { p.label }, set: { v in set { $0.label = String(v.prefix(40)) } })).textFieldStyle(.roundedBorder).frame(width: 180) }
                    field("Теги через запятую") {
                        TextField("Основы, Безопасность", text: $tagText).textFieldStyle(.roundedBorder)
                            .onChange(of: tagText) { _, v in set { $0.tags = v.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } } }
                    }
                    field("Обложка") {
                        HStack(spacing: 6) {
                            if !p.cover.isEmpty { WikiImage(src: p.cover).frame(width: 52, height: 30).clipShape(RoundedRectangle(cornerRadius: 5)) }
                            Button(p.cover.isEmpty ? "Загрузить…" : "Заменить…") { pickImage { url in set { $0.cover = url } } }
                            if !p.cover.isEmpty { Button { set { $0.cover = "" } } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20)) }
                        }
                    }
                }
                Divider()
                ForEach(Array(p.blocks.enumerated()), id: \.element.id) { i, b in
                    HStack(alignment: .top, spacing: 6) {
                        gutter(b, index: i, count: p.blocks.count)
                        WikiBlockEditor(block: b, wiki: wiki, selfID: p.id, pickImage: pickImage) { change in setBlock(b.id, change) }
                    }
                }
                addMenu(at: p.blocks.count, label: "Добавить блок")
                if p.blocks.isEmpty {
                    HStack(spacing: 8) {
                        ForEach(["text", "h2", "image", "faq", "callout", "cards"], id: \.self) { t in
                            let d = WikiBlock.types.first { $0.type == t }!
                            Button { insert(t, at: 0) } label: { Label(d.label, systemImage: d.symbol) }.buttonStyle(QuietButtonStyle())
                        }
                    }
                }
            }
            .onAppear { tagText = p.tags.joined(separator: ", ") }
        }
    }

    private func field<C: View>(_ title: String, @ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 4) { Text(title).font(Theme.text(11.5)).foregroundStyle(Theme.muted); c() }
    }

    private func addMenu(at i: Int, label: String) -> some View {
        Menu {
            ForEach(WikiBlock.types, id: \.type) { t in Button { insert(t.type, at: i) } label: { Label(t.label, systemImage: t.symbol) } }
        } label: { Label(label, systemImage: "plus") }
        .menuStyle(.borderlessButton).fixedSize().font(Theme.text(12.5)).foregroundStyle(Theme.muted)
    }

    private func gutter(_ b: WikiBlock, index i: Int, count: Int) -> some View {
        Menu {
            Text(WikiBlock.types.first { $0.type == b.type }?.label ?? "Блок")
            Menu("Добавить блок выше") { ForEach(WikiBlock.types, id: \.type) { t in Button(t.label) { insert(t.type, at: i) } } }
            Menu("Добавить блок ниже") { ForEach(WikiBlock.types, id: \.type) { t in Button(t.label) { insert(t.type, at: i + 1) } } }
            Divider()
            Button("Выше") { set { $0.blocks.swapAt(i, i - 1) } }.disabled(i == 0)
            Button("Ниже") { set { $0.blocks.swapAt(i, i + 1) } }.disabled(i == count - 1)
            Button("Дублировать") { set { var c = b; c.id = UUID().uuidString.lowercased(); $0.blocks.insert(c, at: i + 1) } }
            if ["text", "h2", "h3", "bullets", "numbers", "quote", "callout", "code"].contains(b.type) {
                Menu("Превратить в") {
                    ForEach(WikiBlock.types.filter { ["text", "h2", "h3", "bullets", "numbers", "quote", "callout", "code"].contains($0.type) && $0.type != b.type }, id: \.type) { t in
                        Button(t.label) { set { $0.blocks[i] = b.converted(to: t.type) } }
                    }
                }
            }
            Divider()
            Button("Удалить блок", role: .destructive) { set { $0.blocks.removeAll { $0.id == b.id } } }
        } label: { Image(systemName: WikiBlock.types.first { $0.type == b.type }?.symbol ?? "square") }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().foregroundStyle(Theme.faint)
        .frame(width: 26).padding(.top, 6).help("Действия с блоком")
    }

    /// Выбор картинки с диска и загрузка на сервер.
    private func pickImage(_ done: @escaping (String) -> Void) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { if let u = await store.upload(url) { done(u) } }
    }
}

private struct WikiBlockEditor: View {
    let block: WikiBlock
    let wiki: Wiki
    let selfID: String
    let pickImage: (@escaping (String) -> Void) -> Void
    let patch: ((inout WikiBlock) -> Void) -> Void
    @ObservedObject private var store = WikiStore.shared

    private func text(_ placeholder: String, _ get: String, font: Font = Theme.text(15), single: Bool = false, mono: Bool = false, _ set: @escaping (String) -> Void) -> some View {
        Group {
            if single {
                TextField(placeholder, text: Binding(get: { get }, set: { set($0.replacingOccurrences(of: "\n", with: " ")) })).textFieldStyle(.plain)
            } else {
                TextField(placeholder, text: Binding(get: { get }, set: set), axis: .vertical).textFieldStyle(.plain).lineLimit(1...)
            }
        }
        .font(mono ? Theme.mono(13) : font)
    }

    /// «Ссылка на страницу»: [название](wiki:id) добавляется в конец текста блока.
    private func linkMenu(_ append: @escaping (String) -> Void) -> some View {
        Menu {
            ForEach(store.pages(of: wiki.id).filter { $0.id != selfID }) { p in Button(p.displayTitle) { append("[\(p.displayTitle)](wiki:\(p.id))") } }
        } label: { Label("Ссылка", systemImage: "link") }
        .menuStyle(.borderlessButton).fixedSize().font(Theme.text(11.5)).foregroundStyle(Theme.faint)
        .help("Вставить ссылку на страницу вики")
    }

    var body: some View {
        let b = block
        VStack(alignment: .leading, spacing: 6) {
            switch b.type {
            case "text", "quote":
                text(b.type == "quote" ? "Цитата" : "Текст. **Жирный**, *курсив*; пустая строка — новый абзац", b.text) { v in patch { $0.text = v } }
                    .padding(.leading, b.type == "quote" ? 12 : 0)
                    .overlay(alignment: .leading) { if b.type == "quote" { Rectangle().fill(Theme.muted.opacity(0.5)).frame(width: 3) } }
                linkMenu { l in patch { $0.text += ($0.text.isEmpty || $0.text.hasSuffix(" ") ? "" : " ") + l } }
            case "h2": text("Заголовок", b.text, font: Theme.text(22, weight: .bold), single: true) { v in patch { $0.text = v } }
            case "h3": text("Подзаголовок", b.text, font: Theme.text(17, weight: .semibold), single: true) { v in patch { $0.text = v } }
            case "bullets", "numbers":
                Text(b.type == "bullets" ? "Список — каждый пункт с новой строки" : "Нумерованный список — каждый пункт с новой строки").font(Theme.text(11)).foregroundStyle(Theme.faint)
                text("Первый пункт", b.items.joined(separator: "\n")) { v in patch { $0.items = v.components(separatedBy: "\n") } }
            case "callout":
                HStack(alignment: .top, spacing: 8) {
                    Menu {
                        ForEach(WikiBlock.tones, id: \.id) { t in Button("\(t.icon) \(t.title)") { patch { $0.tone = t.id; $0.icon = "" } } }
                    } label: { Text(b.icon.isEmpty ? (WikiBlock.tones.first { $0.id == b.tone }?.icon ?? "ℹ️") : b.icon) }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Вид выноски")
                    text("Важное: совет, предупреждение или заметка", b.text) { v in patch { $0.text = v } }
                }
                .padding(10).background(RoundedRectangle(cornerRadius: 10).fill(Theme.hover.opacity(0.6)))
                linkMenu { l in patch { $0.text += " " + l } }
            case "code":
                TextField("язык (например, bash)", text: Binding(get: { b.lang }, set: { v in patch { $0.lang = String(v.prefix(30)) } }))
                    .textFieldStyle(.plain).font(Theme.mono(11)).foregroundStyle(Theme.faint)
                text("Код", b.text, mono: true) { v in patch { $0.text = v } }
                    .padding(10).background(RoundedRectangle(cornerRadius: 10).fill(Theme.ink.opacity(0.05)))
            case "image":
                if !b.url.isEmpty { WikiImage(src: b.url).frame(maxWidth: 480).frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 10)) }
                HStack(spacing: 8) {
                    Button(b.url.isEmpty ? "Загрузить картинку…" : "Заменить…") { pickImage { u in patch { $0.url = u } } }
                    TextField("или адрес https://…", text: Binding(get: { b.url.hasPrefix("/v1/") ? "" : b.url }, set: { v in patch { $0.url = v.trimmingCharacters(in: .whitespaces) } }))
                        .textFieldStyle(.roundedBorder)
                    Picker("", selection: Binding(get: { b.size }, set: { v in patch { $0.size = v } })) {
                        Text("Обычная").tag("normal"); Text("Широкая").tag("wide"); Text("Во всю ширину").tag("full")
                    }
                    .labelsHidden().fixedSize()
                }
                TextField("Подпись", text: Binding(get: { b.caption }, set: { v in patch { $0.caption = v } })).textFieldStyle(.roundedBorder)
                TextField("Описание для чтения с экрана", text: Binding(get: { b.alt }, set: { v in patch { $0.alt = v } })).textFieldStyle(.roundedBorder)
            case "divider": Divider().padding(.vertical, 10)
            case "faq":
                TextField("Заголовок раздела", text: Binding(get: { b.title }, set: { v in patch { $0.title = v } })).textFieldStyle(.plain).font(Theme.text(18, weight: .bold))
                ForEach(Array(b.faq.enumerated()), id: \.element.id) { i, x in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            TextField("Вопрос", text: Binding(get: { x.q }, set: { v in patch { if i < $0.faq.count { $0.faq[i].q = v } } })).textFieldStyle(.plain).font(Theme.text(14, weight: .medium))
                            Button { patch { if i < $0.faq.count { $0.faq.remove(at: i) } } } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20))
                        }
                        TextField("Ответ", text: Binding(get: { x.a }, set: { v in patch { if i < $0.faq.count { $0.faq[i].a = v } } }), axis: .vertical)
                            .textFieldStyle(.plain).font(Theme.text(13.5)).foregroundStyle(Theme.muted)
                    }
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line))
                }
                Button { patch { $0.faq.append(.init(id: UUID().uuidString.lowercased(), q: "", a: "")) } } label: { Label("Вопрос", systemImage: "plus") }.buttonStyle(QuietButtonStyle())
            case "cards":
                TextField("Заголовок (необязательно)", text: Binding(get: { b.title }, set: { v in patch { $0.title = v } })).textFieldStyle(.plain).font(Theme.text(16, weight: .semibold))
                ForEach(b.pages, id: \.self) { id in
                    HStack {
                        Text(store.page(id).map { ($0.icon.isEmpty ? "📄 " : $0.icon + " ") + $0.displayTitle } ?? "Страница удалена").font(Theme.text(13))
                        Spacer()
                        Button { patch { $0.pages.removeAll { $0 == id } } } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20))
                    }
                    .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover.opacity(0.5)))
                }
                Menu {
                    ForEach(store.pages(of: wiki.id).filter { $0.id != selfID && !b.pages.contains($0.id) }) { p in Button(p.displayTitle) { patch { $0.pages.append(p.id) } } }
                } label: { Label("Добавить карточку", systemImage: "plus") }
                .menuStyle(.borderlessButton).fixedSize().font(Theme.text(12.5))
            case "table":
                Toggle("Первая строка — шапка", isOn: Binding(get: { b.header }, set: { v in patch { $0.header = v } })).toggleStyle(.checkbox).font(Theme.text(12))
                Grid(alignment: .leading, horizontalSpacing: 4, verticalSpacing: 4) {
                    ForEach(Array(b.rows.enumerated()), id: \.offset) { r, row in
                        GridRow {
                            ForEach(Array(row.enumerated()), id: \.offset) { c, cell in
                                TextField("", text: Binding(get: { cell }, set: { v in patch { if r < $0.rows.count && c < $0.rows[r].count { $0.rows[r][c] = v } } }), axis: .vertical)
                                    .textFieldStyle(.roundedBorder).font(Theme.text(13, weight: r == 0 && b.header ? .semibold : .regular))
                            }
                            Button { patch { if $0.rows.count > 1 { $0.rows.remove(at: r) } } } label: { Image(systemName: "minus.circle") }.buttonStyle(.plain).foregroundStyle(Theme.faint).help("Удалить строку")
                        }
                    }
                }
                HStack {
                    Button("+ Строка") { patch { $0.rows.append(Array(repeating: "", count: max(1, $0.rows.first?.count ?? 3))) } }
                    Button("+ Столбец") { patch { for i in $0.rows.indices where $0.rows[i].count < 20 { $0.rows[i].append("") } } }
                    Button("− Столбец") { patch { for i in $0.rows.indices where $0.rows[i].count > 1 { $0.rows[i].removeLast() } } }
                }
                .buttonStyle(QuietButtonStyle())
                TextField("Подпись", text: Binding(get: { b.caption }, set: { v in patch { $0.caption = v } })).textFieldStyle(.roundedBorder)
            default: EmptyView()
            }
        }
        .padding(.vertical, 4)
    }
}
