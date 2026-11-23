import XCTest
@testable import Saturn

final class TaskStatusTests: XCTestCase {
    private func task(_ status: String, type: String = "task") -> TaskItem {
        var t = TaskItem(id: "t", title: "x"); t.status = status; t.type = type; return t
    }

    func testTransitionsFollowTypePath() {
        let moves = { (s: String, type: String) in WorkItems.transitions(self.task(s, type: type), nil).map(\.to) }
        XCTAssertEqual(moves("todo", "task"), ["progress"])
        XCTAssertEqual(Set(moves("progress", "task")), ["done", "error", "failed", "rejected", "todo"])
        XCTAssertEqual(moves("error", "task"), ["progress"])
        XCTAssertEqual(moves("new", "defect"), ["progress", "rejected"])
        XCTAssertEqual(moves("fixed", "defect"), ["verified", "progress"])
        XCTAssertEqual(WorkItems.initial("requirement", nil), "draft")
        XCTAssertEqual(WorkItems.statusTitle("error", type: "testrun", nil), "Провален")
        XCTAssertEqual(TasksView.column(of: "review", nil), "progress")
        XCTAssertEqual(TasksView.column(of: "verified", nil), "done")
        XCTAssertEqual(TasksView.column(of: "rejected", nil), "closed")
    }

    func testCustomWorkflowStatusesAndRoles() {
        let config = """
        {"customTypes":[{"id":"t1","name":"Макет","icon":"palette","color":"#D6409F","workflow":"w1"}],
         "statuses":[{"id":"s-qa","name":"На проверке","color":"#4DA8FF","cat":"active"},{"id":"s-ok","name":"Принят","color":"#30D158","cat":"done"}],
         "workflows":[{"id":"w1","name":"Дизайн","initial":"todo","statuses":["todo","s-qa","s-ok"],
                       "transitions":{"todo":["s-qa"],"s-qa":["s-ok","todo"]},"transitionRoles":{"s-qa":{"s-ok":["r1"]}},"stageRoles":{"s-qa":["r1"]}}],
         "roles":[{"id":"r1","name":"Тестировщики","members":["u2"]}],"types":["task","t1"]}
        """
        let p = WorkItems.Project(config)
        XCTAssertEqual(WorkItems.enabledTypes(p), ["task", "t1"])
        XCTAssertEqual(WorkItems.typeMeta("t1", p).title, "Макет")
        XCTAssertEqual(WorkItems.statusMeta("s-ok", p).cat, "done")
        var t = task("s-qa", type: "t1")
        XCTAssertEqual(WorkItems.transitions(t, p).map(\.to), ["s-ok", "todo"])
        XCTAssertFalse(WorkItems.moveBlock(t, to: "s-ok", p, me: "u1", manager: false).isEmpty)
        XCTAssertTrue(WorkItems.moveBlock(t, to: "s-ok", p, me: "u2", manager: false).isEmpty)
        XCTAssertTrue(WorkItems.moveBlock(t, to: "s-ok", p, me: "u1", manager: true).isEmpty)
        XCTAssertEqual(WorkItems.stageRoles("t1", status: "s-qa", p).count, 1)
        // Статус вне пути — можно перейти в любой статус пути.
        t.status = "progress"
        XCTAssertEqual(WorkItems.transitions(t, p).map(\.to), ["todo", "s-qa", "s-ok"])
    }

    func testHierarchy() {
        XCTAssertNil(WorkItems.hierarchyError(parent: "epic", child: "story"))
        XCTAssertNil(WorkItems.hierarchyError(parent: "story", child: "defect"))
        XCTAssertNil(WorkItems.hierarchyError(parent: "task", child: "subtask"))
        XCTAssertNotNil(WorkItems.hierarchyError(parent: "epic", child: "task"))
        XCTAssertNotNil(WorkItems.hierarchyError(parent: "subtask", child: "subtask"))
        XCTAssertNotNil(WorkItems.hierarchyError(parent: "story", child: "epic"))
    }

    func testKeepsWebFieldsAndCustomStatus() {
        let json: [String: Any] = [
            "title": "Падает вход", "status": "s-qa", "type": "defect", "parentId": "p1", "start": 1_700_000_000_000,
            "relations": [["type": "blocks", "to": "t9"]], "fields": ["f1": "iOS"], "versionId": "v2", "templateId": "tp",
            "history": [
                ["id": "a", "type": "created", "at": 1_700_000_000_000, "by": ["id": "u1", "name": "Анна"]],
                ["id": "b", "type": "status", "from": "progress", "to": "rejected", "at": 1_700_000_100_000, "by": ["name": "Анна"]],
            ],
        ]
        var t = TaskItem(id: "t1", json: json, sort: 0)
        XCTAssertEqual(t.status, "s-qa")
        XCTAssertEqual(t.type, "defect")
        XCTAssertEqual(t.parentId, "p1")
        XCTAssertEqual(t.relations, [.init(type: "blocks", to: "t9")])
        XCTAssertEqual(TaskHistory.describe(t.history[1], members: []).title, "Отклонено")
        t.title = "Падает вход на iOS"
        let out = t.json
        XCTAssertEqual(out["status"] as? String, "s-qa")
        XCTAssertEqual((out["fields"] as? [String: String])?["f1"], "iOS")
        XCTAssertEqual(out["versionId"] as? String, "v2")
        XCTAssertEqual(out["templateId"] as? String, "tp")
        XCTAssertEqual(((out["history"] as? [[String: Any]])?.first?["by"] as? [String: Any])?["id"] as? String, "u1")
        XCTAssertEqual(TaskItem(id: "t1", json: out, sort: 0).title, "Падает вход на iOS")
    }

    func testClosedByCategory() {
        var t = TaskItem(id: "t1", json: ["status": "rejected"], sort: 0)
        XCTAssertTrue(t.closed); XCTAssertFalse(t.done)
        t = TaskItem(id: "t1", json: ["status": "verified"], sort: 0)
        XCTAssertTrue(t.done)
        t = TaskItem(id: "t1", json: ["done": true], sort: 0)
        XCTAssertEqual(t.status, "done")
    }

    /// Повторная правка задачи, пока прошлая ещё в очереди синхронизации, должна сохраняться.
    @MainActor
    func testRepeatedSaveWhileOutboxPending() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("saturn-task-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let library = try Library(directory: dir)
        var t = library.createTask(TaskItem(id: "t1", title: "Первое"))
        t.title = "Второе"; library.saveTask(t)
        t.title = "Третье"; t.start = Date(timeIntervalSince1970: 1_800_000_000); library.saveTask(t)
        XCTAssertEqual(library.task("t1")?.title, "Третье")
        XCTAssertNotNil(library.task("t1")?.start)
        XCTAssertEqual(library.db.scalar("SELECT COUNT(*) FROM sync_outbox WHERE kind = 'task' AND id = 't1'"), 1)
    }
}
