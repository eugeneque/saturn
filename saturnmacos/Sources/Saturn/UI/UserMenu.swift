import SwiftUI
import AppKit

/// Пользователь в правом верхнем углу окна: аватар с именем, по клику — карточка-меню (профиль, входящие,
/// приглашения, подписка, настройки, выход). Как usermenu.js в вебе.
struct UserButton: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var account: AccountCenter
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seenRelease = ""
    @AppStorage(Inbox.seenKey, store: AppPaths.defaults) private var inboxSeen = 0.0
    @State private var open = false
    @State private var inbox = false
    @State private var invitations = false
    @State private var newProfile = false
    @State private var hovering = false

    var body: some View {
        let unread = Inbox.items(meetings: meetings, seenRelease: seenRelease, seen: inboxSeen).filter(\.fresh).count + account.invitations.count
            + account.commentReplies.filter { !$0.read }.count
        Button { open.toggle() } label: {
            HStack(spacing: 7) {
                ProfileAvatar(profile: profiles.current, size: 24)
                    .overlay(alignment: .topTrailing) {
                        if unread > 0 {
                            Circle().fill(Theme.danger).frame(width: 8, height: 8)
                                .overlay(Circle().strokeBorder(Theme.sidebar, lineWidth: 1.5))
                                .offset(x: 1, y: -1)
                                .transition(.scale.combined(with: .opacity))
                        }
                    }
                Text(profiles.current.name.split(separator: " ").first.map(String.init) ?? profiles.current.name)
                    .font(Theme.text(12.5, weight: .medium)).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 8.5, weight: .bold)).foregroundStyle(Theme.faint)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
            .padding(.leading, 4).padding(.trailing, 9)
            .frame(height: 32)
            .background(Capsule().fill(open || hovering ? Theme.surface : .clear))
            .overlay(Capsule().strokeBorder(open || hovering ? Theme.line : .clear))
            .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle(scale: 0.96))
        .onHover { h in withAnimation(.easeOut(duration: 0.15)) { hovering = h } }
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: open)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: unread)
        .popover(isPresented: $open, arrowEdge: .bottom) {
            UserMenu(unread: unread, close: { open = false },
                     showInbox: { open = false; DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { inbox = true } },
                     showInvitations: { open = false; invitations = true },
                     newProfile: { open = false; newProfile = true })
        }
        .background {
            Color.clear.popover(isPresented: $inbox, arrowEdge: .bottom) {
                InboxView(close: { inbox = false })
                    .onDisappear { inboxSeen = Date().timeIntervalSince1970; account.markCommentRepliesRead() }
            }
        }
        .sheet(isPresented: $invitations) { InvitationsSheet() }
        .sheet(isPresented: $newProfile) { NewProfileSheet() }
        .help(profiles.current.email)
    }
}

// MARK: - Меню

private struct UserMenu: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    let unread: Int
    let close: () -> Void
    let showInbox: () -> Void
    let showInvitations: () -> Void
    let newProfile: () -> Void
    @State private var appeared = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { go { workspace.settingsSection = .profile; workspace.open(.settings) } } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(profiles.current.name).font(Theme.text(15, weight: .semibold)).lineLimit(1)
                        Text(profiles.current.email.isEmpty ? "Почта не указана" : profiles.current.email)
                            .font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    ProfileAvatar(profile: profiles.current, size: 40)
                        .padding(3)
                        .background(Circle().fill(AngularGradient(colors: [.pink, .orange, .yellow, .purple, .pink], center: .center)))
                }
                .padding(.leading, 14).padding(.trailing, 12).padding(.vertical, 12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.surface))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle(scale: 0.98))

            VStack(spacing: 1) {
                item(0, "checkmark.seal", "Профиль") { go { workspace.settingsSection = .profile; workspace.open(.settings) } }
                item(1, "tray", "Входящие", action: showInbox) {
                    if unread > 0 {
                        Text("\(unread)").font(.system(size: 11, weight: .semibold)).foregroundStyle(.white)
                            .padding(.horizontal, 6).frame(minWidth: 20, minHeight: 20)
                            .background(Capsule().fill(Theme.danger))
                    }
                }
                item(2, "person.badge.plus", "Приглашения", action: showInvitations) {
                    Image(systemName: "plus").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.muted)
                        .frame(width: 22, height: 22)
                        .background(Circle().fill(Theme.surface))
                        .overlay(Circle().strokeBorder(Theme.line))
                }
                item(3, "creditcard", "Подписка") { go { workspace.open(.pro) } } trailing: {
                    let pro = profiles.current.plan == .pro
                    HStack(spacing: 3) {
                        Image(systemName: "bolt.fill").font(.system(size: 9))
                        Text(pro ? "PRO" : "FREE").font(.system(size: 11, weight: .heavy))
                    }
                    .foregroundStyle(pro ? Color(hex: 0x0D4A12) : Theme.muted)
                    .padding(.horizontal, 8).frame(height: 22)
                    .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(pro ? Color(hex: 0xA6F4A1) : Theme.hover))
                }
                item(4, "switch.2", "Настройки") { go { workspace.settingsSection = .general; workspace.open(.settings) } }
            }
            .padding(.vertical, 6)

            // Профили на этом Mac: переключение и новый.
            Rectangle().fill(Theme.line).frame(height: 1).padding(.horizontal, -10)
            VStack(spacing: 1) {
                ForEach(profiles.profiles.filter { $0.id != profiles.current.id }) { p in
                    item(5, "arrow.left.arrow.right", "Перейти: \(p.name)") { go { profiles.switchTo(p.id) } }
                }
                item(5, "person.crop.circle.badge.plus", "Новый профиль", action: newProfile)
            }
            .padding(.vertical, 6)

            Rectangle().fill(Theme.line).frame(height: 1).padding(.horizontal, -10)
            item(6, "rectangle.portrait.and.arrow.right", "Выйти") { go { Task { await account.signOut() } } }
                .padding(.top, 6)
        }
        .padding(10)
        .frame(width: 300)
        .onAppear { withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { appeared = true } }
    }

    private func go(_ action: @escaping () -> Void) { close(); action() }

    private func item(_ order: Int, _ symbol: String, _ title: String, action: @escaping () -> Void) -> some View {
        item(order, symbol, title, action: action) { EmptyView() }
    }

    private func item<T: View>(_ order: Int, _ symbol: String, _ title: String, action: @escaping () -> Void, @ViewBuilder trailing: () -> T) -> some View {
        MenuRow(symbol: symbol, title: title, action: action, trailing: trailing())
            .opacity(appeared ? 1 : 0)
            .offset(y: appeared ? 0 : 4)
            .animation(.spring(response: 0.4, dampingFraction: 0.85).delay(Double(order) * 0.02), value: appeared)
    }
}

/// Строка меню пользователя: значок, название, справа — бейдж; подсветка по наведению.
private struct MenuRow<Trailing: View>: View {
    let symbol: String
    let title: String
    let action: () -> Void
    let trailing: Trailing
    var height: CGFloat = 36
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 14, weight: .medium)).frame(width: 20)
                    .scaleEffect(hovering ? 1.08 : 1)
                if !title.isEmpty { Text(title).font(Theme.text(13.5)).lineLimit(1) }
                Spacer(minLength: 4)
                trailing
            }
            .padding(.leading, 12).padding(.trailing, 10)
            .frame(height: height)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(hovering ? Theme.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(scale: 0.98))
        .onHover { h in withAnimation(.easeOut(duration: 0.12)) { hovering = h } }
    }
}

// MARK: - Входящие

/// События Artifact для «Входящих»: новая версия и готовые записи встреч за две недели.
enum Inbox {
    static let seenKey = "saturn.inbox.seen"

    struct Item: Identifiable {
        let id: String
        let symbol: String
        let time: Date
        let title: String
        let detail: String
        let fresh: Bool
        let route: Route
    }

    @MainActor
    static func items(meetings: MeetingRecorder, seenRelease: String, seen: Double) -> [Item] {
        let latest = Changelog.latest
        var out = [Item(id: "release-" + latest.version, symbol: "gift", time: latest.day,
                        title: "Artifact \(latest.version): \(latest.title)", detail: latest.dateTitle,
                        fresh: seenRelease != latest.version, route: .whatsNew)]
        let since = Date().addingTimeInterval(-14 * 86_400)
        for r in meetings.records() where r.meta.ended > since {
            out.append(Item(id: r.id, symbol: "waveform", time: r.meta.ended,
                            title: "Запись встречи готова: \(r.summary?.title.isEmpty == false ? r.summary!.title : r.meta.calendarTitle ?? r.meta.service)",
                            detail: r.summary != nil ? "Саммари, решения и задачи — внутри" : "Расшифровка сохранена",
                            fresh: r.meta.ended.timeIntervalSince1970 > seen, route: .meetings(r.page)))
        }
        return out.sorted { $0.time > $1.time }
    }
}

private struct InboxView: View {
    @EnvironmentObject var account: AccountCenter
    @State private var inviteError = ""
    @State private var responding = false
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var workspace: Workspace
    @AppStorage(Changelog.seenKey, store: AppPaths.defaults) private var seenRelease = ""
    @AppStorage(Inbox.seenKey, store: AppPaths.defaults) private var inboxSeen = 0.0
    let close: () -> Void

    var body: some View {
        let items = Inbox.items(meetings: meetings, seenRelease: seenRelease, seen: inboxSeen)
        VStack(alignment: .leading, spacing: 2) {
            Text("Входящие").font(Theme.text(13.5, weight: .semibold)).padding(.horizontal, 10).padding(.top, 4).padding(.bottom, 6)
            if items.isEmpty && account.invitations.isEmpty && account.commentReplies.isEmpty {
                Text("Пока тихо").font(Theme.text(13)).foregroundStyle(Theme.muted).frame(maxWidth: .infinity).padding(.vertical, 30)
            }
            ForEach(account.invitations) { invite in
                VStack(alignment: .leading, spacing: 5) {
                    Text("Приглашение в «\(invite.spaceName)»").font(Theme.text(13, weight: .semibold))
                    Text(invite.senderName.isEmpty ? invite.senderEmail : "\(invite.senderName) · \(invite.senderEmail)").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                    HStack {
                        Button("Принять") { respond(invite, accept: true) }
                        Button("Отклонить") { respond(invite, accept: false) }
                    }.disabled(responding)
                }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
            }
            if !inviteError.isEmpty { Text(inviteError).font(Theme.text(11.5)).foregroundStyle(Theme.danger).padding(.horizontal, 10) }
            ForEach(merged(items)) { i in
                MenuRow(symbol: i.symbol, title: "", action: { open(i) }, trailing: InboxLine(item: i), height: 54)
            }
        }
        .padding(8)
        .frame(width: 360)
        .task { await account.refreshInvitations(); await account.refreshCommentReplies() }
    }
    /// События Artifact и ответы на ваши комментарии — вместе, свежие сверху.
    private func merged(_ items: [Inbox.Item]) -> [Inbox.Item] {
        let replies = account.commentReplies.map { r in
            Inbox.Item(id: "note-" + r.id, symbol: "arrowshape.turn.up.left", time: Date(timeIntervalSince1970: r.created / 1000),
                       title: "\(r.actor.name) ответил(а) на ваш комментарий",
                       detail: "«\(r.preview.count > 90 ? String(r.preview.prefix(89)) + "…" : r.preview)» · \(r.pageTitle)",
                       fresh: !r.read, route: .page(r.pageId))
        }
        return (items + replies).sorted { $0.time > $1.time }
    }
    private func open(_ i: Inbox.Item) {
        close()
        if i.id.hasPrefix("note-"), let r = account.commentReplies.first(where: { "note-" + $0.id == i.id }) {
            account.markCommentRepliesRead([r.id])
            EditorController.focusComment(page: r.pageId, comment: r.commentId)
        }
        workspace.open(i.route)
    }
    private func respond(_ invite: AccountCenter.Invitation, accept: Bool) {
        responding = true; inviteError = ""
        Task {
            defer { responding = false }
            do { try await account.respondToInvitation(invite.id, accept: accept) }
            catch { inviteError = error.localizedDescription; await account.refreshInvitations() }
        }
    }
}

private struct InboxLine: View {
    let item: Inbox.Item

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(Theme.text(13, weight: item.fresh ? .semibold : .medium)).lineLimit(2)
                Text("\(item.detail) · \(item.time.formatted(.relative(presentation: .named)))").font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            if item.fresh { Circle().fill(Color(hex: 0x1F8A8A)).frame(width: 7, height: 7) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Приглашения

private struct InvitationsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var account: AccountCenter
    @State private var spaces: [InviteSpace] = []
    @State private var selected = ""
    @State private var email = ""
    @State private var message = ""
    @State private var busy = false

    private struct InviteSpace: Decodable, Identifiable { let id, name: String; let icon: String? }
    private struct Bootstrap: Decodable { let space: [InviteSpace] }
    private struct Sent: Decodable { let ok: Bool }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Приглашения").font(Theme.text(15, weight: .semibold))
            Text("Совместная работа над пространствами").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            Text("Пригласить в пространство").font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.faint)
            Picker("Пространство", selection: $selected) {
                if spaces.isEmpty { Text("Нет доступных пространств").tag("") }
                ForEach(spaces) { space in Text("\(space.icon ?? "") \(space.name)").tag(space.id) }
            }
            HStack {
                TextField("Почта пользователя", text: $email).textFieldStyle(.roundedBorder)
                Button("Пригласить") { Task { await invite() } }.disabled(selected.isEmpty || email.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            }
            Text("Приглашение появится во входящих пользователя Artifact.").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            if !message.isEmpty { Text(message).font(Theme.text(11.5)).foregroundStyle(Theme.muted) }
            HStack { Spacer(); Button("Закрыть") { dismiss() }.keyboardShortcut(.cancelAction) }
        }.padding(20).frame(width: 480).task { await load() }
    }
    private func load() async {
        guard let token = account.syncAuth?.token else { message = "Войдите в аккаунт Artifact"; return }
        do {
            let result: Bootstrap = try await AccountAPI.call("GET", "v1/w/bootstrap", token: token)
            spaces = result.space; selected = spaces.first?.id ?? ""
        } catch { message = error.localizedDescription }
    }
    private func invite() async {
        guard let token = account.syncAuth?.token else { message = "Войдите в аккаунт Artifact"; return }
        busy = true; defer { busy = false }
        do {
            let _: Sent = try await AccountAPI.call("POST", "v1/w/invites", body: ["spaceId": selected, "email": email], token: token)
            email = ""; message = "Приглашение отправлено"
        } catch { message = error.localizedDescription }
    }
}

extension Notification.Name {
    static let saturnInvitationAccepted = Notification.Name("saturnInvitationAccepted")
    static let saturnFocusComment = Notification.Name("saturnFocusComment")
}
