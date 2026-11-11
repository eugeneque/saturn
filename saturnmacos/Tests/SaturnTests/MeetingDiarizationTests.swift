import XCTest
@testable import Saturn

final class MeetingDiarizationTests: XCTestCase {
    func testDiarizationOutput() {
        let turns = Diarizer.parse("0.318 -- 6.865 speaker_01\n7.0 -- 9.5 speaker_00\n10 -- 12 speaker_01\n")
        XCTAssertEqual(turns, [.init(start: 0.318, end: 6.865, voice: 0), .init(start: 7, end: 9.5, voice: 1), .init(start: 10, end: 12, voice: 0)])
        let phrases = [Phrase(speaker: .others, start: 0.5, text: "а", end: 6), Phrase(speaker: .me, start: 6.5, text: "б"),
                       Phrase(speaker: .others, start: 7.2, text: "в", end: 9)]
        let out = Diarizer.assign(phrases, turns: turns)
        XCTAssertEqual(out.map(\.label), ["Собеседник 1", "Я", "Собеседник 2"])
    }
}
