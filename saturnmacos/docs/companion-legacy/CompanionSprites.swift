import SwiftUI
import ImageIO

/// Approved artwork kept as RGBA sprites. Animation never reconstructs the characters' contours.
/// Atlas slicing is done once; every subsequent frame only transforms cached images.
enum CompanionSprites {
    struct Sprite {
        let image: CGImage
        let blink: CGImage?
    }
    static let artworkDirectory: URL = {
        let bundled = Bundle.main.resourceURL!.appendingPathComponent("Companions")
        if FileManager.default.fileExists(atPath: bundled.appendingPathComponent("neutral.png").path) { return bundled }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Resources/Companions")
    }()
    static func load(_ name: String) -> CGImage? {
        let url = artworkDirectory.appendingPathComponent(name + ".png")
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
    }
    static let sprites: [Companion: Sprite] = {
        var result: [Companion: Sprite] = [:]
        if let cube = load("cube") { result[.cube] = Sprite(image: trim(cube), blink: load("cube-blink").map(trim)) }
        guard let atlas = load("neutral") else { return result }
        let closed = load("blink")
        for (index, member) in Companion.allCases.dropFirst().enumerated() {
            // Measured atlas rectangles; the wide cloud intentionally crosses the nominal grid.
            let regions: [CGRect] = [CGRect(x: 50, y: 100, width: 340, height: 400),
                                     CGRect(x: 394, y: 160, width: 366, height: 340),
                                     CGRect(x: 760, y: 205, width: 424, height: 295),
                                     CGRect(x: 1188, y: 128, width: 316, height: 372),
                                     CGRect(x: 44, y: 536, width: 320, height: 412),
                                     CGRect(x: 396, y: 576, width: 356, height: 372),
                                     CGRect(x: 776, y: 524, width: 372, height: 424),
                                     CGRect(x: 1128, y: 604, width: 396, height: 344)]
            let rect = regions[index]
            guard let cell = atlas.cropping(to: rect) else { continue }
            let open = trim(isolate(cell))
            let blink = closed?.cropping(to: rect).map { trim(isolate($0)) }
            result[member] = Sprite(image: open, blink: blink)
        }
        return result
    }()

    /// Remove neighboring atlas fragments, preserving the largest connected alpha island.
    /// This is sprite unpacking only: approved color pixels and geometry are not repainted.
    static func isolate(_ image: CGImage) -> CGImage {
        let w = image.width, h = image.height
        var data = [UInt8](repeating: 0, count: w*h*4)
        return data.withUnsafeMutableBytes { buffer in
            guard let ctx = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w*4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return image }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            let pixels = buffer.bindMemory(to: UInt8.self)
            var visited = [Bool](repeating: false, count: w*h)
            var largest: [Int] = []
            for seed in 0..<(w*h) where !visited[seed] && pixels[seed*4+3] > 20 {
                var queue = [seed], head = 0
                visited[seed] = true
                while head < queue.count {
                    let n = queue[head]; head += 1
                    let x = n%w, y = n/w
                    for next in [x > 0 ? n-1 : -1, x+1 < w ? n+1 : -1, y > 0 ? n-w : -1, y+1 < h ? n+w : -1] {
                        if next >= 0 && !visited[next] && pixels[next*4+3] > 20 {
                            visited[next] = true; queue.append(next)
                        }
                    }
                }
                if queue.count > largest.count { largest = queue }
            }
            var keep = [Bool](repeating: false, count: w*h)
            for n in largest {
                keep[n] = true
                // Keep the antialiased fringe around the retained component.
                for dy in -1...1 { for dx in -1...1 {
                    let x = n%w+dx, y = n/w+dy
                    if x >= 0 && x < w && y >= 0 && y < h { keep[y*w+x] = true }
                }}
            }
            for n in 0..<(w*h) where !keep[n] {
                for c in 0..<4 { pixels[n*4+c] = 0 }
            }
            return ctx.makeImage() ?? image
        }
    }

    /// Ignore fully transparent RGB; generative alpha PNGs can retain colored pixels outside the cutout.
    static func trim(_ image: CGImage) -> CGImage {
        let w = image.width, h = image.height
        var rgba = [UInt8](repeating: 0, count: w*h*4)
        let bounds: CGRect? = rgba.withUnsafeMutableBytes { buffer in
            guard let ctx = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w*4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            let bytes = buffer.bindMemory(to: UInt8.self)
            var minX = w, maxX = 0, minY = h, maxY = 0
            for y in 0..<h {
                for x in 0..<w where bytes[(y*w+x)*4+3] > 40 {
                    minX = min(minX,x); maxX = max(maxX,x); minY = min(minY,y); maxY = max(maxY,y)
                }
            }
            guard minX < maxX, minY < maxY else { return nil }
            return CGRect(x: max(0,minX-2), y: max(0,minY-2), width: min(w-minX+2,maxX-minX+5), height: min(h-minY+2,maxY-minY+5))
        }
        return bounds.flatMap { image.cropping(to: $0) } ?? image
    }

    static func draw(_ context: GraphicsContext, in box: CGRect, pose p: SaturnPose, character: Companion,
                     amount: Double, compact: Bool, reduced: Bool) -> Bool {
        guard let sprite = sprites[character] else { return false }
        let t = reduced ? 0 : p.t
        let g = reduced ? 0 : CompanionDrawing.pulse(t), h = reduced ? 0 : CompanionDrawing.pulse(t, offset: 4)
        let sleeping = p.mood == .sleeping
        var tilt = 0.0, squish = 0.0, hop = 0.0, sway = 0.0
        if !reduced && !sleeping {
            switch character {
            case .cube: tilt = sin(t*0.8)*0.035; hop = sin(t*1.4)*0.009
            case .memo: tilt = sin(t*2)*g*0.06; squish = sin(t*5)*h*0.025
            case .echo:
                tilt = -g*0.12 + sin((p.beat ?? t)*Double.pi)*h*0.08
                hop = abs(sin((p.beat ?? t)*Double.pi))*h*0.035
            case .obbi: squish = sin(t*2)*g*0.045; tilt = h*0.075; hop = h*0.02
            case .nori: tilt = sin(t*1.4)*g*0.08; squish = -h*0.045; hop = h*0.028
            case .link: sway = sin(t*2)*g*0.025; tilt = sin(t*2)*g*0.06; squish = h*0.04
            case .focus: tilt = -g*0.045; squish = g*0.025 - h*0.025; hop = h*0.01
            case .sprout: tilt = sin(t*1.4)*g*0.09; squish = -h*0.055; hop = h*0.025
            case .inky: tilt = sin(t*6)*g*0.04; hop = abs(sin(t*4))*h*0.025; squish = sin(t*4)*h*0.025
            }
            // The whole face turns slightly toward the pointer while the approved eye artwork stays intact.
            tilt += Double(p.look.x)*0.035
        }
        let side = min(box.width, box.height)
        let breath = reduced ? 0 : sin(t*(sleeping ? 0.9 : 1.6))*0.012
        let compress = squish + breath + (reduced ? 0 : p.squash*0.35)
        let react = reduced ? 1 : 1 + (p.scale-1)*0.55
        let k = character == .cube ? 1 : max(0,min(1,amount))
        let eased = k*k*(3-2*k)
        // A squash into the common cube makes transitions readable without redrawing the approved silhouette.
        if character != .cube && k < 1, let cube = sprites[.cube] {
            var base = context; base.opacity = 1-eased
            paint(base, image: cube.image, in: box, fit: compact ? 0.91 : 0.76)
        }
        var ctx = context
        ctx.opacity = (sleeping ? 0.72 : 1)*eased
        ctx.translateBy(x: box.midX + side*sway, y: box.midY - side*(hop + (reduced ? 0 : p.lift*0.35)))
        ctx.rotate(by: .radians(tilt + (reduced ? 0 : p.tilt*0.25)))
        ctx.scaleBy(x: react*(1+compress)*(0.74+0.26*eased), y: react*(1-compress)*(0.78+0.22*eased))
        let local = CGRect(x: -side/2, y: -side/2, width: side, height: side)
        let blink = sleeping || p.mood == .happy || (p.reaction == .cheer && p.reactionK < 0.7) || (!reduced && p.lid < 0.38)
        paint(ctx, image: blink ? (sprite.blink ?? sprite.image) : sprite.image, in: local, fit: compact ? 0.91 : 0.76)
        return true
    }

    static func paint(_ ctx: GraphicsContext, image: CGImage, in box: CGRect, fit: Double) {
        let ratio = Double(image.width)/Double(image.height)
        let w = min(box.width*fit, box.height*fit*ratio), h = w/ratio
        ctx.draw(Image(decorative: image, scale: 1), in: CGRect(x: box.midX-w/2, y: box.midY-h/2, width: w, height: h))
    }
}
