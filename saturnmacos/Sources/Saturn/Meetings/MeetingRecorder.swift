import AVFoundation
import SwiftUI

/// Запись встреч: замечает звонок, предлагает записать, пишет две дорожки (вы и собеседники),
/// после встречи расшифровывает и пишет саммари на устройстве и кладёт страницу в пространство «Встречи».
/// В `Profiles/<id>/meetings/<id>/` — аудио, meta.json, transcript.json, summary.json и notes.json (заметки модели по частям).
@MainActor
final class MeetingRecorder: ObservableObject {
    static let offerKey = "saturn.meetings.offer"

    enum Phase: Equatable {
        case idle
        /// Встреча идёт — чёлка предлагает записать.
        case offer
        case recording
        /// Расшифровка и саммари после записи; что именно идёт — в `stage`.
        case processing
        /// Страница готова — чёлка предлагает её открыть.
        case done(page: String)
        case failed(String)
    }

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var meeting: DetectedMeeting?
    @Published private(set) var started: Date?
    @Published private(set) var progress: Double = 0
    @Published private(set) var stage = "Расшифровываю встречу"
    /// Saturn сам переписал страницу встречи — открытый редактор перечитывает её, чтобы не затереть.
    struct Touch: Equatable { var page = ""; var count = 0 }
    @Published private(set) var touched = Touch()

    var library: () -> Library? = { nil }
    /// Идущая сейчас встреча из календаря: название и участники.
    var calendarEvent: () -> (title: String, attendees: [String])? = { nil }
    /// Имя владельца профиля — он «Я» в расшифровке.
    var ownerName: () -> String = { "" }
    var openPage: (String) -> Void = { _ in }

    private let detector = MeetingDetector()
    private var timer: Timer?
    private var seen = 0
    private var lastSeen = Date.distantPast
    /// Встреча, от записи которой отказались, — не предлагаем снова, пока она не закончится.
    private var dismissed: String?
    private var manual = false
    private var mic: MicCapture?
    private var tap: AnyObject?
    private var folder: URL?
    private var hideToken = 0

    /// Громкость дорожек для индикатора; читается из TimelineView, без лишних перерисовок.
    var levels: (me: Float, others: Float) {
        var others: Float = 0
        if #available(macOS 14.2, *), let tap = tap as? SystemAudioTap { others = tap.level }
        return (mic?.level ?? 0, others)
    }

    var isRecording: Bool { phase == .recording }

    init(preview phase: Phase) {
        self.phase = phase
        meeting = DetectedMeeting(app: MeetingApp.catalog[1], host: "us.zoom", audioPrefixes: [])
        started = Date().addingTimeInterval(-754)
        progress = 0.4
    }

    init() {
        guard #available(macOS 14.2, *) else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
    }

    private var offering: Bool { UserDefaults.standard.object(forKey: Self.offerKey) as? Bool ?? true }

    private func tick() {
        let found = detector.poll()
        let now = Date()
        if let found {
            seen += 1
            lastSeen = now
            if phase == .idle || phase == .offer { meeting = found }
        } else {
            seen = 0
        }

        switch phase {
        case .idle:
            // Две проверки подряд — чтобы не реагировать на секундное включение микрофона.
            if offering, let found, seen >= 2, dismissed != found.app.id {
                withAnimation(.spring(response: 0.45, dampingFraction: 0.8)) { phase = .offer }
            }
        case .offer:
            if found == nil, now.timeIntervalSince(lastSeen) > 6 { set(.idle) }
        case .recording:
            // Звонок закончился (микрофон отпущен) — останавливаемся сами. Ручную запись останавливает только человек.
            if !manual, now.timeIntervalSince(lastSeen) > 20 { stop() }
        default:
            break
        }
        if found == nil, now.timeIntervalSince(lastSeen) > 6 { dismissed = nil }
    }

    private func set(_ p: Phase) {
        withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { phase = p }
    }

    // MARK: - Действия

    func dismiss() {
        switch phase {
        case .offer:
            dismissed = meeting?.app.id
            set(.idle)
        case .done, .failed:
            set(.idle)
        default:
            break
        }
    }

    /// Из меню и шортката: начать запись (даже если встреча не распознана) или остановить.
    func toggle() {
        if isRecording { stop() } else { start() }
    }

    func start() {
        guard #available(macOS 14.2, *), !isRecording, phase != .processing else { return }
        Task {
            guard await AVCaptureDevice.requestAccess(for: .audio) else {
                fail("Нет доступа к микрофону — разрешите его в Настройках → Конфиденциальность")
                return
            }
            begin()
        }
    }

    @available(macOS 14.2, *)
    private func begin() {
        guard let lib = library() else { return }
        // Звонок сейчас виден — пишем его и сами остановимся, когда он закончится; иначе — ручная запись всей системы.
        let live = Date().timeIntervalSince(lastSeen) < 6 ? meeting : nil
        let target = live ?? DetectedMeeting(app: .generic, host: "", audioPrefixes: [])
        let dir = lib.directory.appendingPathComponent("meetings/\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let mic = MicCapture()
            try mic.start(to: dir.appendingPathComponent("me.m4a"))
            let tap = SystemAudioTap()
            do {
                try tap.start(processes: target.audioProcesses(), to: dir.appendingPathComponent("others.m4a"))
                self.tap = tap
            } catch {
                // Без звука собеседников всё равно пишем себя — лучше половина встречи, чем ничего.
                NSLog("Saturn: system audio tap failed: \(error.localizedDescription)")
            }
            self.mic = mic
        } catch {
            fail(error.localizedDescription)
            return
        }
        manual = live == nil
        folder = dir
        meeting = target
        started = Date()
        set(.recording)
    }

    func stop() {
        guard isRecording, let dir = folder, let meeting, let started else { return }
        mic?.stop()
        if #available(macOS 14.2, *) { (tap as? SystemAudioTap)?.stop() }
        mic = nil
        tap = nil
        dismissed = meeting.app.id
        progress = 0
        stage = "Расшифровываю встречу"
        set(.processing)
        let event = calendarEvent()
        let meta = MeetingMeta(service: meeting.app.id == MeetingApp.generic.id ? "Встреча" : meeting.app.title,
                               started: started, ended: Date(), calendarTitle: event?.title, attendees: event?.attendees ?? [])
        try? JSONEncoder().encode(meta).write(to: dir.appendingPathComponent("meta.json"))
        Task { await process(dir: dir, meta: meta) }
    }

    func openResult() {
        if case .done(let page) = phase { openPage(page) }
        set(.idle)
    }

    private func fail(_ message: String) {
        set(.failed(message))
        hideLater(after: 8)
    }

    private func hideLater(after seconds: Double) {
        hideToken += 1
        let token = hideToken
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            MainActor.assumeIsolated {
                guard let self, token == self.hideToken else { return }
                switch self.phase {
                case .done, .failed: self.set(.idle)
                default: break
                }
            }
        }
    }

    // MARK: - Расшифровка, саммари и страница

    private func process(dir: URL, meta: MeetingMeta) async {
        let (phrases, note) = await transcribe(dir)
        guard let lib = library() else { set(.idle); return }
        let page = savePage(lib, dir: dir, meta: meta, phrases: phrases, note: note)
        if !phrases.isEmpty { await summarize(dir: dir, page: page, phrases: phrases) }
        set(.done(page: page))
        hideLater(after: 30)
    }

    /// Модели можно читать встречи: она активирована и это разрешено в Настройках → «Автоматизация и ИИ».
    private var analyze: Bool { AIPolicy(library()).analyzeMeetings }

    /// Доля прогресса на расшифровку; остальное — саммари.
    private var transcribeShare: Double { analyze ? 0.6 : 1 }

    /// Обе дорожки встречи → реплики (и transcript.json рядом); note — что пошло не так.
    private func transcribe(_ dir: URL) async -> ([Phrase], String?) {
        let meURL = dir.appendingPathComponent("me.m4a"), othersURL = dir.appendingPathComponent("others.m4a")
        var phrases: [Phrase] = []
        var note: String?
        stage = "Расшифровываю встречу"
        if await Transcriber.authorize() {
            let meLen = Transcriber.duration(meURL), othersLen = Transcriber.duration(othersURL)
            let total = max(meLen + othersLen, 1) / transcribeShare
            do {
                let me = try await Transcriber.transcribe(meURL, speaker: .me) { p in
                    Task { @MainActor in self.progress = p * meLen / total }
                }
                let others = try await Transcriber.transcribe(othersURL, speaker: .others) { p in
                    Task { @MainActor in self.progress = (meLen + p * othersLen) / total }
                }
                phrases = Transcriber.merge(me: me, others: others)
                if phrases.isEmpty { note = "Речь не распознана." }
            } catch {
                note = "Расшифровка не удалась: \(error.localizedDescription)"
            }
        } else {
            note = "Нет разрешения на распознавание речи — включите его в Настройках → Конфиденциальность → Распознавание речи."
        }
        if let data = try? JSONEncoder().encode(phrases) { try? data.write(to: dir.appendingPathComponent("transcript.json")) }
        return (phrases, note)
    }

    /// Саммари встроенной моделью → summary.json, notes.json и раздел «Саммари» на странице.
    private func summarize(dir: URL, page: String, phrases: [Phrase]) async {
        guard analyze, let lib = library() else { return }
        stage = "Пишу саммари"
        let meta = MeetingMeta.load(dir)
        let share = transcribeShare
        do {
            var (summary, notes) = try await MeetingSummarizer.summarize(phrases, owner: ownerName(), attendees: meta?.attendees ?? []) { p in
                Task { @MainActor in self.progress = share + (1 - share) * p }
            }
            // «В пятницу», «завтра» — считаем от дня встречи, а не от дня, когда страницу откроют.
            let day = meta?.started ?? Date()
            summary.dates = summary.dates?.map { a in
                var a = a
                if let m = DateDetector.parse(a.when, now: day) { a.date = m.start; a.hasTime = m.hasTime }
                return a
            }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
            try? encoder.encode(summary).write(to: dir.appendingPathComponent("summary.json"))
            try? encoder.encode(notes).write(to: dir.appendingPathComponent("notes.json"))
            replaceSection("Саммари", in: page, lib: lib, with: Self.summaryBlocks(summary))
            // Без названия из календаря встречу называет модель.
            if meta?.calendarTitle == nil, !summary.title.isEmpty { lib.setTitle(page, summary.title) }
        } catch {
            replaceSection("Саммари", in: page, lib: lib, with: [Self.paragraph("<i>Саммари не получилось: \(Self.escape(error.localizedDescription))</i>")])
        }
    }

    /// Меняет блоки между заголовком раздела и следующим заголовком второго уровня (или концом страницы).
    private func replaceSection(_ title: String, in page: String, lib: Library, with new: [[String: Any]]) {
        var blocks = Blocks.blocks(lib.content(of: page))
        func isHeader(_ b: [String: Any], _ text: String? = nil) -> Bool {
            let d = b["data"] as? [String: Any]
            return b["type"] as? String == "header" && d?["level"] as? Int == 2 && (text == nil || d?["text"] as? String == text)
        }
        guard let start = blocks.firstIndex(where: { isHeader($0, title) }) else { return }
        let end = blocks[(start + 1)...].firstIndex { isHeader($0) } ?? blocks.endIndex
        blocks.replaceSubrange((start + 1)..<end, with: new)
        lib.saveContent(page, Blocks.json(blocks))
        touched = Touch(page: page, count: touched.count + 1)
    }

    /// Вопрос и ответ — в раздел «Вопросы к встрече» перед расшифровкой (раздел появляется с первым вопросом).
    func keep(question: String, answer: String, page: String) {
        guard let lib = library() else { return }
        var blocks = Blocks.blocks(lib.content(of: page))
        let qa: [[String: Any]] = [Self.paragraph("<b>\(Self.escape(question))</b>"), Self.paragraph(Self.escape(answer))]
        let level2 = { (b: [String: Any], text: String) in
            b["type"] as? String == "header" && (b["data"] as? [String: Any])?["text"] as? String == text
        }
        let fresh = !blocks.contains { level2($0, "Вопросы к встрече") }
        let at = blocks.firstIndex { level2($0, "Расшифровка") } ?? blocks.endIndex
        blocks.insert(contentsOf: (fresh ? [Self.header("Вопросы к встрече", 2)] : []) + qa, at: at)
        lib.saveContent(page, Blocks.json(blocks))
        touched = Touch(page: page, count: touched.count + 1)
    }

    /// Страница встречи — по имени её папки в тексте («Аудио: …/meetings/<id>»).
    private func page(for dir: URL, in lib: Library) -> String? {
        lib.page(containing: dir.lastPathComponent)
    }

    /// Записанная встреча для раздела «Встречи»: папка, страница, что известно и саммари.
    struct Record: Identifiable {
        let id: String
        let page: String
        let meta: MeetingMeta
        let summary: MeetingSummary?
    }

    /// Все записи профиля со страницами, свежие сверху.
    func records() -> [Record] {
        guard let lib = library() else { return [] }
        let root = lib.directory.appendingPathComponent("meetings", isDirectory: true)
        let dirs = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return dirs.compactMap { dir -> Record? in
            guard let meta = MeetingMeta.load(dir), let page = page(for: dir, in: lib) else { return nil }
            let summary = (try? Data(contentsOf: dir.appendingPathComponent("summary.json"))).flatMap { try? JSONDecoder().decode(MeetingSummary.self, from: $0) }
            return Record(id: dir.lastPathComponent, page: page, meta: meta, summary: summary)
        }
        .sorted { $0.meta.started > $1.meta.started }
    }

    /// Удаляет запись: страницу и папку с аудио и расшифровкой.
    func delete(_ record: Record) {
        guard let lib = library() else { return }
        lib.deletePage(record.page)
        try? FileManager.default.removeItem(at: lib.directory.appendingPathComponent("meetings/\(record.id)", isDirectory: true))
    }

    /// Расшифровать записанную встречу заново и пересчитать саммари.
    func retranscribe(_ dir: URL) async -> String? {
        guard let lib = library() else { return nil }
        let (phrases, note) = await transcribe(dir)
        guard let page = page(for: dir, in: lib) else { return nil }
        replaceSection("Расшифровка", in: page, lib: lib, with: Self.transcriptBlocks(phrases, note: note, dir: dir))
        if !phrases.isEmpty { await summarize(dir: dir, page: page, phrases: phrases) }
        return page
    }

    /// Пересчитать только саммари по готовой расшифровке.
    func resummarize(_ dir: URL) async -> String? {
        guard let lib = library(), let page = page(for: dir, in: lib),
              let data = try? Data(contentsOf: dir.appendingPathComponent("transcript.json")),
              let phrases = try? JSONDecoder().decode([Phrase].self, from: data) else { return nil }
        await summarize(dir: dir, page: page, phrases: phrases)
        return page
    }

    /// Папка встречи, если страница — запись встречи.
    func folder(of page: String) -> URL? {
        guard let lib = library() else { return nil }
        let text = Blocks.plain(lib.content(of: page))
        guard let r = text.range(of: #"meetings/[0-9A-F-]{36}"#, options: .regularExpression) else { return nil }
        return lib.directory.appendingPathComponent(String(text[r]), isDirectory: true)
    }

    /// Саммари встречи со страницы — для панели «Даты из встречи».
    func summary(of page: String) -> MeetingSummary? {
        guard let dir = folder(of: page) else { return nil }
        return (try? Data(contentsOf: dir.appendingPathComponent("summary.json"))).flatMap { try? JSONDecoder().decode(MeetingSummary.self, from: $0) }
    }

    /// Вопрос о встрече — отвечает встроенная модель по расшифровке.
    func ask(_ question: String, page: String) async throws -> String {
        guard LocalLLM.available else { throw MeetingError("Модель не активирована — Настройки → «Автоматизация и ИИ»") }
        guard analyze else { throw MeetingError("Анализ встреч моделью выключен в Настройках → «Автоматизация и ИИ»") }
        guard let dir = folder(of: page),
              let data = try? Data(contentsOf: dir.appendingPathComponent("transcript.json")),
              let phrases = try? JSONDecoder().decode([Phrase].self, from: data) else { throw MeetingError("Расшифровка встречи не найдена") }
        let summary = (try? Data(contentsOf: dir.appendingPathComponent("summary.json"))).flatMap { try? JSONDecoder().decode(MeetingSummary.self, from: $0) }
        return try await MeetingSummarizer.answer(question, phrases: phrases, summary: summary, owner: ownerName(),
                                                  attendees: MeetingMeta.load(dir)?.attendees ?? [])
    }

    private func savePage(_ lib: Library, dir: URL, meta: MeetingMeta, phrases: [Phrase], note: String?) -> String {
        let space = lib.spaces.first { $0.name == "Встречи" }?.id ?? lib.createSpace(name: "Встречи", icon: "🎙️")
        let when = meta.started.formatted(.dateTime.day().month(.wide).hour().minute())
        let minutes = max(Int(meta.ended.timeIntervalSince(meta.started) / 60), 1)
        var info = "<b>\(meta.service)</b> · \(when) · \(minutes) мин"
        if !meta.attendees.isEmpty { info += "<br>Участники: " + Self.escape(meta.attendees.joined(separator: ", ")) }

        let pending = phrases.isEmpty ? "Нечего пересказывать."
            : analyze ? "Пишу саммари…"
            : LocalLLM.available ? "Анализ встреч моделью выключен в Настройках → «Автоматизация и ИИ»."
            : "Саммари пишет локальная модель — загрузите и активируйте её в Настройках → «Автоматизация и ИИ»."
        var blocks: [[String: Any]] = [
            Self.paragraph(info),
            Self.header("Саммари", 2),
            Self.paragraph("<i>\(pending)</i>"),
            Self.header("Расшифровка", 2),
        ]
        blocks += Self.transcriptBlocks(phrases, note: note, dir: dir)

        let page = lib.createPage(space: space, folder: nil, title: meta.calendarTitle ?? "\(meta.service) · \(when)", content: Blocks.json(blocks))
        lib.setIcon(page, "🎙️")
        return page
    }

    private static func header(_ text: String, _ level: Int) -> [String: Any] { ["type": "header", "data": ["text": text, "level": level]] }

    private static func list(_ items: [String], checklist: Bool = false) -> [String: Any] {
        ["type": "list", "data": ["style": checklist ? "checklist" : "unordered", "meta": [:] as [String: Any],
                                  "items": items.map { ["content": $0, "meta": checklist ? ["checked": false] : [:], "items": []] as [String: Any] }]]
    }

    /// Суть, решения, задачи чек-листом (их подхватит дашборд), вопросы и темы с таймкодами.
    private static func summaryBlocks(_ s: MeetingSummary) -> [[String: Any]] {
        var blocks: [[String: Any]] = [paragraph(escape(s.summary))]
        if !s.decisions.isEmpty { blocks += [header("Решения", 3), list(s.decisions.map(escape))] }
        if !s.tasks.isEmpty {
            blocks += [header("Задачи", 3), list(s.tasks.map { t in
                let due = t.due.isEmpty || t.due.localizedCaseInsensitiveContains("без срока") ? "" : " · <i>\(escape(t.due))</i>"
                return "<b>\(escape(t.who))</b> — \(escape(t.what))\(due)"
            }, checklist: true)]
        }
        // Дата словами («30 октября в 15:00») — редактор сам подсветит её и предложит внести в календарь.
        let dated = (s.dates ?? []).compactMap { a in a.date.map { (a, $0) } }
        if !dated.isEmpty {
            blocks += [header("Даты и сроки", 3), list(dated.map { a, d in
                let when = d.formatted(.dateTime.day().month(.wide).locale(Locale(identifier: "ru_RU")))
                    + (a.hasTime == true ? " в " + d.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute()) : "")
                return "<b>\(escape(when))</b> — \(escape(a.what))"
            })]
        }
        if !s.questions.isEmpty { blocks += [header("Возможно, остались открытыми", 3), list(s.questions.map(escape))] }
        if !s.topics.isEmpty {
            blocks += [header("Темы", 3), list(s.topics.map { "<code class=\"inline-code\">\(escape($0.time))</code> \(escape($0.title))" })]
        }
        return blocks
    }

    private static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    private static func paragraph(_ text: String) -> [String: Any] { ["type": "paragraph", "data": ["text": text]] }

    /// Реплики (соседние одного человека — одним абзацем), разделитель и путь к аудио.
    private static func transcriptBlocks(_ phrases: [Phrase], note: String?, dir: URL) -> [[String: Any]] {
        var blocks: [[String: Any]] = []
        if let note { blocks.append(paragraph("<i>\(escape(note))</i>")) }
        var turns: [Phrase] = []
        for p in phrases {
            if let last = turns.last, last.speaker == p.speaker { turns[turns.count - 1].text += " " + p.text } else { turns.append(p) }
        }
        for t in turns {
            let s = Int(t.start)
            let stamp = s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
            blocks.append(paragraph("<b>\(t.speaker == .me ? "Я" : "Собеседники")</b> <code class=\"inline-code\">\(stamp)</code> \(escape(t.text))"))
        }
        blocks.append(["type": "delimiter", "data": [:]])
        blocks.append(paragraph("<i>Аудио: \(escape(dir.path))</i>"))
        return blocks
    }
}

/// Что известно о встрече на момент записи — meta.json в её папке.
struct MeetingMeta: Codable {
    var service: String
    var started: Date
    var ended: Date
    var calendarTitle: String?
    var attendees: [String]

    static func load(_ dir: URL) -> MeetingMeta? {
        (try? Data(contentsOf: dir.appendingPathComponent("meta.json"))).flatMap { try? JSONDecoder().decode(MeetingMeta.self, from: $0) }
    }
}
