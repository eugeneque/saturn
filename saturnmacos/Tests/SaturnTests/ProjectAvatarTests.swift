import XCTest
@testable import Saturn

final class ProjectAvatarTests: XCTestCase {
    @MainActor func testAvatarPersistenceAndSync() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let library = try Library(directory: dir)
        let space = library.spaces[0].id
        let id = library.createProject(space: space, name: "Avatar", code: "AV")
        let sync = SyncCenter()
        sync.attach(library: library, profile: "avatar-test", auth: { nil }, startAutomatically: false)
        library.db.run("DELETE FROM sync_outbox")
        library.setProjectAvatar(id, icon: "🚀")
        XCTAssertEqual(try Library(directory: dir).folder(id)?.icon, "🚀")
        var sent: [String: Any] = [:]
        sync.transport = { _, _, body in
            let ops = body?["ops"] as? [[String: Any]] ?? []
            sent = ops.first { $0["id"] as? String == id }?["data"] as? [String: Any] ?? [:]
            return [:]
        }
        try await sync.push("test")
        XCTAssertEqual(sent["icon"] as? String, "🚀")
        XCTAssertEqual(sent["iconImage"] as? String, "")
        let svg = "data:image/svg+xml;base64," + Data("<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'><rect width='20' height='20' fill='red'/></svg>".utf8).base64EncodedString()
        XCTAssertNotNil(SpaceBadge.image(svg))
        _ = try await sync.apply(["records": [["kind": "folder", "id": id, "spaceId": space, "name": "Avatar", "type": "project", "code": "AV", "icon": "", "iconImage": svg]]], token: "test")
        XCTAssertEqual(library.folder(id)?.iconImage, svg)
        XCTAssertEqual(try Library(directory: dir).folder(id)?.iconImage, svg)
        library.setProjectAvatar(id)
        try await sync.push("test")
        XCTAssertEqual(sent["icon"] as? String, "")
        XCTAssertEqual(sent["iconImage"] as? String, "")
        XCTAssertEqual(library.folder(id)?.iconImage, "")
    }
}
