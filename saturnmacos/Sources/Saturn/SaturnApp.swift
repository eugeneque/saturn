import AppKit
import Combine
import SwiftUI

/// `Artifact --mcp` запускает MCP-сервер по stdio без интерфейса, иначе — обычное приложение.
@main
enum Entry {
    static func main() {
        if CommandLine.arguments.contains("--mcp") {
            MCPServer.run()
        } else {
            SaturnApp.main()
        }
    }
}

struct SaturnApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var app
    var body: some Scene {
        MenuBarExtra {
            Button("Открыть Artifact") { app.showMain() }
                .keyboardShortcut("o")
            Button("Новая страница") { app.newPage() }
                .keyboardShortcut("n")
            Button(app.notchVisible ? "Спрятать Artifact" : "Показать Artifact") { app.toggleNotch() }
            MeetingMenuItem(meetings: app.meetings)
            Divider()
            Button("Маскот…") { app.showMascot() }
            Divider()
            Button("Настройки…") { app.showMain(.settings) }
                .keyboardShortcut(",")
            UpdateMenuItem(updater: app.updater)
            Button("Что нового в Artifact") { app.showMain(.whatsNew) }
            Button("Выход") { NSApp.terminate(nil) }
                .keyboardShortcut("q")
        } label: {
            Image(nsImage: SaturnMenuIcon.image)
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, ObservableObject {
    static let agentsKey = "saturn.agents"

    @Published var notchVisible = true

    private var profiles: ProfileStore!
    private let workspace = Workspace()
    private let mail = MailCenter()
    private let calendars = CalendarCenter()
    private let integrations = Integrations()
    private let account = AccountCenter()
    private let sync = SyncCenter()
    let meetings = MeetingRecorder()
    let updater = Updater()
    private var hub: ActivityHub!
    private var music: MusicHub!
    private var agents: AgentWatcher?
    private var notch: NotchController?
    private var mainWindow: NSWindow?
    private var bag: Set<AnyCancellable> = []
    private var lastMCP: Int64 = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        updater.start()
        (Appearance(rawValue: UserDefaults.standard.string(forKey: Appearance.key) ?? "") ?? .system).apply()

        do {
            profiles = try ProfileStore()
        } catch {
            NSAlert(error: error).runModal()
            NSApp.terminate(nil)
            return
        }
        // Почта и модели живут в базе профиля — переподключаем их при смене профиля.
        profiles.$library
            .sink { [weak self] lib in
                guard let self else { return }
                DispatchQueue.main.async {
                    self.mail.attach(library: lib, profile: self.profiles.current.id)
                    self.calendars.attach(library: lib, profile: self.profiles.current.id)
                    self.integrations.attach(library: lib, profile: self.profiles.current.id)
                    self.account.attach(profiles: self.profiles)
                    self.sync.attach(library: lib, profile: self.profiles.current.id) { [weak self] in self?.account.syncAuth }
                    self.lastMCP = lib.db.scalar("SELECT MAX(id) FROM mcp_log")
                }
            }
            .store(in: &bag)

        // Агенты через MCP пишут в ту же базу из другого процесса — подхватываем их изменения.
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let lib = self.profiles?.library else { return }
                let last = lib.db.scalar("SELECT MAX(id) FROM mcp_log")
                if last != self.lastMCP { self.lastMCP = last; lib.reload() }
            }
        }

        // Пришли ящики, календари или модели с другого устройства — перечитываем их и забираем почту.
        sync.onApplied = { [weak self] applied in
            guard let self else { return }
            if applied.mail { self.mail.reload(); self.mail.syncAll() }
            if applied.calendars { self.calendars.reload(); self.calendars.syncAll() }
            if applied.models { self.integrations.reload() }
        }
        NotificationCenter.default.publisher(for: .saturnInvitationAccepted)
            .sink { [weak self] _ in self?.sync.tick(force: true) }
            .store(in: &bag)
        NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
            .sink { [weak self] _ in self?.sync.tick(force: true) }
            .store(in: &bag)

        hub = ActivityHub()
        music = MusicHub()
        setAgentWatching(UserDefaults.standard.object(forKey: Self.agentsKey) as? Bool ?? true)

        meetings.library = { [weak self] in self?.profiles?.library }
        meetings.calendarEvent = { [weak self] in
            // Идущая встреча из календаря (с запасом 10 минут на опоздание) даёт странице название и участников.
            let now = Date()
            return self?.calendars.events.first { !$0.allDay && $0.start.addingTimeInterval(-600) <= now && $0.end >= now }
                .map { ($0.title, $0.attendees) }
        }
        meetings.ownerName = { [weak self] in self?.profiles?.current.name ?? "" }
        // Подключённая модель для встреч — только если человек сам выбрал её в Настройках: расшифровка уйдёт её провайдеру.
        meetings.meetingModel = { [weak self] in
            guard let self, let id = self.profiles?.library.setting(AIPolicy.keys.meetingModel), !id.isEmpty,
                  let model = self.integrations.models.first(where: { $0.id == id }) else { return .local }
            let integrations = self.integrations
            return MeetingModel(title: model.title) { system, user in
                try await integrations.complete(model: model, system: system, prompt: user)
            }
        }
        meetings.openPage = { [weak self] in self?.showMain(.meetings($0)) }
        calendars.openPage = { [weak self] in self?.showMain(.page($0)) }
        // `--retranscribe <папка встречи>` — заново расшифровать записанную встречу (и пересчитать саммари),
        // `--summarize <папка встречи>` — пересчитать только саммари; обе обновляют страницу встречи.
        if let flag = ["--retranscribe", "--summarize"].first(where: CommandLine.arguments.contains),
           let i = CommandLine.arguments.firstIndex(of: flag), i + 1 < CommandLine.arguments.count {
            let dir = URL(fileURLWithPath: CommandLine.arguments[i + 1], isDirectory: true)
            Task {
                let page = flag == "--summarize" ? await self.meetings.resummarize(dir) : await self.meetings.retranscribe(dir)
                await LocalLLM.shared.stop()
                NSLog("Artifact: retranscribed \(dir.path) → \(page ?? "страница не найдена")")
                NSApp.terminate(nil)
            }
            return
        }

        let hub = hub!, music = music!, meetings = meetings
        notch = NotchController { _ in
            NotchView(openMain: { [weak self] in self?.showMain() }, openInbox: { [weak self] in self?.newPage() },
                      openMascot: { [weak self] in self?.showMascot() })
                .environmentObject(hub)
                .environmentObject(music)
                .environmentObject(meetings)
                .environmentObject(self.workspace)
        }

        if CommandLine.arguments.contains("--show") { showMain() }
        // Закрытая бета: без одобренного аккаунта сразу открываем окно со входом (аккаунт подключается в очереди выше).
        DispatchQueue.main.async { [weak self] in
            guard let self, CommandLine.arguments.count == 1, self.account.access != .granted else { return }
            self.showMain()
        }
        // Artifact ставится без модели: при первом запуске ведём в Настройки → «Автоматизация и ИИ», где её загружают.
        if !UserDefaults.standard.bool(forKey: ModelStore.onboardedKey), CommandLine.arguments.count == 1 {
            UserDefaults.standard.set(true, forKey: ModelStore.onboardedKey)
            if !ModelStore.isActive {
                workspace.settingsSection = .ai
                showMain(.settings)
            }
        }
        if let i = CommandLine.arguments.firstIndex(of: "--icon"), i + 1 < CommandLine.arguments.count {
            Snapshot.icon(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
            NSApp.terminate(nil)
        }
        if let i = CommandLine.arguments.firstIndex(of: "--widgets"), i + 1 < CommandLine.arguments.count {
            Snapshot.widgets(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]), profiles: profiles, mail: mail, calendars: calendars, workspace: workspace, hub: hub)
            NSApp.terminate(nil)
        }
        // `--transcribe <аудио> <файл.txt>` — расшифровка без записи (для разработки; запускать через `open … --args`).
        if let i = CommandLine.arguments.firstIndex(of: "--transcribe"), i + 2 < CommandLine.arguments.count {
            let input = URL(fileURLWithPath: CommandLine.arguments[i + 1]), output = URL(fileURLWithPath: CommandLine.arguments[i + 2])
            Task {
                var text: String
                if await Transcriber.authorize() {
                    do {
                        text = try await Transcriber.transcribe(input, speaker: .others) { _ in }
                            .map { String(format: "%6.1f  ", $0.start) + $0.text }.joined(separator: "\n")
                    } catch { text = "Ошибка: \(error.localizedDescription)" }
                } else { text = "Нет разрешения на распознавание речи" }
                try? text.write(to: output, atomically: true, encoding: .utf8)
                NSApp.terminate(nil)
            }
            return
        }
        if let i = CommandLine.arguments.firstIndex(of: "--snapshot-tasks"), i + 1 < CommandLine.arguments.count {
            Snapshot.tasks(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
            NSApp.terminate(nil)
            return
        }
        if let i = CommandLine.arguments.firstIndex(of: "--snapshot"), i + 1 < CommandLine.arguments.count {
            hub.post([ActivityEvent(source: "claude", project: "dreams", role: "user",
                                    text: "Сделай нативное приложение базы знаний", ts: Date()),
                      ActivityEvent(source: "claude", project: "dreams", role: "assistant",
                                    text: "Готово: страницы, почта и Artifact MCP", ts: Date())], changed: false)
            Snapshot.run(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]), hub: hub)
            NSApp.terminate(nil)
        }
    }

    func setAgentWatching(_ on: Bool) {
        if on, agents == nil {
            let w = AgentWatcher()
            w.onEvents = { [weak self] events in self?.hub.post(events, changed: false) }
            w.start()
            agents = w
        } else if !on {
            agents?.stop()
            agents = nil
        }
    }

    /// Конструктор маскота живёт в настройках, в разделе Artifact.
    func showMascot() {
        workspace.settingsSection = .saturn
        showMain(.settings)
    }

    func showMain(_ route: Route? = nil) {
        if mainWindow == nil {
            let view = RootView()
                .environmentObject(profiles)
                .environmentObject(workspace)
                .environmentObject(mail)
                .environmentObject(calendars)
                .environmentObject(integrations)
                .environmentObject(account)
                .environmentObject(sync)
                .environmentObject(hub)
                .environmentObject(music)
                .environmentObject(meetings)
                .environmentObject(updater)
                .environmentObject(self)
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                                  backing: .buffered, defer: false)
            window.title = "Artifact"
            // Светофор ложится прямо на сайдбар, вкладки — в полосу заголовка.
            window.titlebarAppearsTransparent = true
            window.titleVisibility = .hidden
            window.contentViewController = NSHostingController(rootView: view)
            window.isReleasedWhenClosed = false
            window.delegate = self
            window.setFrameAutosaveName("SaturnMain")
            if !window.setFrameUsingName("SaturnMain") { window.center() }
            mainWindow = window
        }
        if let route {
            if !workspace.loaded { workspace.load(profile: profiles.current.id) }
            workspace.open(route)
        }
        NSApp.setActivationPolicy(.regular)
        mainWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    /// Новая страница в первом пространстве — из меню-бара и чёлки.
    func newPage() {
        guard account.access == .granted else { return showMain() }
        let lib = profiles.library
        let space = lib.spaces.first?.id ?? lib.createSpace(name: "Личное", icon: "🪐")
        showMain(.page(lib.createPage(space: space, folder: nil)))
    }

    func toggleNotch() {
        notchVisible.toggle()
        notch?.setVisible(notchVisible)
    }

    /// saturn://pro/activate — возврат из браузера после оплаты;
    /// saturn://whats-new[/<версия>] — «Что нового?», с версией — сразу к её записи;
    /// saturn://page/<id> — ссылка на заметку из события в Яндекс Календаре или другом CalDAV.
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "saturn" {
            if url.host == "page", let id = url.pathComponents.dropFirst().first, profiles.library.page(id) != nil {
                showMain(.page(id))
                continue
            }
            if url.host == "whats-new" {
                workspace.whatsNewFocus = url.pathComponents.dropFirst().first
                showMain(.whatsNew)
                continue
            }
            // Подписку выдаёт сервер, поэтому после оплаты достаточно спросить его заново.
            if url.host == "pro" {
                Task { await account.refresh() }
                showMain(.pro)
            }
        }
    }

    func windowWillClose(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMain()
        return true
    }
}

/// Пункт меню-бара: поставить найденную версию или проверить, нет ли новой.
private struct UpdateMenuItem: View {
    @ObservedObject var updater: Updater

    var body: some View {
        if let version = updater.available {
            Button("Установить Artifact \(version)…") { updater.install() }
        } else if updater.enabled {
            Button("Проверить обновления…") { updater.checkNow() }
        }
    }
}

/// Пункт меню-бара: записать встречу или остановить идущую запись.
private struct MeetingMenuItem: View {
    @ObservedObject var meetings: MeetingRecorder

    var body: some View {
        Button(meetings.isRecording ? "Остановить запись встречи" : "Записать встречу") { meetings.toggle() }
            .disabled(meetings.phase == .processing)
    }
}
