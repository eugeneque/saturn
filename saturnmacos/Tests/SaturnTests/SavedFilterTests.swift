import XCTest
@testable import Saturn

final class SavedFilterTests: XCTestCase {
    private let view: [String: Any] = [
        "id": "v1", "name": "Мои ошибки", "query": "вход", "sort": "priority",
        "filters": ["types": ["defect"], "statuses": ["new", "progress"], "priorities": ["high"], "tag": "#ios", "assignee": "me",
                    "from": "2026-11-01", "until": "", "extra": ["done": "open", "fields.f1": "Android", "version": ""], "shown": ["version"]],
    ]

    func testReadsWebFilterAndKeepsUnknownConditions() {
        let f = TaskFilter(view: view, me: "u1")
        XCTAssertEqual(f.query, "вход")
        XCTAssertEqual(f.sort, "priority")
        XCTAssertEqual(f.types, ["defect"])
        XCTAssertEqual(f.statuses, ["new", "progress"])
        XCTAssertEqual(f.tag, "ios")
        XCTAssertEqual(f.assignee, "u1")
        XCTAssertEqual(f.state, "open")
        XCTAssertTrue(f.webOnly)
        let out = f.conditions["filters"] as! [String: Any]
        let extra = out["extra"] as! [String: Any]
        XCTAssertEqual(extra["fields.f1"] as? String, "Android")
        XCTAssertEqual(extra["done"] as? String, "open")
        XCTAssertNil(extra["version"])
        XCTAssertEqual(out["shown"] as? [String], ["version"])
    }

    func testAppliesTagAndPeriod() {
        var a = TaskItem(id: "a", title: "Вход падает"); a.tags = ["#ios"]; a.created = ISO8601DateFormatter().date(from: "2026-11-10T10:00:00Z")!
        var b = TaskItem(id: "b", title: "Вход медленный"); b.tags = ["android"]; b.created = a.created
        var c = TaskItem(id: "c", title: "Вход старый"); c.tags = ["ios"]; c.created = ISO8601DateFormatter().date(from: "2026-10-01T10:00:00Z")!
        var f = TaskFilter(); f.tag = "ios"; f.from = "2026-11-01"
        XCTAssertEqual(f.apply([a, b, c], project: WorkItems.Project(""), me: nil, key: { _ in "" }).map(\.id), ["a"])
    }

    func testEmptyFilterIsInactive() {
        XCTAssertFalse(TaskFilter().active)
        XCTAssertEqual(TaskFilter(view: ["filters": ["extra": ["version": ""]]], me: nil), TaskFilter())
    }
}
