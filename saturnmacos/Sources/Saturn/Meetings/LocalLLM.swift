import Foundation

/// Встроенная модель для встреч: `llama-server` из Artifact.app с Qwen3-4B-Instruct (см. scripts/vendor-llm.sh).
/// Поднимается по первому запросу на свободном порту 127.0.0.1 и гаснет после пяти минут простоя.
/// API — как у OpenAI (`/v1/chat/completions`), такой же сервер будет у веб-версии.
actor LocalLLM {
    static let shared = LocalLLM()

    private static var binary: URL? { Bundle.main.url(forAuxiliaryExecutable: "llama-server") }
    private static var model: URL? { ModelStore.path(ModelStore.files[0].name) }

    /// Модель скачана и активирована в Настройках → «Автоматизация и ИИ».
    nonisolated static var available: Bool {
        ModelStore.isActive && binary.map { FileManager.default.fileExists(atPath: $0.path) } == true
    }

    private var process: Process?
    private var port = 0
    private var idle: Task<Void, Never>?

    /// Ответ модели строго по JSON-схеме.
    func json(system: String, user: String, schema: [String: Any], maxTokens: Int = 1500) async throws -> [String: Any] {
        let text = try await complete(system: system, user: user, maxTokens: maxTokens,
                                      format: ["type": "json_schema", "json_schema": ["name": "out", "schema": schema]])
        guard let obj = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else {
            MeetingLog.write("LocalLLM: ответ не по схеме (\(text.count) символов): …\(text.suffix(200))")
            throw MeetingError(text.isEmpty ? "Модель вернула пустой ответ" : "Модель не уложилась в ответ или ответила не по схеме")
        }
        return obj
    }

    func complete(system: String, user: String, maxTokens: Int = 1500, format: [String: Any]? = nil) async throws -> String {
        try await start()
        idle?.cancel()
        defer { stopLater() }
        var body: [String: Any] = ["messages": [["role": "system", "content": system], ["role": "user", "content": user]],
                                   "temperature": 0.2, "max_tokens": maxTokens]
        if let format { body["response_format"] = format }
        var req = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/v1/chat/completions")!, timeoutInterval: 900)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, _) = try await URLSession.shared.data(for: req)
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let text = ((obj?["choices"] as? [[String: Any]])?.first?["message"] as? [String: Any])?["content"] as? String else {
            throw MeetingError((obj?["error"] as? [String: Any])?["message"] as? String ?? "Модель не ответила")
        }
        return text
    }

    private func start() async throws {
        if process?.isRunning == true { return }
        guard let binary = Self.binary, let model = Self.model else { throw MeetingError("Модель не загружена — Настройки → «Автоматизация и ИИ»") }
        port = Self.freePort()
        let p = Process()
        // Сторож в sh гасит сервер, если Artifact закрылся или был убит: иначе 2,5 ГБ памяти остались бы висеть.
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", #""$0" "$@" & S=$!; trap 'kill $S 2>/dev/null' TERM; while kill -0 $PPID 2>/dev/null && kill -0 $S 2>/dev/null; do sleep 2; done; kill $S 2>/dev/null"#,
                       binary.path, "-m", model.path, "--host", "127.0.0.1", "--port", "\(port)",
                       "-c", "16384", "-np", "1", "-ngl", "99", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--log-disable"]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try p.run()
        process = p
        // Загрузка модели — пара секунд на Apple Silicon, дольше на слабых машинах.
        for _ in 0..<240 {
            if let (data, _) = try? await URLSession.shared.data(from: URL(string: "http://127.0.0.1:\(port)/health")!),
               String(decoding: data, as: UTF8.self).contains("ok") { return }
            guard p.isRunning else { break }
            try await Task.sleep(nanoseconds: 500_000_000)
        }
        stop()
        throw MeetingError("Модель для встреч не запустилась")
    }

    private func stopLater() {
        idle = Task {
            try? await Task.sleep(nanoseconds: 300 * 1_000_000_000)
            if !Task.isCancelled { stop() }
        }
    }

    func stop() {
        process?.terminate()
        process = nil
    }

    /// Свободный порт: просим систему выдать любой и сразу его отпускаем.
    private static func freePort() -> Int {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        addr.sin_port = 0
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, len) } }
        _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        return Int(UInt16(bigEndian: addr.sin_port))
    }
}
