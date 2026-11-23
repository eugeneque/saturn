import SwiftUI

/// Приглашения по ссылке — как в вебе (saturnweb/src/invite.js): ссылка в пространство или проект с выбранным сроком,
/// список ссылок с откликами (открыл, принял, отказался) и отзыв. Ссылку открывают в веб-версии (#/join/<токен>).
struct InviteLinksView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    let spaceID: String
    var projectID: String?
    @State private var links: [[String: Any]]?
    @State private var error: String?
    @State private var target = ""
    @State private var ttl = "7d"
    @State private var busy = false
    @State private var showOld = false
    @State private var copied: String?

    private static let ttls: [(id: String, title: String)] = [("1h", "1 час"), ("1d", "1 день"), ("3d", "3 дня"), ("7d", "Неделя"), ("30d", "Месяц"), ("never", "Бессрочно")]
    private var token: String? { account.syncAuth?.token }
    private var projectFilter: String? { projectID ?? (target.isEmpty ? nil : target) }

    static func url(_ token: String) -> String {
        AccountAPI.server.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/app/#/join/" + token
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Приглашения по ссылке").font(Theme.text(16, weight: .semibold))
            Text("Ссылку можно отправить кому угодно: человек откроет её в браузере, войдёт по почте и примет или отклонит приглашение. Срок — от часа до бессрочного.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            HStack(spacing: 10) {
                if projectID == nil {
                    Picker("", selection: $target) {
                        Text("Всё пространство").tag("")
                        ForEach(library.projects(in: spaceID)) { Text("Проект «\($0.name)»").tag($0.id) }
                    }.labelsHidden().fixedSize()
                }
                Picker("", selection: $ttl) { ForEach(Self.ttls, id: \.id) { Text($0.title).tag($0.id) } }.labelsHidden().fixedSize()
                Button { Task { await create() } } label: { Label("Создать ссылку", systemImage: "link") }
                    .buttonStyle(PrimaryButtonStyle()).disabled(busy)
                Spacer()
            }
            if let error { Text(error).font(Theme.text(12.5)).foregroundStyle(.red) }
            if let links {
                let active = links.filter { $0["state"] as? String == "active" }, old = links.filter { $0["state"] as? String != "active" }
                if active.isEmpty { Text("Активных ссылок нет — создайте ссылку и отправьте её тому, кого хотите пригласить.").font(Theme.text(12.5)).foregroundStyle(Theme.muted) }
                ForEach(active.indices, id: \.self) { card(active[$0]) }
                if !old.isEmpty {
                    Button { showOld.toggle() } label: { Label("Истёкшие и отозванные · \(old.count)", systemImage: showOld ? "chevron.up" : "chevron.down") }.buttonStyle(QuietButtonStyle())
                    if showOld { ForEach(old.indices, id: \.self) { card(old[$0]) } }
                }
            } else if error == nil { ProgressView().controlSize(.small) }
        }
        .task(id: projectFilter ?? "") { await load() }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(15)); await load() } }
    }

    private func card(_ l: [String: Any]) -> some View {
        let state = l["state"] as? String ?? ""
        let token = l["token"] as? String ?? ""
        let uses = l["uses"] as? [[String: Any]] ?? []
        let count = { (s: String) in uses.filter { $0["status"] as? String == s }.count }
        let creator = l["creator"] as? [String: Any]
        let project = (l["projectId"] as? String).flatMap { library.folder($0) }
        func date(_ k: String) -> String { (l[k] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000).formatted(.dateTime.day().month(.wide).hour().minute().locale(Locale(identifier: "ru"))) } ?? "" }
        let expiry = (l["expiresAt"] as? NSNumber) == nil ? "бессрочно" : "до " + date("expiresAt")
        var parts: [String] = []
        if projectID == nil { parts.append(project.map { "Проект «\($0.name)»" } ?? "Всё пространство") }
        let who = (creator?["name"] as? String) ?? ""
        parts.append(who.isEmpty ? (creator?["email"] as? String ?? "") : who)
        parts.append(date("createdAt"))
        parts.append(state == "active" ? expiry : state == "expired" ? "истекла " + date("expiresAt") : "отозвана " + date("revokedAt"))
        let header = parts.joined(separator: " · ")
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(["active": "Активна", "expired": "Истекла", "revoked": "Отозвана"][state] ?? state)
                    .font(Theme.text(11.5, weight: .semibold)).foregroundStyle(state == "active" ? Color(hex: 0x30A46C) : Theme.muted)
                Text(header)
                    .font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(1)
                Spacer()
                if state == "active" { Button("Отозвать") { revoke(l) }.buttonStyle(QuietButtonStyle()) }
            }
            if state == "active" {
                HStack {
                    Text(Self.url(token)).font(Theme.mono(11.5)).textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                        .padding(.horizontal, 10).frame(height: 30).frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface))
                    Button { copy(token) } label: { Label(copied == token ? "Скопировано" : "Копировать", systemImage: "doc.on.doc") }.buttonStyle(QuietButtonStyle())
                }
            }
            if uses.isEmpty { Text("Ссылку ещё никто не открывал.").font(Theme.text(12)).foregroundStyle(Theme.muted) }
            else {
                Text("Открыли: \(uses.count) · приняли \(count("accepted")) · отказались \(count("declined"))" + (count("opened") > 0 ? " · без ответа \(count("opened"))" : ""))
                    .font(Theme.text(12)).foregroundStyle(Theme.muted)
                ForEach(uses.indices, id: \.self) { i in
                    let u = uses[i]
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text((u["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? u["email"] as? String ?? "").font(Theme.text(13))
                            Text(u["email"] as? String ?? "").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        let s = u["status"] as? String ?? ""
                        Label(["accepted": "Принял приглашение", "declined": "Отказался", "opened": "Открыл, ещё не ответил"][s] ?? s,
                              systemImage: ["accepted": "checkmark.circle", "declined": "xmark.circle", "opened": "clock"][s] ?? "clock")
                            .font(Theme.text(12)).foregroundStyle(s == "accepted" ? Color(hex: 0x30A46C) : s == "declined" ? Theme.danger : Theme.muted)
                    }
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
        .opacity(state == "active" ? 1 : 0.7)
    }

    private func copy(_ token: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(Self.url(token), forType: .string)
        copied = token
        Task { try? await Task.sleep(for: .seconds(2)); if copied == token { copied = nil } }
    }

    private func load() async {
        guard let t = token else { error = "Войдите в аккаунт Artifact — приглашения хранятся на сервере."; links = []; return }
        let sp = spaceID.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? spaceID
        var path = "v1/w/invite-links?spaceId=\(sp)"
        if let p = projectFilter { path += "&projectId=" + (p.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? p) }
        do { links = (try await SaturnServer.json("GET", path, nil, token: t))["links"] as? [[String: Any]] ?? []; error = nil }
        catch { self.error = error.localizedDescription; if links == nil { links = [] } }
    }

    private func create() async {
        guard let t = token else { return }
        busy = true; defer { busy = false }
        do {
            let r = try await SaturnServer.json("POST", "v1/w/invite-links", ["spaceId": spaceID, "projectId": (projectID ?? (target.isEmpty ? nil : target)) as Any? ?? NSNull(), "ttl": ttl], token: t)
            if let tok = r["token"] as? String { copy(tok) }
            await load()
        } catch { self.error = error.localizedDescription }
    }

    private func revoke(_ l: [String: Any]) {
        guard let t = token, let id = l["id"] as? String else { return }
        let a = NSAlert()
        a.messageText = "Отозвать ссылку?"
        a.informativeText = "Открыть приглашение по ней больше не получится. Те, кто уже принял его, останутся участниками."
        a.addButton(withTitle: "Отозвать"); a.addButton(withTitle: "Отмена")
        guard a.runModal() == .alertFirstButtonReturn else { return }
        Task {
            do { _ = try await SaturnServer.json("POST", "v1/w/invite-links/\(id)/revoke", [:], token: t); await load() }
            catch { self.error = error.localizedDescription }
        }
    }
}
