import SwiftUI

/// Раздел проекта «Планирование» — как в вебе (saturnweb/src/planning.js): диаграмма Ганта и прогноз закрытия задач.
///
/// Гант. Иерархия «сборник → история → задача → подзадача» со сворачиванием. Полосы перетаскиваются (перенос) и
/// растягиваются за края (начало и срок); сводные полосы родителей и их процент готовности считаются по дочерним.
/// Зависимости «следует за» и «блокирует» — стрелки «окончание → начало»; новая зависимость и удаление — из
/// контекстного меню полосы. Если последователь начинается раньше, чем закончится предшественник, стрелка и полоса
/// подсвечиваются; при переносе предшественника последователи сдвигаются сами (отключается в «⋯»).
/// Версии проекта — вехи. Элемент без дат планируется протягиванием по его строке.
///
/// Прогноз. По истории статусов строятся линии «закрыто» и «открыто» на каждый день; дневная скорость закрытия за
/// последние недели прогоняется методом Монте-Карло: средняя линия, веер исходов, даты завершения с вероятностью
/// 50 и 85 % и шанс закрыть всё к целевой дате.
struct PlanningView: View {
    let projectID: String
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @AppStorage("saturn.plan.tab", store: AppPaths.defaults) private var tab = "gantt"
    @State private var openID: String?

    var body: some View {
        if let p = library.folder(projectID), p.isProject, let space = library.space(p.spaceId) {
            let tasks = library.tasks.filter { $0.spaceId == space.id && $0.projectId == p.id }
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    Button { openTasks(p) } label: { Image(systemName: "arrow.left") }.buttonStyle(IconButtonStyle()).help("К задачам проекта")
                    SerifTitle("Планирование", italic: p.name, size: 30)
                    Spacer()
                    Picker("", selection: $tab) {
                        Label("Гант", systemImage: "chart.bar.doc.horizontal").tag("gantt")
                        Label("Прогноз", systemImage: "chart.line.uptrend.xyaxis").tag("forecast")
                    }
                    .pickerStyle(.segmented).labelsHidden().frame(width: 220)
                    Button { openTasks(p) } label: { Label("Задачи", systemImage: "checklist") }.buttonStyle(QuietButtonStyle())
                }
                if tab == "forecast" {
                    ForecastView(project: p, tasks: tasks)
                } else {
                    GanttView(project: p, space: space, tasks: tasks) { openID = $0 }
                }
            }
            .padding(.horizontal, 28).padding(.top, 22).padding(.bottom, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .sheet(item: Binding(get: { openID.flatMap { library.task($0) } }, set: { openID = $0?.id })) { t in
                TaskDetail(taskID: t.id, space: space) { openID = $0 }
            }
            .id(p.id)
        } else {
            Text("Проект недоступен или удалён").foregroundStyle(Theme.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func openTasks(_ p: Folder) {
        AppPaths.defaults.set(p.id, forKey: TasksView.projectKey)
        workspace.open(.tasks)
    }
}

// MARK: - Дни

/// Даты в планировании — номера дней (от 1 января 2000 г.): без часовых поясов и перехода на летнее время.
enum PlanDay {
    static let cal = Calendar.current
    static let ref = Calendar.current.date(from: DateComponents(year: 2000, month: 1, day: 1))!
    static func num(_ d: Date) -> Int { cal.dateComponents([.day], from: ref, to: cal.startOfDay(for: d)).day ?? 0 }
    static func date(_ n: Int) -> Date { cal.date(byAdding: .day, value: n, to: ref)! }
    /// Даты задач хранятся полуднем локального дня (как в вебе).
    static func noon(_ n: Int) -> Date { cal.date(bySettingHour: 12, minute: 0, second: 0, of: date(n))! }
    static var today: Int { num(Date()) }
    static let ru = Locale(identifier: "ru")
    static func short(_ n: Int) -> String { date(n).formatted(.dateTime.day().month(.abbreviated).locale(ru)) }
    static func full(_ n: Int) -> String {
        let d = date(n)
        return cal.component(.year, from: d) == cal.component(.year, from: Date())
            ? short(n) : d.formatted(.dateTime.day().month(.abbreviated).year().locale(ru))
    }
    static func weekday(_ n: Int) -> Int { cal.component(.weekday, from: date(n)) } // 1 — воскресенье
    static func monthStart(_ n: Int) -> Int { num(cal.date(from: cal.dateComponents([.year, .month], from: date(n)))!) }
    static func addMonths(_ n: Int, _ k: Int) -> Int { num(cal.date(byAdding: .month, value: k, to: date(monthStart(n)))!) }
    static func month(_ n: Int) -> Int { cal.component(.month, from: date(n)) }
    static func year(_ n: Int) -> Int { cal.component(.year, from: date(n)) }
}

/// ScrollView, а в рендере для снимков — просто содержимое.
private struct PlanScroll<Content: View>: View {
    var axis: Axis.Set = .vertical
    @ViewBuilder var content: Content
    var body: some View {
        if TasksView.rendering {
            if axis == .horizontal { Color.clear.overlay(alignment: .topLeading) { content.fixedSize() }.clipped() }
            else { content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        else { ScrollView(axis, showsIndicators: true) { content } }
    }
}

private func ruPlural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
    let a = abs(n) % 100, b = a % 10
    return a > 10 && a < 20 ? many : b == 1 ? one : b >= 2 && b <= 4 ? few : many
}

// MARK: - Модель Ганта

struct GanttModel {
    struct Roll { var span: (Int, Int)?; var done: Double; var n: Int; var summary = false }
    struct Dep: Hashable { let pred: String; let succ: String; let owner: String; let rel: TaskItem.Relation }
    struct Unit: Hashable { let at: Int; let label: String; var sub = ""; var weekend = false; var today = false }

    static let scales: [(id: String, px: CGFloat, title: String)] = [("day", 36, "Дни"), ("week", 18, "Недели"), ("month", 6, "Месяцы"), ("quarter", 2.4, "Кварталы")]

    /// Собственный отрезок элемента; срок без начала — однодневная полоса.
    static func ownSpan(_ t: TaskItem) -> (Int, Int)? {
        guard let a = t.start ?? t.due, let b = t.due ?? t.start else { return nil }
        let x = PlanDay.num(a), y = PlanDay.num(b)
        return (min(x, y), max(x, y))
    }
    /// Готовность листа: закрытые — целиком, в работе — половина.
    static func leafProgress(_ t: TaskItem) -> Double { t.closed ? 1 : t.category == "active" ? 0.5 : 0 }

    /// Зависимости «предшественник → последователь»; owner — элемент, в котором хранится связь.
    static func dependencies(_ tasks: [TaskItem]) -> [Dep] {
        let ids = Set(tasks.map(\.id))
        var out: [Dep] = []
        for t in tasks { for r in t.relations where ids.contains(r.to) {
            if r.type == "follows" { out.append(Dep(pred: r.to, succ: t.id, owner: t.id, rel: r)) }
            else if r.type == "blocks" { out.append(Dep(pred: t.id, succ: r.to, owner: t.id, rel: r)) }
        } }
        return out
    }

    static func units(_ scale: String, from: Int, until: Int) -> (top: [Unit], bottom: [Unit]) {
        var top: [Unit] = [], bottom: [Unit] = [], months: [Int] = []
        var m = PlanDay.monthStart(from)
        while m < until { months.append(max(from, m)); m = PlanDay.addMonths(m, 1) }
        let monthName = { (n: Int, style: Date.FormatStyle) in PlanDay.date(n).formatted(style.locale(PlanDay.ru)) }
        let today = PlanDay.today
        if scale == "day" || scale == "week" {
            for m in months { top.append(Unit(at: m, label: monthName(m, .dateTime.month(.wide).year()))) }
            if scale == "day" {
                for d in from..<until {
                    let wd = PlanDay.weekday(d)
                    bottom.append(Unit(at: d, label: "\(PlanDay.cal.component(.day, from: PlanDay.date(d)))", sub: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"][wd - 1],
                                       weekend: wd == 1 || wd == 7, today: d == today))
                }
            } else {
                for d in stride(from: from, to: until, by: 7) {
                    let a = PlanDay.cal.component(.day, from: PlanDay.date(d)), b = PlanDay.cal.component(.day, from: PlanDay.date(d + 6))
                    bottom.append(Unit(at: d, label: "\(a)–\(b) " + monthName(d + 6, .dateTime.month(.abbreviated)).replacingOccurrences(of: ".", with: "")))
                }
            }
        } else {
            var y = PlanDay.year(from)
            while true {
                let start = PlanDay.num(PlanDay.cal.date(from: DateComponents(year: y, month: 1, day: 1))!)
                if start >= until { break }
                top.append(Unit(at: max(from, start), label: String(y))); y += 1
            }
            for m in months where scale == "month" || (PlanDay.month(m) - 1) % 3 == 0 || m == from {
                bottom.append(Unit(at: m, label: scale == "month" ? monthName(m, .dateTime.month(.abbreviated)).replacingOccurrences(of: ".", with: "")
                                   : ["I", "II", "III", "IV"][(PlanDay.month(m) - 1) / 3] + " кв"))
            }
        }
        return (top, bottom)
    }
}

// MARK: - Гант

private struct GanttView: View {
    let project: Folder
    let space: Space
    let tasks: [TaskItem]
    let onOpen: (String) -> Void

    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @AppStorage("saturn.plan.scale", store: AppPaths.defaults) private var scale = "week"
    @AppStorage("saturn.plan.hideDone", store: AppPaths.defaults) private var hideDone = false
    @AppStorage("saturn.plan.undated", store: AppPaths.defaults) private var showUndated = true
    @AppStorage("saturn.plan.autoShift", store: AppPaths.defaults) private var autoShift = true
    @State private var collapsed: Set<String> = []
    @State private var query = ""
    @State private var assignee: String?
    @State private var versionId: String?
    @State private var drag: (id: String, s: Int, e: Int)?
    @State private var notice: String?

    static let rh: CGFloat = 36
    static let leftWidth: CGFloat = 470

    private var px: CGFloat { GanttModel.scales.first { $0.id == scale }?.px ?? 18 }
    private var work: WorkItems.Project { project.work }
    /// Права на проект проверяет сервер: правка без доступа отклоняется и возвращается к серверной версии.
    private var readOnly: Bool { false }
    private var collapsedKey: String { "saturn.plan.collapsed." + project.id }

    // MARK: Модель

    private struct Model {
        var rows: [(t: TaskItem, depth: Int)] = []
        var rolls: [String: GanttModel.Roll] = [:]
        var kids: [String: [TaskItem]] = [:]
        var kidsAll: [String: [TaskItem]] = [:]
        var byId: [String: TaskItem] = [:]
        var from = 0, until = 0
        var deps: [GanttModel.Dep] = []
        var conflicted: Set<String> = []
        var late = 0, undated = 0
        var versions: [(id: String, name: String, day: Int, closed: Bool)] = []
    }

    private func spanOf(_ t: TaskItem) -> (Int, Int)? {
        if let d = drag, d.id == t.id { return (d.s, d.e) }
        return GanttModel.ownSpan(t)
    }

    private func model() -> Model {
        var m = Model()
        let today = PlanDay.today
        m.byId = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        for t in tasks { if let p = t.parentId, m.byId[p] != nil { m.kidsAll[p, default: []].append(t) } }
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        func matches(_ t: TaskItem) -> Bool {
            (!hideDone || t.open) && (q.isEmpty || "\(library.key(of: t)) \(t.title)".lowercased().contains(q))
                && (assignee == nil || (assignee == "none" ? t.assignee == nil : t.assignee == assignee))
                && (versionId == nil || t.versionId == versionId)
        }
        var datedMemo: [String: Bool] = [:]
        func hasDates(_ t: TaskItem) -> Bool {
            if let v = datedMemo[t.id] { return v }
            datedMemo[t.id] = false
            let v = GanttModel.ownSpan(t) != nil || (m.kidsAll[t.id] ?? []).contains(where: hasDates)
            datedMemo[t.id] = v
            return v
        }
        // Видимые: подходящие под фильтры и их родители, чтобы иерархия не рвалась.
        var visible = Set<String>()
        for t in tasks where matches(t) && (showUndated || hasDates(t)) {
            var x: TaskItem? = t, guardN = 0
            while let c = x, !visible.contains(c.id), guardN < 20 { visible.insert(c.id); x = c.parentId.flatMap { m.byId[$0] }; guardN += 1 }
        }
        let shown = tasks.filter { visible.contains($0.id) }
        for t in shown { if let p = t.parentId, visible.contains(p) { m.kids[p, default: []].append(t) } }

        // Сводный отрезок родителя — объединение своего и дочерних.
        func roll(_ t: TaskItem) -> GanttModel.Roll {
            if let r = m.rolls[t.id] { return r }
            m.rolls[t.id] = GanttModel.Roll(span: spanOf(t), done: GanttModel.leafProgress(t), n: 1)
            let ch = m.kids[t.id] ?? m.kidsAll[t.id] ?? []
            var span = spanOf(t), sum = 0.0, n = 0
            for c in ch {
                let r = roll(c)
                if let rs = r.span { span = span.map { (min($0.0, rs.0), max($0.1, rs.1)) } ?? rs }
                sum += r.done * Double(r.n); n += r.n
            }
            let v = ch.isEmpty ? GanttModel.Roll(span: span, done: GanttModel.leafProgress(t), n: 1)
                : GanttModel.Roll(span: span, done: n > 0 ? sum / Double(n) : 0, n: n, summary: true)
            m.rolls[t.id] = v
            return v
        }
        for t in tasks { _ = roll(t) }

        // Порядок: по началу внутри уровня; свёрнутые ветки скрывают потомков.
        let sorted = shown.sorted { (m.rolls[$0.id]?.span?.0 ?? .max, $0.created) < (m.rolls[$1.id]?.span?.0 ?? .max, $1.created) }
        var children: [String: [TaskItem]] = [:]
        for t in sorted { children[t.parentId.flatMap { visible.contains($0) ? $0 : nil } ?? "", default: []].append(t) }
        func walk(_ p: String, _ depth: Int) {
            for t in children[p] ?? [] {
                m.rows.append((t, depth))
                if !collapsed.contains(t.id) && depth < 12 { walk(t.id, depth + 1) }
            }
        }
        walk("", 0)

        m.versions = work.versions.compactMap { v in
            guard let id = v["id"] as? String, let ms = (v["date"] as? NSNumber)?.doubleValue else { return nil }
            return (id, v["name"] as? String ?? "Версия", PlanDay.num(Date(timeIntervalSince1970: ms / 1000)), v["status"] as? String == "closed")
        }
        // Границы шкалы: все сроки, вехи и сегодня с запасом.
        let pts = [today] + m.rows.flatMap { r in m.rolls[r.t.id]?.span.map { [$0.0, $0.1] } ?? [] } + m.versions.map(\.day)
        var from = pts.min()! - (scale == "day" ? 7 : 14)
        if scale == "day" || scale == "week" { from -= (PlanDay.weekday(from) + 5) % 7 }
        else {
            from = PlanDay.monthStart(from)
            if scale == "quarter" { from = PlanDay.addMonths(from, -((PlanDay.month(from) - 1) % 3)) }
        }
        var until = pts.max()! + (scale == "day" ? 21 : 60)
        if CGFloat(until - from) * px < 1600 { until = from + Int((1600 / px).rounded(.up)) }
        m.from = from; m.until = until

        m.deps = GanttModel.dependencies(tasks)
        m.conflicted = Set(m.deps.filter { conflict($0, m.byId) }.map(\.succ))
        m.late = tasks.filter { $0.open && $0.due.map { PlanDay.num($0) < today } == true }.count
        m.undated = tasks.filter { GanttModel.ownSpan($0) == nil && (m.kidsAll[$0.id] ?? []).isEmpty }.count
        return m
    }

    private func conflict(_ d: GanttModel.Dep, _ byId: [String: TaskItem]) -> Bool {
        guard let p = byId[d.pred], let s = byId[d.succ], let ps = spanOf(p), let ss = spanOf(s) else { return false }
        return s.open && ss.0 <= ps.1
    }

    private func x(_ day: Int, _ m: Model) -> CGFloat { CGFloat(day - m.from) * px }

    // MARK: Правки

    private func save(_ id: String, start: Int?, due: Int) {
        guard var t = library.task(id) else { return }
        t.start = start.map(PlanDay.noon); t.due = PlanDay.noon(due)
        library.saveTask(t)
    }

    /// Сдвигает открытых последователей, которые теперь начинаются не позже окончания предшественника.
    private func shiftAfter(_ id: String, end: Int, extra: TaskItem? = nil) {
        let deps = GanttModel.dependencies(library.tasks.filter { $0.projectId == project.id })
        let kidsAll = Set(tasks.compactMap(\.parentId))
        var moved: [String: (Int, Int)] = [:]
        var queue = [(id, end)], n = 0
        while !queue.isEmpty && n < 500 {
            n += 1
            let (pid, pend) = queue.removeFirst()
            var succ = deps.filter { $0.pred == pid }.compactMap { library.task($0.succ) }
            if pid == id, let extra { succ.append(extra) }
            for s in succ where s.open && !kidsAll.contains(s.id) {
                guard let sp = moved[s.id] ?? GanttModel.ownSpan(s), sp.0 <= pend else { continue }
                let delta = pend - sp.0 + 1
                let ns = (sp.0 + delta, sp.1 + delta)
                moved[s.id] = ns
                queue.append((s.id, ns.1))
            }
        }
        for (sid, sp) in moved { save(sid, start: sp.0, due: sp.1) }
        if !moved.isEmpty { notice = "Сдвинуто последователей: \(moved.count)" }
    }

    private func commit(_ t: TaskItem, _ s: Int, _ e: Int) {
        if let sp = GanttModel.ownSpan(t), sp.0 == s, sp.1 == e { return }
        save(t.id, start: t.start == nil && t.due != nil && s == e ? nil : s, due: e)
        if autoShift { shiftAfter(t.id, end: e) }
    }

    /// Новая зависимость: succ следует за pred; циклы не допускаются.
    private func addFollows(succ succID: String, pred predID: String) {
        guard var succ = library.task(succID), let pred = library.task(predID), succID != predID else { return }
        let deps = GanttModel.dependencies(tasks)
        if deps.contains(where: { $0.pred == predID && $0.succ == succID }) { notice = "Такая зависимость уже есть"; return }
        var reach: Set<String> = [succID], list = [succID]
        while let id = list.popLast() {
            for d in deps where d.pred == id {
                if d.succ == predID { notice = "Получится цикл зависимостей"; return }
                if reach.insert(d.succ).inserted { list.append(d.succ) }
            }
        }
        succ.relations.append(.init(type: "follows", to: predID))
        library.saveTask(succ)
        notice = "\(label(succ)) следует за \(label(pred))"
        if autoShift, let ps = GanttModel.ownSpan(pred) { shiftAfter(predID, end: ps.1, extra: library.task(succID)) }
    }

    private func removeDep(_ d: GanttModel.Dep) {
        guard var owner = library.task(d.owner) else { return }
        if let i = owner.relations.firstIndex(of: d.rel) { owner.relations.remove(at: i); library.saveTask(owner) }
    }

    private func label(_ t: TaskItem) -> String { let k = library.key(of: t); return k.isEmpty ? t.title : k }

    // MARK: Вид

    var body: some View {
        let m = model()
        VStack(alignment: .leading, spacing: 10) {
            toolbar(m)
            stats(m)
            if tasks.isEmpty {
                Text("В проекте пока нет задач — создайте их в разделе «Задачи», и они появятся на диаграмме")
                    .font(Theme.text(13)).foregroundStyle(Theme.muted).frame(maxWidth: .infinity).padding(.top, 60)
                Spacer()
            } else {
                chart(m)
            }
        }
        .onAppear { collapsed = Set((AppPaths.defaults.string(forKey: collapsedKey) ?? "").split(separator: ",").map(String.init)) }
        .onChange(of: collapsed) { _, v in AppPaths.defaults.set(v.sorted().joined(separator: ","), forKey: collapsedKey) }
    }

    private func toolbar(_ m: Model) -> some View {
        let members = library.members(of: space.id)
        let who = assignee == "none" ? "Без исполнителя" : assignee.flatMap { a in members.first { $0.id == a }?.title } ?? "Исполнитель"
        return HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Theme.faint)
                TextField("Найти элемент", text: $query).textFieldStyle(.plain).font(Theme.text(13))
            }
            .padding(.horizontal, 10).frame(width: 220, height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line))
            Menu {
                Button("Все исполнители") { assignee = nil }
                Button("Без исполнителя") { assignee = "none" }
                if !members.isEmpty { Divider() }
                ForEach(members) { mb in Button(mb.title) { assignee = mb.id } }
            } label: { Label(who, systemImage: "person") }
            .menuStyle(.borderlessButton).fixedSize()
            if !work.versions.isEmpty {
                Menu {
                    Button("Все версии") { versionId = nil }
                    Divider()
                    ForEach(m.versions, id: \.id) { v in Button("\(v.name) · \(PlanDay.full(v.day))") { versionId = v.id } }
                } label: { Label(m.versions.first { $0.id == versionId }?.name ?? "Версия", systemImage: "bookmark") }
                .menuStyle(.borderlessButton).fixedSize()
            }
            Spacer()
            Picker("", selection: $scale) { ForEach(GanttModel.scales, id: \.id) { Text($0.title).tag($0.id) } }
                .pickerStyle(.segmented).labelsHidden().frame(width: 300)
            Menu {
                Toggle("Скрыть закрытые", isOn: $hideDone)
                Toggle("Показывать элементы без дат", isOn: $showUndated)
                Toggle("Сдвигать последователей", isOn: $autoShift)
                Divider()
                Button("Свернуть всё") { collapsed = Set(m.kids.keys) }
                Button("Развернуть всё") { collapsed = [] }
            } label: { Image(systemName: "ellipsis") }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Параметры диаграммы")
        }
    }

    private func stats(_ m: Model) -> some View {
        HStack(spacing: 14) {
            Text("**\(m.rows.count)** \(ruPlural(m.rows.count, "элемент", "элемента", "элементов"))")
            if m.late > 0 { Text("**\(m.late)** просрочено").foregroundStyle(Color(hex: 0xFF453A)) }
            if !m.conflicted.isEmpty {
                Text("**\(m.conflicted.count)** \(ruPlural(m.conflicted.count, "конфликт", "конфликта", "конфликтов")) зависимостей").foregroundStyle(Color(hex: 0xFF453A))
            }
            if m.undated > 0 { Text("**\(m.undated)** без дат") }
            if let notice {
                HStack(spacing: 4) {
                    Text(notice).foregroundStyle(Theme.ink)
                    Button { self.notice = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(Theme.faint)
                }
                .padding(.horizontal, 8).frame(height: 22).background(Capsule().fill(Theme.hover))
            }
            Spacer()
            Text("Полоса — перенос · края — начало и срок · правый щелчок — зависимости").foregroundStyle(Theme.faint)
        }
        .font(Theme.text(12)).foregroundStyle(Theme.muted)
    }

    private func chart(_ m: Model) -> some View {
        let width = CGFloat(m.until - m.from) * px
        let units = GanttModel.units(scale, from: m.from, until: m.until)
        return PlanScroll {
            HStack(alignment: .top, spacing: 0) {
                VStack(spacing: 0) {
                    leftHeader
                    ForEach(Array(m.rows.enumerated()), id: \.element.t.id) { _, r in leftRow(r.t, depth: r.depth, m) }
                }
                .frame(width: Self.leftWidth)
                .background(Theme.surface)
                Rectangle().fill(Theme.line).frame(width: 1)
                ScrollViewReader { proxy in
                    PlanScroll(axis: .horizontal) {
                        VStack(spacing: 0) {
                            scaleHeader(units, m, width: width)
                            timeline(units, m, width: width)
                        }
                        .frame(width: width, alignment: .leading)
                        .overlay(alignment: .topLeading) {
                            Color.clear.frame(width: 1, height: 1).offset(x: max(0, x(PlanDay.today, m) - 160)).id("today")
                        }
                    }
                    .onAppear { proxy.scrollTo("today", anchor: .leading) }
                    .onChange(of: scale) { proxy.scrollTo("today", anchor: .leading) }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private var leftHeader: some View {
        HStack(spacing: 0) {
            Text("Элемент").frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 12)
            Text("Исп.").frame(width: 40)
            Text("Начало").frame(width: 62, alignment: .leading)
            Text("Срок").frame(width: 62, alignment: .leading)
            Text("%").frame(width: 36, alignment: .trailing).padding(.trailing, 10)
        }
        .font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.muted)
        .frame(height: headerHeight, alignment: .bottom).padding(.bottom, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
    }

    private var headerHeight: CGFloat { work.versions.isEmpty ? 52 : 72 }

    private func leftRow(_ t: TaskItem, depth: Int, _ m: Model) -> some View {
        let r = m.rolls[t.id] ?? .init(span: nil, done: 0, n: 1)
        let has = m.kids[t.id] != nil
        let sp = GanttModel.ownSpan(t)
        let late = t.open && t.due.map { PlanDay.num($0) < PlanDay.today } == true
        let who = library.members(of: space.id).first { $0.id == t.assignee }
        return HStack(spacing: 0) {
            HStack(spacing: 6) {
                if has {
                    Button {
                        if collapsed.contains(t.id) { collapsed.remove(t.id) } else { collapsed.insert(t.id) }
                    } label: {
                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
                            .rotationEffect(.degrees(collapsed.contains(t.id) ? -90 : 0)).frame(width: 14)
                    }
                    .buttonStyle(.plain).foregroundStyle(Theme.muted)
                } else { Color.clear.frame(width: 14, height: 1) }
                TypeBadge(type: WorkItems.typeOf(t, work), project: work)
                Button { onOpen(t.id) } label: {
                    HStack(spacing: 5) {
                        let k = library.key(of: t)
                        if !k.isEmpty { Text(k).font(Theme.mono(10.5)).foregroundStyle(Theme.muted) }
                        Text(t.title).font(Theme.text(12.5, weight: has ? .semibold : .regular)).lineLimit(1)
                            .foregroundStyle(t.closed ? Theme.muted : Theme.ink)
                    }
                }
                .buttonStyle(.plain).help(t.title)
            }
            .padding(.leading, 8 + CGFloat(min(depth, 8)) * 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            Group { if t.assignee != nil { MemberAvatar(member: who, size: 20) } else { Color.clear } }.frame(width: 40)
            Text(sp != nil && t.start != nil ? PlanDay.short(sp!.0) : "—").foregroundStyle(t.start == nil ? Theme.faint : Theme.ink).frame(width: 62, alignment: .leading)
            Group {
                if let d = t.due { Text(PlanDay.short(PlanDay.num(d))).foregroundStyle(late ? Color(hex: 0xFF453A) : Theme.ink) }
                else if r.summary, let s = r.span { Text(PlanDay.short(s.1)).foregroundStyle(Theme.faint) }
                else { Text("—").foregroundStyle(Theme.faint) }
            }
            .frame(width: 62, alignment: .leading)
            Text("\(Int((r.done * 100).rounded()))").foregroundStyle(Theme.muted).monospacedDigit().frame(width: 36, alignment: .trailing).padding(.trailing, 10)
        }
        .font(Theme.text(12))
        .frame(height: Self.rh)
        .opacity(t.closed ? 0.7 : 1)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.line.opacity(0.5)).frame(height: 1) }
    }

    private func scaleHeader(_ u: (top: [GanttModel.Unit], bottom: [GanttModel.Unit]), _ m: Model, width: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(u.top, id: \.self) { t in
                Text(t.label).font(Theme.text(11.5, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1).fixedSize()
                    .offset(x: x(t.at, m) + 6, y: 6)
                Rectangle().fill(Theme.line).frame(width: 1, height: 22).offset(x: x(t.at, m))
            }
            ForEach(u.bottom, id: \.self) { b in
                VStack(spacing: 0) {
                    Text(b.label).font(Theme.text(scale == "day" ? 11 : 10.5, weight: b.today ? .bold : .regular))
                    if !b.sub.isEmpty { Text(b.sub).font(Theme.text(9)) }
                }
                .foregroundStyle(b.today ? Color(hex: 0xFF453A) : b.weekend ? Theme.faint : Theme.muted)
                .lineLimit(1).fixedSize()
                .frame(width: scale == "day" ? px : nil, alignment: scale == "day" ? .center : .leading)
                .offset(x: x(b.at, m) + (scale == "day" ? 0 : 5), y: 26)
            }
            ForEach(m.versions, id: \.id) { v in
                Button { versionId = versionId == v.id ? nil : v.id } label: {
                    HStack(spacing: 3) {
                        Image(systemName: "diamond.fill").font(.system(size: 8))
                        Text(v.name).font(Theme.text(10.5, weight: .semibold)).lineLimit(1)
                    }
                    .foregroundStyle(v.closed ? Theme.faint : Color(hex: 0xD9751B))
                    .padding(.horizontal, 5).frame(height: 16)
                    .background(Capsule().fill(versionId == v.id ? Color(hex: 0xD9751B).opacity(0.18) : .clear))
                    .fixedSize()
                }
                .buttonStyle(.plain).help("\(v.name) · \(PlanDay.full(v.day))\(v.closed ? " · закрыта" : "")")
                .offset(x: x(v.day, m) + px / 2 - 5, y: 52)
            }
        }
        .frame(width: width, height: headerHeight + 8, alignment: .topLeading)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
        .clipped()
    }

    private func timeline(_ u: (top: [GanttModel.Unit], bottom: [GanttModel.Unit]), _ m: Model, width: CGFloat) -> some View {
        let height = CGFloat(max(m.rows.count, 1)) * Self.rh
        let index = Dictionary(m.rows.enumerated().map { ($1.t.id, $0) }, uniquingKeysWith: { a, _ in a })
        return ZStack(alignment: .topLeading) {
            // Сетка: выходные (в масштабе дней), деления, вехи версий и сегодня.
            Canvas { ctx, size in
                for b in u.bottom {
                    let bx = x(b.at, m)
                    if b.weekend { ctx.fill(Path(CGRect(x: bx, y: 0, width: px, height: size.height)), with: .color(Theme.ink.opacity(0.03))) }
                    ctx.fill(Path(CGRect(x: bx, y: 0, width: 1, height: size.height)), with: .color(Theme.line.opacity(0.6)))
                }
                for v in m.versions {
                    var p = Path(); p.move(to: CGPoint(x: x(v.day, m) + px / 2, y: 0)); p.addLine(to: CGPoint(x: x(v.day, m) + px / 2, y: size.height))
                    ctx.stroke(p, with: .color(Color(hex: 0xD9751B).opacity(v.closed ? 0.25 : 0.6)), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                }
                ctx.fill(Path(CGRect(x: x(PlanDay.today, m) + px / 2 - 1, y: 0, width: 2, height: size.height)), with: .color(Color(hex: 0xFF453A).opacity(0.7)))
            }
            .frame(width: width, height: height)
            VStack(spacing: 0) {
                ForEach(m.rows, id: \.t.id) { r in track(r.t, m, width: width) }
            }
            arrows(m, index: index)
                .frame(width: width, height: height)
                .allowsHitTesting(false)
        }
        .frame(width: width, height: height, alignment: .topLeading)
    }

    /// Стрелки зависимостей: от конца предшественника к началу последователя, с обходом, если места мало.
    private func arrows(_ m: Model, index: [String: Int]) -> some View {
        Canvas { ctx, _ in
            for d in m.deps {
                guard let pi = index[d.pred], let si = index[d.succ], let ps = m.rolls[d.pred]?.span, let ss = m.rolls[d.succ]?.span else { continue }
                let rh = Self.rh
                let x1 = x(ps.1, m) + px, y1 = CGFloat(pi) * rh + rh / 2, x2 = x(ss.0, m), y2 = CGFloat(si) * rh + rh / 2
                var p = Path()
                p.move(to: CGPoint(x: x1, y: y1)); p.addLine(to: CGPoint(x: x1 + 8, y: y1))
                if x2 - x1 >= 16 {
                    p.addLine(to: CGPoint(x: x1 + 8, y: y2))
                } else {
                    let mid = y1 + (y2 > y1 ? rh / 2 : -rh / 2)
                    p.addLine(to: CGPoint(x: x1 + 8, y: mid)); p.addLine(to: CGPoint(x: x2 - 10, y: mid)); p.addLine(to: CGPoint(x: x2 - 10, y: y2))
                }
                p.addLine(to: CGPoint(x: x2 - 2, y: y2))
                let bad = conflict(d, m.byId)
                let color = bad ? Color(hex: 0xFF453A) : Theme.muted.opacity(0.8)
                ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: 1.3, lineCap: .round, lineJoin: .round))
                var head = Path()
                head.move(to: CGPoint(x: x2 - 1, y: y2)); head.addLine(to: CGPoint(x: x2 - 7, y: y2 - 4)); head.addLine(to: CGPoint(x: x2 - 7, y: y2 + 4)); head.closeSubpath()
                ctx.fill(head, with: .color(color))
            }
        }
    }

    @ViewBuilder
    private func track(_ t: TaskItem, _ m: Model, width: CGFloat) -> some View {
        let r = m.rolls[t.id] ?? .init(span: nil, done: 0, n: 1)
        ZStack(alignment: .leading) {
            if let span = r.span {
                bar(t, span: span, roll: r, m)
            } else if !readOnly && m.kids[t.id] == nil {
                Text(drag?.id == t.id ? "" : "Протяните, чтобы запланировать").font(Theme.text(11)).foregroundStyle(Theme.faint)
                    .offset(x: max(8, x(PlanDay.today, m) - 80))
                    .allowsHitTesting(false)
            }
        }
        .frame(width: width, height: Self.rh, alignment: .leading)
        .contentShape(Rectangle())
        .gesture(r.span == nil && !readOnly && m.kids[t.id] == nil ? createGesture(t, m) : nil)
    }

    /// Протягивание по пустой строке — новая полоса.
    private func createGesture(_ t: TaskItem, _ m: Model) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { v in
                let a = m.from + Int(floor(v.startLocation.x / px)), b = m.from + Int(floor(v.location.x / px))
                drag = (t.id, min(a, b), max(a, b))
            }
            .onEnded { _ in
                if let d = drag, d.id == t.id { drag = nil; save(t.id, start: d.s, due: d.e) }
            }
    }

    private func bar(_ t: TaskItem, span: (Int, Int), roll r: GanttModel.Roll, _ m: Model) -> some View {
        let left = x(span.0, m), w = max(px, x(span.1, m) - left + px)
        let type = WorkItems.typeOf(t, work)
        let color = WorkItems.typeMeta(type, work).color
        let late = t.open && t.due.map { PlanDay.num($0) < PlanDay.today } == true
        let days = span.1 - span.0 + 1
        let tip = "\(library.key(of: t)) \(t.title)\n\(PlanDay.full(span.0)) — \(PlanDay.full(span.1)) · \(days) \(ruPlural(days, "день", "дня", "дней"))\n"
            + "\(WorkItems.statusTitle(t.status, type: type, work)) · готово \(Int((r.done * 100).rounded()))%"
        let who = library.members(of: space.id).first { $0.id == t.assignee }
        let dragging = drag?.id == t.id
        return ZStack(alignment: .leading) {
            Group {
                if r.summary {
                    // Сводная полоса: сроки складываются из дочерних.
                    ZStack(alignment: .leading) {
                        Capsule().fill(color.opacity(0.22))
                        Capsule().fill(color).frame(width: w * r.done)
                    }
                    .frame(width: w, height: 8)
                    .help(tip + "\nСроки складываются из дочерних элементов")
                    .onTapGesture { onOpen(t.id) }
                } else if type == "release" && span.0 == span.1 {
                    Rectangle().fill(t.open ? color : Theme.faint).frame(width: 12, height: 12).rotationEffect(.degrees(45))
                        .offset(x: px / 2 - 6).help(tip)
                        .onTapGesture { onOpen(t.id) }
                        .gesture(barGesture(t, mode: "move", span: span))
                } else {
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 6, style: .continuous).fill(color.opacity(t.open ? 0.22 : 0.12))
                        RoundedRectangle(cornerRadius: 6, style: .continuous).fill(color.opacity(t.open ? 0.85 : 0.35)).frame(width: w * r.done)
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .strokeBorder(m.conflicted.contains(t.id) || late ? Color(hex: 0xFF453A) : color.opacity(0.7), lineWidth: m.conflicted.contains(t.id) ? 1.5 : 1)
                    }
                    .frame(width: w, height: 22)
                    .overlay(alignment: .leading) { handle(t, mode: "start", span: span) }
                    .overlay(alignment: .trailing) { handle(t, mode: "end", span: span) }
                    .shadow(color: .black.opacity(dragging ? 0.18 : 0), radius: 6, y: 2)
                    .help(tip)
                    .onTapGesture { onOpen(t.id) }
                    .gesture(barGesture(t, mode: "move", span: span))
                }
            }
            .offset(x: left)
            .contextMenu { menu(t, m) }
            Group {
                if dragging {
                    Text("\(PlanDay.short(span.0)) — \(PlanDay.short(span.1))").font(Theme.text(11, weight: .semibold)).foregroundStyle(Theme.ink)
                        .padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(Theme.hover))
                } else {
                    HStack(spacing: 4) {
                        Text(t.title).foregroundStyle(t.closed ? Theme.muted : Theme.ink)
                        if let who { Text("· " + who.title).foregroundStyle(Theme.faint) }
                    }
                    .font(Theme.text(11.5)).lineLimit(1)
                }
            }
            .fixedSize()
            .offset(x: left + w + 8)
            .allowsHitTesting(false)
        }
    }

    private func handle(_ t: TaskItem, mode: String, span: (Int, Int)) -> some View {
        Rectangle().fill(Color.white.opacity(0.001)).frame(width: 8)
            .onHover { inside in if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() } }
            .highPriorityGesture(barGesture(t, mode: mode, span: span))
    }

    /// Перенос полосы и растягивание за края: шаг — день текущего масштаба.
    private func barGesture(_ t: TaskItem, mode: String, span: (Int, Int)) -> some Gesture {
        DragGesture(minimumDistance: 3)
            .onChanged { v in
                guard !readOnly else { return }
                let base = GanttModel.ownSpan(t) ?? span
                let dd = Int((v.translation.width / px).rounded())
                switch mode {
                case "start": drag = (t.id, min(base.0 + dd, base.1), base.1)
                case "end": drag = (t.id, base.0, max(base.1 + dd, base.0))
                default: drag = (t.id, base.0 + dd, base.1 + dd)
                }
            }
            .onEnded { _ in
                guard let d = drag, d.id == t.id else { return }
                drag = nil
                commit(t, d.s, d.e)
            }
    }

    @ViewBuilder
    private func menu(_ t: TaskItem, _ m: Model) -> some View {
        Button("Открыть") { onOpen(t.id) }
        if !readOnly {
            let others = m.rows.map(\.t).filter { $0.id != t.id && GanttModel.ownSpan($0) != nil }
            Menu("Следует за…") {
                ForEach(others) { o in Button("\(label(o)) · \(o.title)") { addFollows(succ: t.id, pred: o.id) } }
            }
            Menu("Перед…") {
                ForEach(others) { o in Button("\(label(o)) · \(o.title)") { addFollows(succ: o.id, pred: t.id) } }
            }
            let mine = m.deps.filter { $0.pred == t.id || $0.succ == t.id }
            if !mine.isEmpty {
                Menu("Удалить зависимость") {
                    ForEach(mine, id: \.self) { d in
                        if let p = m.byId[d.pred], let s = m.byId[d.succ] {
                            Button("\(label(s)) следует за \(label(p))") { removeDep(d) }
                        }
                    }
                }
            }
            if t.start != nil || t.due != nil {
                Divider()
                Button("Убрать даты") {
                    guard var x = library.task(t.id) else { return }
                    x.start = nil; x.due = nil; library.saveTask(x)
                }
            }
        }
    }
}

// MARK: - Прогноз

struct ForecastModel {
    struct Day { let at: Int; let scope: Int; let closed: Int }
    var start = 0, today = 0
    var days: [Day] = []
    var velocity = 0.0, growth = 0.0
    var remaining = 0
    var window = 0
    var targetIdx = 0
    // Прогноз
    var done = false, none = false
    var mean: [Double] = []
    var samples: [[Double]] = []
    var finish: [Int] = []   // Int.max — не закрыто за горизонт
    var atTarget: Double?
    var p50 = Int.max, p85 = Int.max

    static let runs = 500
    static let horizon = 730
    var last: Day { days[days.count - 1] }

    func probAt(_ d: Int) -> Double { finish.isEmpty ? 0 : Double(finish.filter { $0 <= d }.count) / Double(Self.runs) }

    /// Моменты закрытия и переоткрытия элемента: (день, закрыт ли после него).
    static func transitions(_ t: TaskItem, _ p: WorkItems.Project?) -> (created: Int, out: [(Int, Bool)]) {
        let closedCat = { (s: String) in ["done", "closed"].contains(WorkItems.statusMeta(s, p).cat) }
        let created = PlanDay.num(t.created)
        let ev = t.history.filter { $0.type == "status" && $0.at != nil }.sorted { $0.at! < $1.at! }
        var out: [(Int, Bool)] = [], closed = false
        if let f = ev.first, closedCat(f.from ?? "") { closed = true; out.append((created, true)) }
        for e in ev { let c = closedCat(e.to ?? ""); if c != closed { out.append((PlanDay.num(e.at!), c)); closed = c } }
        if t.closed != closed { out.append((ev.last.map { PlanDay.num($0.at!) } ?? (t.closedAt.map(PlanDay.num) ?? created), t.closed)) }
        return (created, out)
    }

    /// Детерминированный генератор (mulberry32): прогноз не «прыгает» в течение дня.
    struct RNG {
        var a: UInt32
        mutating func next() -> Double {
            a = a &+ 0x6D2B79F5
            var t = a
            t = (t ^ (t >> 15)) &* (t | 1)
            t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
            return Double(t ^ (t >> 14)) / 4294967296
        }
    }
    static func hash(_ s: String) -> UInt32 { var h: UInt32 = 2166136261; for c in s.utf16 { h = (h ^ UInt32(c)) &* 16777619 }; return h }

    static func quantile(_ arr: [Int], _ q: Double) -> Int {
        let v = arr.filter { $0 != .max }.sorted()
        if Double(v.count) < Double(arr.count) * q || v.isEmpty { return .max }
        return v[min(v.count - 1, Int(Double(arr.count) * q))]
    }

    init?(items: [TaskItem], project: WorkItems.Project, projectID: String, windowDays: Int, target: Int) {
        guard !items.isEmpty else { return nil }
        today = PlanDay.today
        let tr = items.map { Self.transitions($0, project) }
        start = tr.map(\.created).min()!
        if today - start < 14 { start = today - 14 }
        let n = today - start + 1
        var scopeD = [Int](repeating: 0, count: n + 1), closedD = [Int](repeating: 0, count: n + 1)
        for (created, out) in tr {
            scopeD[max(0, min(n - 1, created - start))] += 1
            for (at, c) in out { closedD[max(0, min(n - 1, at - start))] += c ? 1 : -1 }
        }
        var sc = 0, cl = 0
        for i in 0..<n { sc += scopeD[i]; cl += closedD[i]; days.append(Day(at: start + i, scope: sc, closed: max(0, min(sc, cl)))) }
        let last = days[n - 1]
        let w = min(windowDays, n - 1)
        window = w
        var daily: [Int] = []
        for i in (n - w)..<n { daily.append(days[i].closed - days[i - 1].closed) }
        velocity = w > 0 ? Double(last.closed - days[n - 1 - w].closed) / Double(w) : 0
        growth = w > 0 ? Double(last.scope - days[n - 1 - w].scope) / Double(w) : 0
        remaining = last.scope - last.closed
        targetIdx = target - today

        let canClose = daily.contains { $0 > 0 }
        mean = [Double](repeating: 0, count: Self.horizon)
        if remaining <= 0 { done = true }
        else if !canClose { none = true }
        else {
            var rand = RNG(a: Self.hash("\(projectID):\(today):\(windowDays)"))
            var targets: [Double] = []
            for r in 0..<Self.runs {
                var rem = remaining, fin = -1
                var path: [Double]? = r < 14 ? [Double(last.closed)] : nil
                for d in 1..<Self.horizon {
                    if rem > 0 {
                        rem = min(remaining, rem - daily[Int(rand.next() * Double(daily.count))])
                        if rem <= 0 { rem = 0; fin = d }
                    }
                    let v = Double(last.scope - rem)
                    mean[d] += v; path?.append(v)
                    if targetIdx == d { targets.append(v) }
                }
                finish.append(fin < 0 ? .max : fin)
                if let path { samples.append(path) }
            }
            for d in 1..<Self.horizon { mean[d] /= Double(Self.runs) }
            atTarget = targets.isEmpty ? nil : targets.reduce(0, +) / Double(targets.count)
            p50 = Self.quantile(finish, 0.5); p85 = Self.quantile(finish, 0.85)
        }
        mean[0] = Double(last.closed)
    }
}

private struct ForecastView: View {
    let project: Folder
    let tasks: [TaskItem]
    @AppStorage("saturn.plan.fcWindow", store: AppPaths.defaults) private var windowDays = 28
    @AppStorage("saturn.plan.fcMode", store: AppPaths.defaults) private var mode = "count"
    @AppStorage("saturn.plan.fcEpics", store: AppPaths.defaults) private var epics = false
    @State private var versionId: String?
    @State private var targetDay: Int?
    @State private var hover: Int?

    private var work: WorkItems.Project { project.work }
    private var targetKey: String { "saturn.plan.target." + project.id }
    private static let closedColor = Color(hex: 0x1F8A8A), openColor = Color(hex: 0xD9751B)

    private var versions: [(id: String, name: String, day: Int?, closed: Bool)] {
        work.versions.compactMap { v in
            guard let id = v["id"] as? String else { return nil }
            return (id, v["name"] as? String ?? "Версия", (v["date"] as? NSNumber).map { PlanDay.num(Date(timeIntervalSince1970: $0.doubleValue / 1000)) }, v["status"] as? String == "closed")
        }
    }

    var body: some View {
        let today = PlanDay.today
        let items = tasks.filter { (epics || WorkItems.typeOf($0, work) != "epic") && (versionId == nil || $0.versionId == versionId) }
        // Цель: выбранная вручную, иначе дата версии, ближайшей открытой версии или самый поздний срок.
        let auto: Int = {
            if let v = versions.first(where: { $0.id == versionId }), let d = v.day { return d }
            if let d = versions.filter({ !$0.closed && ($0.day ?? .min) >= today }).compactMap(\.day).min() { return d }
            return items.filter { $0.open }.compactMap { $0.due.map(PlanDay.num) }.filter { $0 > today }.max() ?? today + 30
        }()
        let target = max(today, targetDay ?? auto)
        let data = ForecastModel(items: items, project: work, projectID: project.id, windowDays: windowDays, target: target)
        return VStack(alignment: .leading, spacing: 12) {
            toolbar(target: target, auto: auto)
            if let data {
                PlanScroll { content(data, items: items, target: target) }
            } else {
                Text("Нет элементов для прогноза — создайте задачи в проекте").font(Theme.text(13)).foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity).padding(.top, 60)
                Spacer()
            }
        }
        .onAppear { let v = AppPaths.defaults.integer(forKey: targetKey); targetDay = v > 0 ? v : nil }
    }

    private func toolbar(target: Int, auto: Int) -> some View {
        HStack(spacing: 10) {
            if !versions.isEmpty {
                Menu {
                    Button("Все элементы проекта") { versionId = nil }
                    Divider()
                    ForEach(versions, id: \.id) { v in Button(v.name + (v.day.map { " · " + PlanDay.full($0) } ?? "")) { versionId = v.id; setTarget(nil) } }
                } label: { Label(versions.first { $0.id == versionId }?.name ?? "Все версии", systemImage: "bookmark") }
                .menuStyle(.borderlessButton).fixedSize()
            }
            HStack(spacing: 6) {
                Image(systemName: "flag").foregroundStyle(Theme.muted)
                Text("Цель").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                DatePicker("", selection: Binding(get: { PlanDay.noon(target) }, set: { setTarget(max(PlanDay.today, PlanDay.num($0))) }),
                           in: PlanDay.noon(PlanDay.today)..., displayedComponents: .date).labelsHidden().fixedSize()
                if targetDay != nil {
                    Button { setTarget(nil) } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle(size: 20)).help("Вернуть дату по версии или срокам")
                }
            }
            Spacer()
            Picker("", selection: $windowDays) { Text("2 нед").tag(14); Text("4 нед").tag(28); Text("8 нед").tag(56) }
                .pickerStyle(.segmented).labelsHidden().frame(width: 190).help("Скорость по последним неделям")
            Picker("", selection: $mode) { Text("Штуки").tag("count"); Text("%").tag("pct") }
                .pickerStyle(.segmented).labelsHidden().frame(width: 110)
            Menu { Toggle("Учитывать сборники", isOn: $epics) } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        }
    }

    private func setTarget(_ d: Int?) {
        targetDay = d
        if let d { AppPaths.defaults.set(d, forKey: targetKey) } else { AppPaths.defaults.removeObject(forKey: targetKey) }
    }

    private func content(_ f: ForecastModel, items: [TaskItem], target: Int) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("**Закрытые и открытые элементы**  ").font(Theme.text(13)) + Text(mode == "pct" ? "/ в процентах от объёма" : "/ по дням").font(Theme.text(12)).foregroundColor(Theme.muted)
                    Spacer()
                    Text("**Прогноз**  ").font(Theme.text(13)) + Text("/ Монте-Карло по скорости за \(f.window) \(ruPlural(f.window, "день", "дня", "дней"))").font(Theme.text(12)).foregroundColor(Theme.muted)
                }
                GeometryReader { g in chart(f, width: g.size.width, target: target) }.frame(height: 340)
                legend
            }
            .padding(16)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
            HStack(alignment: .top, spacing: 14) {
                card { byTypes(items) }
                card { kpis(f) }
                card { verdict(f, target: target) }
            }
        }
    }

    private func card<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) { c() }
            .padding(16).frame(maxWidth: .infinity, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
    }

    private var legend: some View {
        HStack(spacing: 14) {
            dot(Self.closedColor, "Закрыто"); dot(Self.openColor, "Открыто")
            if mode == "count" { dot(Theme.muted, "Объём") }
            dot(Self.closedColor.opacity(0.6), "Средняя линия прогноза"); dot(Self.closedColor.opacity(0.18), "Возможные исходы")
            Spacer()
            Text("Пересчитано \(PlanDay.date(PlanDay.today).formatted(.dateTime.day().month(.wide).locale(PlanDay.ru))) · по истории статусов").foregroundStyle(Theme.faint)
        }
        .font(Theme.text(11.5)).foregroundStyle(Theme.muted)
    }

    private func dot(_ c: Color, _ t: String) -> some View {
        HStack(spacing: 5) { RoundedRectangle(cornerRadius: 1.5).fill(c).frame(width: 14, height: 3); Text(t) }
    }

    private func pct(_ v: Double, _ scope: Int) -> Int { scope > 0 ? Int((v / Double(scope) * 100).rounded()) : 0 }
    private func val(_ v: Double, _ scope: Int) -> Double { mode == "pct" ? (scope > 0 ? v / Double(scope) * 100 : 0) : v }
    private func finite(_ d: Int) -> Bool { d != .max && d < ForecastModel.horizon }

    private func chart(_ f: ForecastModel, width w: CGFloat, target: Int) -> some View {
        let days = f.days, last = f.last, t0 = days.count - 1
        var ends = [target - f.start, t0]
        if finite(f.p85) { ends.append(t0 + f.p85) } else if finite(f.p50) { ends.append(t0 + f.p50) }
        let mx = ends.max()!
        let total = mx + max(5, Int((Double(mx) * 0.06).rounded()))
        let H: CGFloat = 340, padL: CGFloat = 44, padR: CGFloat = 24, padT: CGFloat = 46, padB: CGFloat = 58
        let iw = w - padL - padR, ih = H - padT - padB
        let maxY = mode == "pct" ? 100.0 : Double(max(4, Int((Double(days.map(\.scope).max() ?? 0) * 1.12).rounded(.up))))
        let X = { (i: Int) -> CGFloat in padL + CGFloat(i) / CGFloat(total) * iw }
        let Y = { (v: Double) -> CGFloat in padT + ih - CGFloat(v / maxY) * ih }
        func line(_ pts: [(Int, Double)]) -> Path {
            var p = Path()
            for (k, pt) in pts.enumerated() { let q = CGPoint(x: X(pt.0), y: Y(pt.1)); if k == 0 { p.move(to: q) } else { p.addLine(to: q) } }
            return p
        }
        let fcLen = f.mean.isEmpty || f.done || f.none ? 0 : min(f.mean.count, total - t0 + 1)
        let closedAt = { (i: Int) -> Double in
            i <= t0 ? Double(days[i].closed) : (f.done || f.none || f.mean.isEmpty) ? Double(last.closed) : f.mean[min(f.mean.count - 1, i - t0)]
        }
        let scopeAt = { (i: Int) -> Int in i <= t0 ? days[i].scope : last.scope }

        // Вехи: сегодня, цель, завершение (50%), версии и несколько точек истории.
        var marks: [(i: Int, title: String)] = []
        func addMark(_ i: Int, _ title: String) { if i >= 0 && i <= total && !marks.contains(where: { abs(X($0.i) - X(i)) < 64 }) { marks.append((i, title)) } }
        addMark(t0, "Сегодня")
        addMark(target - f.start, "Цель")
        if finite(f.p50) { addMark(t0 + f.p50, "Завершение (50%)") }
        for v in versions { if let d = v.day { addMark(d - f.start, v.name) } }
        for i in stride(from: 0, to: t0, by: max(7, Int((Double(t0) / 4).rounded()))) { addMark(i, "") }
        marks.sort { $0.i < $1.i }
        let yTicks = [0, 0.25, 0.5, 0.75, 1].map { (maxY * $0).rounded() }

        return ZStack(alignment: .topLeading) {
            Canvas { ctx, _ in
                for v in yTicks {
                    var p = Path(); p.move(to: CGPoint(x: padL, y: Y(v))); p.addLine(to: CGPoint(x: w - padR, y: Y(v)))
                    ctx.stroke(p, with: .color(Theme.line.opacity(0.7)), lineWidth: 1)
                }
                ctx.fill(Path(CGRect(x: X(t0), y: padT, width: max(0, X(total) - X(t0)), height: ih)), with: .color(Theme.ink.opacity(0.03)))
                if fcLen > 0 {
                    for s in f.samples {
                        ctx.stroke(line(s.prefix(fcLen).enumerated().map { (t0 + $0, val($1, last.scope)) }), with: .color(Self.closedColor.opacity(0.14)), lineWidth: 1)
                    }
                }
                if mode != "pct" {
                    ctx.stroke(line(days.enumerated().map { ($0, Double($1.scope)) }), with: .color(Theme.muted), lineWidth: 1.5)
                    var p = Path(); p.move(to: CGPoint(x: X(t0), y: Y(Double(last.scope)))); p.addLine(to: CGPoint(x: X(total), y: Y(Double(last.scope))))
                    ctx.stroke(p, with: .color(Theme.muted), style: StrokeStyle(lineWidth: 1.2, dash: [4, 4]))
                }
                ctx.stroke(line(days.enumerated().map { ($0, val(Double($1.scope - $1.closed), $1.scope)) }), with: .color(Self.openColor), lineWidth: 2)
                if fcLen > 0 {
                    ctx.stroke(line(f.mean.prefix(fcLen).enumerated().map { (t0 + $0, val(Double(last.scope) - $1, last.scope)) }),
                               with: .color(Self.openColor), style: StrokeStyle(lineWidth: 1.6, dash: [5, 4]))
                }
                ctx.stroke(line(days.enumerated().map { ($0, val(Double($1.closed), $1.scope)) }), with: .color(Self.closedColor), lineWidth: 2.2)
                if fcLen > 0 {
                    ctx.stroke(line(f.mean.prefix(fcLen).enumerated().map { (t0 + $0, val($1, last.scope)) }),
                               with: .color(Self.closedColor.opacity(0.7)), style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                }
                var axis = Path(); axis.move(to: CGPoint(x: padL, y: padT + ih)); axis.addLine(to: CGPoint(x: w - padR, y: padT + ih))
                ctx.stroke(axis, with: .color(Theme.muted.opacity(0.6)), lineWidth: 1)
                for m in marks {
                    let sc = scopeAt(m.i), x = X(m.i), y = Y(val(closedAt(m.i), sc))
                    var drop = Path(); drop.move(to: CGPoint(x: x, y: y + 6)); drop.addLine(to: CGPoint(x: x, y: padT + ih))
                    ctx.stroke(drop, with: .color(Theme.muted.opacity(0.4)), style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                    ctx.fill(Path(ellipseIn: CGRect(x: x - 2.5, y: padT + ih - 2.5, width: 5, height: 5)), with: .color(Theme.muted))
                    ctx.stroke(Path(ellipseIn: CGRect(x: x - 6, y: y - 6, width: 12, height: 12)),
                               with: .color(m.title == "Сегодня" ? Color(hex: 0xFF453A) : Self.closedColor), lineWidth: 2)
                }
                if let hi = hover {
                    var p = Path(); p.move(to: CGPoint(x: X(hi), y: padT)); p.addLine(to: CGPoint(x: X(hi), y: padT + ih))
                    ctx.stroke(p, with: .color(Theme.muted.opacity(0.6)), lineWidth: 1)
                    let sc = scopeAt(hi), c = closedAt(hi)
                    ctx.fill(Path(ellipseIn: CGRect(x: X(hi) - 4, y: Y(val(c, sc)) - 4, width: 8, height: 8)), with: .color(Self.closedColor))
                    ctx.fill(Path(ellipseIn: CGRect(x: X(hi) - 4, y: Y(val(Double(sc) - c, sc)) - 4, width: 8, height: 8)), with: .color(Self.openColor))
                }
            }
            ForEach(yTicks, id: \.self) { v in
                Text("\(Int(v))\(mode == "pct" ? "%" : "")").font(Theme.text(10.5)).foregroundStyle(Theme.faint)
                    .frame(width: padL - 8, alignment: .trailing).position(x: (padL - 8) / 2, y: Y(v))
            }
            ForEach(Array(marks.enumerated()), id: \.offset) { k, m in
                let sc = scopeAt(m.i), c = closedAt(m.i), x = X(m.i), y = Y(val(c, sc))
                Text("\(k + 1)").font(Theme.text(10, weight: .bold)).foregroundStyle(Theme.muted).position(x: x, y: y - 14)
                Text(mode == "pct" ? "\(Int(val(c, sc).rounded()))%" : "\(Int(c.rounded())) · \(pct(c, sc))%")
                    .font(Theme.text(11, weight: .semibold)).foregroundStyle(m.i > t0 ? Theme.muted : Theme.ink).fixedSize().position(x: x, y: padT + ih + 20)
                Text((m.title.isEmpty ? "" : m.title + " · ") + PlanDay.short(f.start + m.i))
                    .font(Theme.text(10.5)).foregroundStyle(m.title == "Сегодня" ? Color(hex: 0xFF453A) : Theme.faint).fixedSize().position(x: x, y: padT + ih + 37)
            }
            if let hi = hover { tooltip(f, hi: hi, t0: t0, closedAt: closedAt, scopeAt: scopeAt).offset(x: min(w - 230, max(8, X(hi) + 12)), y: padT) }
        }
        .frame(width: w, height: H)
        .contentShape(Rectangle())
        .onContinuousHover { phase in
            switch phase {
            case .active(let p):
                let i = Int(((p.x - padL) / iw * CGFloat(total)).rounded())
                hover = i >= 0 && i <= total ? i : nil
            case .ended: hover = nil
            }
        }
    }

    private func tooltip(_ f: ForecastModel, hi: Int, t0: Int, closedAt: (Int) -> Double, scopeAt: (Int) -> Int) -> some View {
        let sc = scopeAt(hi), cl = closedAt(hi), future = hi > t0
        let prob = future && !f.finish.isEmpty ? f.probAt(hi - t0) : nil
        return VStack(alignment: .leading, spacing: 3) {
            Text(PlanDay.full(f.start + hi) + (future ? " · прогноз" : "")).font(Theme.text(12, weight: .semibold))
            Text("Закрыто \(future ? "≈" : "")\(Int(cl.rounded())) · \(pct(cl, sc))%").foregroundStyle(Self.closedColor)
            Text("Открыто \(future ? "≈" : "")\(Int((Double(sc) - cl).rounded())) · \(pct(Double(sc) - cl, sc))%").foregroundStyle(Self.openColor)
            Text("Объём \(sc)").foregroundStyle(Theme.muted)
            if let prob { Text("Шанс закрыть всё к этой дате: \(Int((prob * 100).rounded()))%").foregroundStyle(Theme.muted) }
        }
        .font(Theme.text(11.5))
        .padding(10).frame(width: 220, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.surface).shadow(color: .black.opacity(0.12), radius: 8, y: 3))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.line))
        .allowsHitTesting(false)
    }

    private func byTypes(_ items: [TaskItem]) -> some View {
        var by: [String: (all: Int, closed: Int)] = [:]
        for t in items { let k = WorkItems.typeOf(t, work); by[k, default: (0, 0)].all += 1; if t.closed { by[k]!.closed += 1 } }
        let rows = by.sorted { $0.value.all > $1.value.all }
        return VStack(alignment: .leading, spacing: 8) {
            Text("**Закрыто по типам**  ").font(Theme.text(13)) + Text("/ в процентах").font(Theme.text(12)).foregroundColor(Theme.muted)
            ForEach(rows, id: \.key) { k, v in
                HStack(spacing: 8) {
                    Text(WorkItems.typeMeta(k, work).plural).font(Theme.text(12)).lineLimit(1).frame(width: 110, alignment: .leading)
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Theme.hover)
                            Capsule().fill(Self.closedColor).frame(width: g.size.width * CGFloat(v.closed) / CGFloat(max(v.all, 1)))
                        }
                    }
                    .frame(height: 6)
                    Text("\(pct(Double(v.closed), v.all))% · \(v.closed)/\(v.all)").font(Theme.text(11.5)).foregroundStyle(Theme.muted).monospacedDigit().frame(width: 84, alignment: .trailing)
                }
            }
        }
    }

    private func kpis(_ f: ForecastModel) -> some View {
        let perDay = f.velocity >= 0.95
        let speed = perDay ? f.velocity : f.velocity * 7
        return VStack(alignment: .leading, spacing: 12) {
            Text("**Сейчас**  ").font(Theme.text(13)) + Text("/ " + PlanDay.full(f.today)).font(Theme.text(12)).foregroundColor(Theme.muted)
            HStack(spacing: 0) {
                kpi("\(f.last.scope - f.last.closed)", "Открыто")
                kpi("\(f.last.closed)", "Закрыто")
                kpi("\(f.last.scope)", "Всего")
                kpi(String(format: "%.1f", speed).replacingOccurrences(of: ".0", with: "").replacingOccurrences(of: ".", with: ","), perDay ? "в день" : "в неделю")
            }
        }
    }

    private func kpi(_ v: String, _ t: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(v).font(Theme.text(24, weight: .semibold)).monospacedDigit()
            Text(t).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func verdict(_ f: ForecastModel, target: Int) -> some View {
        let prob = f.done ? 1 : f.probAt(f.targetIdx)
        let v: (String, Color) = f.done ? ("Всё закрыто", Color(hex: 0x30A46C)) : f.none ? ("Нет закрытий", Color(hex: 0xFF453A))
            : prob >= 0.85 ? ("Успеваем", Color(hex: 0x30A46C)) : prob >= 0.5 ? ("Есть риск", Color(hex: 0xE0A21B)) : ("Не успеваем", Color(hex: 0xFF453A))
        let expected: Double? = f.done ? Double(f.last.closed) : f.atTarget ?? (f.targetIdx == 0 ? Double(f.last.closed) : nil)
        let at = { (d: Int) in finite(d) ? PlanDay.full(f.today + d) : "больше 2 лет" }
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("**К цели**  ").font(Theme.text(13)) + Text("/ " + PlanDay.full(target)).font(Theme.text(12)).foregroundColor(Theme.muted)
                Spacer()
                Text(v.0).font(Theme.text(11.5, weight: .semibold)).foregroundStyle(v.1)
                    .padding(.horizontal, 8).frame(height: 22).background(Capsule().fill(v.1.opacity(0.14)))
            }
            Group {
                if f.done {
                    Text("Все \(f.last.scope) \(ruPlural(f.last.scope, "элемент закрыт", "элемента закрыты", "элементов закрыты")).")
                } else if f.none {
                    Text("За последние \(f.window) \(ruPlural(f.window, "день", "дня", "дней")) ничего не закрыто — скорость нулевая, прогноз построить нельзя.")
                } else {
                    Text(LocalizedStringKey("Вероятность закрыть все \(f.remaining) \(ruPlural(f.remaining, "открытый", "открытых", "открытых")) к цели — **\(Int((prob * 100).rounded()))%**."
                         + (expected.map { " Ожидается закрытых: ≈\(Int($0.rounded())) из \(f.last.scope)." } ?? "")))
                    Text(LocalizedStringKey("Завершение: **\(at(f.p50))** с вероятностью 50%, **\(at(f.p85))** — 85%."
                         + (f.growth > 0.01 ? " Объём растёт на \(String(format: "%.1f", f.growth * 7).replacingOccurrences(of: ".", with: ",")) в неделю." : "")))
                }
            }
            .font(Theme.text(12.5)).fixedSize(horizontal: false, vertical: true)
        }
    }
}
