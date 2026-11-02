import XCTest
@testable import Saturn

final class CompanionTests: XCTestCase {
    func select(_ mood: ActivityHub.Mood = .idle, tool: String = "", route: Route? = nil,
                active: Bool = false, recording: Bool = false, processing: Bool = false,
                done: Bool = false, media: Companion? = nil) -> Companion {
        Companion.resolve(mood: mood, tool: tool, route: route, appActive: active,
                          recording: recording, processing: processing, meetingDone: done, media: media)
    }
    func testMeetingAndExplicitWorkWinOverBackgroundMedia() {
        XCTAssertEqual(select(.working, tool: "Edit", recording: true, media: .nori), .echo)
        XCTAssertEqual(select(processing: true, media: .echo), .obbi)
        XCTAssertEqual(select(done: true, media: .nori), .memo)
        XCTAssertEqual(select(.working, tool: "Edit", media: .echo), .inky)
        XCTAssertEqual(select(route: .news, active: true, media: .echo), .sprout)
        XCTAssertEqual(select(route: .news, active: false, media: .echo), .echo)
        XCTAssertEqual(select(media: .nori), .nori)
        XCTAssertEqual(select(), .cube)
    }
    func testAllRolesAreReachableFromRealSignals() {
        XCTAssertEqual(select(route: .space("a"), active: true), .memo)
        XCTAssertEqual(select(.listening), .echo)
        XCTAssertEqual(select(.thinking), .obbi)
        XCTAssertEqual(select(.watching), .nori)
        XCTAssertEqual(select(.working, tool: "WebSearch"), .link)
        XCTAssertEqual(select(.working, tool: "Bash"), .focus)
        XCTAssertEqual(select(route: .news, active: true), .sprout)
        XCTAssertEqual(select(.working, tool: "Write"), .inky)
    }
    func testTransientSignalsDoNotReplaceCurrentCharacter() {
        let transition = CompanionTransition()
        _ = transition.sample(requested: .nori, time: 10)
        _ = transition.sample(requested: .echo, time: 10.4)
        _ = transition.sample(requested: .nori, time: 10.6)
        XCTAssertEqual(transition.current, .cube)
        _ = transition.sample(requested: .nori, time: 11.6)
        XCTAssertEqual(transition.current, .nori)
        _ = transition.sample(requested: .cube, time: 13)
        _ = transition.sample(requested: .cube, time: 15)
        XCTAssertEqual(transition.current, .nori)
        _ = transition.sample(requested: .cube, time: 15.6)
        XCTAssertEqual(transition.current, .cube)
    }
    func testMorphPassesThroughCubeAndReducedMotionSkipsMorph() {
        let middle = CompanionTransition.frame(from: .echo, to: .nori, elapsed: 0.4)
        XCTAssertEqual(middle.1, 0, accuracy: 0.0001)
        XCTAssertEqual(CompanionTransition.frame(from: .echo, to: .nori, elapsed: 0.8).1, 1)
        let transition = CompanionTransition()
        let result = transition.sample(requested: .inky, time: 1, immediate: true, reduced: true)
        XCTAssertEqual(result.0, .inky)
        XCTAssertEqual(result.1, 1)
    }
    func testApprovedArtworkExistsForEveryCharacterWithBlinkFrames() {
        XCTAssertEqual(CompanionSprites.sprites.count, 9)
        for member in Companion.allCases {
            let sprite = CompanionSprites.sprites[member]
            XCTAssertNotNil(sprite, member.rawValue)
            guard let sprite else { continue }
            XCTAssertGreaterThan(sprite.image.width, 100)
            XCTAssertGreaterThan(sprite.image.height, 100)
            XCTAssertNotEqual(sprite.image.alphaInfo, .none)
            XCTAssertNotNil(sprite.blink, member.rawValue)
        }
    }
    func testVectorGazeAndClickAreContinuous() {
        for member in Companion.allCases {
            var p = SaturnPose(mood: .idle, planet: .white, ring: .white, accent: .white, t: 2)
            p.look = CGPoint(x: 0.6, y: -0.2)
            let gaze = CompanionVector.frame(p, character: member, reduced: false)
            XCTAssertEqual(gaze.look, p.look)
            p.poke = 0.35
            let first = CompanionVector.frame(p, character: member, reduced: false)
            p.poke = 0.351
            let next = CompanionVector.frame(p, character: member, reduced: false)
            XCTAssertEqual(first.motion, .poke)
            XCTAssertGreaterThan(first.lift, 0)
            XCTAssertLessThan(abs(first.tilt-next.tilt), 0.01)
            XCTAssertNotEqual(first.tilt, next.tilt)
            let reduced = CompanionVector.frame(p, character: member, reduced: true)
            XCTAssertEqual(reduced.lift, 0)
            XCTAssertEqual(reduced.look, .zero)
            XCTAssertEqual(reduced.gesture, 0)
        }
    }

    func testSixVectorStatesAndSleepingEyes() {
        var p = SaturnPose(mood: .idle, planet: .white, ring: .white, accent: .white, t: 2)
        func sample() -> CompanionVector.Frame { CompanionVector.frame(p, character: .cube, reduced: false) }
        XCTAssertEqual(sample().motion, .idle)
        p.greeting = 0.5
        XCTAssertEqual(sample().motion, .greeting)
        p.mood = .working
        XCTAssertEqual(sample().motion, .working)
        p.mood = .happy
        XCTAssertEqual(sample().motion, .happy)
        p.mood = .sleeping
        XCTAssertEqual(sample().motion, .sleeping)
        XCTAssertEqual(sample().lid, 0)
        p.poke = 0.3
        XCTAssertEqual(sample().motion, .poke)
        XCTAssertEqual(CompanionVector.Motion.allCases.count, 6)
    }
}
