import SwiftUI

/// Continuous 2D rig. Paths, eyelids and appendages are evaluated at the current time;
/// neither raster pose frames nor a 3D renderer participate in production rendering.
enum CompanionVector {
    enum Motion: CaseIterable { case idle, greeting, working, poke, happy, sleeping }
    struct Frame {
        var motion: Motion = .idle
        var time = 0.0
        var look = CGPoint.zero
        var tilt = 0.0, squash = 0.0, lift = 0.0
        var gesture = 0.0, work = 0.0, joy = 0.0, surprise = 0.0
        var lid = 1.0
    }
    static func frame(_ p: SaturnPose, character: Companion, reduced: Bool) -> Frame {
        var f = Frame()
        if reduced { f.lid = p.mood == .sleeping ? 0 : 1; return f }
        let t = p.t
        f.time = t
        f.look = p.mood == .sleeping ? .zero : p.look
        f.lid = Double(p.lid)
        f.squash = sin(t * 1.7) * 0.012
        f.tilt = sin(t * 0.8) * 0.018 + Double(p.look.x) * 0.045
        let index = Double(Companion.allCases.firstIndex(of: character) ?? 0)
        let cycle = (t + index * 1.3).truncatingRemainder(dividingBy: 16)
        let spontaneous = cycle > 12 ? sin((cycle-12)/4 * .pi) : 0
        f.gesture = p.greeting.map { sin(min(1, max(0, $0)) * .pi) } ?? spontaneous
        if f.gesture > 0 { f.motion = .greeting }
        if [.working, .thinking, .listening, .vibing].contains(p.mood) {
            f.motion = .working
            f.work = p.change.map { sin(min(1, $0) * .pi/2) } ?? 1
        }
        if p.mood == .happy || (p.reaction == .cheer && p.reactionK < 1) {
            f.motion = .happy; f.joy = 1
            f.lift = pow(max(0, sin(t * 5)), 2) * 0.21
            f.squash += cos(t * 10) * 0.035
        }
        if p.mood == .sleeping {
            f.motion = .sleeping; f.gesture = 0; f.work = 0; f.lid = 0
            f.tilt = 0.07; f.squash = sin(t * 1.1) * 0.023
        }
        if let k = p.poke {
            f.motion = .poke; f.gesture = 0; f.work = 0
            // Anticipation -> recoil -> damped settling, continuous at both endpoints.
            f.surprise = pow(sin(k * .pi), 2)
            f.squash += sin(k * .pi * 4) * (1-k) * 0.11
            f.lift += pow(sin(k * .pi), 2) * 0.17
            f.tilt += sin(k * .pi * 6) * (1-k) * 0.13
            f.lid = 1
        }
        return f
    }

    static func draw(_ context: GraphicsContext, in box: CGRect, pose p: SaturnPose, character c: Companion,
                     amount: Double, compact: Bool, reduced: Bool) {
        let f = frame(p, character: c, reduced: reduced)
        let side = min(box.width, box.height)
        let unit = side * (compact ? 0.38 : 0.34)
        var ctx = context
        let appear = reduced ? 1 : max(0, min(1, amount))
        ctx.opacity = appear
        ctx.translateBy(x: box.midX, y: box.midY + side*0.04 - unit*f.lift)
        ctx.scaleBy(x: unit*(0.8+0.2*appear), y: unit*(0.8+0.2*appear))
        ctx.rotate(by: .radians(f.tilt))
        ctx.scaleBy(x: 1+f.squash, y: 1-f.squash)
        let color = c.color.color
        let ink = Color(red: 0.07, green: 0.09, blue: 0.14)
        let cream = Color(red: 1, green: 0.97, blue: 0.86)
        let t = f.time
        func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ tint: Color, _ into: GraphicsContext) {
            into.fill(Path(ellipseIn: CGRect(x: x-rx, y: y-ry, width: 2*rx, height: 2*ry)), with: .color(tint))
        }
        func part(_ anchor: CGPoint, _ angle: Double, _ shape: Path, _ tint: Color = color) {
            var limb = ctx; limb.translateBy(x: anchor.x, y: anchor.y); limb.rotate(by: .radians(angle))
            limb.fill(shape, with: .color(tint))
        }
        // Draw only appendages that belong to the reference character, with local pivots.
        switch c {
        case .memo:
            part(CGPoint(x: 0.54,y: -0.10), -0.5 - f.gesture*(0.55+sin(t*9)*0.28),
                 Path(ellipseIn: CGRect(x: -0.05,y: -0.48,width: 0.43,height: 0.66)))
        case .echo:
            part(CGPoint(x: 0.45,y: -0.45), sin(t*3)*0.10*f.work-f.gesture*0.25,
                 Path(ellipseIn: CGRect(x: -0.11,y: -0.48,width: 0.67,height: 0.91)))
        case .sprout:
            let leaf = Path { path in
                path.move(to: .zero)
                path.addCurve(to: CGPoint(x: 0.13,y: -0.88), control1: CGPoint(x: -0.43,y: -0.52), control2: CGPoint(x: -0.19,y: -1.03))
                path.addCurve(to: .zero, control1: CGPoint(x: 0.58,y: -0.86), control2: CGPoint(x: 0.4,y: -0.26))
            }
            part(CGPoint(x: -0.16,y: -0.30), -0.9 + sin(t*2.6)*0.1 + f.gesture*sin(t*5)*0.22, leaf)
            part(CGPoint(x: 0.14,y: -0.32), 0.52 + sin(t*2.6-0.7)*0.12 + f.work*sin(t*3)*0.16, leaf)
        case .inky:
            part(CGPoint(x: 0.56,y: 0.03), 0.35 + f.gesture*sin(t*8)*0.38 + f.work*sin(t*9)*0.25,
                 Path(ellipseIn: CGRect(x: -0.08,y: -0.46,width: 0.48,height: 0.66)))
        default: break
        }
        if ![Companion.cube,.memo,.inky].contains(c) {
            for sign in [-1.0,1.0] {
                let step = f.work * sin(t * 6 + sign) * (c == .focus ? 0.06 : 0.025)
                oval(sign*0.37, (c == .obbi ? 0.69 : 0.83) + step, 0.22, 0.12, color, ctx)
            }
        }
        ctx.fill(body(c, frame: f), with: .color(color))
        if c == .link {
            part(CGPoint(x: -0.54,y: 0.04), -0.6-f.gesture*0.65+sin(t*4)*f.work*0.3,
                 Path(ellipseIn: CGRect(x: -0.23,y: -0.10,width: 0.39,height: 0.64)), c.color.mix(.white,0.10).color)
        }
        var face = ctx
        let scan = f.work * (c == .memo || c == .inky ? sin(t*3)*0.06 : 0)
        face.translateBy(x: f.look.x*0.06+scan, y: f.look.y*0.035 + (c == .sprout ? 0.24 : c == .obbi ? 0.05 : -0.18))
        let pupilX = Double(f.look.x)*0.065 + scan
        let pupilY = Double(f.look.y)*0.075
        let blink = max(0, min(1, f.lid))
        for sign in [-1.0,1.0] {
            let x = sign * (c == .nori ? 0.30 : 0.25)
            let y = c == .cube || c == .nori ? 0 : -sign*0.045
            let ex = c == .nori ? 0.31 : 0.17
            let ey = c == .nori ? 0.35 : 0.245
            oval(x,y,ex,ey,cream,face)
            var eye = face
            eye.clip(to: Path(ellipseIn: CGRect(x:x-ex,y:y-ey,width:2*ex,height:2*ey)))
            // A single continuous path becomes an open pupil or curved closed eyelid.
            var pupil = Path()
            if blink > 0.10 {
                let focus = c == .focus ? 0.78 : 1.0
                oval(x+pupilX, y+pupilY, 0.075*(1+f.surprise*0.15), 0.13*blink*focus, ink, eye)
            }
            let close = max(0, 1-blink*3)
            if close > 0 {
                pupil.move(to: CGPoint(x:x-0.085,y:y-0.01))
                pupil.addQuadCurve(to: CGPoint(x:x+0.085,y:y-0.01), control: CGPoint(x:x,y:y+0.11))
                var closed = eye; closed.opacity *= close
                closed.stroke(pupil, with:.color(ink), style:StrokeStyle(lineWidth:0.047,lineCap:.round))
            }
            if c == .focus {
                var brow = Path(); brow.move(to: CGPoint(x:x-0.14,y:y-0.21-sign*0.06))
                brow.addLine(to: CGPoint(x:x+0.14,y:y-0.21+sign*0.06))
                face.stroke(brow, with:.color(color), style:StrokeStyle(lineWidth:0.12,lineCap:.round))
            }
        }
        if c == .nori {
            let beak = Path { path in
                path.move(to: CGPoint(x:-0.08,y:0.20)); path.addQuadCurve(to: CGPoint(x:0.08,y:0.20),control:CGPoint(x:0,y:0.12))
                path.addQuadCurve(to:CGPoint(x:0,y:0.38),control:CGPoint(x:0.09,y:0.29))
                path.addQuadCurve(to:CGPoint(x:-0.08,y:0.20),control:CGPoint(x:-0.08,y:0.29))
            }; face.fill(beak,with:.color(ink))
        } else {
            var mouth = Path()
            let width = 0.10+f.joy*0.035
            mouth.move(to: CGPoint(x:-width,y:0.29))
            mouth.addQuadCurve(to:CGPoint(x:width,y:0.29),control:CGPoint(x:0,y:0.40+f.joy*0.03))
            var smile = face; smile.opacity *= 1-f.surprise
            smile.stroke(mouth,with:.color(ink),style:StrokeStyle(lineWidth:0.043,lineCap:.round))
            var surprised = face; surprised.opacity *= f.surprise
            oval(0,0.32,0.065,0.09,ink,surprised)
        }
    }

    static func body(_ character: Companion, frame f: Frame) -> Path {
        if character == .cube { return Path(roundedRect: CGRect(x:-0.82,y:-0.82,width:1.64,height:1.64),cornerRadius:0.30) }
        let base = outline(character)
        let points = base.enumerated().map { i,p -> CGPoint in
            let phase = Double(i)/Double(base.count)*Double.pi*2
            let breathing = sin(f.time*1.7+phase)*0.008
            var dx = 0.0, dy = 0.0
            switch character {
            case .obbi: dy = sin(f.time*2.5+phase)*0.045*(f.work+f.gesture); dx = cos(f.time*2+phase)*f.work*0.025
            case .nori: dx = -p.y*sin(f.time*2)*f.gesture*0.06
            case .echo: dy = cos(f.time*5+phase)*f.work*0.025
            case .focus: dy = sin(f.time*6)*f.work*0.018
            case .inky: dx = sin(f.time*5+phase)*f.work*0.025
            case .memo: dx = -p.y*sin(f.time*3)*f.work*0.02
            case .link: dx = sin(f.time*3+p.y)*f.work*0.045
            case .sprout: dy = -max(0,-p.y)*f.gesture*0.12
            case .cube: break
            }
            return CGPoint(x:p.x+dx+breathing*cos(phase),y:p.y+dy+breathing*sin(phase))
        }
        var path = Path(); path.move(to:points[0])
        for i in points.indices {
            let a = points[(i+points.count-1)%points.count], b = points[i]
            let c = points[(i+1)%points.count], d = points[(i+2)%points.count]
            path.addCurve(to:c,control1:CGPoint(x:b.x+(c.x-a.x)/6,y:b.y+(c.y-a.y)/6),
                          control2:CGPoint(x:c.x-(d.x-b.x)/6,y:c.y-(d.y-b.y)/6))
        }
        path.closeSubpath(); return path
    }
    static func outline(_ c: Companion) -> [CGPoint] {
        let values: [(Double, Double)]
        switch c {
        case .memo:
            values = [(-0.66,0.85),(-0.35,1.01),(0.44,1.03),(0.65,0.85),(0.66,-0.65),(0.53,-0.96),(0.18,-0.98),(0,-0.72),(-0.2,-0.98),(-0.56,-0.95),(-0.7,-0.7)]
        case .echo:
            values = [(-0.8,-0.65),(-0.8,-0.15),(-0.58,0.43),(-0.15,0.74),(0.43,0.82),(0.62,0.54),(0.54,0.02),(0.42,-0.30),(0.49,-0.67),(0.18,-0.85),(-0.38,-0.85)]
        case .obbi:
            values = [(-1.14,-0.55),(-1.2,-0.14),(-1.04,0.24),(-0.75,0.40),(-0.43,0.33),(-0.24,0.65),(0.10,0.78),(0.47,0.62),(0.65,0.17),(0.92,0.12),(1.12,-0.16),(1.06,-0.55),(0.65,-0.68),(-0.55,-0.68)]
        case .nori:
            values = [(-0.75,-0.6),(-0.76,0.02),(-0.53,0.72),(-0.12,1),(0.28,0.95),(0.6,0.63),(0.76,0.03),(0.68,-0.65),(0.34,-0.86),(-0.38,-0.86)]
        case .link:
            values = [(-0.67,0.7),(-0.26,0.93),(0.2,0.91),(0.63,0.64),(0.69,0.26),(0.45,-0.07),(0.64,-0.37),(0.67,-0.68),(0.39,-0.91),(-0.13,-0.95),(-0.63,-0.86),(-0.77,-0.58),(-0.6,-0.14),(-0.72,0.22)]
        case .focus:
            values = [(0,1.02),(0.3,0.83),(0.75,0.40),(0.84,0.17),(0.66,-0.02),(0.66,-0.2),(0.8,-0.44),(0.72,-0.73),(0.35,-0.91),(-0.2,-0.93),(-0.65,-0.76),(-0.84,-0.46),(-0.68,-0.13),(-0.82,0.1),(-0.64,0.4),(-0.3,0.79)]
        case .sprout:
            values = [(-0.74,-0.58),(-0.66,-0.05),(-0.39,0.3),(0,0.48),(0.42,0.24),(0.68,-0.15),(0.7,-0.66),(0.36,-0.85),(-0.33,-0.86)]
        case .inky:
            values = [(-0.86,-0.52),(-0.65,0.03),(-0.47,0.65),(-0.14,0.89),(0.24,0.83),(0.45,0.51),(0.55,0.08),(0.75,-0.41),(0.73,-0.78),(0.43,-0.91),(0.12,-0.73),(-0.09,-0.76),(-0.39,-0.94),(-0.72,-0.87)]
        case .cube: values = [(-0.8,0.8),(0.8,0.8),(0.8,-0.8),(-0.8,-0.8)]
        }
        return values.map { CGPoint(x: $0.0, y: -$0.1) }
    }
}
