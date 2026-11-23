import SwiftUI

struct MetricResult {
    var columns: [String]
    var rows: [[String: Any]]
    var truncated: Bool
    var ms: Int
}

@MainActor
enum MetricQuery {
    static func run(_ sql: String, token: String) async throws -> MetricResult {
        let r = try await SaturnServer.json("POST", "v1/w/query", ["sql": sql], token: token)
        return MetricResult(columns: r["columns"] as? [String] ?? [], rows: r["rows"] as? [[String: Any]] ?? [],
                            truncated: r["truncated"] as? Bool ?? false, ms: (r["ms"] as? NSNumber)?.intValue ?? 0)
    }
}

enum MetricFormat {
    private static let dateColumns: Set<String> = ["due", "start", "end", "created", "updated", "last_seen", "joined", "changed"]
    private static let priorities = ["high": "Высокий", "medium": "Средний", "low": "Низкий", "none": "—"]

    static func number(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue ?? (v as? String).flatMap(Double.init) }

    static func cell(_ col: String, _ v: Any?) -> String {
        guard let v, !(v is NSNull) else { return "—" }
        if dateColumns.contains(col), let ms = (v as? NSNumber)?.doubleValue, ms > 0 {
            return Date(timeIntervalSince1970: ms / 1000).formatted(.dateTime.day().month(.abbreviated).locale(WorkItems.ru))
        }
        let s = "\(v)"
        switch col {
        case "type": return WorkItems.builtinType[s]?.title ?? s
        case "status": return WorkItems.status[s]?.title ?? s
        case "priority": return priorities[s] ?? s
        case "all_day": return s == "1" ? "Да" : "Нет"
        default:
            if let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() {
                return n.doubleValue == n.doubleValue.rounded() ? Int64(n.doubleValue).formatted(.number.locale(WorkItems.ru)) : n.doubleValue.formatted(.number.precision(.fractionLength(1)).locale(WorkItems.ru))
            }
            return s
        }
    }

    /// Подпись группы в столбиках: статусы и типы показываются по-русски.
    static func label(_ v: Any?) -> String {
        let s = v.map { "\($0)" } ?? "—"
        return WorkItems.status[s]?.title ?? WorkItems.builtinType[s]?.title ?? (s.isEmpty ? "—" : s)
    }
}

/// Виджет дашборда «Своя метрика» — как в вебе: счётчик, прогресс, столбики, список или таблица по данным конструктора или своему SELECT.
struct MetricWidget: View {
    let widget: Widget?
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @Environment(\.widgetPalette) private var palette
    @Environment(\.widgetSize) private var size
    @State private var result: MetricResult?
    @State private var error: String?

    var body: some View {
        let cfg = MetricConfig(widget?.config ?? "")
        let sql = cfg.query(me: account.user?.id ?? "")
        VStack(alignment: .leading, spacing: 8) {
            WidgetCaption(cfg.title.isEmpty ? (cfg.mode == "sql" ? "SQL" : Metrics.def(cfg.metric)?.title ?? "Метрика") : cfg.title, trailing: result.map { "\($0.rows.count)" }, icon: true)
            content(cfg)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task(id: sql) {
            await refresh(sql)
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(90)); await refresh(sql) }
        }
    }

    private func refresh(_ sql: String) async {
        guard !sql.isEmpty else { result = nil; error = "Запрос пуст"; return }
        guard let token = account.syncAuth?.token else { error = "Войдите в аккаунт Artifact — метрики считает сервер"; return }
        do { result = try await MetricQuery.run(sql, token: token); error = nil } catch { self.error = error.localizedDescription }
    }

    @ViewBuilder private func content(_ cfg: MetricConfig) -> some View {
        if let error {
            Text(error).font(Theme.text(12)).foregroundStyle(palette.secondary).lineLimit(4)
        } else if let r = result {
            if r.rows.isEmpty { WidgetEmptyState(symbol: palette.symbol, text: "Данных нет") }
            else { MetricBody(config: cfg, result: r, size: size) }
        } else { ProgressView().controlSize(.small) }
    }
}

/// Рисует результат запроса выбранным видом.
struct MetricBody: View {
    @Environment(\.widgetPalette) private var palette
    let config: MetricConfig
    let result: MetricResult
    let size: WidgetSize

    private var limit: Int { min(config.rowLimit, size == .compact ? 3 : size == .standard ? 5 : 6) }

    var body: some View {
        let rows = result.rows
        switch config.display {
        case "counter":
            WidgetNumber(MetricFormat.cell("n", rows.first.flatMap { r in result.columns.first.flatMap { r[$0] } }), size: size == .compact ? 38 : 54)
        case "progress":
            let r = rows[0]
            let value = MetricFormat.number(r["value"] ?? result.columns.first.flatMap { r[$0] }) ?? 0
            let target = MetricFormat.number(r["target"] ?? r["total"]) ?? 100
            let pct = target > 0 ? min(1, max(0, value / target)) : 0
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    WidgetNumber(Int(value).formatted(), size: size == .compact ? 34 : 46)
                    Text("/ \(Int(target).formatted())").font(Theme.text(13)).foregroundStyle(palette.secondary)
                }
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(palette.field)
                        Capsule().fill(palette.meter).frame(width: g.size.width * pct)
                    }
                }.frame(height: 8)
            }
        case "bars":
            let labelCol = result.columns.first ?? "label", valueCol = result.columns.count > 1 ? result.columns[1] : labelCol
            let top = Array(rows.prefix(size == .compact ? 4 : size == .standard ? 6 : 8))
            let max = Swift.max(1, top.compactMap { MetricFormat.number($0[valueCol]) }.max() ?? 1)
            VStack(alignment: .leading, spacing: 5) {
                ForEach(top.indices, id: \.self) { i in
                    let n = MetricFormat.number(top[i][valueCol]) ?? 0
                    HStack(spacing: 8) {
                        Text(MetricFormat.label(top[i][labelCol])).font(Theme.text(11.5)).foregroundStyle(palette.primary).lineLimit(1).frame(width: 84, alignment: .leading)
                        GeometryReader { g in Capsule().fill(palette.meter.opacity(0.85)).frame(width: Swift.max(4, g.size.width * n / max)) }.frame(height: 6)
                        Text(MetricFormat.cell(valueCol, top[i][valueCol])).font(Theme.mono(11)).foregroundStyle(palette.secondary)
                    }
                }
            }
        case "list":
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(rows.prefix(limit).indices), id: \.self) { i in
                    HStack(spacing: 8) {
                        Circle().fill(palette.meter).frame(width: 5, height: 5)
                        Text(MetricFormat.cell(result.columns.first ?? "", rows[i][result.columns.first ?? ""])).font(Theme.text(12.5)).foregroundStyle(palette.primary).lineLimit(1)
                        Spacer(minLength: 4)
                        if result.columns.count > 1 { Text(MetricFormat.cell(result.columns[1], rows[i][result.columns[1]])).font(Theme.mono(10.5)).foregroundStyle(palette.secondary).lineLimit(1) }
                    }
                }
            }
        default:
            let cols = columns()
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) { ForEach(cols, id: \.self) { Text((Metrics.columnLabels[$0] ?? $0).uppercased()).font(Theme.mono(9)).foregroundStyle(palette.tertiary).frame(maxWidth: .infinity, alignment: .leading).lineLimit(1) } }
                ForEach(Array(rows.prefix(limit).indices), id: \.self) { i in
                    HStack(spacing: 8) { ForEach(cols, id: \.self) { c in Text(MetricFormat.cell(c, rows[i][c])).font(Theme.text(12)).foregroundStyle(palette.primary).frame(maxWidth: .infinity, alignment: .leading).lineLimit(1) } }
                }
            }
        }
    }

    private func columns() -> [String] {
        let wanted = config.mode == "builder" && !config.columns.isEmpty ? config.columns : []
        let have = Set(result.columns)
        let list = (wanted.isEmpty ? result.columns : wanted).filter(have.contains).filter { $0 != "task_id" }
        return Array(list.prefix(size == .compact ? 2 : size == .standard ? 3 : 6))
    }
}

/// Редактор «Своей метрики»: конструктор (данные → формат → параметры → столбцы) и продвинутый режим с произвольным SELECT.
/// Запрос проверяется на сервере на лету, рядом живой предпросмотр.
struct MetricEditor: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var account: AccountCenter
    @Environment(\.dismiss) private var dismiss
    let widget: Widget?
    @State private var cfg: MetricConfig
    @State private var size: WidgetSize
    @State private var check: MetricResult?
    @State private var error: String?

    init(widget: Widget?, size: WidgetSize = .standard, style: DashboardWidgetStyle = .color) {
        self.widget = widget
        var c = MetricConfig(widget?.config ?? "")
        if widget == nil { c.style = style.rawValue }
        _cfg = State(initialValue: c)
        _size = State(initialValue: widget?.size ?? size)
    }

    private var me: String { account.user?.id ?? "" }
    private var sql: String { cfg.query(me: me) }
    private var def: Metrics.Def? { Metrics.def(cfg.metric) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Своя метрика").font(Theme.text(18, weight: .semibold))
                    Text("Счётчики, таблицы и графики по данным вашего пространства").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).keyboardShortcut(.cancelAction)
            }.padding(20)
            Rectangle().fill(Theme.line).frame(height: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 10) {
                        TextField("Название виджета", text: $cfg.title).textFieldStyle(.roundedBorder).frame(maxWidth: 260)
                        Spacer()
                        Picker("", selection: $cfg.mode) { Text("Конструктор").tag("builder"); Text("SQL").tag("sql") }.pickerStyle(.segmented).labelsHidden().fixedSize()
                        Picker("", selection: $size) { ForEach(WidgetSize.allCases) { Text($0.title).tag($0) } }.pickerStyle(.segmented).labelsHidden().fixedSize()
                    }
                    if cfg.mode == "builder" { builder } else { advanced }
                    status
                    MonoLabel("Предпросмотр")
                    WidgetCard(widget: Widget(id: "metric-preview", kind: .metric, span: size.rawValue, config: cfg.json), size: size)
                        .frame(width: size == .compact ? 210 : size == .standard ? 434 : 500, height: WidgetGrid.rowHeight).allowsHitTesting(false)
                }.padding(20)
            }
            Rectangle().fill(Theme.line).frame(height: 1)
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.buttonStyle(QuietButtonStyle())
                Button("Сохранить") { library.saveMetric(widget?.id, config: cfg, size: size); dismiss() }
                    .buttonStyle(PrimaryButtonStyle()).disabled(sql.isEmpty || error != nil || check == nil).keyboardShortcut(.defaultAction)
            }.padding(16)
        }
        .frame(width: 720, height: 720)
        .task(id: sql) {
            check = nil; error = nil
            guard !sql.isEmpty, let token = account.syncAuth?.token else { if account.syncAuth == nil { error = "Войдите в аккаунт Artifact — запросы выполняет сервер" }; return }
            try? await Task.sleep(for: .milliseconds(700))
            guard !Task.isCancelled else { return }
            do { check = try await MetricQuery.run(sql, token: token) } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }

    @ViewBuilder private var status: some View {
        if let error { Text(error).font(Theme.text(12)).foregroundStyle(.red).textSelection(.enabled) }
        else if let check { Text("\(check.rows.count) строк\(check.truncated ? " (лимит 200)" : "") · \(check.ms) мс").font(Theme.text(12)).foregroundStyle(Theme.muted) }
        else { Text("Проверяю запрос…").font(Theme.text(12)).foregroundStyle(Theme.muted) }
    }

    private var displayPicker: some View {
        Picker("", selection: $cfg.display) { ForEach(Metrics.displays, id: \.id) { Text($0.title).tag($0.id) } }.pickerStyle(.segmented).labelsHidden().fixedSize()
    }

    private var rowsPicker: some View {
        Group {
            if cfg.display == "table" || cfg.display == "list" {
                Picker("Строк", selection: $cfg.rowLimit) { ForEach(Array(Set(Metrics.rowLimits + [cfg.rowLimit])).sorted(), id: \.self) { Text("\($0)").tag($0) } }.fixedSize()
            }
        }
    }

    private var builder: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .bottom, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Данные").font(Theme.text(12)).foregroundStyle(Theme.muted)
                    Picker("", selection: Binding(get: { cfg.metric }, set: { pick($0) })) {
                        ForEach(Metrics.categories, id: \.id) { c in
                            Section(c.title) { ForEach(Metrics.all.filter { $0.cat == c.id }) { Text($0.title).tag($0.key) } }
                        }
                    }.labelsHidden().frame(width: 260)
                }
                VStack(alignment: .leading, spacing: 4) { Text("Формат").font(Theme.text(12)).foregroundStyle(Theme.muted); displayPicker }
                rowsPicker
            }
            if let def, !def.params.isEmpty {
                HStack(spacing: 12) { ForEach(def.params, id: \.self) { param($0) } }
            }
            if let spec = Metrics.tableColumns(def), cfg.display == "table" {
                let eff = cfg.columns.isEmpty ? spec.defaults : cfg.columns
                Text("Столбцы · \(eff.count) из \(spec.available.count)").font(Theme.text(12)).foregroundStyle(Theme.muted)
                FlowLayout(spacing: 6) {
                    ForEach(spec.available, id: \.self) { c in
                        let on = eff.contains(c)
                        Button {
                            var next = Set(eff)
                            if on { if next.count > 1 { next.remove(c) } } else { next.insert(c) }
                            cfg.columns = spec.available.filter(next.contains)
                        } label: {
                            Text(Metrics.columnLabels[c] ?? c).font(Theme.text(12)).padding(.horizontal, 9).frame(height: 24)
                                .background(Capsule().fill(on ? Theme.ink.opacity(0.12) : .clear)).overlay(Capsule().strokeBorder(on ? Theme.ink.opacity(0.4) : Theme.line))
                        }.buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func pick(_ key: String) {
        cfg.metric = key
        if let m = Metrics.def(key) {
            if !Metrics.formats(m).contains(cfg.display) { cfg.display = m.display }
            cfg.params = [:]; cfg.columns = []
        }
    }

    @ViewBuilder private func param(_ key: String) -> some View {
        let binding = Binding(get: { cfg.params[key] ?? "" }, set: { cfg.params[key] = $0 })
        VStack(alignment: .leading, spacing: 4) {
            switch key {
            case "type":
                Text("Тип").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: binding) { ForEach(Metrics.taskTypes, id: \.id) { Text($0.title).tag($0.id) } }.labelsHidden().fixedSize()
            case "status":
                Text("Статус").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: binding) { ForEach(Metrics.taskStatuses, id: \.id) { Text($0.title).tag($0.id) } }.labelsHidden().fixedSize()
            case "assignee":
                Text("Исполнитель").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: binding) {
                    Text("Все").tag(""); Text("Я").tag("me")
                    ForEach(people, id: \.id) { Text($0.title).tag($0.id) }
                }.labelsHidden().fixedSize()
            case "projectId":
                Text("Проект").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: binding) { Text("Все проекты").tag(""); ForEach(library.folders.filter(\.isProject)) { Text($0.name).tag($0.id) } }.labelsHidden().fixedSize()
            default:
                Text("Пространство").font(Theme.text(12)).foregroundStyle(Theme.muted)
                Picker("", selection: binding) { Text("Все пространства").tag(""); ForEach(library.spaces) { Text($0.name).tag($0.id) } }.labelsHidden().fixedSize()
            }
        }
    }

    private var people: [(id: String, title: String)] {
        var seen = Set<String>(), out: [(id: String, title: String)] = []
        for s in library.spaces { for m in library.members(of: s.id) where seen.insert(m.id).inserted { out.append((m.id, m.title)) } }
        return out
    }

    private var advanced: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .bottom, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) { Text("Формат").font(Theme.text(12)).foregroundStyle(Theme.muted); displayPicker }
                rowsPicker
            }
            TextEditor(text: $cfg.sql).font(Theme.mono(12)).frame(height: 150).scrollContentBackground(.hidden)
                .padding(6).background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line))
            DisclosureGroup("Схема данных") {
                Text(Metrics.schemaHint).font(Theme.mono(11)).foregroundStyle(Theme.muted).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}
