import XCTest
@testable import Saturn

final class MeetingGlossaryTests: XCTestCase {
    private let g = Glossary(text: "Кордюкова — HR\nГолубский Андрей\nСтупак\nАлексеенко\nМиртек\nBitrix\nАрсений\nФедосов")

    func testFixesSurnamesBySound() {
        XCTAssertEqual(g.fix("Гардюкова отчитывается"), "Кордюкова отчитывается")
        XCTAssertEqual(g.fix("поручили Кардюковой"), "поручили Кордюковой")
        XCTAssertEqual(g.fix("с Кардюковым"), "с Кордюковым")
        XCTAssertEqual(g.fix("ГАРДЮКОВА"), "КОРДЮКОВА")
        XCTAssertEqual(g.fix("Мехтек"), "Миртек")
        XCTAssertEqual(g.fix("через ступак"), "через Ступак")
    }

    func testKeepsOtherWordsAndForms() {
        for s in ["Голубского и Голубскому", "Арсения и Арсению", "Алексеева", "интеграция с Битриксом", "кордон, карта, голубь", "Федоса"] {
            XCTAssertEqual(g.fix(s), s)
        }
    }

    func testParsesNotesAndAttendees() {
        let x = Glossary(text: "Кордюкова Елена — HR\n# комментарий\n\n", attendees: ["ivanov@example.com", "Петров"])
        XCTAssertEqual(x.entries.map(\.term), ["Кордюкова Елена", "Петров"])
        XCTAssertEqual(x.entries.first?.note, "HR")
        XCTAssertTrue(x.hint.contains("Кордюкова Елена (HR)"))
    }

    func testDiarizationOutput() {
        let turns = Diarizer.parse("0.318 -- 6.865 speaker_01\n7.0 -- 9.5 speaker_00\n10 -- 12 speaker_01\n")
        XCTAssertEqual(turns, [.init(start: 0.318, end: 6.865, voice: 0), .init(start: 7, end: 9.5, voice: 1), .init(start: 10, end: 12, voice: 0)])
        let phrases = [Phrase(speaker: .others, start: 0.5, text: "а", end: 6), Phrase(speaker: .me, start: 6.5, text: "б"),
                       Phrase(speaker: .others, start: 7.2, text: "в", end: 9)]
        let out = Diarizer.assign(phrases, turns: turns)
        XCTAssertEqual(out.map(\.label), ["Собеседник 1", "Я", "Собеседник 2"])
    }
}
