import XCTest
@testable import Saturn

final class WorkFieldsTests: XCTestCase {
    private let config = """
    {"fields":[{"id":"os","name":"ОС","kind":"list","options":["iOS","Android"],"types":["defect"],"required":true},
               {"id":"est","name":"Оценка","kind":"number"},
               {"id":"tpl","name":"Только в шаблоне","kind":"text","templates":["t1"]}],
     "versions":[{"id":"v1","name":"1.0","status":"open"},{"id":"v0","name":"0.9","status":"closed"}],
     "categories":[{"id":"c1","name":"Бэкенд"}],"templates":[{"id":"t1","name":"Баг-репорт"}],
     "typeConfig":{"defect":{"required":["versionId"]}}}
    """

    func testFieldsByTypeAndTemplate() {
        let p = WorkItems.Project(config)
        XCTAssertEqual(WorkItems.fields(p, type: "defect", template: nil).map(\.id), ["os", "est"])
        XCTAssertEqual(WorkItems.fields(p, type: "task", template: nil).map(\.id), ["est"])
        XCTAssertEqual(WorkItems.fields(p, type: "task", template: "t1").map(\.id), ["est", "tpl"])
        XCTAssertEqual(WorkItems.required(p, type: "defect"), ["versionId"])
        XCTAssertEqual(WorkItems.version(p, "v1")?["name"] as? String, "1.0")
    }

    func testTaskKeepsFieldsVersionAndCategory() {
        var t = TaskItem(id: "t", json: ["title": "x", "versionId": "v1", "categoryId": "c1", "templateId": "t1", "fields": ["os": "iOS", "est": 3]], sort: 0)
        XCTAssertEqual(t.fields["os"] as? String, "iOS")
        t.fields["est"] = 5
        t.fields.removeValue(forKey: "os")
        t.versionId = nil
        let back = TaskItem(id: "t", json: t.json, sort: 0)
        XCTAssertEqual((back.fields["est"] as? NSNumber)?.intValue, 5)
        XCTAssertNil(back.fields["os"])
        XCTAssertNil(back.versionId)
        XCTAssertEqual(back.categoryId, "c1")
        XCTAssertEqual(back.templateId, "t1")
    }

    func testFieldHistoryText() {
        let p = WorkItems.Project(config)
        let a = WorkItems.fieldEvent(field: "fields.os", from: "iOS", to: "Android", p, members: [])
        XCTAssertEqual(a.name, "ОС"); XCTAssertEqual(a.from, "iOS"); XCTAssertEqual(a.to, "Android")
        let b = WorkItems.fieldEvent(field: "versionId", from: nil, to: "v1", p, members: [])
        XCTAssertEqual(b.name, "Версия"); XCTAssertEqual(b.to, "1.0")
        let raw: [String: Any] = ["history": [["id": "e", "type": "field", "field": "fields.est", "from": 2, "to": 3, "at": 1_700_000_000_000, "by": ["name": "А"]]]]
        let t = TaskItem(id: "t", json: raw, sort: 0)
        XCTAssertEqual(TaskHistory.describe(t.history[0], members: [], project: p).title, "«Оценка»: 2 → 3")
    }
}
