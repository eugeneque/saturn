import Foundation
import CoreServices

/// Что-то произошло в одном из агентов. `role`: user / assistant / tool.
struct ActivityEvent: Identifiable, Hashable {
    let id = UUID()
    let source: String
    let project: String
    let role: String
    let text: String
    let ts: Date
}

/// Следит за историей Claude Code и Codex только ради настроения Artifact: ничего не сохраняет,
/// дочитывает новые строки с места, где файл был при запуске.
final class AgentWatcher {
    var onEvents: (([ActivityEvent]) -> Void)?

    private let queue = DispatchQueue(label: "saturn.agents", qos: .utility)
    private var stream: FSEventStreamRef?
    private var offsets: [String: Int64] = [:]
    private let claudeRoot = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude/projects")
    private let codexRoot: URL = {
        if let env = ProcessInfo.processInfo.environment["CODEX_HOME"] { return URL(fileURLWithPath: env).appendingPathComponent("sessions") }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".codex/sessions")
    }()

    private var roots: [URL] { [claudeRoot, codexRoot] }

    func start() {
        queue.async {
            // Старая история не «проигрывается»: запоминаем текущие концы файлов.
            let fm = FileManager.default
            for root in self.roots where fm.fileExists(atPath: root.path) {
                guard let en = fm.enumerator(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { continue }
                for case let url as URL in en where url.pathExtension == "jsonl" {
                    self.offsets[url.path] = TextKit.modified(url)?.size ?? 0
                }
            }
        }
        startWatching()
    }

    func stop() {
        if let s = stream { FSEventStreamStop(s); FSEventStreamInvalidate(s); FSEventStreamRelease(s) }
        stream = nil
    }

    private func handle(paths: [String]) {
        var events: [ActivityEvent] = []
        for path in Set(paths) where path.hasSuffix(".jsonl") {
            let url = URL(fileURLWithPath: path)
            let isClaude = path.hasPrefix(claudeRoot.path + "/") && url.deletingLastPathComponent().deletingLastPathComponent().path == claudeRoot.path
            let isCodex = path.hasPrefix(codexRoot.path + "/") && url.lastPathComponent.hasPrefix("rollout-")
            guard isClaude || isCodex, let size = TextKit.modified(url)?.size else { continue }
            var offset = offsets[path] ?? 0
            if size < offset { offset = 0 }
            let (lines, end) = JSONL.read(url, from: offset)
            offsets[path] = end
            events += isClaude ? Self.claude(lines) : Self.codex(lines)
        }
        let fresh = events.filter { $0.ts > Date().addingTimeInterval(-120) }
        guard !fresh.isEmpty else { return }
        DispatchQueue.main.async { self.onEvents?(fresh) }
    }

    // MARK: - Разбор строк

    private static func claude(_ lines: [(Int64, Data)]) -> [ActivityEvent] {
        var out: [ActivityEvent] = []
        for (_, data) in lines {
            guard let d = JSONL.object(data), let type = d["type"] as? String, type == "user" || type == "assistant",
                  d["isMeta"] as? Bool != true else { continue }
            let message = d["message"] as? [String: Any]
            let (text, tools) = TextKit.blocks(message?["content"])
            let ts = Dates.parse(d["timestamp"]) ?? Date()
            let project = TextKit.project(fromCwd: d["cwd"])
            if !text.isEmpty && !TextKit.isNoise(text) {
                out.append(ActivityEvent(source: "claude", project: project, role: type, text: text, ts: ts))
            } else if let tool = tools.first {
                out.append(ActivityEvent(source: "claude", project: project, role: "tool", text: tool, ts: ts))
            }
        }
        return out
    }

    private static func codex(_ lines: [(Int64, Data)]) -> [ActivityEvent] {
        var out: [ActivityEvent] = []
        for (_, data) in lines {
            guard let d = JSONL.object(data) else { continue }
            let ts = Dates.parse(d["timestamp"]) ?? Date()
            // Новый формат оборачивает событие в payload, старый пишет его прямо в строку.
            let payload = (d["payload"] as? [String: Any]) ?? d
            switch payload["type"] as? String {
            case "message":
                let role = payload["role"] as? String ?? ""
                guard role == "user" || role == "assistant" else { continue }
                let (text, _) = TextKit.blocks(payload["content"])
                guard !text.isEmpty, !TextKit.isNoise(text) else { continue }
                out.append(ActivityEvent(source: "codex", project: "", role: role, text: text, ts: ts))
            case "function_call", "local_shell_call", "custom_tool_call", "reasoning":
                out.append(ActivityEvent(source: "codex", project: "", role: "tool", text: payload["name"] as? String ?? "shell", ts: ts))
            default:
                break
            }
        }
        return out
    }

    // MARK: - FSEvents

    private func startWatching() {
        let fm = FileManager.default
        // Если папки ещё нет (Codex не запускался), следим за ближайшим существующим родителем.
        let paths = Set(roots.compactMap { root -> String? in
            var url = root
            while !fm.fileExists(atPath: url.path) {
                let parent = url.deletingLastPathComponent()
                if parent.path == url.path { return nil }
                url = parent
            }
            return url.path
        })
        guard !paths.isEmpty else { return }

        var ctx = FSEventStreamContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(),
                                       retain: nil, release: nil, copyDescription: nil)
        let callback: FSEventStreamCallback = { _, info, _, rawPaths, _, _ in
            guard let info else { return }
            let me = Unmanaged<AgentWatcher>.fromOpaque(info).takeUnretainedValue()
            let list = unsafeBitCast(rawPaths, to: NSArray.self) as? [String] ?? []
            me.handle(paths: list)
        }
        let flags = FSEventStreamCreateFlags(kFSEventStreamCreateFlagUseCFTypes | kFSEventStreamCreateFlagFileEvents)
        guard let s = FSEventStreamCreate(nil, callback, &ctx, Array(paths) as CFArray,
                                          FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.4, flags) else { return }
        FSEventStreamSetDispatchQueue(s, queue)
        FSEventStreamStart(s)
        stream = s
    }
}

// MARK: - Общие помощники

enum JSONL {
    /// Читает только полные строки начиная с `offset`. Возвращает строки с их смещениями и новое смещение.
    static func read(_ url: URL, from offset: Int64) -> (lines: [(Int64, Data)], end: Int64) {
        guard let h = try? FileHandle(forReadingFrom: url) else { return ([], offset) }
        defer { try? h.close() }
        try? h.seek(toOffset: UInt64(offset))
        guard let data = try? h.readToEnd(), !data.isEmpty else { return ([], offset) }
        var lines: [(Int64, Data)] = []
        var consumed = 0
        data.withUnsafeBytes { (buf: UnsafeRawBufferPointer) in
            var start = 0
            for i in 0..<buf.count where buf[i] == 0x0A {
                if i > start { lines.append((offset + Int64(start), Data(buf[start..<i]))) }
                start = i + 1
            }
            consumed = start
        }
        return (lines, offset + Int64(consumed))
    }

    static func object(_ data: Data) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

enum Dates {
    private static let frac: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()

    static func parse(_ any: Any?) -> Date? {
        guard let s = any as? String else { return nil }
        return frac.date(from: s) ?? plain.date(from: s)
    }
}

enum TextKit {
    static func project(fromCwd cwd: Any?) -> String {
        guard let s = cwd as? String, !s.isEmpty else { return "" }
        return URL(fileURLWithPath: s).lastPathComponent
    }

    static func title(from text: String) -> String {
        let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? text
        return line.count > 90 ? String(line.prefix(90)) + "…" : line
    }

    /// Служебные вставки агентов (системные напоминания, команды), которые не несут знаний.
    static func isNoise(_ text: String) -> Bool {
        text.hasPrefix("<") || text.hasPrefix("Caveat:") || text == "[Request interrupted by user]"
    }

    static func blocks(_ content: Any?) -> (text: String, tools: [String]) {
        if let s = content as? String { return (s.trimmingCharacters(in: .whitespacesAndNewlines), []) }
        guard let arr = content as? [[String: Any]] else { return ("", []) }
        var texts: [String] = [], tools: [String] = []
        for b in arr {
            switch b["type"] as? String {
            case "text", "input_text", "output_text":
                if let t = b["text"] as? String { texts.append(t) }
            case "tool_use":
                tools.append(b["name"] as? String ?? "tool")
            case "tool_result":
                tools.append("result")
            default: break
            }
        }
        return (texts.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines), tools)
    }

    static func modified(_ url: URL) -> (size: Int64, mtime: Double)? {
        guard let a = try? FileManager.default.attributesOfItem(atPath: url.path) else { return nil }
        let size = (a[.size] as? NSNumber)?.int64Value ?? 0
        let mtime = (a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
        return (size, mtime)
    }
}


enum SourceInfo {
    static func title(_ key: String) -> String {
        switch key {
        case "claude": return "Claude Code"
        case "codex": return "Codex"
        default: return key
        }
    }

    static func symbol(_ key: String) -> String {
        switch key {
        case "claude": return "sparkle"
        case "codex": return "terminal"
        default: return "circle"
        }
    }
}
