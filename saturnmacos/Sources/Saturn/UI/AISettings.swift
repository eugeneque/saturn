import AppKit
import SwiftUI

/// Настройки → «Автоматизация и ИИ»: загрузка и активация локальной модели и разрешения — что ей можно делать с данными.
struct AISettings: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var calendars: CalendarCenter
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var integrations: Integrations
    @ObservedObject private var models = ModelStore.shared

    /// Подключённая модель, выбранная для встреч (nil — встроенная).
    private var meetingRemote: ConnectedModel? {
        let id = library.setting(AIPolicy.keys.meetingModel) ?? ""
        return integrations.models.first { $0.id == id }
    }

    var body: some View {
        Text(meetingRemote == nil ? "Работает локально, данные не покидают Mac."
             : "Встроенная модель работает локально; записи встреч разбирает \(meetingRemote!.title) — расшифровка уходит в \(meetingRemote!.provider.title).")
            .font(Theme.text(13)).foregroundStyle(Theme.muted)
            .padding(.bottom, 18)
        ModelCard()

        SettingsGroup(title: "Разрешения") {
            if !models.isActive {
                Text("Доступны после активации модели.")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted).padding(.top, 8)
            }
            toggle(AIPolicy.keys.meetings, "Анализировать записи встреч", needsModel: meetingRemote == nil)
            toggle(AIPolicy.keys.meetingDates, "Предлагать даты из встреч", needsModel: true)
            toggle(AIPolicy.keys.todos, "Собирать задачи из контекста", needsModel: true)
        }

        SettingsGroup(title: "Встречи") {
            SettingRow(title: "Модель для разбора встреч",
                       subtitle: meetingRemote == nil
                       ? "Встроенная работает на Mac. Подключённая модель точнее: видит встречу целиком, лучше сводит темы и различает людей, но расшифровка уходит её провайдеру."
                       : "Расшифровка встречи целиком отправляется в \(meetingRemote!.provider.title). Звук остаётся на Mac.") {
                Picker("", selection: binding(AIPolicy.keys.meetingModel, default: "")) {
                    Text("Встроенная · Qwen3-4B").tag("")
                    ForEach(integrations.models) { Text($0.title).tag($0.id) }
                }
                .labelsHidden().frame(maxWidth: 280)
            }
            GlossaryEditor()
        }

        SettingsGroup(title: "Даты и календарь") {
            toggle(AIPolicy.keys.dates, "Находить даты в заметках",
                   "Дата без событий в календаре подсвечивается — по клику её можно добавить. Работает правилами, без модели.", needsModel: false)
            SettingRow(title: "Отправлять в календари интеграций",
                       subtitle: calendars.targets.isEmpty
                       ? "Подключите Яндекс Календарь или CalDAV в «Приложениях» — события Saturn смогут попадать и туда."
                       : "События из календаря Saturn — в Яндекс Календарь или другой CalDAV, со ссылкой на заметку.") {
                Picker("", selection: binding(AIPolicy.keys.push, default: AIPolicy.Push.ask.rawValue)) {
                    ForEach(AIPolicy.Push.allCases) { Text($0.title).tag($0.rawValue) }
                }
                .labelsHidden().fixedSize()
                .disabled(calendars.targets.isEmpty)
            }
            if calendars.targets.isEmpty {
                Button { workspace.settingsOpen = false; workspace.open(.apps) } label: { Label("Подключить календарь", systemImage: "plus") }
                    .buttonStyle(QuietButtonStyle()).padding(.top, 12)
            } else {
                SettingRow(title: "Календарь по умолчанию", subtitle: "Куда отправлять события, если не выбрать другой.") {
                    Picker("", selection: binding(AIPolicy.keys.target, default: calendars.targets.first?.id ?? "")) {
                        ForEach(calendars.targets) { Text($0.title).tag($0.id) }
                    }
                    .labelsHidden().frame(maxWidth: 280)
                }
            }
        }
    }

    private func binding(_ key: String, default value: String) -> Binding<String> {
        Binding(get: { library.setting(key) ?? value }, set: { library.setSetting(key, $0) })
    }

    private func toggle(_ key: String, _ title: String, _ subtitle: String = "", needsModel: Bool) -> some View {
        SettingRow(title: title, subtitle: subtitle) {
            Toggle("", isOn: Binding(get: { library.setting(key) != "0" }, set: { library.setSetting(key, $0 ? "1" : "0") }))
                .toggleStyle(.switch).labelsHidden()
                .disabled(needsModel && !models.isActive)
        }
        .opacity(needsModel && !models.isActive ? 0.55 : 1)
    }
}

/// Карточка модели: статус, размер, этапы загрузки, активация.
private struct ModelCard: View {
    @ObservedObject private var models = ModelStore.shared
    @AppStorage(Paint.planetKey) private var planet = Paint.sky

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: "cpu").font(.system(size: 18, weight: .medium))
                    .frame(width: 38, height: 38)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.accent(planet).opacity(0.14)))
                    .foregroundStyle(Theme.accent(planet))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Локальная модель").font(Theme.text(15, weight: .semibold))
                    Text(status).font(Theme.text(12.5)).foregroundStyle(statusColor).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                actions
            }
            if models.phase == .downloading || { if case .failed = models.phase { return !ModelStore.allPresent } else { return false } }() {
                StageBar(models: models, accent: Theme.accent(planet))
            }
        }
        .padding(18)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.bg))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
    }

    private var status: String {
        switch models.phase {
        case .missing: return "Не загружена"
        case .downloading: return "Загружается · \(Int(models.overall * 100))%"
        case .downloaded: return "Загружена · \(ModelStore.bytes(ModelStore.totalSize))"
        case .activating: return "Запуск…"
        case .active: return "Активна · \(ModelStore.bytes(ModelStore.totalSize))"
        case .failed(let e): return e
        }
    }

    private var statusColor: Color {
        if case .failed = models.phase { return .red }
        return models.phase == .active ? Theme.accent(planet) : Theme.muted
    }

    @ViewBuilder
    private var actions: some View {
        switch models.phase {
        case .missing:
            Button("Загрузить · \(ModelStore.bytes(ModelStore.totalSize))") { models.download() }.buttonStyle(PrimaryButtonStyle())
        case .downloading:
            Button("Отменить") { models.cancel() }.buttonStyle(QuietButtonStyle())
        case .downloaded:
            Button("Активировать") { models.activate() }.buttonStyle(PrimaryButtonStyle())
        case .activating:
            ProgressView().controlSize(.small)
        case .active:
            Menu {
                Button("Показать в Finder") { NSWorkspace.shared.activateFileViewerSelecting([ModelStore.directory]) }
                Button("Деактивировать") { models.deactivate() }
                Divider()
                Button("Удалить модель", role: .destructive) { models.remove() }
            } label: { Text("Управлять") }
            .menuStyle(.borderlessButton).fixedSize()
        case .failed:
            Button(ModelStore.allPresent ? "Активировать снова" : "Повторить") {
                if ModelStore.allPresent { models.activate() } else { models.download() }
            }
            .buttonStyle(PrimaryButtonStyle())
        }
    }
}

/// Прогрессбар, поделённый на этапы: пройденные залиты, текущий наливается, под ним — что происходит.
struct StageBar: View {
    @ObservedObject var models: ModelStore
    let accent: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 4) {
                ForEach(ModelStore.Stage.allCases) { s in
                    let fill = s.rawValue < models.stage.rawValue ? 1 : s == models.stage ? models.stageProgress : 0
                    VStack(alignment: .leading, spacing: 5) {
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Theme.line)
                                Capsule().fill(accent).frame(width: max(0, geo.size.width * fill))
                                    .animation(.easeOut(duration: 0.3), value: fill)
                            }
                        }
                        .frame(height: 6)
                        Text(s.title).font(Theme.text(10.5, weight: s == models.stage ? .semibold : .regular))
                            .foregroundStyle(s == models.stage ? Theme.ink : Theme.faint).lineLimit(1)
                    }
                    // Ширина этапа — по весу файла, но не уже подписи.
                    .frame(minWidth: 70, maxWidth: s.file.map { _ in .infinity } ?? 90)
                    .layoutPriority(s == .llm ? 2 : s == .whisper ? 1 : 0)
                }
            }
            Text(detail).font(Theme.mono(11)).foregroundStyle(Theme.muted)
        }
    }

    private var detail: String {
        let n = "Этап \(models.stage.rawValue + 1) из \(ModelStore.Stage.allCases.count)"
        switch models.stage {
        case .space: return "\(n) · проверяю свободное место"
        case .verify: return "\(n) · сверяю контрольные суммы · \(Int(models.stageProgress * 100))%"
        default:
            guard let f = models.stage.file else { return n }
            let speed = models.speed > 0 ? " · \(ModelStore.bytes(Int64(models.speed)))/с" : ""
            return "\(n) · \(f.name) · \(ModelStore.bytes(models.received)) из \(ModelStore.bytes(f.size))\(speed)"
        }
    }
}

/// Полоса на дашборде, пока ИИ-функции не включены: загрузить модель, следить за загрузкой, активировать.
struct AIBanner: View {
    @EnvironmentObject var workspace: Workspace
    @ObservedObject private var models = ModelStore.shared
    @AppStorage("saturn.ai.bannerHidden") private var hidden = false
    @AppStorage(Paint.planetKey) private var planet = Paint.sky

    var body: some View {
        if models.phase != .active, !(hidden && models.phase == .missing) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 14) {
                    Image(systemName: "wand.and.stars").font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.accent(planet))
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title).font(Theme.text(14, weight: .semibold))
                        Text(subtitle).font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    switch models.phase {
                    case .downloaded:
                        Button("Активировать") { models.activate() }.buttonStyle(PrimaryButtonStyle())
                    case .activating:
                        ProgressView().controlSize(.small)
                    case .downloading:
                        Button("Подробнее") { openSettings() }.buttonStyle(QuietButtonStyle())
                    default:
                        Button("Открыть настройки") { openSettings() }.buttonStyle(PrimaryButtonStyle())
                        if models.phase == .missing {
                            Button { hidden = true } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle()).help("Скрыть")
                        }
                    }
                }
                if models.phase == .downloading { StageBar(models: models, accent: Theme.accent(planet)) }
            }
            .padding(16)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.accent(planet).opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.accent(planet).opacity(0.25)))
        }
    }

    private var title: String {
        switch models.phase {
        case .missing: return "ИИ-функции выключены — модель не загружена"
        case .downloading: return "Загружается Qwen3-4B и Whisper · \(Int(models.overall * 100))%"
        case .downloaded: return "Модель загружена"
        case .activating: return "Запускаю модель…"
        case .active: return ""
        case .failed: return "Модель не готова"
        }
    }

    private var subtitle: String {
        switch models.phase {
        case .missing: return "Саммари встреч, задачи из контекста и даты из разговоров работают на локальной модели (\(ModelStore.bytes(ModelStore.totalSize))). Загрузка — в Настройках → «Автоматизация и ИИ»."
        case .downloading: return "Можно работать дальше — загрузка идёт в фоне."
        case .downloaded: return "Активируйте её — и Saturn начнёт собирать задачи и даты из заметок и встреч."
        case .activating: return "Пробный запуск, пара секунд."
        case .active: return ""
        case .failed(let e): return e
        }
    }

    private func openSettings() {
        workspace.settingsSection = .ai
        workspace.open(.settings)
    }
}

/// Словарь встреч: правильные фамилии, имена и термины — для Whisper, исправления расшифровки и модели.
private struct GlossaryEditor: View {
    @EnvironmentObject var library: Library
    @State private var text = ""
    @State private var loaded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Словарь имён и терминов").font(Theme.text(14, weight: .medium))
            Text("Одна строка — одна фамилия, имя или термин так, как они пишутся. После « — » можно пояснить, кто это: "
                 + "«Кордюкова Елена — HR». Расшифровка исправляет похожие на слух слова («Гардюкова» → «Кордюкова»), "
                 + "а модель подписывает задачи правильными именами. Участники из календаря добавляются сами.")
                .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $text)
                .font(Theme.text(13))
                .scrollContentBackground(.hidden)
                .padding(.horizontal, 6).padding(.vertical, 8)
                .frame(minHeight: 140, maxHeight: 260)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.bg))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.line))
                .overlay(alignment: .topLeading) {
                    if text.isEmpty {
                        Text("Кордюкова Елена — HR\nГолубский Андрей\nМиртек\nBitrix").font(Theme.text(13)).foregroundStyle(Theme.muted.opacity(0.7))
                            .padding(.horizontal, 11).padding(.vertical, 8).allowsHitTesting(false)
                    }
                }
                .onChange(of: text) { _, value in
                    guard loaded else { return }
                    let clean = value.trimmingCharacters(in: .whitespacesAndNewlines)
                    library.setSetting(Glossary.key, clean.isEmpty ? nil : value)
                }
        }
        .padding(.vertical, 14)
        .onAppear {
            text = library.setting(Glossary.key) ?? ""
            DispatchQueue.main.async { loaded = true }
        }
    }
}
