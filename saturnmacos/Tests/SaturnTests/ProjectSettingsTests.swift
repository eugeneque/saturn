import XCTest
@testable import Saturn

@MainActor
final class ProjectSettingsTests: XCTestCase {
    private func draft(_ config: String = "{}") -> ProjectDraft {
        ProjectDraft(Folder(id: "p", spaceId: "s", parentId: nil, name: "P", kind: "project", config: config))
    }

    func testPatchHoldsOnlyChangedKeys() {
        let d = draft(##"{"roles":[{"id":"r1","name":"QA","color":"#1F8A8A","members":[]}],"name":"ignored"}"##)
        XCTAssertFalse(d.dirty)
        d.edit("roles", "r1") { $0["name"] = "Тестеры" }
        XCTAssertEqual(Set(d.patch.keys), ["roles"])
        d.edit("roles", "r1") { $0["name"] = "QA" }
        XCTAssertFalse(d.dirty, "возврат к прежнему значению не должен оставлять правку")
    }

    func testWorkflowFromBuiltinCycleKeepsTransitions() {
        let d = draft()
        let w = d.workflowFrom(type: "task", name: "Копия")
        let sts = w["statuses"] as? [String] ?? []
        XCTAssertTrue(sts.contains("todo") && sts.contains("done"))
        XCTAssertEqual(w["initial"] as? String, "todo")
        let tr = w["transitions"] as? [String: [String]] ?? [:]
        XCTAssertTrue((tr["todo"] ?? []).contains("progress"))
        XCTAssertNotNil((w["id"] as? String)?.range(of: "^[a-z][a-z0-9_-]{0,39}$", options: .regularExpression), "id должен подходить под правило сервера")
    }

    func testTypeWorkflowAndRequiredFields() {
        let d = draft(##"{"workflows":[{"id":"w1","name":"Свой","initial":"todo","statuses":["todo","done"],"transitions":{"todo":["done"]}}],"customTypes":[{"id":"t1","name":"Заявка","icon":"flag","color":"#1F8A8A","workflow":"w1"}]}"##)
        d.setWorkflow(type: "task", "w1")
        XCTAssertEqual(d.workflowOf(type: "task"), "w1")
        XCTAssertEqual(d.workflowUsers("w1").sorted(), ["Задача", "Заявка"])
        d.setWorkflow(type: "task", "")
        XCTAssertEqual(d.workflowOf(type: "task"), "")
        d.setRequired("defect", "versionId")
        d.setRequired("defect", "notes")
        d.setRequired("defect", "notes")
        XCTAssertEqual(d.required("defect"), ["versionId"])
        d.setRestricted("release", true)
        XCTAssertEqual(d.restrictedTypes, ["release"])
        XCTAssertEqual(d.rule("statusOwnerOnly"), false)
    }

    func testMetricConfigRoundTripAndSql() {
        var c = MetricConfig()
        c.metric = "tasks.open"; c.display = "counter"; c.params = ["type": "defect", "assignee": "me", "projectId": "it's"]
        let sql = c.query(me: "u1")
        XCTAssertTrue(sql.contains("t.type = 'defect'") && sql.contains("t.assignee = 'u1'") && sql.contains("t.project_id = 'it''s'") && sql.contains("t.done = 0"), sql)
        let back = MetricConfig(c.json)
        XCTAssertEqual(back, c)
        c.display = "table"
        XCTAssertTrue(c.query(me: "u1").contains("assignee_name"), "таблица задач берёт запрос со строками")
        c.mode = "sql"; c.sql = "  SELECT 1  "
        XCTAssertEqual(c.query(me: "u1"), "SELECT 1")
    }

    func testMetricStyleStaysInsideConfig() {
        var c = MetricConfig(); c.style = "monochrome"
        XCTAssertEqual(Widget(id: "w", kind: .metric, span: 2, config: c.json).style, .monochrome)
        XCTAssertEqual(Widget(id: "w", kind: .metric, span: 2, config: "color").style, .color)
    }

    func testMetricFormatting() {
        XCTAssertEqual(MetricFormat.cell("status", "progress"), "В работе")
        XCTAssertEqual(MetricFormat.cell("priority", "high"), "Высокий")
        XCTAssertEqual(MetricFormat.cell("n", NSNumber(value: 1234)), 1234.formatted(.number.locale(WorkItems.ru)))
        XCTAssertEqual(MetricFormat.cell("due", NSNull()), "—")
    }
}
