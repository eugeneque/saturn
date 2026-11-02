import XCTest
@testable import Saturn

final class MascotTests: XCTestCase {
    func testStorageRoundTrip() {
        var m = Mascot()
        m.name = "Пухлик"
        m.shape = .heart
        m.palette = .custom
        m.customRGB = RGB(0.2, 0.4, 0.6)
        m.face = .googly
        m.accessory = .beret
        XCTAssertEqual(Mascot(rawValue: m.rawValue), m)
    }

    func testPartialOrUnknownValuesFallBackToDefaults() {
        let m = Mascot(rawValue: #"{"shape":"heart","palette":"neon","custom":[1]}"#)
        XCTAssertEqual(m?.shape, .heart)
        XCTAssertEqual(m?.palette, Mascot.standard.palette)
        XCTAssertEqual(m?.custom, Mascot.standard.custom)
        XCTAssertEqual(m?.name, Mascot.standard.name)
        XCTAssertNil(Mascot(rawValue: "not json"))
    }

    func testEveryPaletteHasThreeColorsAndCustomFollowsChosenColor() {
        for palette in MascotPalette.allCases { XCTAssertEqual(palette.colors.count, 3, palette.rawValue) }
        var m = Mascot()
        m.palette = .custom
        m.customRGB = RGB(1, 0, 0)
        XCTAssertEqual(m.colors[0].r, 1, accuracy: 0.001)
        XCTAssertEqual(m.colors[0].g, 0, accuracy: 0.001)
    }

    func testShapesStayInsideCanvasWithRoomForFace() {
        for shape in MascotShape.allCases {
            for i in 0..<MascotArt.samples {
                let q = shape.point(2 * .pi * Double(i) / Double(MascotArt.samples))
                XCTAssertLessThanOrEqual(abs(q.x), 1.0, shape.rawValue)
                XCTAssertLessThanOrEqual(abs(q.y), 1.0, shape.rawValue)
            }
            XCTAssertLessThan(MascotArt.top(shape).y, shape.faceY - 0.4, shape.rawValue)
            XCTAssertTrue(MascotArt.outline(shape, pose: MascotArt.still()).contains(CGPoint(x: 0, y: shape.faceY)), shape.rawValue)
        }
    }

    func testBlankNameShowsDefault() {
        var m = Mascot()
        m.name = "   "
        XCTAssertEqual(m.displayName, Mascot.standard.name)
    }
}
