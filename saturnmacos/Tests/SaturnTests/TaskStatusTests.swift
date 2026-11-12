import XCTest
@testable import Saturn

final class TaskStatusTests: XCTestCase {
    func testTransitionsFollowTaskPath() {
        XCTAssertTrue(TaskItem.canMove("todo", to: "progress"))
        XCTAssertFalse(TaskItem.canMove("todo", to: "done"))
        for to in ["done", "error", "failed", "rejected"] { XCTAssertTrue(TaskItem.canMove("progress", to: to)) }
        XCTAssertTrue(TaskItem.canMove("error", to: "progress"))
        XCTAssertFalse(TaskItem.canMove("error", to: "done"))
        XCTAssertTrue(TaskItem.canMove("rejected", to: "todo"))
    }

    func testParsesNewStatusesAndServerHistory() {
        let json: [String: Any] = [
            "title": "Падает вход", "status": "rejected", "done": false,
            "history": [
                ["id": "a", "type": "created", "at": 1_700_000_000_000, "by": ["id": "u1", "name": "Анна"]],
                ["id": "b", "type": "status", "from": "progress", "to": "rejected", "at": 1_700_000_100_000, "by": ["name": "Анна"]],
                ["id": "c", "type": "comment", "text": "Дубль", "at": 1_700_000_200_000, "by": ["name": "Иван"]],
            ],
        ]
        var t = TaskItem(id: "t1", json: json, sort: 0)
        XCTAssertEqual(t.status, "rejected")
        XCTAssertTrue(t.closed)
        XCTAssertFalse(t.done)
        XCTAssertEqual(t.history.map(\.type), ["created", "status", "comment"])
        XCTAssertEqual(t.history[2].by, "Иван")
        XCTAssertEqual(TaskHistory.describe(t.history[1], members: []).title, "Отклонено")
        // История переживает локальное сохранение, неизвестный статус сводится к очереди.
        XCTAssertEqual(TaskItem(id: "t1", json: t.json, sort: 0).history.count, 3)
        t.status = "unknown"
        XCTAssertEqual(TaskItem(id: "t1", json: t.json, sort: 0).status, "todo")
    }
}
