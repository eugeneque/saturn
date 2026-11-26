import SwiftUI

/// Главное окно: панель разделов и сайдбар пространства слева (сайдбар прячется ⌘\), сверху — вкладки и пользователь,
/// ниже — содержимое активной вкладки.
struct AppShell: View {
    static let sidebarHiddenKey = "saturn.sidebar.collapsed"
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var account: AccountCenter
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @AppStorage(sidebarHiddenKey, store: AppPaths.defaults) private var sidebarHidden = false
    @AppStorage(Sidebar.activeSpaceKey, store: AppPaths.defaults) private var activeSpaceID = ""

    var body: some View {
        HStack(spacing: 0) {
            if !sidebarHidden {
                Sidebar()
                    .frame(width: 264)
                    .background(Theme.sidebar)
                    .transition(reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
                Rectangle().fill(Theme.line).frame(width: 1)
                    .transition(.opacity)
            }
            VStack(spacing: 0) {
                // На доске задач панели вкладок нет: доска занимает окно целиком.
                if workspace.activeRoute == .tasks || workspace.activeRoute?.isPlanning == true || workspace.activeRoute?.isWiki == true {
                    TasksChrome()
                } else {
                    TabBar()
                    Rectangle().fill(Theme.line).frame(height: 1)
                }
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.surface)
            }
        }
        .sheet(isPresented: $workspace.settingsOpen) { SettingsView() }
        .environmentObject(ModelStore.shared)
        .environmentObject(profiles.library)
        .foregroundStyle(Theme.ink)
        .tint(Theme.accent(planet))
        .ignoresSafeArea()
        .frame(minWidth: 1040, minHeight: 640)
        .background {
            Button("") { withAnimation(reduceMotion ? nil : Theme.standardMotion) { sidebarHidden.toggle() } }
                .keyboardShortcut("\\", modifiers: .command).opacity(0).allowsHitTesting(false)
        }
        .onAppear { workspace.load(profile: profiles.current.id) }
        .onChange(of: profiles.current.id) { workspace.load(profile: profiles.current.id) }
        .task(id: "\(profiles.current.id)|\(activeSpaceID)|\(account.user?.id ?? "")") {
            await SpacePresence.shared.run(space: activeSpaceID, library: profiles.library, account: account)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch workspace.activeRoute {
        case .dashboard, nil: DashboardView()
        case .space(let id): CollectionView(space: id, folder: nil).id(id)
        case .folder(let id): FolderRoute(folder: id).id(id)
        case .page(let id): PageView(pageID: id).id(id)
        case .mail: MailView()
        case .calendar: CalendarView()
        case .tasks: TasksView()
        case .planning(let id): PlanningView(projectID: id)
        case .wikis, .wiki, .wikiPage: WikiRouteView(route: workspace.activeRoute!)
        case .apps: AppsView()
        case .mcp: MCPView()
        case .settings: DashboardView() // старые сохранённые вкладки; «Настройки» теперь окно поверх
        case .pro: ProView()
        case .whatsNew: WhatsNewView()
        case .meetings(let page): MeetingsView(selected: page)
        }
    }
}

private struct FolderRoute: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var sync: SyncCenter
    let folder: String
    @State private var asking = false

    var body: some View {
        if let f = library.folder(folder), f.isProject {
            // Главная проекта — текстовая страница с сеткой виджетов, а не плитки папок.
            if library.page(Library.homePageID(f.id)) != nil {
                PageView(pageID: Library.homePageID(f.id)).id(f.id)
            } else {
                // Своя главная создаётся здесь; в чужом пространстве её создаёт сервер — общую не затереть до синхронизации.
                Text(asking ? "Загружаем обзор проекта…" : "").font(Theme.text(13)).foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .task(id: f.id) {
                        if library.setting("sync.shared.\(f.spaceId)") != "1" || account.syncAuth == nil { _ = library.homePage(of: f); return }
                        asking = true
                        struct Home: Decodable { let id: String }
                        let _: Home? = try? await AccountAPI.call("POST", "v1/w/projects/\(f.id)/home", body: [:], token: account.syncAuth?.token)
                        sync.tick(force: true)
                    }
            }
        } else if let f = library.folder(folder) {
            CollectionView(space: f.spaceId, folder: f.id)
        } else {
            Text("Папка удалена").foregroundStyle(Theme.muted)
        }
    }
}

/// Заголовок и значок вкладки по маршруту.
struct RouteLabel {
    let symbol: String
    let emoji: String
    let title: String

    @MainActor
    init(_ route: Route, library: Library) {
        switch route {
        case .dashboard: (symbol, emoji, title) = ("house", "", "Главная")
        case .meetings: (symbol, emoji, title) = ("waveform", "", "Встречи")
        case .mail: (symbol, emoji, title) = ("envelope", "", "Почта")
        case .calendar: (symbol, emoji, title) = ("calendar", "", "Календарь")
        case .tasks: (symbol, emoji, title) = ("checklist", "", "Задачи")
        case .planning: (symbol, emoji, title) = ("chart.bar.doc.horizontal", "", "Планирование")
        case .wikis, .wiki, .wikiPage: (symbol, emoji, title) = ("books.vertical", "", "Wiki")
        case .apps: (symbol, emoji, title) = ("puzzlepiece.extension", "", "Приложения")
        case .mcp: (symbol, emoji, title) = ("point.3.connected.trianglepath.dotted", "", "Artifact MCP")
        case .settings: (symbol, emoji, title) = ("gearshape", "", "Настройки")
        case .pro: (symbol, emoji, title) = ("sparkles", "", "Artifact Pro")
        case .whatsNew: (symbol, emoji, title) = ("gift", "", "Что нового?")
        case .space(let id):
            let s = library.space(id)
            (symbol, emoji, title) = ("square.stack", s?.icon ?? "", s?.name ?? "Пространство")
        case .folder(let id): (symbol, emoji, title) = ("folder", "", library.folder(id)?.name ?? "Папка")
        case .page(let id):
            let p = library.page(id)
            (symbol, emoji, title) = ("doc.text", p?.icon ?? "", p?.displayTitle ?? "Страница")
        }
    }
}

struct TabBar: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var library: Library
    @AppStorage(AppShell.sidebarHiddenKey, store: AppPaths.defaults) private var sidebarHidden = false

    var body: some View {
        HStack(spacing: 0) {
            if sidebarHidden {
                // Сайдбар спрятан — светофор окна над вкладками, кнопка вернуть сайдбар рядом с ним.
                Button { withAnimation(reduceMotion ? nil : Theme.standardMotion) { sidebarHidden = false } } label: {
                    Image(systemName: "sidebar.left")
                }
                .buttonStyle(IconButtonStyle())
                .help("Показать сайдбар (⌘\\)")
                .padding(.leading, 78)
                .transition(.opacity.combined(with: .move(edge: .leading)))
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach(workspace.tabs) { tab in
                        TabChip(tab: tab, label: RouteLabel(tab.route, library: library), active: tab.id == workspace.selectedTab)
                            .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 0.94, anchor: .leading)), removal: .opacity))
                    }
                    Button { workspace.open(.dashboard) } label: { Image(systemName: "plus") }
                        .buttonStyle(IconButtonStyle())
                        .help("Новая вкладка")
                }
                .padding(.horizontal, 10)
                .animation(.spring(response: 0.32, dampingFraction: 0.85), value: workspace.tabs)
                .animation(.easeOut(duration: 0.15), value: workspace.selectedTab)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            UserButton().padding(.trailing, 10)
        }
        .frame(height: 44)
        .padding(.top, 4)
        .background(WindowDragArea())
        .background(Theme.sidebar)
        .background { TabHotkeys() }
    }
}

/// Над доской задач — только полоса для перетаскивания окна, кнопка вернуть сайдбар и горячие клавиши вкладок.
private struct TasksChrome: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(AppShell.sidebarHiddenKey, store: AppPaths.defaults) private var sidebarHidden = false
    var body: some View {
        HStack {
            if sidebarHidden {
                Button { withAnimation(reduceMotion ? nil : Theme.standardMotion) { sidebarHidden = false } } label: { Image(systemName: "sidebar.left") }
                    .buttonStyle(IconButtonStyle()).help("Показать сайдбар (⌘\\)").padding(.leading, 78)
            }
            Spacer()
        }
        .frame(height: sidebarHidden ? 36 : 14)
        .background(WindowDragArea())
        .background(Theme.surface)
        .background { TabHotkeys() }
    }
}

/// Горячие клавиши вкладок — работают и там, где панель вкладок заменена (доска задач).
struct TabHotkeys: View {
    @EnvironmentObject var workspace: Workspace
    var body: some View {
        Group {
            Button("") { workspace.closeActive() }.keyboardShortcut("w", modifiers: .command)
            Button("") { workspace.selectNext(1) }.keyboardShortcut(.tab, modifiers: .control)
            Button("") { workspace.selectNext(-1) }.keyboardShortcut(.tab, modifiers: [.control, .shift])
            Button("") { workspace.open(.dashboard) }.keyboardShortcut("t", modifiers: .command)
        }
        .opacity(0)
        .allowsHitTesting(false)
    }
}

private struct TabChip: View {
    @EnvironmentObject var workspace: Workspace
    let tab: OpenTab
    let label: RouteLabel
    let active: Bool
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 7) {
            if label.emoji.isEmpty {
                Image(systemName: label.symbol).font(.system(size: 11.5, weight: .medium)).foregroundStyle(Theme.muted)
            } else {
                Text(label.emoji).font(.system(size: 12))
            }
            Text(label.title)
                .font(Theme.text(12.5, weight: active ? .medium : .regular))
                .foregroundStyle(active ? Theme.ink : Theme.muted)
                .lineLimit(1)
            Button { workspace.close(tab.id) } label: {
                Image(systemName: "xmark").font(.system(size: 8.5, weight: .bold)).frame(width: 16, height: 16)
                    .background(Circle().fill(Theme.hover.opacity(hovering ? 1 : 0)))
            }
            .buttonStyle(.plain)
            .foregroundStyle(Theme.muted)
            .opacity(hovering || active ? 1 : 0)
        }
        .padding(.leading, 10).padding(.trailing, 6)
        .frame(height: 30)
        .frame(minWidth: 90, maxWidth: 210, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(active ? Theme.surface : hovering ? Theme.hover : .clear))
        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(active ? Theme.line : .clear))
        .contentShape(Rectangle())
        .onTapGesture { workspace.select(tab.id) }
        .onHover { hovering = $0 }
        .draggable(tab.id.uuidString)
        .dropDestination(for: String.self) { items, _ in
            guard let s = items.first, let id = UUID(uuidString: s) else { return false }
            workspace.move(id, before: tab.id)
            return true
        }
        .contextMenu {
            Button("Закрыть") { workspace.close(tab.id) }
            Button("Закрыть другие") { workspace.closeOthers(tab.id) }
        }
    }
}

/// Шапка раздела: моно-подпись, serif-заголовок, подзаголовок, действия справа.
struct SectionHeader<Actions: View>: View {
    let label: String
    let title: String
    var italic = ""
    var subtitle = ""
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 8) {
                MonoLabel(label)
                SerifTitle(title, italic: italic, size: 34)
                if !subtitle.isEmpty {
                    Text(subtitle).font(Theme.text(13.5)).foregroundStyle(Theme.muted)
                }
            }
            Spacer()
            HStack(spacing: 8) { actions }
        }
    }
}

extension SectionHeader where Actions == EmptyView {
    init(label: String, title: String, italic: String = "", subtitle: String = "") {
        self.init(label: label, title: title, italic: italic, subtitle: subtitle) { EmptyView() }
    }
}
