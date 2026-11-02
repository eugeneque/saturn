import AppKit
import SwiftUI
import ImageIO
import UniformTypeIdentifiers

/// Deterministic frames from the production renderer, not a separate mock animation.
@MainActor
enum CompanionPreview {
    private static var liveWindow: NSWindow?
    static func showLive() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 840, height: 760),
                              styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Маскоты · 2D"
        window.contentView = NSHostingView(rootView: CompanionLiveGallery())
        window.center(); window.makeKeyAndOrderFront(nil)
        liveWindow = window
        NSApp.setActivationPolicy(.regular); NSApp.activate(ignoringOtherApps: true)
    }

    static func pose(_ member: Companion, time: Double) -> SaturnPose {
        var p = SaturnPose(mood: .idle, planet: member.color, ring: member.color,
                           accent: member.color, t: time)
        p.look = CGPoint(x: sin(time*0.8)*0.85, y: cos(time*0.8)*0.65)
        let blink = time.truncatingRemainder(dividingBy: 3.7)
        p.lid = blink < 0.18 ? max(0.08, abs(1-blink/0.09)) : 1
        if member == .echo { p.beat = time*1.7 }
        let phase = time.truncatingRemainder(dividingBy: 8)
        if phase >= 1 && phase < 2.6 { p.greeting = (phase-1)/1.6 }
        if phase >= 3 && phase < 4 { p.mood = .working }
        if phase >= 4 && phase < 4.6 { p.poke = (phase-4)/0.6 }
        if phase >= 5 && phase < 6.5 { p.mood = .happy }
        if phase >= 7 { p.mood = .sleeping }
        return p
    }

    static func cell(_ member: Companion, time: Double, morph: Bool, labels: Bool = true) -> some View {
        VStack(spacing: 5) {
            Canvas { ctx, size in
                let sample = CompanionTransition.frame(from: .cube, to: member, elapsed: time)
                CompanionDrawing.draw(ctx, in: CGRect(origin: .zero, size: size), pose: pose(member, time: time),
                                      character: morph ? sample.0 : member, amount: morph ? sample.1 : 1)
            }.frame(width: 210, height: 166)
            if labels {
                Text(member.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white)
                Text(member.motions).font(.system(size: 11)).foregroundStyle(.white.opacity(0.5))
            }
        }.frame(width: 280, height: labels ? 234 : 180)
    }

    static func board(time: Double, morph: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("ОДИН КУБИК · ВОСЕМЬ ХАРАКТЕРОВ").font(.system(size: 22, weight: .semibold)).foregroundStyle(.white).padding(.leading, 20)
            ForEach(0..<3) { row in
                HStack(spacing: 0) {
                    ForEach(0..<3) { column in
                        cell(Companion.allCases[row*3+column], time: time, morph: morph)
                    }
                }
            }
        }.padding(22).background(Color(red: 0.035, green: 0.04, blue: 0.055))
    }

    static func run(to directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if CommandLine.arguments.contains("--sources") {
            for member in Companion.allCases {
                guard let sprite = CompanionSprites.sprites[member] else { continue }
                let png = NSBitmapImageRep(cgImage: sprite.image).representation(using: .png, properties: [:])!
                try png.write(to: directory.appendingPathComponent(member.rawValue + ".png"))
            }
            return
        }
        let poster = ImageRenderer(content: board(time: 2.2, morph: false)); poster.scale = 2
        if let cg = poster.cgImage {
            let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])!
            try png.write(to: directory.appendingPathComponent("family.png"))
        }
        if CommandLine.arguments.contains("--still") { return }
        let count = 240, fps = 30.0
        var destinations: [CGImageDestination] = []
        for name in ["family"] + Companion.allCases.map(\.rawValue) {
            guard let dest = CGImageDestinationCreateWithURL(directory.appendingPathComponent(name + ".gif") as CFURL, UTType.gif.identifier as CFString, count, nil) else {
                throw CocoaError(.fileWriteUnknown)
            }
            CGImageDestinationSetProperties(dest, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
            destinations.append(dest)
        }
        let properties = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 1/fps]] as CFDictionary
        for frame in 0..<count {
            autoreleasepool {
                let time = Double(frame)/fps
                let renderer = ImageRenderer(content: board(time: time, morph: false)); renderer.scale = 1
                if let cg = renderer.cgImage { CGImageDestinationAddImage(destinations[0], cg, properties) }
                for (index, member) in Companion.allCases.enumerated() {
                    let r = ImageRenderer(content: cell(member, time: time, morph: false, labels: false).background(Color(red: 0.035, green: 0.04, blue: 0.055)))
                    r.scale = 1.5
                    if let cg = r.cgImage { CGImageDestinationAddImage(destinations[index+1], cg, properties) }
                }
            }
        }
        for destination in destinations {
            guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        }
        // Actual small-size check, at 24 pt, plus an enlarged copy for inspection.
        let compact = HStack(spacing: 22) {
            ForEach(Companion.allCases) { member in
                Canvas { ctx, size in
                    CompanionDrawing.draw(ctx, in: CGRect(origin: .zero, size: size), pose: pose(member, time: 2.2), character: member, compact: true)
                }.frame(width: 24, height: 24)
            }
        }.padding(24).background(Color.black)
        let small = ImageRenderer(content: compact); small.scale = 2
        if let cg = small.cgImage {
            try NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])!.write(to: directory.appendingPathComponent("compact.png"))
        }
    }
}

private struct CompanionLiveGallery: View {
    @State private var mood = ActivityHub.Mood.idle
    var body: some View {
        VStack(spacing: 16) {
            Text("Маскоты · 2D").font(.system(size: 24, weight: .semibold))
            Text("Проведите курсором и нажмите на персонажа").foregroundStyle(.secondary)
            Picker("Состояние", selection: $mood) {
                Text("Спокойствие").tag(ActivityHub.Mood.idle)
                Text("Работа").tag(ActivityHub.Mood.working)
                Text("Радость").tag(ActivityHub.Mood.happy)
                Text("Сон").tag(ActivityHub.Mood.sleeping)
            }.pickerStyle(.segmented).frame(width: 600)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3), spacing: 18) {
                ForEach(Companion.allCases) { member in
                    CompanionLiveCell(member: member, mood: mood)
                }
            }
        }.padding(26).frame(width: 840, height: 760)
            .background(Color(red: 0.035, green: 0.04, blue: 0.055)).preferredColorScheme(.dark)
    }
}

private struct CompanionLiveCell: View {
    let member: Companion
    let mood: ActivityHub.Mood
    @State private var pointer = CGPoint.zero
    var body: some View {
        VStack(spacing: 4) {
            SaturnView(mood: mood, accent: member.color.color, mouse: { pointer }, companion: member, manualCompanion: true)
                .frame(height: 148)
            Text(member.name).font(.headline)
            Text(member.role).font(.caption).foregroundStyle(.secondary)
        }.coordinateSpace(name: "notch")
            .onContinuousHover(coordinateSpace: .named("notch")) { phase in
                switch phase {
                case .active(let point): pointer = point
                case .ended: pointer = CGPoint(x: 120, y: 74)
                }
            }
    }
}
