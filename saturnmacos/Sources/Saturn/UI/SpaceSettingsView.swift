import SwiftUI
import UniformTypeIdentifiers

/// Запросы к серверу для настроек пространства — те же, что у веба (saturnweb/src/store.js, saturnadmin/src/workspace.ts).
@MainActor
enum SpaceAPI {
    struct Failure: LocalizedError { let message: String; var errorDescription: String? { message } }

    static func call(_ path: String, _ body: [String: Any]? = nil, token: String?) async throws -> [String: Any] {
        guard let token, let url = URL(string: path, relativeTo: AccountAPI.server)?.absoluteURL else {
            throw Failure(message: "Войдите в аккаунт Artifact — участники и доступы хранятся на сервере")
        }
        var req = URLRequest(url: url, timeoutInterval: 30)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw Failure(message: json["error"] as? String ?? "Сервер ответил \(http.statusCode)")
        }
        return json
    }
}

/// Настройки пространства — как в вебе (spacesettings.js). Создатель управляет названием и иконкой, участниками
/// и их доступом к проектам, проектами с кодами задач и запретами Artifact MCP; участник видит всё для чтения и может выйти.
struct SpaceSettingsView: View {
    enum Tab: String, CaseIterable { case general = "Общие", members = "Участники", invites = "Приглашения", projects = "Проекты", mcp = "Artifact MCP" }

    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var workspace: Workspace
    @Environment(\.dismiss) private var dismiss
    let spaceID: String
    @State var tab: Tab = .general
    @State private var access: [String: Any]?
    @State private var error: String?
    @State private var busy = false

    private var space: Space? { library.space(spaceID) }
    private var owner: Bool { library.setting("sync.shared.\(spaceID)") != "1" }
    private var team: Bool { space.map { $0.type == "team" || ($0.type.isEmpty && library.setting("sync.team")?.split(separator: ",").contains(Substring($0.id)) == true) } ?? false }
    private var token: String? { account.syncAuth?.token }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                SpaceBadge(space: space, team: team, size: 26)
                Text(space?.name ?? "Пространство").font(Theme.text(15, weight: .semibold))
                Spacer()
                if !owner { Text("Только просмотр").font(Theme.text(12)).foregroundStyle(Theme.faint) }
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 12)
            Picker("", selection: $tab) { ForEach(Tab.allCases.filter { $0 != .invites || (team && owner) }, id: \.self) { Text($0.rawValue).tag($0) } }
                .pickerStyle(.segmented).labelsHidden().padding(.horizontal, 20)
            Rectangle().fill(Theme.line).frame(height: 1).padding(.top, 12)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let error { Text(error).font(Theme.text(12.5)).foregroundStyle(.red) }
                    if space != nil {
                        switch tab {
                        case .general: general
                        case .members: members
                        case .invites: InviteLinksView(spaceID: spaceID)
                        case .projects: projects
                        case .mcp: mcp
                        }
                    }
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(width: 600, height: 560)
        .task { await load() }
    }

    private func load() async {
        guard owner else { return }
        do { access = try await SpaceAPI.call("v1/w/spaces/\(spaceID)/access", token: token); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
            await load()
            busy = false
        }
    }

    // MARK: - Общие

    @State private var name = ""
    @State private var confirmDelete = false

    private var general: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                SpaceBadge(space: space, team: team, size: 56)
                VStack(alignment: .leading, spacing: 6) {
                    TextField("Название", text: $name).textFieldStyle(.roundedBorder).disabled(!owner)
                        .onAppear { name = space?.name ?? "" }
                        .onSubmit { commitName() }
                    Text(team ? "Общее пространство: участники видят открытые им проекты" : "Личное пространство: доступ только у вас")
                        .font(Theme.text(12)).foregroundStyle(Theme.muted)
                }
            }
            if owner {
                MonoLabel("Иконка")
                HStack(spacing: 6) {
                    ForEach(["🪐", "💼", "🏠", "🚀", "📚", "🎯", "🌿", "🧪", "🎨", "🛠️"], id: \.self) { i in
                        Button { library.setSpaceIcon(spaceID, i) } label: {
                            Text(i).font(.system(size: 16)).frame(width: 32, height: 32)
                                .background(RoundedRectangle(cornerRadius: 8).strokeBorder(space?.icon == i && space?.iconImage.isEmpty == true ? Theme.ink.opacity(0.5) : Theme.line))
                        }.buttonStyle(.plain)
                    }
                }
                HStack {
                    Button("Загрузить SVG…", action: uploadSVG).buttonStyle(QuietButtonStyle())
                    if space?.iconImage.isEmpty == false { Button("Убрать SVG") { library.setSpaceIconImage(spaceID, "") }.buttonStyle(QuietButtonStyle()) }
                }
                if !team {
                    settingRow("Сделать общим", "Появятся участники, приглашения и доступы к проектам") {
                        Button("Сделать общим") { library.setSpaceType(spaceID, "team") }.buttonStyle(QuietButtonStyle())
                    }
                }
            }
            settingRow(owner ? "Удалить пространство" : "Покинуть пространство",
                       owner ? "Все проекты, папки и страницы будут удалены" : "Вы потеряете доступ к его проектам и страницам") {
                Button(owner ? "Удалить" : "Покинуть", role: .destructive) { confirmDelete = true }.buttonStyle(QuietButtonStyle())
            }
        }
        .onDisappear(perform: commitName)
        .alert(owner ? "Удалить «\(space?.name ?? "")»?" : "Покинуть «\(space?.name ?? "")»?", isPresented: $confirmDelete) {
            Button(owner ? "Удалить" : "Покинуть", role: .destructive) {
                if owner {
                    library.deleteSpace(spaceID); dismiss(); workspace.open(.dashboard)
                } else {
                    run { _ = try await SpaceAPI.call("v1/w/spaces/\(spaceID)/leave", [:], token: token); dismiss(); workspace.open(.dashboard) }
                }
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text(owner ? "Будут удалены все проекты, папки и \(library.pages.filter { $0.spaceId == spaceID }.count) страниц. Участники потеряют доступ. Восстановить нельзя."
                       : "Вернуться можно будет только по новому приглашению.")
        }
    }

    private func commitName() {
        let v = name.trimmingCharacters(in: .whitespaces)
        if owner, !v.isEmpty, v != space?.name { library.renameSpace(spaceID, to: v) }
    }

    private func uploadSVG() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType.svg]
        guard panel.runModal() == .OK, let url = panel.url, let data = try? Data(contentsOf: url) else { return }
        guard data.count <= 64 * 1024 else { error = "SVG больше 64 КБ — упростите файл"; return }
        guard String(decoding: data, as: UTF8.self).range(of: "<svg", options: .caseInsensitive) != nil else { error = "Это не SVG-файл"; return }
        library.setSpaceIconImage(spaceID, "data:image/svg+xml;base64," + data.base64EncodedString())
    }

    private func settingRow<V: View>(_ title: String, _ detail: String, @ViewBuilder _ trailing: () -> V) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.text(13.5))
                Text(detail).font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
            Spacer()
            trailing()
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }

    // MARK: - Участники

    @State private var email = ""
    @State private var inviteProjects: [String]?

    private func projectsFrom(_ v: Any?) -> [String]? { v as? [String] }

    private var members: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !owner {
                Text("Участников приглашает создатель пространства.").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                ForEach(library.members(of: spaceID)) { m in memberLine(m.title, m.email) }
            } else if !team {
                Text("Это личное пространство. Сделайте его общим на вкладке «Общие», чтобы приглашать людей.").foregroundStyle(Theme.muted)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        TextField("Почта коллеги", text: $email).textFieldStyle(.roundedBorder)
                        Button("Пригласить") {
                            let mail = email.trimmingCharacters(in: .whitespaces)
                            run {
                                _ = try await SpaceAPI.call("v1/w/invites", ["spaceId": spaceID, "email": mail, "projects": inviteProjects ?? NSNull()], token: token)
                                email = ""
                            }
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(busy || email.trimmingCharacters(in: .whitespaces).isEmpty || inviteProjects?.isEmpty == true)
                    }
                    AccessPicker(projects: library.projects(in: spaceID), value: $inviteProjects)
                }
                .padding(12).background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))

                if let access {
                    let me = access["owner"] as? [String: Any]
                    memberLine((me?["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? me?["email"] as? String ?? "", "Создатель — доступ ко всему")
                    ForEach((access["members"] as? [[String: Any]] ?? []).indices, id: \.self) { i in
                        let m = (access["members"] as? [[String: Any]] ?? [])[i]
                        let id = m["id"] as? String ?? ""
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text((m["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? m["email"] as? String ?? "").font(Theme.text(13.5))
                                    Text(m["email"] as? String ?? "").font(Theme.text(12)).foregroundStyle(Theme.muted)
                                }
                                Spacer()
                                Button("Исключить", role: .destructive) {
                                    run { _ = try await SpaceAPI.call("v1/w/spaces/\(spaceID)/members/remove", ["userId": id], token: token) }
                                }.buttonStyle(QuietButtonStyle())
                            }
                            AccessPicker(projects: library.projects(in: spaceID), value: Binding(
                                get: { projectsFrom(m["projects"]) },
                                set: { v in
                                    if let v, v.isEmpty { return }
                                    run { _ = try await SpaceAPI.call("v1/w/spaces/\(spaceID)/access", ["userId": id, "projects": v ?? NSNull()], token: token) }
                                }))
                        }
                        .padding(12).background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
                    }
                    let invites = access["invites"] as? [[String: Any]] ?? []
                    if !invites.isEmpty {
                        MonoLabel("Ждут ответа")
                        ForEach(invites.indices, id: \.self) { i in
                            let inv = invites[i]
                            HStack {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(inv["email"] as? String ?? "").font(Theme.text(13.5))
                                    Text(projectsFrom(inv["projects"]).map { "Проекты: " + $0.compactMap { library.folder($0)?.name }.joined(separator: ", ") } ?? "Всё пространство")
                                        .font(Theme.text(12)).foregroundStyle(Theme.muted)
                                }
                                Spacer()
                                Button("Отозвать") {
                                    run { _ = try await SpaceAPI.call("v1/w/spaces/\(spaceID)/invites/cancel", ["inviteId": inv["id"] as? String ?? ""], token: token) }
                                }.buttonStyle(QuietButtonStyle())
                            }
                        }
                    }
                } else if error == nil {
                    ProgressView().controlSize(.small)
                }
            }
        }
    }

    private func memberLine(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(Theme.text(13.5))
            Text(detail).font(Theme.text(12)).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12).background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }

    // MARK: - Проекты

    @State private var newProject = false
    @State private var deleting: Folder?

    private var projects: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Проект — отдельная структура папок и страниц со своими задачами. Код делает ключи задач уникальными: SYNT-1, SYNT-2…")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            ForEach(library.projects(in: spaceID)) { p in ProjectSettingsRow(project: p, owner: owner) { deleting = p } }
            if library.projects(in: spaceID).isEmpty { Text("Проектов пока нет.").foregroundStyle(Theme.muted) }
            if owner { Button("Новый проект…") { newProject = true }.buttonStyle(PrimaryButtonStyle()) }
        }
        .sheet(isPresented: $newProject) { NewProjectSheet(space: spaceID) { _ in } }
        .alert("Удалить проект «\(deleting?.name ?? "")»?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button("Удалить вместе со страницами", role: .destructive) {
                if let p = deleting {
                    for var t in library.tasks where t.projectId == p.id { t.projectId = nil; t.number = nil; library.saveTask(t) }
                    library.deleteFolder(p.id)
                }
                deleting = nil
            }
            Button("Отмена", role: .cancel) { deleting = nil }
        } message: {
            let ids = Set(deleting.map { library.folderTree($0.id) } ?? [])
            Text("Вместе с ним будут удалены \(library.pages.filter { $0.folderId.map(ids.contains) ?? false }.count) страниц и вложенные папки. Восстановить их будет нельзя.")
        }
    }

    // MARK: - Artifact MCP

    private var mcpConfig: [String: Any] { (access?["space"] as? [String: Any])?["mcp"] as? [String: Any] ?? [:] }

    private func setMCP(_ patch: [String: Any]) {
        var m = mcpConfig
        for (k, v) in patch { m[k] = v }
        // Сервер дополняет запись пространства — меняется только mcp.
        run { _ = try await SpaceAPI.call("v1/w/sync", ["ops": [["kind": "space", "id": spaceID, "data": ["mcp": m]]]], token: token) }
    }

    private func blocked(_ key: String) -> [String] { mcpConfig[key] as? [String] ?? [] }

    @State private var pagePick = ""

    private var mcp: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Запреты действуют на агентов всех участников пространства — Claude Code, Codex, Cursor и других MCP-клиентов.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            if !owner {
                Text("Настраивает создатель пространства.").foregroundStyle(Theme.muted)
            } else if access == nil {
                ProgressView().controlSize(.small)
            } else {
                let off = mcpConfig["off"] as? Bool ?? false
                settingRow("Доступ агентов к пространству", "Выключите — и агенты не увидят здесь ничего") {
                    Toggle("", isOn: Binding(get: { !off }, set: { setMCP(["off": !$0]) })).toggleStyle(.switch).labelsHidden()
                }
                if !off {
                    MonoLabel("Проекты")
                    ForEach(library.projects(in: spaceID)) { p in
                        let isBlocked = blocked("projects").contains(p.id)
                        settingRow(p.name, isBlocked ? "Закрыт для агентов" : "Открыт") {
                            Toggle("", isOn: Binding(get: { !isBlocked }, set: { v in
                                var list = blocked("projects").filter { $0 != p.id }
                                if !v { list.append(p.id) }
                                setMCP(["projects": list])
                            })).toggleStyle(.switch).labelsHidden()
                        }
                    }
                    MonoLabel("Закрытые страницы")
                    ForEach(blocked("pages"), id: \.self) { id in
                        settingRow(library.page(id)?.displayTitle ?? "Страница", "Закрыта для агентов") {
                            Button("Открыть") { setMCP(["pages": blocked("pages").filter { $0 != id }]) }.buttonStyle(QuietButtonStyle())
                        }
                    }
                    HStack {
                        Picker("", selection: $pagePick) {
                            Text("Выберите страницу…").tag("")
                            ForEach(library.pages.filter { $0.spaceId == spaceID && !blocked("pages").contains($0.id) }) { Text($0.displayTitle).tag($0.id) }
                        }.labelsHidden()
                        Button("Закрыть") { setMCP(["pages": blocked("pages") + [pagePick]]); pagePick = "" }
                            .buttonStyle(QuietButtonStyle()).disabled(pagePick.isEmpty)
                    }
                }
            }
        }
    }
}

/// Доступ участника: всё пространство или отмеченные проекты.
private struct AccessPicker: View {
    let projects: [Folder]
    @Binding var value: [String]?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Picker("", selection: Binding(get: { value == nil }, set: { all in value = all ? nil : (value ?? []) })) {
                Text("Всё пространство").tag(true)
                Text("Выбранные проекты").tag(false)
            }
            .pickerStyle(.segmented).labelsHidden().fixedSize().disabled(projects.isEmpty && value == nil)
            if let selected = value {
                ForEach(projects) { p in
                    Toggle(isOn: Binding(get: { selected.contains(p.id) }, set: { on in
                        value = on ? selected + [p.id] : selected.filter { $0 != p.id }
                    })) {
                        HStack(spacing: 6) { ProjectTile(project: p, size: 16); Text(p.name); if !p.code.isEmpty { CodeChip(code: p.code) } }
                    }
                    .toggleStyle(.checkbox)
                }
                if selected.isEmpty { Text("Отметьте хотя бы один проект").font(Theme.text(12)).foregroundStyle(.red) }
            }
        }
    }
}

/// Проект в настройках: название, код задач (смена — с предупреждением), удаление.
private struct ProjectSettingsRow: View {
    @EnvironmentObject var library: Library
    let project: Folder
    let owner: Bool
    let remove: () -> Void
    @State private var name = ""
    @State private var code = ""
    @State private var confirm = false
    @State private var avatarPicker = false
    @State private var configure = false

    var body: some View {
        let tasks = library.tasks.filter { $0.projectId == project.id }.count
        HStack(spacing: 10) {
            Button { avatarPicker = true } label: {
                ProjectTile(project: project, size: 28)
            }
            .buttonStyle(.plain).disabled(!owner).help("Изменить аватарку проекта")
            .accessibilityLabel("Изменить аватарку проекта")
            .popover(isPresented: $avatarPicker) { ProjectAvatarPicker(project: project) }
            VStack(alignment: .leading, spacing: 3) {
                TextField("Название", text: $name).textFieldStyle(.roundedBorder).disabled(!owner)
                    .onSubmit { let v = name.trimmingCharacters(in: .whitespaces); if !v.isEmpty { library.renameFolder(project.id, to: v) } }
                Text("\(library.pageCount(folder: project.id)) стр. · \(tasks) задач").font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
            TextField("KOD", text: $code).textFieldStyle(.roundedBorder).font(Theme.mono(12)).frame(width: 80).disabled(!owner)
                .onChange(of: code) { code = String(code.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(5)) }
                .onSubmit {
                    guard code != project.code else { return }
                    let taken = library.projects(in: project.spaceId).contains { $0.id != project.id && $0.code == code }
                    guard Library.validCode(code), !taken else { code = project.code; return }
                    if tasks > 0 { confirm = true } else { library.setProjectCode(project.id, code) }
                }
            Button { configure = true } label: { Image(systemName: "gearshape") }.buttonStyle(IconButtonStyle()).help("Настройки проекта: типы, таскфлоу, роли, поля, версии")
            if owner { Button(action: remove) { Image(systemName: "trash") }.buttonStyle(IconButtonStyle()).help("Удалить проект") }
        }
        .padding(10).background(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
        .onAppear { name = project.name; code = project.code }
        .sheet(isPresented: $configure) { ProjectSettingsSheet(project: project) }
        .alert("Сменить код задач?", isPresented: $confirm) {
            Button("Сменить") { library.setProjectCode(project.id, code) }
            Button("Отмена", role: .cancel) { code = project.code }
        } message: {
            Text("Ключи задач изменятся: \(project.code.isEmpty ? "—" : project.code)-1 → \(code)-1. Старые упоминания на страницах перестанут находить задачи.")
        }
    }
}


struct ProjectAvatarPicker: View {
    @EnvironmentObject var library: Library
    @Environment(\.dismiss) private var dismiss
    let project: Folder
    @State private var error: String?
    private let icons = ["🪐", "💼", "🏠", "🚀", "📚", "🎯", "🌿", "🧪", "🎨", "🛠️", "💡", "💻", "🎮", "🎵", "⭐️", "🔥", "🌍", "📦", "🧩", "⚡️"]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Аватарка проекта").font(.headline)
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(36)), count: 5), spacing: 6) {
                ForEach(icons, id: \.self) { icon in
                    Button {
                        library.setProjectAvatar(project.id, icon: icon)
                        dismiss()
                    } label: {
                        Text(icon).font(.system(size: 21)).frame(width: 36, height: 36)
                            .background(RoundedRectangle(cornerRadius: 8).strokeBorder(project.icon == icon && project.iconImage.isEmpty ? Theme.ink.opacity(0.5) : Theme.line))
                    }.buttonStyle(.plain).accessibilityLabel(icon)
                }
            }
            Button("Загрузить SVG…", action: uploadSVG)
            Text("SVG до 64 КБ").font(.caption).foregroundStyle(Theme.muted)
            Button("Вернуть букву проекта") {
                library.setProjectAvatar(project.id)
                dismiss()
            }
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
        }.padding(16)
    }

    private func uploadSVG() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.svg]
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let data = try Data(contentsOf: url)
            guard data.count <= 64 * 1024 else { error = "SVG больше 64 КБ — упростите файл"; return }
            guard String(data: data, encoding: .utf8)?.range(of: "<svg", options: .caseInsensitive) != nil,
                  NSImage(data: data) != nil else { error = "Не удалось прочитать SVG-файл"; return }
            library.setProjectAvatar(project.id, image: "data:image/svg+xml;base64," + data.base64EncodedString())
            dismiss()
        } catch { self.error = "Не удалось открыть файл: \(error.localizedDescription)" }
    }
}
