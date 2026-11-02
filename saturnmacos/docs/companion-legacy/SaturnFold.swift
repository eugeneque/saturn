import SwiftUI

/// The notch companion: a folded membrane of light. Geometry is shared at every size.
/// Reuses the existing animation clock, gaze, blink, beat and reaction lifecycle.
enum SaturnFold {
    static func draw(_ context: GraphicsContext, in box: CGRect, pose p: SaturnPose, compact: Bool = false) {
        let side = min(box.width, box.height)
        let unit = side * (compact ? 0.40 : 0.30) * p.scale
        var ctx = context
        ctx.translateBy(x: box.midX, y: box.midY - p.lift * side)
        ctx.rotate(by: .radians(p.tilt * 0.65))
        ctx.scaleBy(x: unit * (1 + p.squash * 0.6), y: unit * (1 - p.squash * 0.6))
        let sleep = p.mood == .sleeping
        let wave = sin(p.t * (sleep ? 0.8 : 1.6)) * 0.025
        let pearl = p.planet.mix(.white, 0.88).color
        let lavender = p.ring.mix(.white, 0.48).color
        let edge = p.planet.mix(.white, 0.30).color
        let ink = Color(red: 0.055, green: 0.065, blue: 0.13)
        if sleep { ctx.opacity = 0.62 }
        let body = Path { q in
            q.move(to: CGPoint(x: -0.86, y: 0.56))
            q.addCurve(to: CGPoint(x: -0.68, y: -0.67), control1: CGPoint(x: -0.98, y: 0.10), control2: CGPoint(x: -0.98, y: -0.37))
            q.addCurve(to: CGPoint(x: 0.37, y: -0.99), control1: CGPoint(x: -0.38, y: -0.99), control2: CGPoint(x: 0.03, y: -0.77))
            q.addCurve(to: CGPoint(x: 0.80, y: -0.44), control1: CGPoint(x: 0.64, y: -1.14), control2: CGPoint(x: 0.64, y: -0.70))
            q.addCurve(to: CGPoint(x: 0.86, y: 0.68 + wave), control1: CGPoint(x: 0.99, y: -0.13), control2: CGPoint(x: 0.99, y: 0.39))
            q.addCurve(to: CGPoint(x: 0.34, y: 0.81), control1: CGPoint(x: 0.72, y: 0.94), control2: CGPoint(x: 0.57, y: 0.89))
            q.addCurve(to: CGPoint(x: -0.42, y: 0.65), control1: CGPoint(x: 0.01, y: 0.68), control2: CGPoint(x: -0.12, y: 0.42))
            q.addCurve(to: CGPoint(x: -0.86, y: 0.56), control1: CGPoint(x: -0.65, y: 0.88), control2: CGPoint(x: -0.82, y: 0.79))
            q.closeSubpath()
        }
        if !compact {
            var glow = ctx
            glow.addFilter(.blur(radius: 0.20))
            glow.fill(body, with: .color(lavender.opacity(sleep ? 0.08 : 0.16)))
        }
        let fold = Path { q in
            q.move(to: CGPoint(x: -0.86, y: 0.56))
            q.addCurve(to: CGPoint(x: 0.86, y: 0.68 + wave), control1: CGPoint(x: -0.13, y: 0.17), control2: CGPoint(x: 0.13, y: 1.07))
            q.addCurve(to: CGPoint(x: -0.46, y: 0.96), control1: CGPoint(x: 0.24, y: 0.54), control2: CGPoint(x: -0.05, y: 1.12))
            q.addCurve(to: CGPoint(x: -0.86, y: 0.56), control1: CGPoint(x: -0.72, y: 1.01), control2: CGPoint(x: -0.90, y: 0.81))
            q.closeSubpath()
        }
        ctx.fill(fold, with: .linearGradient(Gradient(colors: [p.ring.mix(.black, 0.25).color, lavender]), startPoint: CGPoint(x: -0.5, y: 0.5), endPoint: CGPoint(x: 0.4, y: 1)))
        ctx.fill(body, with: .linearGradient(Gradient(stops: [.init(color: .white, location: 0), .init(color: pearl, location: 0.38), .init(color: lavender, location: 0.82), .init(color: edge, location: 1)]), startPoint: CGPoint(x: -0.65, y: -0.95), endPoint: CGPoint(x: 0.85, y: 0.85)))
        var shade = ctx
        shade.clip(to: body)
        shade.fill(body, with: .radialGradient(Gradient(colors: [lavender.opacity(0), lavender.opacity(0.45)]), center: CGPoint(x: -0.1, y: -0.4), startRadius: 0.3, endRadius: 1.5))
        shade.fill(body, with: .radialGradient(Gradient(colors: [.white.opacity(0.62), .white.opacity(0)]), center: CGPoint(x: -0.48, y: -0.58), startRadius: 0, endRadius: 0.85))
        ctx.stroke(body, with: .linearGradient(Gradient(colors: [.white.opacity(0.85), .white.opacity(0.02), edge.opacity(0.6)]), startPoint: CGPoint(x: -0.6, y: -1), endPoint: CGPoint(x: 0.8, y: 0.8)), lineWidth: 0.015)

        let reacting = p.reaction != nil && p.reactionK < 1
        let joyful = p.mood == .happy || (reacting && p.reaction == .cheer)
        let sad = reacting && p.reaction == .sad
        let surprised = p.poke != nil || (reacting && p.reaction == .wow)
        let gaze = p.mood == .thinking ? CGPoint(x: 0.15, y: -0.12) : p.look
        for sign in [-1.0, 1.0] {
            let x = sign * 0.23 + gaze.x * 0.12 - p.lag.x * 0.1
            let y = -0.10 + gaze.y * 0.10 + (sad ? 0.10 : 0)
            if sleep || joyful {
                var eye = Path()
                eye.move(to: CGPoint(x: x - 0.075, y: y))
                eye.addQuadCurve(to: CGPoint(x: x + 0.075, y: y), control: CGPoint(x: x, y: y + (sleep ? 0.07 : -0.12)))
                ctx.stroke(eye, with: .color(ink), style: StrokeStyle(lineWidth: 0.047, lineCap: .round))
            } else {
                let height = (surprised ? 0.32 : p.mood == .working ? 0.19 : sad ? 0.17 : 0.27) * max(0.12, p.lid)
                ctx.fill(Path(ellipseIn: CGRect(x: x - 0.067, y: y - height / 2, width: 0.134, height: height)), with: .color(ink))
            }
        }
        // Motion marks are functional signals, never costumes. Omit them at tiny sizes.
        if !compact {
            if p.mood == .thinking {
                let angle = p.spin
                let dot = CGPoint(x: cos(angle) * 1.14, y: -0.85 + sin(angle) * 0.12)
                ctx.fill(Path(ellipseIn: CGRect(x: dot.x - 0.045, y: dot.y - 0.045, width: 0.09, height: 0.09)), with: .color(lavender))
            }
            if p.mood == .listening || p.mood == .vibing || p.phones > 0.1 {
                for i in 0..<3 {
                    let h = 0.12 + abs(sin((p.beat ?? p.t) * .pi + Double(i))) * 0.22
                    let rect = CGRect(x: 1.08 + Double(i) * 0.12, y: -h / 2, width: 0.045, height: h)
                    ctx.fill(Path(roundedRect: rect, cornerRadius: 0.022), with: .color(edge.opacity(0.8)))
                }
            }
            if p.mood == .working {
                var arc = Path()
                arc.addArc(center: .zero, radius: 1.13, startAngle: .radians(p.spin), endAngle: .radians(p.spin + 1.3), clockwise: false)
                ctx.stroke(arc, with: .color(p.accent.mix(.white, 0.5).color.opacity(0.7)), style: StrokeStyle(lineWidth: 0.025, lineCap: .round))
            }
            if joyful {
                let x = 1.10, y = -0.63
                var spark = Path()
                spark.move(to: CGPoint(x: x - 0.10, y: y)); spark.addLine(to: CGPoint(x: x + 0.10, y: y))
                spark.move(to: CGPoint(x: x, y: y - 0.10)); spark.addLine(to: CGPoint(x: x, y: y + 0.10))
                ctx.stroke(spark, with: .color(pearl), style: StrokeStyle(lineWidth: 0.025, lineCap: .round))
            }
        }
        if p.mood == .watching {
            var screen = ctx
            screen.clip(to: body)
            screen.fill(body, with: .linearGradient(Gradient(colors: [.clear, Color.cyan.opacity(0.18 + 0.04 * sin(p.t * 2))]), startPoint: CGPoint(x: -0.3, y: 0), endPoint: CGPoint(x: 1, y: 0)))
        }
        if let stage = p.stage {
            Saturn.comet(ctx, along: body, width: 0.045, stage: stage)
        }
    }
}
