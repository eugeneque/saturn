import XCTest
@testable import Saturn

final class WikiTests: XCTestCase {
    func testPageRoundTripAndLinks() {
        let raw: [String: Any] = [
            "id": "p1", "wikiId": "w1", "spaceId": "s1", "projectId": "pr", "parentId": NSNull(), "title": "Начало", "summary": "Кратко",
            "tags": ["Основы"], "updatedBy": ["id": "u", "name": "Анна"],
            "blocks": [
                ["id": "b1", "type": "text", "text": "См. [FAQ](wiki:p2) и **важное**"],
                ["id": "b2", "type": "faq", "title": "Вопросы", "items": [["id": "q", "q": "Кто?", "a": "Мы, см. [ещё](wiki:p3)"]]],
                ["id": "b3", "type": "cards", "title": "", "pages": ["p4"]],
                ["id": "b4", "type": "table", "rows": [["A", "B"], ["1", "[x](wiki:p5)"]], "header": true, "caption": ""],
            ],
        ]
        let p = WikiPage(raw)
        XCTAssertEqual(p.links, ["p2", "p3", "p4", "p5"])
        XCTAssertEqual(p.updatedBy, "Анна")
        XCTAssertTrue(p.plain.contains("См. FAQ и важное"))
        let back = WikiPage(p.data.merging(["id": "p1"]) { a, _ in a })
        XCTAssertEqual(back.blocks, p.blocks)
        XCTAssertEqual(back.blocks[1].faq.first?.a, "Мы, см. [ещё](wiki:p3)")
        XCTAssertEqual(p.data["parentId"] as? NSNull, NSNull())
    }

    func testConvertBlocks() {
        var b = WikiBlock(type: "text"); b.text = "раз\nдва"
        XCTAssertEqual(b.converted(to: "bullets").items, ["раз", "два"])
        XCTAssertEqual(b.converted(to: "bullets").converted(to: "h2").text, "раз два")
        XCTAssertEqual(b.converted(to: "h2").id, b.id)
    }

    func testInlineMarkupKeepsWikiLinks() {
        let a = wikiInline("**Ж** и [стр](wiki:abc-1)")
        XCTAssertEqual(String(a.characters), "Ж и стр")
        XCTAssertTrue(a.runs.contains { $0.link?.absoluteString == "wiki:abc-1" })
    }
}
