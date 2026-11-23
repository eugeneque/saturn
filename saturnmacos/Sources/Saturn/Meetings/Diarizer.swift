import CryptoKit
import Foundation

/// Разделение дорожки собеседников по голосам: sherpa-onnx (сегментация pyannote 3.0 + отпечаток голоса WeSpeaker ResNet34).
/// Программа едет внутри Artifact.app (см. scripts/vendor-llm.sh), модели (~32 МБ) Artifact докачивает сам при первой встрече.
/// Звук никуда не уходит: всё считается на Mac. Результат — номер голоса у каждой реплики («Собеседник 1», «Собеседник 2»…).
enum Diarizer {
    private static var binary: URL? { Bundle.main.url(forAuxiliaryExecutable: "sherpa-onnx-offline-speaker-diarization") }

    struct File { let name: String; let url: URL; let sha256: String }
    static let files = [
        File(name: "pyannote-segmentation-3.0.onnx",
             url: URL(string: "https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/main/model.onnx")!,
             sha256: "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079"),
        File(name: "wespeaker_en_voxceleb_resnet34_LM.onnx",
             url: URL(string: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx")!,
             sha256: "e9848563da86f263117134dfd7ad63c92355b37de492b55e325400c9d9c39012"),
    ]

    /// Отрезок речи одного голоса.
    struct Turn: Equatable { let start: Double; let end: Double; let voice: Int }

    static var available: Bool { binary.map { FileManager.default.fileExists(atPath: $0.path) } == true }

    /// Модели на месте (скачанные или в сборке для разработки); нет — докачивает и сверяет sha256.
    static func prepare() async throws -> (segmentation: URL, embedding: URL) {
        var paths: [URL] = []
        for f in files {
            if let p = ModelStore.path(f.name) { paths.append(p); continue }
            try FileManager.default.createDirectory(at: ModelStore.directory, withIntermediateDirectories: true)
            let (tmp, response) = try await URLSession.shared.download(from: f.url)
            guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false else {
                throw MeetingError("Модель голосов не скачалась")
            }
            guard sha256(tmp) == f.sha256 else {
                try? FileManager.default.removeItem(at: tmp)
                throw MeetingError("Модель голосов повреждена при загрузке")
            }
            let dst = ModelStore.directory.appendingPathComponent(f.name)
            try? FileManager.default.removeItem(at: dst)
            try FileManager.default.moveItem(at: tmp, to: dst)
            paths.append(dst)
        }
        return (paths[0], paths[1])
    }

    /// Отрезки по голосам. Голоса пронумерованы по первому появлению: кто заговорил первым — 0.
    static func turns(_ audio: URL) async throws -> [Turn] {
        guard let binary else { throw MeetingError("Разделение голосов не найдено в сборке") }
        let models = try await prepare()
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-voices-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let raw = tmp.appendingPathComponent("raw.wav"), wav = tmp.appendingPathComponent("audio.wav")
        guard try Whisper.convert(audio, to: raw) else { return [] }
        try canonical(raw, to: wav)

        let process = Process()
        process.executableURL = binary
        // Число голосов заранее неизвестно — кластеры по порогу похожести. 0,5 на часовой встрече разделяет людей, иногда
        // дробя одного на два голоса (это чинится одинаковым именем); 0,6–0,75 уже сливает разных людей в один голос.
        // Короткие обрывки (<0,3 с) голосом не считаются.
        process.arguments = ["--segmentation.pyannote-model=\(models.segmentation.path)", "--embedding.model=\(models.embedding.path)",
                             "--clustering.cluster-threshold=0.5", "--min-duration-on=0.3", "--min-duration-off=0.5",
                             "--segmentation.num-threads=\(min(ProcessInfo.processInfo.activeProcessorCount, 8))",
                             "--embedding.num-threads=\(min(ProcessInfo.processInfo.activeProcessorCount, 8))", wav.path]
        let out = Pipe()
        process.standardOutput = out
        process.standardError = FileHandle.nullDevice
        let collected = Collected()
        out.fileHandleForReading.readabilityHandler = { h in collected.append(h.availableData) }
        let status: Int32 = try await withCheckedThrowingContinuation { cont in
            process.terminationHandler = { cont.resume(returning: $0.terminationStatus) }
            do { try process.run() } catch { process.terminationHandler = nil; cont.resume(throwing: error) }
        }
        out.fileHandleForReading.readabilityHandler = nil
        collected.append(out.fileHandleForReading.readDataToEndOfFile())
        guard status == 0 else { throw MeetingError("Разделение голосов завершилось с ошибкой (\(status))") }
        return parse(collected.text)
    }

    /// «0.318 -- 6.865 speaker_00» → отрезки; номера голосов — по порядку появления.
    static func parse(_ text: String) -> [Turn] {
        let re = try! NSRegularExpression(pattern: #"(\d+(?:\.\d+)?)\s*--\s*(\d+(?:\.\d+)?)\s+speaker_(\d+)"#)
        var order: [Int: Int] = [:]
        var out: [Turn] = []
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let a = Range(m.range(at: 1), in: text), let b = Range(m.range(at: 2), in: text), let c = Range(m.range(at: 3), in: text),
                  let start = Double(text[a]), let end = Double(text[b]), let raw = Int(text[c]) else { continue }
            let voice = order[raw] ?? { let n = order.count; order[raw] = n; return n }()
            out.append(Turn(start: start, end: end, voice: voice))
        }
        return out.sorted { $0.start < $1.start }
    }

    /// Реплике — голос, который звучит в её время дольше всех. Один голос на всю встречу — делить незачем.
    static func assign(_ phrases: [Phrase], turns: [Turn]) -> [Phrase] {
        guard Set(turns.map(\.voice)).count > 1 else { return phrases }
        return phrases.enumerated().map { i, p in
            guard p.speaker == .others else { return p }
            let end = p.end ?? phrases[(i + 1)...].first { $0.speaker == p.speaker }.map(\.start) ?? p.start + 5
            var share: [Int: Double] = [:]
            for t in turns where t.end > p.start && t.start < end {
                share[t.voice, default: 0] += min(t.end, end) - max(t.start, p.start)
            }
            // Реплика в паузе между отрезками — ближайший голос.
            let voice = share.max { $0.value < $1.value }?.key
                ?? turns.min { abs(($0.start + $0.end) / 2 - p.start) < abs(($1.start + $1.end) / 2 - p.start) }?.voice
            var q = p
            q.voice = voice
            return q
        }
    }

    /// sherpa-onnx читает только простой WAV (RIFF, fmt из 16 байт, data), а AVAudioFile пишет ещё блок JUNK
    /// и бывает расширенный fmt — переписываем заголовок, данные копируем как есть.
    static func canonical(_ src: URL, to dst: URL) throws {
        let input = try FileHandle(forReadingFrom: src)
        defer { try? input.close() }
        func u32(_ d: Data, _ at: Int) -> UInt32 { d[d.startIndex + at..<d.startIndex + at + 4].enumerated().reduce(0) { $0 | UInt32($1.element) << (8 * $1.offset) } }
        guard let riff = try input.read(upToCount: 12), riff.count == 12, riff.prefix(4) == Data("RIFF".utf8) else {
            throw MeetingError("Не удалось подготовить звук для разделения голосов")
        }
        var fmt: Data?
        var offset: UInt64 = 12
        while true {
            try input.seek(toOffset: offset)
            guard let head = try input.read(upToCount: 8), head.count == 8 else { break }
            let id = String(decoding: head.prefix(4), as: UTF8.self), size = UInt64(u32(head, 4))
            if id == "fmt " { fmt = try input.read(upToCount: Int(size)) }
            if id == "data", let fmt, fmt.count >= 16 {
                var out = Data("RIFF".utf8)
                func le(_ v: UInt32) -> Data { withUnsafeBytes(of: v.littleEndian) { Data($0) } }
                out += le(UInt32(36 + size)) + Data("WAVEfmt ".utf8) + le(16)
                // Формат 1 — обычный PCM (у расширенного fmt здесь 0xFFFE).
                out += Data([1, 0]) + fmt[fmt.startIndex + 2..<fmt.startIndex + 16] + Data("data".utf8) + le(UInt32(size))
                FileManager.default.createFile(atPath: dst.path, contents: out)
                let output = try FileHandle(forWritingTo: dst)
                defer { try? output.close() }
                try output.seekToEnd()
                var left = size
                while left > 0, let chunk = try input.read(upToCount: Int(min(left, 8 << 20))), !chunk.isEmpty {
                    try output.write(contentsOf: chunk)
                    left -= UInt64(chunk.count)
                }
                return
            }
            offset += 8 + size + (size & 1)
        }
        throw MeetingError("Не удалось подготовить звук для разделения голосов")
    }

    private final class Collected: @unchecked Sendable {
        private var data = Data()
        private let lock = NSLock()
        func append(_ d: Data) { lock.lock(); data.append(d); lock.unlock() }
        var text: String { lock.lock(); defer { lock.unlock() }; return String(decoding: data, as: UTF8.self) }
    }

    private static func sha256(_ url: URL) -> String? {
        guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? h.close() }
        var hasher = SHA256()
        while let chunk = try? h.read(upToCount: 8 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
