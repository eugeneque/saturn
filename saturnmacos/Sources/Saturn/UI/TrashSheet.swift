import SwiftUI

/// Корзина проекта — как в вебе (TrashDialog в saturnweb/src/tasks.js): удалённые задачи и страницы проекта хранятся
/// на сервере 30 дней. Задача возвращается с прежним ключом, историей и комментариями, страница — с содержимым.
/// Вернувшееся приходит в приложение обычной синхронизацией.
struct TrashItem: Identifiable, Hashable {
    let id: String
    let kind: String
    let key: String
    let title: String
    let deletedBy: String
    let deletedAt: Date
    let expiresAt: Date

    init(_ o: [String: Any]) {
        id = o["id"] as? String ?? ""
        kind = o["kind"] as? String ?? "task"
        key = o["key"] as? String ?? ""
        title = o["title"] as? String ?? ""
        deletedBy = (o["deletedBy"] as? [String: Any])?["name"] as? String ?? ""
        deletedAt = Date(timeIntervalSince1970: ((o["deletedAt"] as? NSNumber)?.doubleValue ?? 0) / 1000)
        expiresAt = Date(timeIntervalSince1970: ((o["expiresAt"] as? NSNumber)?.doubleValue ?? 0) / 1000)
    }

    var displayTitle: String { title.isEmpty ? "Без названия" : title }
    var daysLeft: Int { max(0, Int((expiresAt.timeIntervalSinceNow / 86400).rounded(.up))) }

    /// Поиск сразу по ключу, названию и тому, кто удалил.
    func matches(_ words: [String]) -> Bool {
        let hay = "\(key) \(title) \(deletedBy)".lowercased()
        return words.allSatisfy(hay.contains)
    }
}

struct TrashSheet: View {
    let project: Folder
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var sync: SyncCenter
    @Environment(\.dismiss) private var dismiss
    @State private var items: [TrashItem]?
    @State private var tab = "task"
    @State private var query = ""
    @State private var busy = ""
    @State private var message: String?
    @State private var purging: TrashItem?
    /// Для снимков: список без сервера.
    var preview: [TrashItem]?

    init(project: Folder, preview: [TrashItem]? = nil) {
        self.project = project
        self.preview = preview
        _items = State(initialValue: preview)
    }

    private var words: [String] { query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init) }
    private func found(_ kind: String) -> [TrashItem] { (items ?? []).filter { $0.kind == kind && $0.matches(words) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Корзина · \(project.name)").font(Theme.text(16, weight: .semibold))
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }
            Text("Удалённые задачи и страницы этого проекта хранятся 30 дней: задачи — с историей и комментариями, страницы — с содержимым. Вернуть можно в любой момент до этого срока.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.faint)
                TextField("Поиск по задачам и страницам", text: $query).textFieldStyle(.plain)
            }
            .font(Theme.text(13)).padding(.horizontal, 10).frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
            Picker("", selection: $tab) {
                Text("Задачи · \(found("task").count)").tag("task")
                Text("Страницы · \(found("page").count)").tag("page")
            }
            .pickerStyle(.segmented).labelsHidden().frame(width: 280)
            list
            if let message {
                Text(message).font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
        }
        .padding(22)
        .frame(width: 640, height: 520, alignment: .top)
        .task(id: project.id) { await load() }
        .onChange(of: query) {
            // Если на открытой вкладке ничего нет, а на другой есть совпадения — переходим туда.
            let other = tab == "task" ? "page" : "task"
            if !words.isEmpty && found(tab).isEmpty && !found(other).isEmpty { tab = other }
        }
        .alert("Удалить навсегда?", isPresented: Binding(get: { purging != nil }, set: { if !$0 { purging = nil } })) {
            Button("Удалить навсегда", role: .destructive) { if let x = purging { Task { await purge(x) } } }
            Button("Отмена", role: .cancel) {}
        } message: { Text("«\(purging?.displayTitle ?? "")» будет удалена из корзины без возможности восстановления.") }
    }

    @ViewBuilder private var list: some View {
        let shown = found(tab)
        let total = (items ?? []).filter { $0.kind == tab }.count
        let rows = VStack(spacing: 6) {
                if items == nil { ProgressView().controlSize(.small).padding(.top, 30) }
                else if shown.isEmpty {
                    Text(!words.isEmpty ? "Ничего не найдено ни среди задач, ни среди страниц." : total > 0 ? "" : tab == "task" ? "Удалённых задач нет." : "Удалённых страниц нет.")
                        .font(Theme.text(13)).foregroundStyle(Theme.muted).frame(maxWidth: .infinity).padding(.top, 30)
                }
                ForEach(shown) { x in row(x) }
            }
        if TasksView.rendering { rows.frame(maxHeight: .infinity, alignment: .top) } else { ScrollView { rows }.frame(maxHeight: .infinity) }
    }

    private func row(_ x: TrashItem) -> some View {
        HStack(spacing: 10) {
            if x.kind == "page" {
                Image(systemName: "doc.text").foregroundStyle(Theme.muted).frame(width: 64, alignment: .leading)
            } else {
                Text(x.key.isEmpty ? "—" : x.key).font(Theme.mono(10.5)).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 6).frame(height: 20).overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.line))
                    .frame(width: 64, alignment: .leading)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(x.displayTitle).font(Theme.text(13.5, weight: .medium)).lineLimit(1).help(x.title)
                Text("Удалил \(x.deletedBy.isEmpty ? "участник" : x.deletedBy) · \(x.deletedAt.formatted(.relative(presentation: .named).locale(Locale(identifier: "ru")))) · ещё \(x.daysLeft) дн.")
                    .font(Theme.text(11.5)).foregroundStyle(Theme.faint).lineLimit(1)
            }
            Spacer()
            Button { Task { await restore(x) } } label: { Label("Вернуть", systemImage: "arrow.uturn.backward") }
                .buttonStyle(QuietButtonStyle()).disabled(busy == x.id)
            Button { purging = x } label: { Image(systemName: "trash") }
                .buttonStyle(IconButtonStyle(size: 26)).help("Удалить навсегда").disabled(busy == x.id)
        }
        .padding(.horizontal, 12).frame(height: 52)
        .background(RoundedRectangle(cornerRadius: 10).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line))
    }

    // MARK: Сервер

    private func load() async {
        if let preview { items = preview; return }
        guard let a = account.syncAuth else { message = "Войдите в аккаунт Artifact — корзина хранится на сервере."; items = []; return }
        let id = project.id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? project.id
        do {
            let r = try await SaturnServer.json("GET", "v1/w/trash?project=\(id)", nil, token: a.token)
            items = (r["items"] as? [[String: Any]] ?? []).map(TrashItem.init)
        } catch {
            message = "Не удалось загрузить корзину: " + error.localizedDescription
            items = []
        }
    }

    private func restore(_ x: TrashItem) async {
        guard let a = account.syncAuth else { return }
        busy = x.id
        defer { busy = "" }
        do {
            let r = try await SaturnServer.json("POST", "v1/w/trash/\(x.id)/restore", [:], token: a.token)
            let key = r["key"] as? String ?? x.key
            message = x.kind == "page" ? "Страница «\(x.displayTitle)» возвращена" : "Задача \(key.isEmpty ? "«\(x.displayTitle)»" : key) возвращена"
            sync.tick(force: true)
            await load()
        } catch {
            message = "Не удалось вернуть: " + error.localizedDescription
        }
    }

    private func purge(_ x: TrashItem) async {
        guard let a = account.syncAuth else { return }
        busy = x.id
        defer { busy = "" }
        do {
            _ = try await SaturnServer.json("POST", "v1/w/trash/\(x.id)/purge", [:], token: a.token)
            await load()
        } catch {
            message = "Не удалось удалить: " + error.localizedDescription
        }
    }
}
