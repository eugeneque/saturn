import SwiftUI

/// Раздел «Встречи»: слева — лента записей по дням, справа — запись целиком (саммари, расшифровка, «Спросить о встрече»).
/// Записи — страницы в служебном пространстве «Встречи», но в дереве сайдбара их нет — только здесь. Как meetingsview.js в вебе.
struct MeetingsView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var account: AccountCenter
    @State private var shareNote: String?

    /// Общие пространства: им можно открыть запись встречи — так же, как упоминанием на странице.
    private var teamSpaces: [Space] {
        let team = Set((library.setting("sync.team") ?? "").split(separator: ",").map(String.init))
        return library.spaces.filter { $0.type == "team" || ($0.type.isEmpty && team.contains($0.id)) }
    }

    /// Встречи — личное хранилище: поделиться ссылкой (прочитает любой, у кого она есть) или открыть участникам пространства.
    private func share(_ page: String, space: Space?) {
        let token = account.syncAuth?.token
        Task {
            do {
                if let space {
                    _ = try await SpaceAPI.call("v1/w/pages/\(page)/grant", ["spaceId": space.id], token: token)
                    shareNote = "Запись открыта участникам «\(space.name)»: чтение и комментарии"
                } else {
                    let r = try await SpaceAPI.call("v1/w/pages/\(page)/public", [:], token: token)
                    guard let t = r["token"] as? String, let url = URL(string: "app/public.html#\(t)", relativeTo: AccountAPI.server)?.absoluteURL else { return }
                    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(url.absoluteString, forType: .string)
                    shareNote = "Ссылка на запись скопирована: по ней запись можно прочитать без входа"
                }
            } catch { shareNote = error.localizedDescription }
        }
    }
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    let selected: String?

    @State private var query = ""
    @State private var pendingDelete: MeetingRecorder.Record?

    var body: some View {
        let all = records
        let shown = filtered(all)
        let current = selected.flatMap { id in all.contains { $0.page == id } ? id : nil }
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                header(count: all.count)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 2) {
                        ForEach(groups(shown), id: \.title) { group in
                            MonoLabel(group.title).padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 6)
                            ForEach(group.items) { r in
                                MeetingRow(record: r, accent: Theme.accent(planet), title: library.page(r.page)?.displayTitle ?? r.meta.service, selected: current == r.page) {
                                    withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { workspace.open(.meetings(r.page)) }
                                }
                                .contextMenu {
                                    Button("Открыть во вкладке") { workspace.open(.page(r.page)) }
                                    Button("Скопировать ссылку на запись") { share(r.page, space: nil) }
                                    ForEach(teamSpaces) { sp in Button("Открыть участникам «\(sp.name)»") { share(r.page, space: sp) } }
                                    Divider()
                                    Button("Удалить", role: .destructive) { pendingDelete = r }
                                }
                                .transition(.opacity.combined(with: .move(edge: .top)))
                            }
                        }
                        if shown.isEmpty { empty(searching: !query.isEmpty) }
                    }
                    .padding(.horizontal, 8).padding(.bottom, 20)
                    .animation(.spring(response: 0.35, dampingFraction: 0.85), value: shown.map(\.id))
                }
            }
            .frame(width: 330)
            Rectangle().fill(Theme.line).frame(width: 1)
            Group {
                if let current {
                    VStack(spacing: 0) {
                        MeetingVoicesBar(page: current)
                        PageView(pageID: current)
                    }
                    .id(current)
                    .transition(.opacity)
                } else {
                    VStack(spacing: 12) {
                        badge(size: 52)
                        Text(all.isEmpty ? "Здесь появятся записи встреч" : "Выберите запись слева").font(Theme.text(13)).foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .animation(.easeOut(duration: 0.2), value: current)
        }
        .alert(shareNote ?? "", isPresented: Binding(get: { shareNote != nil }, set: { if !$0 { shareNote = nil } })) {
            Button("Понятно", role: .cancel) {}
        }
        .alert("Удалить запись «\(pendingDelete.flatMap { library.page($0.page)?.displayTitle } ?? "")»?",
               isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button("Удалить", role: .destructive) {
                if let r = pendingDelete { meetings.delete(r); workspace.open(.meetings(nil)) }
                pendingDelete = nil
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Расшифровка, саммари и аудио будут удалены без возможности восстановления.")
        }
    }

    /// Пересчитывается при каждом изменении библиотеки: новая запись появляется в ленте сама.
    private var records: [MeetingRecorder.Record] {
        _ = library.pages
        return meetings.records()
    }

    private func filtered(_ all: [MeetingRecorder.Record]) -> [MeetingRecorder.Record] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return all }
        return all.filter { r in
            let text = [library.page(r.page)?.displayTitle ?? "", r.summary?.summary ?? "", r.meta.attendees.joined(separator: " ")].joined(separator: " ")
            return text.localizedCaseInsensitiveContains(q)
        }
    }

    private struct DayGroup { let title: String; var items: [MeetingRecorder.Record] }

    private func groups(_ list: [MeetingRecorder.Record]) -> [DayGroup] {
        var out: [DayGroup] = []
        for r in list {
            let t = Self.dayTitle(r.meta.started)
            if out.last?.title == t { out[out.count - 1].items.append(r) } else { out.append(DayGroup(title: t, items: [r])) }
        }
        return out
    }

    private static func dayTitle(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return "Сегодня" }
        if cal.isDateInYesterday(d) { return "Вчера" }
        let sameYear = cal.component(.year, from: d) == cal.component(.year, from: Date())
        let f = DateFormatter()
        f.locale = Locale(identifier: "ru_RU")
        f.dateFormat = sameYear ? "d MMMM" : "d MMMM yyyy"
        return f.string(from: d)
    }

    private func header(count: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                SerifTitle("Встречи", size: 26)
                Spacer()
                recordButton
            }
            Text(count > 0 ? "\(count) \(Self.plural(count)) · расшифровка и саммари" : "Микрофон и звук звонка — на устройстве")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            SearchField(text: $query, prompt: "Поиск по встречам").padding(.top, 8)
        }
        .padding(.horizontal, 16).padding(.top, 22).padding(.bottom, 4)
    }

    @ViewBuilder
    private var recordButton: some View {
        switch meetings.phase {
        case .recording:
            Button { meetings.toggle() } label: {
                HStack(spacing: 6) { Circle().fill(Theme.danger).frame(width: 8, height: 8); Text("Остановить") }
            }
            .buttonStyle(QuietButtonStyle())
            .foregroundStyle(Theme.danger)
        case .processing:
            HStack(spacing: 6) { ProgressView().controlSize(.small); Text(meetings.stage).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(1) }
        default:
            Button { meetings.toggle() } label: { Label("Записать", systemImage: "mic") }
                .buttonStyle(QuietButtonStyle())
        }
    }

    private func empty(searching: Bool) -> some View {
        VStack(spacing: 6) {
            if searching {
                Text("Ничего не нашлось").font(Theme.text(13)).foregroundStyle(Theme.muted)
            } else {
                badge(size: 52).padding(.bottom, 6)
                Text("Записей пока нет").font(Theme.text(13.5, weight: .semibold))
                Text("Нажмите «Записать», когда начнётся звонок, — запись появится здесь.")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20).padding(.vertical, 48)
    }

    private func badge(size: CGFloat) -> some View {
        Image(systemName: "waveform").font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Theme.accent(planet))
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.3, style: .continuous).fill(Theme.accent(planet).opacity(0.12)))
    }

    private static func plural(_ n: Int) -> String {
        let a = n % 10, b = n % 100
        if a == 1 && b != 11 { return "запись" }
        if (2...4).contains(a) && !(12...14).contains(b) { return "записи" }
        return "записей"
    }
}

private struct MeetingRow: View {
    let record: MeetingRecorder.Record
    let accent: Color
    let title: String
    let selected: Bool
    let open: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: open) {
            HStack(alignment: .top, spacing: 11) {
                Image(systemName: "waveform").font(.system(size: 13, weight: .semibold)).foregroundStyle(accent)
                    .frame(width: 34, height: 34)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(accent.opacity(0.12)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(Theme.text(13.5, weight: .semibold)).lineLimit(1)
                    Text(meta).font(Theme.text(11.5)).foregroundStyle(Theme.muted).lineLimit(1)
                    if let s = record.summary?.summary, !s.isEmpty {
                        Text(s).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(2).padding(.top, 3)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(selected ? Theme.selected : hovering ? Theme.hover : .clear))
            .contentShape(Rectangle())
            .scaleEffect(hovering && !selected ? 1.005 : 1)
        }
        .buttonStyle(PressableStyle())
        .onHover { h in withAnimation(.easeOut(duration: 0.15)) { hovering = h } }
    }

    private var meta: String {
        let time = record.meta.started.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute())
        let minutes = max(Int(record.meta.ended.timeIntervalSince(record.meta.started) / 60), 1)
        return "\(time) · \(minutes) мин" + (record.meta.service == "Встреча" ? "" : " · \(record.meta.service)")
    }
}
