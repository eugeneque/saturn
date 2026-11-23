import CryptoKit
import Foundation

/// Локальные модели Artifact. Приложение ставится без них (~3 ГБ): человек сам запускает загрузку в
/// Настройках → «Автоматизация и ИИ», следит за этапами, а когда всё скачано — активирует.
/// Файлы лежат в `~/Library/Application Support/Saturn/Models` и общие для всех профилей.
/// Сборка с моделями внутри Artifact.app (BUNDLE_MODELS=1) считает их уже скачанными.
@MainActor
final class ModelStore: NSObject, ObservableObject {
    static let shared = ModelStore()
    nonisolated static let activeKey = "saturn.ai.active"
    static let onboardedKey = "saturn.ai.onboarded"

    struct File: Identifiable, Hashable, Sendable {
        let id: String
        /// Имя файла в папке моделей (и в Resources/models сборки).
        let name: String
        let title: String
        let role: String
        let url: URL
        let sha256: String
        let size: Int64
    }

    /// Что скачивается — модели названы как есть, без «умного помощника».
    nonisolated static let files: [File] = [
        File(id: "llm", name: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", title: "Qwen3-4B-Instruct-2507 · Q4_K_M",
             role: "Языковая модель: саммари встреч, задачи и даты из контекста",
             url: URL(string: "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf")!,
             sha256: "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597", size: 2_497_281_120),
        File(id: "whisper", name: "ggml-large-v3-turbo-q5_0.bin", title: "Whisper large-v3-turbo · Q5_0",
             role: "Расшифровка встреч на русском",
             url: URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin")!,
             sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", size: 574_041_195),
        File(id: "vad", name: "ggml-silero-v6.2.0.bin", title: "Silero VAD v6.2.0",
             role: "Детектор речи: отрезает тишину перед расшифровкой",
             url: URL(string: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin")!,
             sha256: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987", size: 885_098),
    ]

    static var totalSize: Int64 { files.reduce(0) { $0 + $1.size } }

    /// Этапы загрузки — по ним делится прогрессбар.
    enum Stage: Int, CaseIterable, Identifiable {
        case space, llm, whisper, vad, verify
        var id: Int { rawValue }
        var title: String {
            switch self {
            case .space: return "Место"
            case .llm: return "Qwen3-4B"
            case .whisper: return "Whisper"
            case .vad: return "Silero VAD"
            case .verify: return "Проверка sha256"
            }
        }
        var file: File? {
            switch self {
            case .llm: return ModelStore.files[0]
            case .whisper: return ModelStore.files[1]
            case .vad: return ModelStore.files[2]
            default: return nil
            }
        }
    }

    enum Phase: Equatable {
        /// Моделей нет — предлагаем загрузить.
        case missing
        case downloading
        /// Всё скачано и проверено, ждёт активации.
        case downloaded
        /// Пробный запуск перед активацией.
        case activating
        case active
        case failed(String)
    }

    @Published private(set) var phase: Phase = .missing
    @Published private(set) var stage: Stage = .space
    /// Доля текущего этапа, 0…1.
    @Published private(set) var stageProgress: Double = 0
    @Published private(set) var received: Int64 = 0
    @Published private(set) var speed: Double = 0

    nonisolated static var directory: URL { AppPaths.support.appendingPathComponent("Models", isDirectory: true) }

    /// Путь к модели: скачанная или (в сборке для разработки) внутри Artifact.app.
    nonisolated static func path(_ name: String) -> URL? {
        let local = directory.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: local.path) { return local }
        let ext = (name as NSString).pathExtension, base = (name as NSString).deletingPathExtension
        if let bundled = Bundle.main.url(forResource: base, withExtension: ext, subdirectory: "models"),
           FileManager.default.fileExists(atPath: bundled.path) { return bundled }
        return nil
    }

    nonisolated static var allPresent: Bool { files.allSatisfy { path($0.name) != nil } }

    /// Модели скачаны и человек их активировал — только тогда ИИ-функции включены.
    nonisolated static var isActive: Bool { allPresent && UserDefaults.standard.bool(forKey: activeKey) }

    private var session: URLSession!
    private var task: URLSessionDownloadTask?
    private var continuation: CheckedContinuation<URL, Error>?
    private var job: Task<Void, Never>?
    private var resumeData: Data?
    private var lastTick = (Date(), Int64(0))

    override private init() {
        super.init()
        session = URLSession(configuration: .default, delegate: self, delegateQueue: .main)
        refresh()
    }

    func refresh() {
        guard phase != .downloading, phase != .activating else { return }
        if !Self.allPresent { phase = .missing }
        else { phase = UserDefaults.standard.bool(forKey: Self.activeKey) ? .active : .downloaded }
    }

    var isActive: Bool { phase == .active }

    /// Общая доля для подписи «38%».
    var overall: Double {
        let stages = Double(Stage.allCases.count)
        return (Double(stage.rawValue) + stageProgress) / stages
    }

    // MARK: - Загрузка

    func download() {
        guard phase != .downloading else { return }
        phase = .downloading
        job = Task { await run() }
    }

    func cancel() {
        job?.cancel()
        task?.cancel()
        task = nil
        resumeData = nil
        settle()
    }

    /// Загрузка закончилась (отменена или упала) — состояние по файлам на диске.
    private func settle() {
        phase = .missing
        refresh()
    }

    private func run() async {
        do {
            stage = .space
            stageProgress = 0
            try FileManager.default.createDirectory(at: Self.directory, withIntermediateDirectories: true)
            let missing = Self.files.filter { Self.path($0.name) == nil }
            let need = missing.reduce(Int64(0)) { $0 + $1.size }
            let free = (try? Self.directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?
                .volumeAvailableCapacityForImportantUsage ?? Int64.max
            // Запас в гигабайт: llama-server и whisper пишут временные файлы.
            guard free > need + 1_000_000_000 else {
                throw MeetingError("Нужно \(Self.bytes(need + 1_000_000_000)) свободного места, а есть \(Self.bytes(free))")
            }
            stageProgress = 1
            try await Task.sleep(nanoseconds: 300_000_000)

            for s in [Stage.llm, .whisper, .vad] {
                guard let file = s.file else { continue }
                stage = s
                stageProgress = 0
                received = 0
                if Self.path(file.name) != nil { stageProgress = 1; continue }
                try Task.checkCancellation()
                let tmp = try await fetch(file)
                try FileManager.default.moveItem(at: tmp, to: Self.directory.appendingPathComponent(file.name + ".part"))
                stageProgress = 1
            }

            stage = .verify
            stageProgress = 0
            for (i, file) in Self.files.enumerated() {
                let part = Self.directory.appendingPathComponent(file.name + ".part")
                guard FileManager.default.fileExists(atPath: part.path) else { stageProgress = Double(i + 1) / 3; continue }
                let ok = await Task.detached { Self.sha256(part) == file.sha256 }.value
                guard ok else {
                    try? FileManager.default.removeItem(at: part)
                    throw MeetingError("Файл \(file.name) повреждён при загрузке — попробуйте ещё раз")
                }
                try FileManager.default.moveItem(at: part, to: Self.directory.appendingPathComponent(file.name))
                stageProgress = Double(i + 1) / 3
            }
            stageProgress = 1
            phase = .downloaded
        } catch is CancellationError {
            settle()
        } catch let e as URLError where e.code == .cancelled {
            settle()
        } catch {
            phase = .failed(error.localizedDescription)
        }
        task = nil
    }

    /// Один файл; обрыв связи — до трёх попыток с того же места.
    private func fetch(_ file: File) async throws -> URL {
        var attempt = 0
        while true {
            do {
                return try await withCheckedThrowingContinuation { cont in
                    continuation = cont
                    let t = resumeData.map { session.downloadTask(withResumeData: $0) } ?? session.downloadTask(with: file.url)
                    resumeData = nil
                    lastTick = (Date(), received)
                    task = t
                    t.resume()
                }
            } catch let e as URLError where e.code != .cancelled && attempt < 3 {
                attempt += 1
                resumeData = e.downloadTaskResumeData
                try await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    nonisolated private static func sha256(_ url: URL) -> String? {
        guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? h.close() }
        var hasher = SHA256()
        while let chunk = try? h.read(upToCount: 8 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    // MARK: - Активация

    /// Пробный запуск llama-server: если модель отвечает — ИИ-функции включаются.
    func activate() {
        guard phase == .downloaded || { if case .failed = phase { return Self.allPresent } else { return false } }() else { return }
        phase = .activating
        Task {
            do {
                _ = try await LocalLLM.shared.complete(system: "Ответь одним словом.", user: "Готова?", maxTokens: 4)
                UserDefaults.standard.set(true, forKey: Self.activeKey)
                phase = .active
            } catch {
                phase = .failed("Модель не запустилась: \(error.localizedDescription)")
            }
        }
    }

    func deactivate() {
        UserDefaults.standard.set(false, forKey: Self.activeKey)
        Task { await LocalLLM.shared.stop() }
        refresh()
    }

    /// Удаляет скачанные файлы (встроенные в сборку остаются).
    func remove() {
        deactivate()
        for f in Self.files {
            try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(f.name))
            try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(f.name + ".part"))
        }
        refresh()
    }

    var downloadedSize: Int64 {
        Self.files.reduce(0) { sum, f in
            sum + Int64((try? Self.directory.appendingPathComponent(f.name).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        }
    }

    static func bytes(_ n: Int64) -> String { ByteCountFormatter.string(fromByteCount: n, countStyle: .file) }
}

extension ModelStore: URLSessionDownloadDelegate {
    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                                totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        MainActor.assumeIsolated {
            guard phase == .downloading else { return }
            let expected = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : (stage.file?.size ?? 1)
            received = totalBytesWritten
            stageProgress = min(1, Double(totalBytesWritten) / Double(expected))
            let now = Date(), dt = now.timeIntervalSince(lastTick.0)
            if dt >= 1 {
                speed = Double(totalBytesWritten - lastTick.1) / dt
                lastTick = (now, totalBytesWritten)
            }
        }
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // Временный файл URLSession удаляет сразу после возврата — переносим его, пока он есть.
        let keep = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-model-\(UUID().uuidString)")
        let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 200
        let moved = Result { try FileManager.default.moveItem(at: location, to: keep) }
        MainActor.assumeIsolated {
            let cont = continuation
            continuation = nil
            guard (200..<300).contains(status) else { return cont?.resume(throwing: MeetingError("Сервер моделей ответил ошибкой \(status)")) ?? () }
            switch moved {
            case .success: cont?.resume(returning: keep)
            case .failure(let e): cont?.resume(throwing: e)
            }
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error else { return }
        MainActor.assumeIsolated {
            let cont = continuation
            continuation = nil
            cont?.resume(throwing: error)
        }
    }
}
