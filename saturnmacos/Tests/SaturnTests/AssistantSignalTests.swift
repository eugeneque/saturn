import XCTest
import SwiftUI
import ImageIO
@testable import Saturn

final class AssistantSignalTests: XCTestCase {
    func testActivityUsesSpecificStatus() {
        XCTAssertEqual(AssistantSignal.state(mood: .working, step: "Читает файл"), .reading)
        XCTAssertEqual(AssistantSignal.state(mood: .working, step: "Ищет по проекту"), .searching)
        XCTAssertEqual(AssistantSignal.state(mood: .working, step: "Правит код"), .building)
        XCTAssertEqual(AssistantSignal.state(mood: .working, step: "Отвечает"), .responding)
        XCTAssertEqual(AssistantSignal.state(mood: .vibing, step: "Читает файл"), .music)
    }
    func testAllStatesHaveFiniteBoundedIntensity() {
        for state in AssistantSignal.State.allCases {
            for frame in 0..<30 {
                var total = 0.0
                for y in -2...2 { for x in -2...2 {
                    let value = AssistantSignal.intensity(state, x: x, y: y, time: Double(frame) / 6)
                    XCTAssertTrue(value.isFinite && value >= 0 && value <= 1)
                    total += value
                } }
                XCTAssertGreaterThan(total, 0)
            }
        }
    }
    @MainActor func testRenderStateGallery() throws {
        guard ProcessInfo.processInfo.environment["SATURN_CAPTURE_SIGNALS"] == "1" else { return }
        let output = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("build/companion-review")
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(output.appendingPathComponent("assistant-states.gif") as CFURL,
                                                                        "com.compuserve.gif" as CFString, 64, nil))
        CGImageDestinationSetProperties(destination, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
        for frame in 0..<64 {
            let states = AssistantSignal.State.allCases
            let view = VStack(spacing: 1) {
                ForEach(0..<3) { row in
                    HStack(spacing: 1) {
                        ForEach(0..<4) { column in
                            let index = row * 4 + column
                            VStack(spacing: 4) {
                                if index < states.count {
                                    Canvas { ctx, size in
                                        AssistantSignal.draw(ctx, in: CGRect(origin: .zero, size: size), state: states[index], time: Double(frame) * 0.08)
                                    }.frame(width: 100, height: 90)
                                    Text(states[index].title).font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.65))
                                } else {
                                    Text("SATURN").font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.35))
                                }
                            }.frame(width: 179, height: 139).background(Color.black)
                        }
                    }
                }
            }.background(Color(white: 0.09))
            let renderer = ImageRenderer(content: view)
            renderer.scale = 2
            let image = try XCTUnwrap(renderer.cgImage)
            CGImageDestinationAddImage(destination, image, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.08]] as CFDictionary)
            if frame == 8 {
                let png = NSBitmapImageRep(cgImage: image)
                try XCTUnwrap(png.representation(using: .png, properties: [:])).write(to: output.appendingPathComponent("assistant-states.png"))
            }
        }
        XCTAssertTrue(CGImageDestinationFinalize(destination))
    }
}
