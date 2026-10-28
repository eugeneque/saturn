import SwiftUI

/// Пространство или папка: карточки вложенных папок и таблица страниц.
struct CollectionView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    let space: String
    let folder: String?

    @State private var renaming = false
    @State private var draft = ""

    private var title: String {
        if let folder { return library.folder(folder)?.name ?? "Папка" }
        return library.space(space)?.name ?? "Пространство"
    }

    var body: some View {
        let folders = library.folders(in: space, parent: folder)
        let pages = library.pages(in: space, folder: folder).sorted { $0.updated > $1.updated }
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                SectionHeader(label: crumbs, title: title,
                              subtitle: "\(folders.count) \(plural(folders.count, "папка", "папки", "папок")) · \(pages.count) \(plural(pages.count, "страница", "страницы", "страниц"))") {
                    Button { renaming = true; draft = title } label: { Label("Переименовать", systemImage: "pencil") }
                        .buttonStyle(QuietButtonStyle())
                    Button { library.createFolder(space: space, parent: folder) } label: { Label("Папка", systemImage: "folder.badge.plus") }
                        .buttonStyle(QuietButtonStyle())
                    Button { workspace.open(.page(library.createPage(space: space, folder: folder))) } label: {
                        Label("Новая страница", systemImage: "plus")
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }

                if !folders.isEmpty {
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Папки").font(Theme.display(22)).tracking(-0.4)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 180, maximum: 220), spacing: 14)], alignment: .leading, spacing: 14) {
                            ForEach(folders) { f in
                                FolderCard(name: f.name, count: library.pageCount(folder: f.id),
                                           icons: library.pages.filter { $0.folderId == f.id }.map(\.icon).filter { !$0.isEmpty })
                                    .onTapGesture { workspace.open(.folder(f.id)) }
                                    .dropDestination(for: String.self) { items, _ in
                                        let ids = items.filter { $0.hasPrefix("page:") }.map { String($0.dropFirst(5)) }
                                        ids.forEach { library.move(page: $0, space: space, folder: f.id) }
                                        return !ids.isEmpty
                                    }
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 14) {
                    Text("Страницы").font(Theme.display(22)).tracking(-0.4)
                    if pages.isEmpty {
                        VStack(spacing: 6) {
                            SerifTitle("Здесь пока", italic: "тихо", size: 22)
                            Text("Создайте первую страницу — она откроется во вкладке.").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 36).card()
                    } else {
                        PageTable(pages: pages)
                    }
                }
            }
            .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .alert("Новое название", isPresented: $renaming) {
            TextField("Название", text: $draft)
            Button("Сохранить") {
                let name = draft.trimmingCharacters(in: .whitespaces)
                guard !name.isEmpty else { return }
                if let folder { library.renameFolder(folder, to: name) } else { library.renameSpace(space, to: name) }
            }
            Button("Отмена", role: .cancel) {}
        }
    }

    private var crumbs: String {
        let s = library.space(space)?.name ?? ""
        guard let folder else { return "Пространство" }
        return ([s] + library.path(of: folder).dropLast().map(\.name)).joined(separator: " / ")
    }
}

func plural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
    let m10 = n % 10, m100 = n % 100
    if m10 == 1 && m100 != 11 { return one }
    if (2...4).contains(m10) && !(12...14).contains(m100) { return few }
    return many
}

/// Карточка папки: «папка» с листами внутри, как в референсе, и значки страниц на корешке.
struct FolderCard: View {
    let name: String
    let count: Int
    var icons: [String] = []
    @State private var hovering = false

    var body: some View {
        VStack(spacing: 12) {
            ZStack(alignment: .bottomLeading) {
                FolderShape(back: true).fill(Theme.faint.opacity(0.55)).frame(height: 104)
                ForEach(0..<min(count, 3), id: \.self) { i in
                    RoundedRectangle(cornerRadius: 6)
                        .fill(Theme.surface)
                        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.line))
                        .frame(width: 70, height: 74)
                        .rotationEffect(.degrees(Double(i - 1) * 5))
                        .offset(x: 24 + CGFloat(i) * 22, y: hovering ? -36 : -26)
                }
                FolderShape(back: false)
                    .fill(LinearGradient(colors: [Theme.muted.opacity(0.85), Theme.muted.opacity(0.7)], startPoint: .top, endPoint: .bottom))
                    .frame(height: 78)
                HStack(spacing: -5) {
                    ForEach(Array(icons.prefix(3).enumerated()), id: \.offset) { _, e in
                        Text(e).font(.system(size: 11)).frame(width: 22, height: 22).background(Circle().fill(Theme.surface))
                    }
                }
                .padding(10)
            }
            .frame(height: 112)
            VStack(spacing: 2) {
                Text(name).font(Theme.text(13.5, weight: .medium)).lineLimit(1)
                Text("\(count) \(plural(count, "страница", "страницы", "страниц"))").font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(hovering ? Theme.hover : .clear))
        .contentShape(Rectangle())
        .animation(.spring(duration: 0.3), value: hovering)
        .onHover { hovering = $0 }
    }
}

/// Силуэт папки: задняя стенка — с язычком слева сверху, передняя — просто скруглённый прямоугольник.
struct FolderShape: Shape {
    let back: Bool

    func path(in r: CGRect) -> Path {
        let radius: CGFloat = 12
        if back {
            var p = Path()
            let tabW = r.width * 0.38, tabH: CGFloat = 12
            p.move(to: CGPoint(x: r.minX, y: r.minY + radius))
            p.addQuadCurve(to: CGPoint(x: r.minX + radius, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
            p.addLine(to: CGPoint(x: r.minX + tabW - 8, y: r.minY))
            p.addQuadCurve(to: CGPoint(x: r.minX + tabW + 10, y: r.minY + tabH), control: CGPoint(x: r.minX + tabW + 2, y: r.minY))
            p.addLine(to: CGPoint(x: r.maxX - radius, y: r.minY + tabH))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + tabH + radius), control: CGPoint(x: r.maxX, y: r.minY + tabH))
            p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - radius))
            p.addQuadCurve(to: CGPoint(x: r.maxX - radius, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY))
            p.addLine(to: CGPoint(x: r.minX + radius, y: r.maxY))
            p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - radius), control: CGPoint(x: r.minX, y: r.maxY))
            p.closeSubpath()
            return p
        }
        return Path(roundedRect: r, cornerRadius: radius, style: .continuous)
    }
}

/// Таблица страниц в стиле референса: название, папка, изменена.
struct PageTable: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    let pages: [PageInfo]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Название").frame(maxWidth: .infinity, alignment: .leading)
                Text("Где").frame(width: 200, alignment: .leading)
                Text("Изменена").frame(width: 150, alignment: .leading)
            }
            .font(Theme.text(12.5, weight: .medium)).foregroundStyle(Theme.muted)
            .padding(.horizontal, 16).frame(height: 40)
            .background(Theme.bg)
            ForEach(pages) { p in
                Rectangle().fill(Theme.line).frame(height: 1)
                PageTableRow(page: p, location: location(p)) { workspace.open(.page(p.id)) }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.line))
    }

    private func location(_ p: PageInfo) -> String {
        let parts = [library.space(p.spaceId)?.name ?? ""] + library.path(of: p.folderId).map(\.name)
        return parts.joined(separator: " / ")
    }
}

private struct PageTableRow: View {
    let page: PageInfo
    let location: String
    let open: () -> Void
    @State private var hovering = false

    var body: some View {
        HStack {
            HStack(spacing: 9) {
                if page.icon.isEmpty {
                    Image(systemName: "doc.text").foregroundStyle(Theme.muted).frame(width: 18)
                } else {
                    Text(page.icon).frame(width: 18)
                }
                Text(page.displayTitle).font(Theme.text(13.5)).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(location).font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(1).frame(width: 200, alignment: .leading)
            Text(page.updated, format: .relative(presentation: .named)).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                .frame(width: 150, alignment: .leading)
        }
        .padding(.horizontal, 16).frame(height: 46)
        .background(hovering ? Theme.hover : Theme.surface)
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .onHover { hovering = $0 }
        .draggable("page:" + page.id)
    }
}
