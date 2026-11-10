import AVFoundation

/// Расшифровка через whisper.cpp (large-v3-turbo Q5_0) — точнее Apple на русском и расставляет знаки препинания.
/// `whisper-cli` и модели едут внутри Saturn.app (см. scripts/vendor-llm.sh); тот же whisper.cpp стоит на сервере веб-версии.
/// Детектор речи Silero отрезает тишину — на ней Whisper любит выдумывать «Продолжение следует…».
enum Whisper {
    private static var binary: URL? { Bundle.main.url(forAuxiliaryExecutable: "whisper-cli") }
    private static var model: URL? { ModelStore.path(ModelStore.files[1].name) }
    private static var vad: URL? { ModelStore.path(ModelStore.files[2].name) }

    /// Whisper скачан и модели активированы; иначе (и в `swift build` без бандла) расшифровывает Apple.
    static var available: Bool {
        ModelStore.isActive && [binary, model, vad].allSatisfy { $0.map { FileManager.default.fileExists(atPath: $0.path) } ?? false }
    }

    /// Фразы, которые Whisper выдумывает на шуме: титры из обучающих видео.
    private static let hallucinations = ["продолжение следует", "субтитры", "dimatorzok", "редактор субтитров", "спасибо за просмотр",
                                         "подписывайтесь на канал"]

    /// prompt — начальная подсказка с фамилиями и терминами из словаря: Whisper пишет их так, как в ней.
    static func transcribe(_ url: URL, speaker: Phrase.Speaker, prompt: String? = nil,
                           progress: @escaping (Double) -> Void) async throws -> [Phrase] {
        guard let binary, let model, let vad else { throw MeetingError("Whisper не найден в сборке") }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-whisper-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }

        let wav = tmp.appendingPathComponent("audio.wav")
        guard try convert(url, to: wav) else { return [] }

        let process = Process()
        process.executableURL = binary
        process.arguments = ["-m", model.path, "-l", "ru", "-f", wav.path, "-oj", "-of", tmp.appendingPathComponent("out").path,
                             "-t", "\(min(ProcessInfo.processInfo.activeProcessorCount, 8))", "-pp", "--suppress-nst",
                             "--vad", "-vm", vad.path]
        // Подсказка — на каждое окно, а не только на первые 30 секунд: фамилии звучат через час после начала.
        if let prompt { process.arguments! += ["--prompt", prompt, "--carry-initial-prompt"] }
        let err = Pipe()
        process.standardError = err
        process.standardOutput = FileHandle.nullDevice
        // «whisper_print_progress_callback: progress =  45%»
        err.fileHandleForReading.readabilityHandler = { h in
            let text = String(decoding: h.availableData, as: UTF8.self)
            if let r = text.range(of: #"progress\s*=\s*(\d+)%"#, options: [.regularExpression, .backwards]),
               let n = Double(text[r].filter(\.isNumber)) {
                progress(n / 100)
            }
        }
        let status: Int32 = try await withCheckedThrowingContinuation { cont in
            process.terminationHandler = { cont.resume(returning: $0.terminationStatus) }
            do { try process.run() } catch { process.terminationHandler = nil; cont.resume(throwing: error) }
        }
        err.fileHandleForReading.readabilityHandler = nil
        guard status == 0 else { throw MeetingError("Whisper завершился с ошибкой (\(status))") }

        let data = try Data(contentsOf: tmp.appendingPathComponent("out.json"))
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let segments = json?["transcription"] as? [[String: Any]] ?? []
        progress(1)
        return segments.compactMap { s in
            let text = (s["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let from = ((s["offsets"] as? [String: Any])?["from"] as? NSNumber)?.doubleValue ?? 0
            let to = ((s["offsets"] as? [String: Any])?["to"] as? NSNumber)?.doubleValue
            let lower = text.lowercased()
            // На тишине Whisper иногда повторяет саму подсказку — такие реплики выкидываем.
            guard !text.isEmpty, !hallucinations.contains(where: lower.contains), !lower.contains("участники и термины") else { return nil }
            return Phrase(speaker: speaker, start: from / 1000, text: text, end: to.map { $0 / 1000 })
        }
    }

    /// Whisper читает WAV 16 кГц моно 16 бит. Ложь — в файле нет звука.
    static func convert(_ src: URL, to dst: URL) throws -> Bool {
        guard let input = try? AVAudioFile(forReading: src), input.length > 0 else { return false }
        let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
        guard let converter = AVAudioConverter(from: input.processingFormat, to: target) else {
            throw MeetingError("Не удалось подготовить звук для Whisper")
        }
        let output = try AVAudioFile(forWriting: dst, settings: target.settings, commonFormat: .pcmFormatInt16, interleaved: true)
        let chunk: AVAudioFrameCount = 1 << 16
        let ratio = target.sampleRate / input.processingFormat.sampleRate
        var finished = false
        while true {
            guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(chunk) * ratio) + 1024) else { break }
            var error: NSError?
            let status = converter.convert(to: out, error: &error) { _, outStatus in
                guard !finished, let buf = AVAudioPCMBuffer(pcmFormat: input.processingFormat, frameCapacity: chunk),
                      (try? input.read(into: buf, frameCount: chunk)) != nil, buf.frameLength > 0 else {
                    finished = true
                    outStatus.pointee = .endOfStream
                    return nil
                }
                outStatus.pointee = .haveData
                return buf
            }
            if let error { throw error }
            if out.frameLength > 0 { try output.write(from: out) }
            if status == .endOfStream || status == .error { break }
        }
        return true
    }
}
