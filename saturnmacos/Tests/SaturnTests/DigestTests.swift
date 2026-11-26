import XCTest
@testable import Saturn

@MainActor
final class DigestTests: XCTestCase {
    private var calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 0)!
        return c
    }()

    private func message(_ id: Int64, _ date: Date, body: String = "Текст") -> DigestMailItem {
        DigestMailItem(id: id, from: "Отправитель", subject: "Тема", body: body, date: date)
    }

    func testTodayUsesLocalCalendarDayAndSortsNewestFirst() {
        let noon = Date(timeIntervalSince1970: 1_800_000_000)
        let start = calendar.startOfDay(for: noon)
        let items = [
            message(1, start.addingTimeInterval(-1)),
            message(2, start.addingTimeInterval(3600)),
            message(3, start.addingTimeInterval(7200)),
            message(4, calendar.date(byAdding: .day, value: 1, to: start)!),
        ]
        XCTAssertEqual(DigestCenter.today(items, now: noon, calendar: calendar).map(\.id), [3, 2])
        XCTAssertTrue(DigestCenter.today([], now: noon, calendar: calendar).isEmpty)
    }

    func testMailKeyChangesOnlyWithTodaysMessageSet() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let first = [message(10, now), message(20, now)]
        XCTAssertEqual(DigestCenter.mailKey(first), "10,20")
        XCTAssertNotEqual(DigestCenter.mailKey(first), DigestCenter.mailKey(first + [message(30, now)]))
    }

    func testPromptRemovesInvisibleMarkupNoise() {
        XCTAssertEqual(DigestCenter.clean("Доступ&nbsp;активирован&zwnj;\u{200B}  сейчас"), "Доступ активирован сейчас")
    }

    func testPromptKeepsHeadersAndStaysWithinLimit() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let items = (0..<20).map { message(Int64($0), now, body: String(repeating: "слово ", count: 1000)) }
        let prompt = DigestCenter.mailPrompt(items, limit: 5000)
        XCTAssertLessThanOrEqual(prompt.count, 5000)
        XCTAssertTrue(prompt.contains("От: Отправитель"))
        XCTAssertTrue(prompt.contains("Тема: Тема"))
    }
}
