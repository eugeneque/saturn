import SwiftUI

// MARK: - Что можно спрятать

enum SidebarGroup: String, CaseIterable, Identifiable {
    case main, tools, spaces, bottom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .main: return "Панель разделов"
        case .tools: return "Инструменты"
        case .spaces: return "Пространства"
        case .bottom: return "Внизу"
        }
    }
}

/// Пункт сайдбара, который пользователь может спрятать. «Настройки» не прячутся: через них всё возвращают.
enum SidebarItem: String, CaseIterable, Identifiable {
    case dashboard, mail, calendar, news, meetings, apps, mcp, spaces, whatsNew, pro

    var id: String { rawValue }

    var title: String {
        switch self {
        case .dashboard: return "Главная"
        case .mail: return "Почта"
        case .calendar: return "Календарь"
        case .news: return "Новости"
        case .meetings: return "Встречи"
        case .apps: return "Приложения"
        case .mcp: return "Saturn MCP"
        case .spaces: return "Пространства"
        case .whatsNew: return "Что нового?"
        case .pro: return "Карточка Saturn Pro"
        }
    }

    var symbol: String {
        switch self {
        case .dashboard: return "house"
        case .mail: return "envelope"
        case .calendar: return "calendar"
        case .news: return "newspaper"
        case .meetings: return "waveform"
        case .apps: return "puzzlepiece.extension"
        case .mcp: return "point.3.connected.trianglepath.dotted"
        case .spaces: return "square.stack"
        case .whatsNew: return "gift"
        case .pro: return "sparkles"
        }
    }

    var route: Route? {
        switch self {
        case .dashboard: return .dashboard
        case .mail: return .mail
        case .calendar: return .calendar
        case .news: return .news
        case .meetings: return .meetings(nil)
        case .apps: return .apps
        case .mcp: return .mcp
        case .whatsNew: return .whatsNew
        case .spaces, .pro: return nil
        }
    }

    var group: SidebarGroup {
        switch self {
        case .dashboard, .mail, .calendar, .news: return .main
        case .meetings, .apps, .mcp: return .tools
        case .spaces: return .spaces
        case .whatsNew, .pro: return .bottom
        }
    }

    static func group(_ g: SidebarGroup) -> [SidebarItem] { allCases.filter { $0.group == g } }
}

/// Спрятанные пункты и свёрнутые группы. Хранятся строками через запятую в настройках приложения —
/// так их удобно держать в `@AppStorage`, и сайдбар перерисовывается сам.
struct SidebarPrefs {
    static let hiddenKey = "saturn.sidebar.hidden"
    static let foldedKey = "saturn.sidebar.folded"

    private(set) var hidden: Set<SidebarItem>
    private(set) var foldedGroups: Set<SidebarGroup>

    init(hidden: String, folded: String) {
        self.hidden = Set(hidden.split(separator: ",").compactMap { SidebarItem(rawValue: String($0)) })
        self.foldedGroups = Set(folded.split(separator: ",").compactMap { SidebarGroup(rawValue: String($0)) })
    }

    var hiddenRaw: String { hidden.map(\.rawValue).sorted().joined(separator: ",") }
    var foldedRaw: String { foldedGroups.map(\.rawValue).sorted().joined(separator: ",") }

    func shows(_ item: SidebarItem) -> Bool { !hidden.contains(item) }
    func folded(_ group: SidebarGroup) -> Bool { foldedGroups.contains(group) }

    func hiding(_ items: [SidebarItem]) -> SidebarPrefs {
        var p = self
        p.hidden.formUnion(items)
        return p
    }

    func setting(_ item: SidebarItem, visible: Bool) -> SidebarPrefs {
        var p = self
        if visible { p.hidden.remove(item) } else { p.hidden.insert(item) }
        return p
    }

    func toggling(_ group: SidebarGroup) -> SidebarPrefs {
        var p = self
        if p.foldedGroups.contains(group) { p.foldedGroups.remove(group) } else { p.foldedGroups.insert(group) }
        return p
    }
}

// MARK: - Заголовок группы

/// Заголовок группы, как в Notion: тихий текст, по наведению — шеврон и действия; клик сворачивает группу.
struct GroupHeader<Trailing: View>: View {
    let title: String
    let folded: Bool
    let fold: () -> Void
    let hide: () -> Void
    let customize: () -> Void
    @ViewBuilder var trailing: Trailing
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 4) {
            Text(title)
                .font(Theme.text(12, weight: .medium))
                .foregroundStyle(hovering ? Theme.muted : Theme.faint)
            Image(systemName: "chevron.down")
                .font(.system(size: 8.5, weight: .bold))
                .foregroundStyle(Theme.faint)
                .rotationEffect(.degrees(folded ? -90 : 0))
                .opacity(hovering || folded ? 1 : 0)
            Spacer()
            trailing.opacity(hovering ? 1 : 0)
        }
        .padding(.leading, 9).padding(.trailing, 4)
        .frame(height: 26)
        .contentShape(Rectangle())
        .onTapGesture(perform: fold)
        .onHover { hovering = $0 }
        .padding(.top, 14).padding(.bottom, 2)
        .contextMenu {
            Button(folded ? "Развернуть" : "Свернуть", action: fold)
            Button("Скрыть группу", action: hide)
            Button("Настроить сайдбар…", action: customize)
        }
    }
}

extension GroupHeader where Trailing == EmptyView {
    init(title: String, folded: Bool, fold: @escaping () -> Void, hide: @escaping () -> Void, customize: @escaping () -> Void) {
        self.init(title: title, folded: folded, fold: fold, hide: hide, customize: customize) { EmptyView() }
    }
}

// MARK: - Плашка обновления

/// «Доступно обновление»: аккуратная карточка над настройками. Версия уже скачана (`ready`) — клик ставит её
/// и перезапускает Saturn (иначе она встанет сама при выходе); ещё не скачана — клик открывает окно Sparkle.
struct UpdateBanner: View {
    let version: String
    let ready: Bool
    let accent: Color
    let install: () -> Void
    let dismiss: () -> Void
    @State private var hovering = false
    @State private var pulse = false

    var body: some View {
        Button(action: install) {
            HStack(spacing: 10) {
                ZStack {
                    Circle().fill(accent.opacity(0.16))
                    Circle().strokeBorder(accent.opacity(pulse ? 0 : 0.5), lineWidth: 1.5)
                        .scaleEffect(pulse ? 1.45 : 1)
                    Image(systemName: ready ? "arrow.clockwise" : "arrow.down").font(.system(size: 11.5, weight: .bold)).foregroundStyle(accent)
                }
                .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Доступно обновление").font(Theme.text(12.5, weight: .semibold)).foregroundStyle(Theme.ink)
                    Text(ready ? "Saturn \(version) · перезапустить" : "Saturn \(version) · установить").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 0)
            }
            .padding(.leading, 9).padding(.trailing, 8).padding(.vertical, 9)
            .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(accent.opacity(hovering ? 0.55 : 0.28)))
            .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            Button(action: dismiss) {
                Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Theme.muted)
                    .frame(width: 18, height: 18)
                    .background(Circle().fill(Theme.hover))
            }
            .buttonStyle(.plain)
            .help(ready ? "Установится при выходе из Saturn" : "Напомнить позже")
            .padding(6)
            .opacity(hovering ? 1 : 0)
        }
        .onHover { hovering = $0 }
        .onAppear {
            withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

// MARK: - Настройка сайдбара

/// Окно «Настроить сайдбар»: переключатели для каждого пункта по группам.
struct SidebarCustomizer: View {
    @Binding var hiddenRaw: String

    private var prefs: SidebarPrefs { SidebarPrefs(hidden: hiddenRaw, folded: "") }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Настроить сайдбар").font(Theme.text(14, weight: .semibold))
                Text("Спрячьте то, чем не пользуетесь. Скрытое открывается и из меню.")
                    .font(Theme.text(12)).foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.bottom, 10)

            ForEach(SidebarGroup.allCases) { group in
                Text(group.title).font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.faint)
                    .padding(.top, 10).padding(.bottom, 3).padding(.leading, 2)
                ForEach(SidebarItem.group(group)) { item in
                    Toggle(isOn: Binding(get: { prefs.shows(item) },
                                         set: { v in withAnimation(.easeOut(duration: 0.18)) { hiddenRaw = prefs.setting(item, visible: v).hiddenRaw } })) {
                        HStack(spacing: 9) {
                            Image(systemName: item.symbol).font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(Theme.muted).frame(width: 18)
                            Text(item.title).font(Theme.text(13))
                        }
                    }
                    .toggleStyle(.switch)
                    .controlSize(.mini)
                    .padding(.horizontal, 2)
                    .frame(height: 26)
                }
            }

            Rectangle().fill(Theme.line).frame(height: 1).padding(.top, 10).padding(.bottom, 8)
            HStack {
                Text("Настройки всегда на месте").font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                Spacer()
                Button("Показать всё") { withAnimation(.easeOut(duration: 0.18)) { hiddenRaw = "" } }
                    .buttonStyle(QuietButtonStyle())
                    .disabled(hiddenRaw.isEmpty)
            }
        }
        .padding(16)
        .frame(width: 290)
    }
}
