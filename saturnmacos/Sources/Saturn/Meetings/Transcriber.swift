import AVFoundation
import Speech

/// Реплика расшифровки: кто, с какой секунды записи и что сказал.
struct Phrase: Codable {
    enum Speaker: String, Codable { case me, others }
    let speaker: Speaker
    let start: TimeInterval
    var text: String
    /// Конец реплики (у старых расшифровок и у Apple — nil).
    var end: TimeInterval?
    /// Голос собеседника (0, 1, …), если дорожку собеседников разделили по голосам; иначе nil.
    var voice: Int?
    /// Имя, которое человек дал этому голосу (или nil).
    var name: String?

    init(speaker: Speaker, start: TimeInterval, text: String, end: TimeInterval? = nil, voice: Int? = nil, name: String? = nil) {
        self.speaker = speaker; self.start = start; self.text = text; self.end = end; self.voice = voice; self.name = name
    }

    /// Как подписать реплику: «Я», имя, «Собеседник 2» или «Собеседники».
    var label: String {
        if speaker == .me { return "Я" }
        if let name, !name.isEmpty { return name }
        return voice.map { "Собеседник \($0 + 1)" } ?? "Собеседники"
    }
}

/// Расшифровка на устройстве, звук не уходит в сеть: Whisper, если он есть в сборке, иначе Speech от Apple (SFSpeechRecognizer, ru-RU).
/// Новый SpeechAnalyzer русский пока не знает. Для Apple запись режется на куски до минуты по паузам — так не рвутся слова.
enum Transcriber {
    static let locale = Locale(identifier: "ru-RU")

    /// Whisper разрешений не требует; Apple — спрашивает доступ к распознаванию речи.
    static func authorize() async -> Bool {
        if Whisper.available || SFSpeechRecognizer.authorizationStatus() == .authorized { return true }
        return await withCheckedContinuation { cont in
            SFSpeechRecognizer.requestAuthorization { cont.resume(returning: $0 == .authorized) }
        }
    }

    /// Длительность файла в секундах (0 — файла нет).
    static func duration(_ url: URL) -> Double {
        guard let f = try? AVAudioFile(forReading: url), f.processingFormat.sampleRate > 0 else { return 0 }
        return Double(f.length) / f.processingFormat.sampleRate
    }

    /// prompt — подсказка Whisper со словами из словаря (Apple её не принимает).
    static func transcribe(_ url: URL, speaker: Phrase.Speaker, prompt: String? = nil,
                           progress: @escaping (Double) -> Void) async throws -> [Phrase] {
        if Whisper.available { return try await Whisper.transcribe(url, speaker: speaker, prompt: prompt, progress: progress) }
        return try await apple(url, speaker: speaker, progress: progress)
    }

    private static func apple(_ url: URL, speaker: Phrase.Speaker, progress: @escaping (Double) -> Void) async throws -> [Phrase] {
        guard let file = try? AVAudioFile(forReading: url), file.length > 0 else { return [] }
        guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
            throw MeetingError("Распознавание русской речи недоступно")
        }
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        recognizer.queue = queue

        let format = file.processingFormat
        let rate = format.sampleRate
        let total = file.length
        let chunk = AVAudioFrameCount(55 * rate)
        var phrases: [Phrase] = []
        var lastError: Error?
        var pos: AVAudioFramePosition = 0

        while pos < total {
            try Task.checkCancellation()
            file.framePosition = pos
            guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { break }
            try file.read(into: buf, frameCount: chunk)
            if buf.frameLength == 0 { break }
            if pos + AVAudioFramePosition(buf.frameLength) < total { buf.frameLength = quietCut(buf, rate: rate) }
            // Тишину не распознаём — у собеседников её бывает много.
            if rmsLevel(buf) > 0.002 {
                do {
                    phrases += try await recognize(buf, with: recognizer, offset: Double(pos) / rate, speaker: speaker)
                } catch {
                    lastError = error
                }
            }
            pos += AVAudioFramePosition(buf.frameLength)
            progress(Double(pos) / Double(total))
        }
        if phrases.isEmpty, let lastError { throw lastError }
        return phrases
    }

    /// Самая тихая четверть секунды в последних 15 секундах куска — там и режем.
    private static func quietCut(_ buf: AVAudioPCMBuffer, rate: Double) -> AVAudioFrameCount {
        let n = Int(buf.frameLength), window = Int(rate / 4)
        var best = n, bestLevel = Float.greatestFiniteMagnitude
        var i = max(n - Int(15 * rate), window)
        while i + window <= n {
            let level = rmsLevel(buf, from: i, count: window)
            if level < bestLevel { bestLevel = level; best = i + window / 2 }
            i += window
        }
        return AVAudioFrameCount(best)
    }

    private final class Collected {
        var done = false
        var segments: [SFTranscriptionSegment] = []
        var end = -Double.infinity
    }

    private static func recognize(_ buf: AVAudioPCMBuffer, with recognizer: SFSpeechRecognizer,
                                  offset: Double, speaker: Phrase.Speaker) async throws -> [Phrase] {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        request.taskHint = .dictation
        request.append(buf)
        request.endAudio()

        // На длинном куске распознавание отдаёт каждую законченную фразу отдельным ответом,
        // а финальный ответ несёт только последнюю (часто пустую) — собираем все.
        let state = Collected()
        return try await withCheckedThrowingContinuation { cont in
            recognizer.recognitionTask(with: request) { result, error in
                guard !state.done else { return }
                if let result {
                    let fresh = result.bestTranscription.segments.filter { $0.timestamp >= state.end - 0.3 && !$0.substring.isEmpty }
                    state.segments += fresh
                    if let last = fresh.last { state.end = last.timestamp + last.duration }
                }
                if result?.isFinal == true || error != nil {
                    state.done = true
                    // 1110 — «речь не найдена»: пустой кусок, а не ошибка.
                    if let error, state.segments.isEmpty, (error as NSError).code != 1110 { cont.resume(throwing: error); return }
                    cont.resume(returning: phrases(state.segments, offset: offset, speaker: speaker))
                }
            }
        }
    }

    /// Слова → реплики: новая реплика после паузы больше 1,2 с или на 40-м слове.
    private static func phrases(_ segments: [SFTranscriptionSegment], offset: Double, speaker: Phrase.Speaker) -> [Phrase] {
        var out: [Phrase] = []
        var words = 0
        var lastEnd = -Double.infinity
        for s in segments where !s.substring.isEmpty {
            if s.timestamp - lastEnd > 1.2 || words >= 40 || out.isEmpty {
                out.append(Phrase(speaker: speaker, start: offset + s.timestamp, text: s.substring))
                words = 1
            } else {
                out[out.count - 1].text += " " + s.substring
                words += 1
            }
            lastEnd = s.timestamp + s.duration
        }
        return out
    }

    /// Обе дорожки в одну ленту. Без наушников микрофон слышит собеседников — такие «эхо»-реплики выкидываем.
    static func merge(me: [Phrase], others: [Phrase]) -> [Phrase] {
        func words(_ s: String) -> Set<String> {
            Set(s.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init))
        }
        let echo = me.filter { m in
            let w = words(m.text)
            return others.contains { o in
                guard abs(o.start - m.start) < 4 else { return false }
                let ow = words(o.text)
                let union = w.union(ow).count
                return union > 0 && Double(w.intersection(ow).count) / Double(union) > 0.45
            }
        }
        let mine = me.filter { m in !echo.contains { $0.start == m.start && $0.text == m.text } }
        return dropLoops((mine + others).sorted { $0.start < $1.start })
    }

    /// Whisper иногда зацикливается и пишет одну и ту же фразу много раз подряд — оставляем первую.
    static func dropLoops(_ phrases: [Phrase]) -> [Phrase] {
        var out: [Phrase] = []
        for p in phrases {
            if let prev = out.last(where: { $0.speaker == p.speaker }), prev.text == p.text, p.start - prev.start < 10 { continue }
            out.append(p)
        }
        return out
    }
}
