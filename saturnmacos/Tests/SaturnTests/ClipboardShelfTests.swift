import XCTest
import AppKit
import SwiftUI
@testable import Saturn

final class ClipboardShelfTests: XCTestCase {
    @MainActor func testCopyHistoryConsumeAndExpiry() {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let shelf = ClipboardShelf(pasteboard: board)
        let now = Date()
        func write(_ text: String) {
            board.clearContents(); board.setString(text, forType: .string)
            shelf.poll(now: now)
        }
        write("first"); write("second"); write("first")
        XCTAssertEqual(shelf.clips.map(\.text), ["first", "second"])
        shelf.consume("first")
        shelf.poll(now: now)
        XCTAssertEqual(shelf.clips.map(\.text), ["second"])
        XCTAssertEqual(board.string(forType: .string), "first")
        shelf.copy(shelf.clips[0])
        shelf.poll(now: now)
        XCTAssertEqual(shelf.clips.count, 1)
        XCTAssertEqual(board.string(forType: .string), "second")
        shelf.expire(now: now.addingTimeInterval(ClipboardShelf.lifetime))
        XCTAssertTrue(shelf.clips.isEmpty)
    }

    @MainActor func testSensitiveAndExistingClipboardAreNotImported() {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        board.clearContents()
        board.setString("before launch", forType: .string)
        let shelf = ClipboardShelf(pasteboard: board)
        shelf.poll()
        XCTAssertTrue(shelf.clips.isEmpty)
        board.clearContents()
        board.setString("secret", forType: .string)
        board.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
        shelf.poll()
        XCTAssertTrue(shelf.clips.isEmpty)
        for i in 0..<25 {
            board.clearContents(); board.setString("phrase \(i)", forType: .string)
            shelf.poll()
        }
        XCTAssertEqual(shelf.clips.count, 20)
        XCTAssertEqual(shelf.clips.first?.text, "phrase 24")
    }

    @MainActor func testFilesExpireWithoutDeletingOriginals() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("hello".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let shelf = ClipboardShelf(pasteboard: .withUniqueName())
        let now = Date()
        shelf.add([url, url], now: now)
        XCTAssertEqual(shelf.files.count, 1)
        shelf.expire(now: now.addingTimeInterval(ClipboardShelf.lifetime))
        XCTAssertTrue(shelf.files.isEmpty)
        XCTAssertEqual(try String(contentsOf: url), "hello")
        shelf.add([url.appendingPathComponent("missing")])
        XCTAssertNotNil(shelf.error)
    }

    @MainActor func testPanelContainsExpandedShelfAndNotifications() {
        let state = NotchState()
        state.appeared = true; state.expanded = true; state.tall = true
        XCTAssertLessThanOrEqual(state.visibleSize.height, NotchState.panelSize.height)
        state.expanded = false; state.prompt = true
        let before = state.visibleSize.height
        state.clipboardVisible = true
        XCTAssertEqual(state.visibleSize.height, before + NotchState.bannerHeight)
    }
    @MainActor func testShelfRendering() async throws {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let clipboard = ClipboardShelf(pasteboard: board)
        board.clearContents()
        board.setString("Идея для проекта: сохранить мысль и вставить в документ", forType: .string)
        clipboard.poll()
        XCTAssertEqual(clipboard.clips.count, 1)
        for mode in ["collapsed", "expanded", "drop"] {
            let state = NotchState()
            state.appeared = true
            state.notch = CGSize(width: 185, height: 32)
            state.expanded = mode != "collapsed"
            state.clipboardVisible = true
            state.draggingFile = mode == "drop"
            let view = NotchView(openMain: {})
                .environmentObject(state).environmentObject(clipboard)
                .environmentObject(Workspace())
                .environmentObject(ActivityHub(previewMood: .idle, recent: []))
                .environmentObject(MusicHub(preview: nil))
                .environmentObject(MeetingRecorder(preview: .idle))
                .frame(width: NotchState.panelSize.width, height: NotchState.panelSize.height)
            let host = NSHostingView(rootView: view)
            let window = NSWindow(contentRect: NSRect(origin: .zero, size: NotchState.panelSize),
                                  styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = host
            host.frame = NSRect(origin: .zero, size: NotchState.panelSize)
            try await Task.sleep(for: .milliseconds(100))
            host.layoutSubtreeIfNeeded()
            host.displayIfNeeded()
            let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
            host.cacheDisplay(in: host.bounds, to: bitmap)
            let data = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
            try data.write(to: URL(fileURLWithPath: "/tmp/saturn-clipboard-\(mode).png"))
        }
    }

    @MainActor func testFileDropProviderLoadsURL() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
        try Data("drop".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let shelf = ClipboardShelf(pasteboard: board)
        defer { shelf.clear() }
        let provider = try XCTUnwrap(NSItemProvider(contentsOf: url))
        XCTAssertTrue(shelf.accept([provider]))
        for _ in 0..<50 where shelf.files.isEmpty {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertEqual(shelf.files.first?.url, url)
        XCTAssertFalse(shelf.accept([NSItemProvider(object: "plain text" as NSString)]))
    }

    @MainActor func testMouseTrackingContinuesDuringNativeDragSession() {
        var ticks = 0
        let timer = NotchController.trackingTimer { ticks += 1 }
        defer { timer.invalidate() }
        let deadline = Date().addingTimeInterval(0.15)
        while ticks == 0 && Date() < deadline {
            RunLoop.main.run(mode: .eventTracking, before: deadline)
        }
        XCTAssertGreaterThan(ticks, 0, "The panel must update hit testing while Finder owns a drag session")
    }

}
