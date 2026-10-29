import XCTest
import WebKit
import SwiftUI
@testable import Saturn

final class CollaborationTests: XCTestCase {
    @MainActor func fixture() throws -> (Library, SyncCenter, String) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-sync-\(UUID().uuidString)")
        let library = try Library(directory: dir)
        let id = library.createPage(space: library.spaces[0].id, folder: nil, title: "Test", content: content("Initial"))
        library.db.run("DELETE FROM sync_outbox")
        let sync = SyncCenter()
        sync.attach(library: library, profile: "test", auth: { nil })
        return (library, sync, id)
    }
    func content(_ text: String) -> String {
        let bytes = try! JSONSerialization.data(withJSONObject: ["blocks": [["id": "paragraph", "type": "paragraph", "data": ["text": text]]]], options: [.sortedKeys])
        return String(decoding: bytes, as: UTF8.self)
    }
    @MainActor func remote(_ library: Library, _ id: String, _ text: String) -> [String: Any] {
        ["id": id, "spaceId": library.page(id)!.spaceId, "folderId": NSNull(), "title": "Test", "icon": "", "cover": "", "sort": 1.0,
         "content": content(text), "created": 1_000.0, "updated": Date().timeIntervalSince1970 * 1000]
    }
    @MainActor func waitUntil(_ condition: () async throws -> Bool) async throws {
        for _ in 0..<150 {
            if try await condition() { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTFail("Editor condition timed out")
    }
    @MainActor func testOpenWKEditorReceivesRemoteAndProtectsTyping() async throws {
        let (library, sync, id) = try fixture()
        let editor = EditorController()
        editor.webView.frame = NSRect(x: 0, y: 0, width: 900, height: 700)
        editor.open(id, library: library, accent: .blue)
        try await waitUntil { (try? await editor.webView.evaluateJavaScript("document.querySelector('.ce-paragraph')?.textContent")) as? String == "Initial" }
        try await waitUntil { (try? await editor.webView.evaluateJavaScript("var ok=window.saturn.prepareRemote(); if(ok) window.saturn.cancelRemote(); ok")) as? Bool == true }
        try await sync.apply(["pages": [remote(library, id, "Remote")]], token: "test")
        try await waitUntil { (try? await editor.webView.evaluateJavaScript("document.querySelector('.ce-paragraph')?.textContent")) as? String == "Remote" }
        try await waitUntil { (try? await editor.webView.evaluateJavaScript("!document.body.inert && !!window.saturn")) as? Bool == true }
        XCTAssertEqual(library.content(of: id), content("Remote"))
        _ = try await editor.webView.evaluateJavaScript("var p=document.querySelector('.ce-paragraph'); p.textContent='Local typing'; p.dispatchEvent(new InputEvent('input',{bubbles:true}));")
        try await sync.apply(["pages": [remote(library, id, "Other client")]], token: "test")
        let text = try await editor.webView.evaluateJavaScript("document.querySelector('.ce-paragraph').textContent") as? String
        XCTAssertEqual(text, "Local typing")
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_page_remote WHERE id = ?", [id]), 1)
        try await waitUntil { library.content(of: id).contains("Local typing") }
        // A conflict in one page must preserve the DOM, database and the pending remote version.
        sync.transport = { _, _, _ in throw AccountAPI.Failure(message: "Conflict", status: 409) }
        try await waitUntil { library.db.scalar("SELECT COUNT(*) FROM sync_editor_pending WHERE id = ?", [id]) == 0 }
        try await sync.push("test")
        XCTAssertNotNil(sync.pageErrors[id])
        XCTAssertTrue(library.content(of: id).contains("Local typing"))
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [id]), 1)
    }
    @MainActor func testDeferredRemoteSurvivesRestartAndDoesNotAdvanceBase() async throws {
        let (library, sync, id) = try fixture()
        try await sync.apply(["pages": [remote(library, id, "Base")]], token: "test")
        library.prepareRemoteEditors[id] = { false }
        try await sync.apply(["pages": [remote(library, id, "New")]], token: "test")
        XCTAssertEqual(library.content(of: id), content("Base"))
        let base = library.db.query("SELECT data FROM sync_page_base WHERE id = ?", [id]) { $0.text(0) }.first!
        XCTAssertTrue(base.contains("Base"))
        let reopened = try Library(directory: library.directory), next = SyncCenter()
        next.attach(library: reopened, profile: "test", auth: { nil })
        try await next.apply([:], token: "test")
        XCTAssertEqual(reopened.content(of: id), content("New"))
        XCTAssertEqual(reopened.db.scalar("SELECT COUNT(*) FROM sync_page_remote"), 0)
    }
    @MainActor func testConflictDoesNotBlockAnotherPageAndOfflineRetainsOutbox() async throws {
        let (library, sync, id) = try fixture()
        let second = library.createPage(space: library.spaces[0].id, folder: nil, title: "Other", content: content("Other"))
        library.db.run("DELETE FROM sync_outbox")
        try await sync.apply(["pages": [remote(library, id, "Base"), remote(library, second, "Base")]], token: "test")
        library.saveContent(id, content("Conflict")); library.saveContent(second, content("Saved"))
        sync.transport = { _, path, body in
            if path.contains(id) { throw AccountAPI.Failure(message: "Conflict", status: 409) }
            var value = body!["patch"] as! [String: Any]; value["id"] = second; return value
        }
        try await waitUntil { library.db.scalar("SELECT COUNT(*) FROM sync_editor_pending WHERE id = ?", [id]) == 0 }
        try await sync.push("test")
        XCTAssertNotNil(sync.pageErrors[id])
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [second]), 0)
        sync.transport = { _, _, _ in throw AccountAPI.Failure(message: "Offline", status: 0) }
        library.saveContent(second, content("Offline"))
        do { try await sync.push("test"); XCTFail("Expected offline") } catch {}
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [second]), 1)
        sync.transport = { _, path, body in
            if path.contains(id) { throw AccountAPI.Failure(message: "Conflict", status: 409) }
            var value = body!["patch"] as! [String: Any]; value["id"] = second; return value
        }
        try await sync.push("test")
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [second]), 0)
        XCTAssertEqual(library.content(of: second), content("Offline"))
    }
}

extension CollaborationTests {
    @MainActor func testTwoWKClientsAgainstHTTPServerWithReconnect() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let process = Process(), pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["node", "test/fixtures/native-collab-server.ts"]
        process.currentDirectoryURL = root.appendingPathComponent("saturnadmin")
        process.standardOutput = pipe
        try process.run()
        defer { process.terminate(); process.waitUntilExit() }
        let config = try JSONSerialization.jsonObject(with: pipe.fileHandleForReading.availableData) as! [String: Any]
        let url = URL(string: config["url"] as! String)!, tokens = config["tokens"] as! [String]
        func request(_ client: Int, _ method: String, _ path: String, _ body: [String: Any]? = nil) async throws -> [String: Any] {
            var req = URLRequest(url: URL(string: path, relativeTo: url)!, timeoutInterval: 10)
            req.httpMethod = method
            req.setValue("Bearer \(tokens[client])", forHTTPHeaderField: "Authorization")
            req.setValue("macos", forHTTPHeaderField: "X-Saturn-Platform")
            if let body { req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.httpBody = try JSONSerialization.data(withJSONObject: body) }
            let (data, response) = try await URLSession.shared.data(for: req)
            let result = try JSONSerialization.jsonObject(with: data) as! [String: Any]
            let status = (response as! HTTPURLResponse).statusCode
            guard (200..<300).contains(status) else { throw AccountAPI.Failure(message: result["error"] as? String ?? "HTTP", status: status) }
            return result
        }
        let (la, sa, _) = try fixture(), (lb, sb, _) = try fixture()
        sb.attach(library: lb, profile: "test", auth: { SyncCenter.Auth(token: tokens[1], user: "native-b") }, startAutomatically: false)
        let id = "native-shared"
        try await sa.apply(request(0, "GET", "v1/w/changes?since=0"), token: tokens[0])
        try await sb.apply(request(1, "GET", "v1/w/changes?since=0"), token: tokens[1])
        var offline = false
        sa.transport = { method, path, body in try await request(0, method, path, body) }
        sb.transport = { method, path, body in
            if offline { throw AccountAPI.Failure(message: "Offline", status: 0) }
            return try await request(1, method, path, body)
        }
        let a = EditorController(), b = EditorController()
        for (editor, library) in [(a, la), (b, lb)] {
            editor.webView.frame = NSRect(x: 0, y: 0, width: 900, height: 700)
            editor.open(id, library: library, accent: .blue)
            try await waitUntil { (try? await editor.webView.evaluateJavaScript("var ok=window.saturn?.prepareRemote(); if(ok) window.saturn.cancelRemote(); ok")) as? Bool == true }
        }
        func type(_ editor: EditorController, _ block: Int, _ text: String) async throws {
            // Programmatic DOM edits bypass inert; wait just as a real keyboard user must.
            try await waitUntil { (try? await editor.webView.evaluateJavaScript("var ok=!document.body.inert && window.saturn.prepareRemote(); if(ok) window.saturn.cancelRemote(); ok")) as? Bool == true }
            _ = try await editor.webView.callAsyncJavaScript("const p=document.querySelectorAll('.ce-paragraph')[block]; p.textContent=text; p.dispatchEvent(new InputEvent('input',{bubbles:true})); await window.saturn.flushLocal();", arguments: ["block": block, "text": text], in: nil, contentWorld: .page)
        }
        try await type(a, 0, "Alpha A"); try await type(b, 1, "Beta B")
        async let pushA: Void = sa.push(tokens[0]); async let pushB: Void = sb.push(tokens[1])
        _ = try await (pushA, pushB)
        try await sa.apply(request(0, "GET", "v1/w/changes?since=0"), token: tokens[0])
        try await sb.apply(request(1, "GET", "v1/w/changes?since=0"), token: tokens[1])
        for editor in [a, b] {
            try await waitUntil {
                let text = (try? await editor.webView.evaluateJavaScript("!document.body.inert && document.querySelector('#editor').innerText")) as? String ?? ""
                return text.contains("Alpha A") && text.contains("Beta B")
            }
        }
        offline = true
        try await type(b, 1, "Beta offline")
        do { try await sb.push(tokens[1]); XCTFail("Expected offline") } catch {}
        try await type(a, 0, "Alpha online"); try await sa.push(tokens[0])
        XCTAssertEqual(lb.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [id]), 1)
        offline = false; try await sb.push(tokens[1])
        try await sa.apply(request(0, "GET", "v1/w/changes?since=0"), token: tokens[0])
        try await sb.apply(request(1, "GET", "v1/w/changes?since=0"), token: tokens[1])
        for editor in [a, b] {
            try await waitUntil {
                let text = (try? await editor.webView.evaluateJavaScript("document.querySelector('#editor').innerText")) as? String ?? ""
                return text.contains("Alpha online") && text.contains("Beta offline")
            }
        }
        XCTAssertEqual(la.content(of: id), lb.content(of: id))
        try await type(a, 0, "Conflict A"); try await type(b, 0, "Conflict B")
        try await waitUntil {
            try await sa.push(tokens[0])
            return la.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE id = ?", [id]) == 0
        }
        try await waitUntil {
            try await sb.push(tokens[1])
            return sb.pageErrors[id] != nil
        }
        XCTAssertNotNil(sb.pageErrors[id])
        try await sb.recoverPage(id)
        try await waitUntil {
            try await sb.apply([:], token: tokens[1])
            return (try? await b.webView.evaluateJavaScript("document.querySelector('.ce-paragraph').textContent")) as? String == "Conflict A"
        }
        let snapshot = try await request(1, "GET", "v1/w/changes?since=0")
        let pages = snapshot["pages"] as! [[String: Any]]
        let copies = pages.filter { ($0["title"] as? String)?.contains("восстановленная копия") == true }
        XCTAssertEqual(copies.count, 1)
        XCTAssertTrue((copies.first?["content"] as? String)?.contains("Conflict B") == true)
        XCTAssertNil(sb.pageErrors[id])
    }
}
