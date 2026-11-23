import AVFoundation
import CoreAudio

struct MeetingError: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// Аудиопроцесс CoreAudio: кто сейчас пишет с микрофона и кто играет звук (macOS 14.2+).
struct AudioProcess {
    let object: AudioObjectID
    let pid: pid_t
    let bundle: String
    let input: Bool
    let output: Bool

    static func all() -> [AudioProcess] {
        CoreAudioProps.array(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList).map { id in
            AudioProcess(object: id,
                         pid: CoreAudioProps.get(id, kAudioProcessPropertyPID, pid_t(-1)),
                         bundle: CoreAudioProps.get(id, kAudioProcessPropertyBundleID, "" as CFString) as String,
                         input: CoreAudioProps.get(id, kAudioProcessPropertyIsRunningInput, UInt32(0)) != 0,
                         output: CoreAudioProps.get(id, kAudioProcessPropertyIsRunningOutput, UInt32(0)) != 0)
        }
    }
}

enum CoreAudioProps {
    static func address(_ sel: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }

    static func get<T>(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ fallback: T) -> T {
        var addr = address(sel)
        var value = fallback
        var size = UInt32(MemoryLayout<T>.size)
        return AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &value) == noErr ? value : fallback
    }

    static func array(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> [AudioObjectID] {
        var addr = address(sel)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(obj, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &ids) == noErr else { return [] }
        return ids
    }
}

/// Настройки файла записи: AAC моно; на частотах выше 48 кГц AAC не работает — тогда ALAC.
private func fileSettings(rate: Double) -> [String: Any] {
    rate <= 48_000
        ? [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64_000]
        : [AVFormatIDKey: kAudioFormatAppleLossless, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1]
}

/// Громкость буфера (RMS первого канала) — для индикатора в чёлке.
func rmsLevel(_ buf: AVAudioPCMBuffer, from: Int = 0, count: Int? = nil) -> Float {
    guard let ch = buf.floatChannelData?[0] else { return 0 }
    let n = min(count ?? Int(buf.frameLength), Int(buf.frameLength) - from)
    guard n > 0 else { return 0 }
    var sum: Float = 0
    for i in from..<from + n { sum += ch[i] * ch[i] }
    return (sum / Float(n)).squareRoot()
}

/// Микрофон — «вы» на встрече.
final class MicCapture {
    private let engine = AVAudioEngine()
    private var file: AVAudioFile?
    private(set) var level: Float = 0

    func start(to url: URL) throws {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw MeetingError("Микрофон недоступен") }
        let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: format.sampleRate, channels: 1, interleaved: false)!
        let file = try AVAudioFile(forWriting: url, settings: fileSettings(rate: format.sampleRate),
                                   commonFormat: .pcmFormatFloat32, interleaved: false)
        let converter = format == mono ? nil : AVAudioConverter(from: format, to: mono)
        self.file = file
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buf, _ in
            guard let self, let file = self.file else { return }
            var out = buf
            if let converter {
                guard let m = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: buf.frameLength),
                      (try? converter.convert(to: m, from: buf)) != nil else { return }
                out = m
            }
            self.level = rmsLevel(out)
            try? file.write(from: out)
        }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); self.file = nil; throw error }
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        file = nil
        level = 0
    }
}

/// Звук собеседников: process tap CoreAudio на процессы приложения встречи (или на всю систему, кроме Artifact).
/// Не требует записи экрана — только разрешения «Запись звука других приложений».
@available(macOS 14.2, *)
final class SystemAudioTap {
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateID = AudioObjectID(kAudioObjectUnknown)
    private var procID: AudioDeviceIOProcID?
    private var file: AVAudioFile?
    private let queue = DispatchQueue(label: "saturn.meeting.tap", qos: .userInitiated)
    private(set) var level: Float = 0

    func start(processes: [AudioObjectID], to url: URL) throws {
        let desc: CATapDescription
        if processes.isEmpty {
            var pid = getpid()
            var addr = CoreAudioProps.address(kAudioHardwarePropertyTranslatePIDToProcessObject)
            var own = AudioObjectID(kAudioObjectUnknown)
            var size = UInt32(MemoryLayout<AudioObjectID>.size)
            AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &own)
            desc = CATapDescription(monoGlobalTapButExcludeProcesses: own == kAudioObjectUnknown ? [] : [own])
        } else {
            desc = CATapDescription(monoMixdownOfProcesses: processes)
        }
        desc.uuid = UUID()
        desc.name = "Artifact"
        desc.isPrivate = true
        desc.muteBehavior = .unmuted

        try check(AudioHardwareCreateProcessTap(desc, &tapID), "Не удалось подключиться к звуку приложения")

        var asbd = CoreAudioProps.get(tapID, kAudioTapPropertyFormat, AudioStreamBasicDescription())
        guard let format = AVAudioFormat(streamDescription: &asbd) else { stop(); throw MeetingError("Неизвестный формат звука") }

        let output = CoreAudioProps.get(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultSystemOutputDevice,
                                        AudioObjectID(kAudioObjectUnknown))
        let outputUID = CoreAudioProps.get(output, kAudioDevicePropertyDeviceUID, "" as CFString) as String
        let description: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Artifact Meeting Tap",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceMainSubDeviceKey: outputUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outputUID]],
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: desc.uuid.uuidString]],
        ]
        do {
            try check(AudioHardwareCreateAggregateDevice(description as CFDictionary, &aggregateID), "Не удалось создать устройство записи")
            file = try AVAudioFile(forWriting: url, settings: fileSettings(rate: format.sampleRate),
                                   commonFormat: .pcmFormatFloat32, interleaved: format.isInterleaved)
            try check(AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, queue) { [weak self] _, input, _, _, _ in
                guard let self, let file = self.file,
                      let buf = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: input, deallocator: nil) else { return }
                self.level = rmsLevel(buf)
                try? file.write(from: buf)
            }, "Не удалось начать запись")
            try check(AudioDeviceStart(aggregateID, procID), "Не удалось начать запись")
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
        if aggregateID != kAudioObjectUnknown {
            if let procID {
                AudioDeviceStop(aggregateID, procID)
                AudioDeviceDestroyIOProcID(aggregateID, procID)
            }
            AudioHardwareDestroyAggregateDevice(aggregateID)
        }
        if tapID != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tapID) }
        // Дожидаемся последнего буфера, потом закрываем файл.
        queue.sync {}
        procID = nil
        aggregateID = AudioObjectID(kAudioObjectUnknown)
        tapID = AudioObjectID(kAudioObjectUnknown)
        file = nil
        level = 0
    }

    private func check(_ status: OSStatus, _ message: String) throws {
        if status != noErr { throw MeetingError("\(message) (\(status))") }
    }
}
