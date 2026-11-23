import AppKit
import SwiftUI

/// Что сейчас играет в системе: Spotify, Яндекс Музыка, вкладка браузера, Apple Music — всё, что попадает в «Сейчас играет».
struct NowPlaying: Equatable {
    var title: String
    var artist: String
    var album: String
    var duration: Double?
    /// Позиция на момент `stamp` и скорость — по ним позиция досчитывается без опроса.
    var elapsed: Double
    var stamp: Date
    var rate: Double
    var playing: Bool
    var app: String
    var bundleID: String?
    var kind: Kind
    var artworkID: String?

    enum Kind { case spotify, yandex, apple, vk, youtubeMusic, browser, video, other }

    /// Музыкальный сервис — Artifact танцует; видео в браузере или плеере — смотрит.
    var isMusic: Bool {
        switch kind {
        case .browser, .video: return false
        default: return true
        }
    }

    func position(at now: Date = Date()) -> Double {
        let p = elapsed + (playing ? now.timeIntervalSince(stamp) * max(rate, 1) : 0)
        return duration.map { min(p, $0) } ?? p
    }

    /// Темп для покачиваний маскота: настоящий BPM недоступен, поэтому у каждого трека свой, но стабильный.
    var bpm: Double {
        let h = (title + artist).unicodeScalars.reduce(UInt32(7)) { ($0 &* 31) &+ $1.value }
        return 92 + Double(h % 37)
    }

    /// Источник по приложению; `name` выручает, когда bundle ID у десктопного клиента неизвестен (VK Музыка, YouTube Music).
    static func kind(for bundleID: String?, name: String? = nil) -> Kind {
        let n = (name ?? "").lowercased()
        switch bundleID ?? "" {
        case "com.spotify.client": return .spotify
        case let b where b.hasPrefix("ru.yandex.desktop.music") || b.hasPrefix("ru.yandex.music"): return .yandex
        case "com.apple.Music", "com.apple.iTunes": return .apple
        case let b where b.hasPrefix("com.vk.") || b.hasPrefix("ru.vk."): return .vk
        case let b where b.contains("youtube-music") || b.contains("youtubemusic"): return .youtubeMusic
        case "com.google.Chrome", "com.apple.Safari", "company.thebrowser.Browser", "org.mozilla.firefox",
             "com.microsoft.edgemac", "com.brave.Browser", "com.operasoftware.Opera", "com.vivaldi.Vivaldi",
             "ru.yandex.desktop.yandex-browser", "com.google.Chrome.canary", "app.zen-browser.zen":
            return .browser
        case let b where b.hasPrefix("com.apple.WebKit"): return .browser
        case "com.colliderli.iina", "org.videolan.vlc", "com.apple.QuickTimePlayerX", "com.apple.TV", "io.mpv":
            return .video
        default:
            if n.contains("youtube music") { return .youtubeMusic }
            if n.hasPrefix("vk") || n.contains("вк музыка") { return .vk }
            if n.contains("яндекс музыка") || n.contains("yandex music") { return .yandex }
            return .other
        }
    }
}

/// Реакция маскота на события плеера.
enum MusicReaction: String {
    /// Новый трек — «оу!» и россыпь нот.
    case wow
    /// Музыку поставили на паузу — грустит.
    case sad
    /// Музыка снова играет — радостный подскок.
    case cheer
}

@MainActor
final class MusicHub: ObservableObject {
    @Published private(set) var track: NowPlaying?
    @Published private(set) var artwork: NSImage?
    /// Основной цвет обложки (или цвет приложения).
    @Published private(set) var tint = Color(red: 0.55, green: 0.5, blue: 1)
    @Published private(set) var reaction: MusicReaction?
    /// Растёт с каждой реакцией — по нему маскот понимает, что пора реагировать снова.
    @Published private(set) var reactionID = 0

    /// Играет прямо сейчас.
    var isPlaying: Bool { track?.playing == true }

    private var process: Process?
    private var input: FileHandle?
    private var buffer = Data()
    private var restarts = 0
    private var pausedAt: Date?
    private var timer: Timer?

    /// Неживой хаб для снапшотов.
    init(preview: NowPlaying?, artwork: NSImage? = nil, reaction: MusicReaction? = nil) {
        track = preview
        self.artwork = artwork
        if let preview { tint = Self.appTint(preview.kind) }
        self.reaction = reaction
    }

    init() {
        start()
        // После долгой паузы прячем плеер.
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let at = self.pausedAt, Date().timeIntervalSince(at) > 300 else { return }
                self.track = nil
                self.artwork = nil
                self.pausedAt = nil
            }
        }
    }

    func toggle() { send("toggle") }
    func next() { send("next") }
    func previous() { send("prev") }

    /// Открыть приложение, в котором играет музыка.
    func openSource() {
        guard let id = track?.bundleID, let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return }
        NSWorkspace.shared.openApplication(at: url, configuration: .init())
    }

    private func send(_ command: String) {
        input?.write(Data((command + "\n").utf8))
    }

    // MARK: - Процесс-мост

    /// libMusicBridge.dylib лежит в Resources приложения или рядом с бинарником при `swift run`.
    private static var bridgeURL: URL? {
        let candidates = [Bundle.main.resourceURL?.appendingPathComponent("libMusicBridge.dylib"),
                          Bundle.main.executableURL?.deletingLastPathComponent().appendingPathComponent("libMusicBridge.dylib")]
        return candidates.compactMap { $0 }.first { FileManager.default.fileExists(atPath: $0.path) }
    }

    private static let script = """
        use DynaLoader;
        my $l = DynaLoader::dl_load_file(shift, 0) or die "load";
        my $s = DynaLoader::dl_find_symbol($l, "saturn_music_run") or die "symbol";
        DynaLoader::dl_install_xsub("main::run", $s);
        run();
        """

    private func start() {
        guard let lib = Self.bridgeURL else { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        p.arguments = ["-e", Self.script, lib.path]
        let out = Pipe(), inp = Pipe()
        p.standardOutput = out
        p.standardInput = inp
        p.standardError = FileHandle.nullDevice
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.consume(data) } }
        }
        p.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.process = nil
                    self.input = nil
                    // Мост упал — перезапускаем, но без бесконечной карусели.
                    guard self.restarts < 5 else { return }
                    self.restarts += 1
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { MainActor.assumeIsolated { self.start() } }
                }
            }
        }
        do {
            try p.run()
            process = p
            input = inp.fileHandleForWriting
        } catch {}
    }

    private func consume(_ data: Data) {
        buffer.append(data)
        while let nl = buffer.firstIndex(of: 0x0A) {
            let line = buffer[buffer.startIndex..<nl]
            buffer.removeSubrange(buffer.startIndex...nl)
            if let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] { apply(obj) }
        }
    }

    private func apply(_ d: [String: Any]) {
        let title = (d["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let pid = d["pid"] as? Int ?? 0
        guard !title.isEmpty else {
            if track != nil { react(.sad) }
            track = nil
            artwork = nil
            return
        }
        let app = pid > 0 ? NSRunningApplication(processIdentifier: pid_t(pid)) : nil
        let bundle = app?.bundleIdentifier
        let kind = NowPlaying.kind(for: bundle, name: app?.localizedName)
        let playing = d["playing"] as? Bool ?? false
        let next = NowPlaying(
            title: title,
            artist: d["artist"] as? String ?? "",
            album: d["album"] as? String ?? "",
            duration: (d["duration"] as? Double).flatMap { $0 > 0 ? $0 : nil },
            elapsed: d["elapsed"] as? Double ?? 0,
            stamp: (d["timestamp"] as? Double).map { Date(timeIntervalSince1970: $0) } ?? Date(),
            rate: d["rate"] as? Double ?? (playing ? 1 : 0),
            playing: playing,
            app: app?.localizedName ?? (kind == .browser ? "Браузер" : "Плеер"),
            bundleID: bundle,
            kind: kind,
            artworkID: d["artworkId"] as? String)

        let prev = track
        if let b64 = d["artwork"] as? String, let data = Data(base64Encoded: b64), let img = NSImage(data: data) {
            artwork = img
            tint = Self.dominant(img) ?? Self.appTint(kind)
        } else if next.artworkID == nil {
            artwork = nil
            tint = Self.appTint(kind)
        }
        track = next
        pausedAt = playing ? nil : (pausedAt ?? Date())

        if prev?.title != next.title || prev?.artist != next.artist {
            if playing { react(.wow) }
        } else if prev?.playing == true, !playing {
            react(.sad)
        } else if prev?.playing == false, playing {
            react(.cheer)
        }
    }

    private func react(_ r: MusicReaction) {
        reaction = r
        reactionID += 1
    }

    static func appTint(_ kind: NowPlaying.Kind) -> Color {
        switch kind {
        case .spotify: return Color(red: 0.12, green: 0.84, blue: 0.38)
        case .yandex: return Color(red: 1.0, green: 0.82, blue: 0.2)
        case .apple: return Color(red: 0.98, green: 0.3, blue: 0.42)
        case .vk: return Color(red: 0.0, green: 0.47, blue: 1.0)
        case .youtubeMusic: return Color(red: 1.0, green: 0.2, blue: 0.2)
        case .browser, .video, .other: return Color(red: 0.55, green: 0.5, blue: 1)
        }
    }

    /// Самый «живой» цвет обложки: усредняем пиксели с весом по насыщенности, потом поднимаем яркость.
    private static func dominant(_ img: NSImage) -> Color? {
        let n = 24
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                         colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        img.draw(in: NSRect(x: 0, y: 0, width: n, height: n))
        NSGraphicsContext.restoreGraphicsState()
        var r = 0.0, g = 0.0, b = 0.0, w = 0.0
        for x in 0..<n {
            for y in 0..<n {
                guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) else { continue }
                let k = Double(c.saturationComponent) * Double(c.brightnessComponent) + 0.02
                r += Double(c.redComponent) * k; g += Double(c.greenComponent) * k; b += Double(c.blueComponent) * k; w += k
            }
        }
        guard w > 0 else { return nil }
        let c = NSColor(deviceRed: r / w, green: g / w, blue: b / w, alpha: 1)
        return Color(hue: Double(c.hueComponent), saturation: min(1, Double(c.saturationComponent) * 1.2 + 0.1),
                     brightness: max(0.8, Double(c.brightnessComponent)))
    }
}
