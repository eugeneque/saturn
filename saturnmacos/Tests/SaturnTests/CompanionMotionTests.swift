import AppKit
import ImageIO
import SwiftUI
import XCTest
@testable import Saturn

final class CompanionMotionTests: XCTestCase {
    func testSpringHasSameTrajectoryAtDifferentRefreshRates() {
        func simulate(fps: Int) -> CompanionSpring {
            var spring = CompanionSpring(value: -0.3, velocity: 2)
            for _ in 0..<(fps / 2) { spring.advance(to: 1, dt: 1 / Double(fps)) }
            return spring
        }
        let reference = simulate(fps: 120)
        for fps in [30, 60] {
            let result = simulate(fps: fps)
            XCTAssertEqual(result.value, reference.value, accuracy: 0.000001)
            XCTAssertEqual(result.velocity, reference.velocity, accuracy: 0.000001)
        }
        var spring = reference
        spring.advance(to: 1, dt: 4)
        XCTAssertEqual(spring.value, 1, accuracy: 0.000001)
        XCTAssertEqual(spring.velocity, 0, accuracy: 0.000001)
    }

    func testGreetingSettlesAndHandsRetract() {
        let waving = CompanionGreeting.sample(0.4)
        XCTAssertEqual(waving.hand, 1, accuracy: 0.001)
        let end = CompanionGreeting.sample(1)
        XCTAssertEqual(end.hand, 0)
        XCTAssertEqual(end.lift, 0, accuracy: 0.000001)
        XCTAssertEqual(end.squash, 0, accuracy: 0.000001)
        XCTAssertEqual(end.tilt, 0, accuracy: 0.000001)
        var previous = CompanionGreeting.sample(0)
        for i in 1...440 {
            let p = CompanionGreeting.sample(Double(i) / 440)
            XCTAssertLessThan(abs(p.lift - previous.lift), 0.03)
            XCTAssertLessThan(abs(p.squash - previous.squash), 0.06)
            previous = p
        }
    }

    @MainActor func testGreetingYieldsToActionsAndMeetingPrompts() {
        let state = NotchState()
        state.notch = CGSize(width: 185, height: 32)
        state.greet()
        XCTAssertFalse(state.greeting)
        state.appeared = true
        state.greet()
        XCTAssertTrue(state.greeting)
        XCTAssertGreaterThan(state.visibleSize.height, state.collapsedSize.height)
        state.expanded = true
        XCTAssertFalse(state.greeting)
        state.tall = true
        XCTAssertLessThanOrEqual(state.visibleSize.height, NotchState.panelSize.height)
        state.expanded = false
        state.prompt = true
        XCTAssertFalse(state.greeting)
        state.finishGreeting()
        state.greet()
        XCTAssertNil(state.greetingStarted)
        state.prompt = false
        state.draggingFile = true
        state.greet()
        XCTAssertNil(state.greetingStarted)
    }

    @MainActor func testCompanionScenesRender() async throws {
        let output = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("build/companion-review")
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        let scenes = ["greeting", "idle", "music", "paused", "busy-music", "video", "meeting", "drop", "collapsed"]
        for scene in scenes {
            let board = NSPasteboard.withUniqueName()
            defer { board.releaseGlobally() }
            let clipboard = ClipboardShelf(pasteboard: board)
            let state = NotchState()
            state.appeared = true
            state.notch = CGSize(width: 185, height: 32)
            state.expanded = scene != "collapsed" && scene != "greeting"
            state.mouse = CGPoint(x: 400, y: 130)
            state.tall = scene == "busy-music"
            if scene == "greeting" { state.greet(at: Date().addingTimeInterval(-1.6)) }
            if scene == "drop" { state.draggingFile = true }
            let hasTrack = ["music", "paused", "busy-music", "video"].contains(scene)
            let track = hasTrack ? NowPlaying(title: "Weightless", artist: "Marconi Union", album: "Ambient Transmissions",
                duration: 489, elapsed: 142, stamp: Date(), rate: 1, playing: scene != "paused",
                app: scene == "video" ? "Safari" : "Apple Music", bundleID: nil,
                kind: scene == "video" ? .browser : .apple, artworkID: nil) : nil
            if hasTrack {
                board.clearContents()
                board.setString("Идея: собрать маленькую коллекцию хороших моментов", forType: .string)
                clipboard.poll()
            }
            let view = NotchView(openMain: {}, isPreview: true)
                .environmentObject(state).environmentObject(clipboard).environmentObject(Workspace())
                .environmentObject(ActivityHub(previewMood: scene == "busy-music" ? .working : .idle, recent: []))
                .environmentObject(MusicHub(preview: track))
                .environmentObject(MeetingRecorder(preview: scene == "meeting" ? .offer : .idle))
                .frame(width: NotchState.panelSize.width, height: NotchState.panelSize.height)
                .background(Color(red: 0.15, green: 0.16, blue: 0.19))
            let host = NSHostingView(rootView: view)
            let window = NSWindow(contentRect: CGRect(origin: .zero, size: NotchState.panelSize),
                                  styleMask: [.borderless], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentView = host
            host.frame = CGRect(origin: .zero, size: NotchState.panelSize)
            try await Task.sleep(for: .milliseconds(120))
            host.layoutSubtreeIfNeeded()
            host.displayIfNeeded()
            let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
            host.cacheDisplay(in: host.bounds, to: bitmap)
            let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
            XCTAssertGreaterThan(png.count, 1000)
            try png.write(to: output.appendingPathComponent(scene + ".png"))
            if scene == "greeting", ProcessInfo.processInfo.environment["SATURN_CAPTURE_COMPANION"] == "1" {
                let gif = try XCTUnwrap(CGImageDestinationCreateWithURL(
                    output.appendingPathComponent("greeting.gif") as CFURL, "com.compuserve.gif" as CFString, 110, nil))
                CGImageDestinationSetProperties(gif, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
                state.finishGreeting()
                try await Task.sleep(for: .milliseconds(100))
                withAnimation(NotchMotion.open) { state.greet() }
                let started = Date()
                var closed = false
                for _ in 0..<110 {
                    try await Task.sleep(for: .milliseconds(50))
                    if !closed && Date().timeIntervalSince(started) > CompanionGreeting.duration {
                        withAnimation(NotchMotion.close) { state.finishGreeting() }
                        closed = true
                    }
                    host.layoutSubtreeIfNeeded()
                    host.displayIfNeeded()
                    let frame = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
                    host.cacheDisplay(in: host.bounds, to: frame)
                    let image = try XCTUnwrap(frame.cgImage)
                    let cropped = try XCTUnwrap(image.cropping(to: CGRect(x: 0, y: 0, width: image.width, height: min(440, image.height))))
                    CGImageDestinationAddImage(gif, cropped, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.06]] as CFDictionary)
                }
                XCTAssertTrue(CGImageDestinationFinalize(gif))
            }
            window.close()
        }
    }
}
