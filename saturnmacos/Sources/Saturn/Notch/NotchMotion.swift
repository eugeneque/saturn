import AppKit
import SwiftUI

/// Shared timing keeps the shell and its contents on the same spring.
enum NotchMotion {
    static var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    /// Раскрытие — пружина с лёгким перелётом; сворачивание — быстрая кривая без отскока (как у острова Coucou).
    static var open: Animation { reduced ? .easeOut(duration: 0.16) : .spring(response: 0.5, dampingFraction: 0.72) }
    static var close: Animation { reduced ? .easeOut(duration: 0.14) : .timingCurve(0.45, 0, 0.2, 1, duration: 0.34) }
    static var peek: Animation { reduced ? .linear(duration: 0.1) : .spring(response: 0.32, dampingFraction: 0.76) }
    /// Переключение вкладок и пилюль.
    static var swap: Animation { reduced ? .linear(duration: 0.1) : .spring(response: 0.3, dampingFraction: 0.8) }
    /// Новое содержимое проявляется после того, как старое погасло.
    static var contentIn: Animation { reduced ? .linear(duration: 0.1) : .spring(response: 0.4, dampingFraction: 0.8).delay(0.16) }
    static var contentOut: Animation { .easeIn(duration: 0.16) }
}

struct CompanionButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.9 : 1)
            .opacity(configuration.isPressed ? 0.7 : 1)
            .animation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.68), value: configuration.isPressed)
    }
}

/// Exact solution of a damped spring. The same elapsed time gives the same pose at any refresh rate.
struct CompanionSpring {
    var value: Double = 0
    var velocity: Double = 0

    mutating func advance(to target: Double, dt: Double, frequency: Double = 16, damping: Double = 0.76) {
        guard dt > 0 else { return }
        let decay = frequency * damping
        let omega = frequency * sqrt(1 - damping * damping)
        let displacement = value - target
        let a = displacement
        let b = (velocity + decay * displacement) / omega
        let envelope = exp(-decay * dt)
        let c = cos(omega * dt), s = sin(omega * dt)
        value = target + envelope * (a * c + b * s)
        velocity = envelope * ((b * omega - decay * a) * c - (a * omega + decay * b) * s)
    }
}

/// Original greeting choreography: arrival, soft landing, wave, little bow, settle.
/// Normalized progress makes the scene replayable and easy to render for review.
enum CompanionGreeting {
    static let duration: TimeInterval = 4.4

    struct Pose {
        var lift: Double
        var squash: Double
        var tilt: Double
        var hand: Double
        var wave: Double
    }

    static func sample(_ progress: Double) -> Pose {
        let t = min(1, max(0, progress)) * duration
        let arrival = 1 - Saturn.smoothstep(0, 0.64, t)
        let landingTime = max(0, t - 0.54)
        let bounce = t > 0.54 ? exp(-landingTime * 5.6) * sin(landingTime * 17) : 0
        let hand = Saturn.smoothstep(0.85, 1.16, t) * (1 - Saturn.smoothstep(2.65, 3.12, t))
        return Pose(lift: arrival * 0.08 + bounce * 0.015,
                    squash: -arrival * 0.025 + bounce * 0.03,
                    tilt: 0,
                    hand: hand, wave: sin((t - 1.16) * 15) * hand)
    }

    static func salutation(at date: Date = Date(), calendar: Calendar = .current) -> String {
        switch calendar.component(.hour, from: date) {
        case 5..<12: return "Доброе утро"
        case 12..<18: return "Добрый день"
        case 18..<23: return "Добрый вечер"
        default: return "Добрый вечер"
        }
    }
}

// Background ported from Coucou, Copyright (c) 2026 Louis Raillé, MIT.
// License is bundled in Resources/Companions/Coucou-LICENSE.txt.
private func gSeg(_ t: Double, _ a: Double, _ b: Double) -> Double { min(1, max(0, (t-a)/(b-a))) }
private func gLerpF(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b-a)*t }
private enum GE { static func out(_ t: Double) -> Double { 1-pow(1-t, 3) } }
private let GC0 = CGPoint(x: 320, y: 90)
private struct BackdropPose {
    var x = 320.0, y = 90.0, iw = 640.0
    var halo: Double, haloBlue: Double, card: Double
    var fx = 1.0
}
private struct GWarpStreak { let xNorm, speed, len, thick, alpha, t0: Double }
private struct GRingDot    { let a, j, s, al: Double }

private let greetParticles: (warps: [GWarpStreak], ring: [GRingDot]) = {
    var seed: UInt32 = 7
    func rnd() -> Double {
        seed = (seed &* 1103515245 &+ 12345) & 0x7fffffff
        return Double(seed) / Double(0x7fff_ffff)
    }
    // ~70 white warp streaks for the fall-in (0 → 0.55 s)
    let warps = (0..<70).map { _ in
        GWarpStreak(xNorm: rnd(),
                    speed: 400 + rnd() * 300,
                    len:   6   + rnd() * 16,
                    thick: 1   + rnd() * 0.5,
                    alpha: 0.25 + rnd() * 0.55,
                    t0:   rnd() * 0.35)
    }
    // Single burst ring at 0.45 s, ~90 dots, white
    let ring = (0..<90).map { _ in
        GRingDot(a: rnd() * .pi * 2, j: (rnd()-0.5)*0.22,
                 s: 0.7+rnd()*0.9,   al: 0.45+rnd()*0.55)
    }
    return (warps, ring)
}()

private func drawParticles(_ ctx: CGContext, t: Double, tc: Double, p: BackdropPose) {
    guard p.card > 0 || p.fx < 1 else { return }
    let fx = p.fx

    // WARP STREAKS: white vertical lines, fall-in 0 → 0.55 s
    if t < 0.55 {
        for s in greetParticles.warps {
            guard t >= s.t0 else { continue }
            let elapsed = t - s.t0
            let yBot = CGFloat(elapsed * s.speed)
            let yTop = yBot - CGFloat(s.len)
            guard yBot > 0 else { continue }
            let streakX  = CGFloat(320 - p.iw/2 + s.xNorm * p.iw)
            let fadeOut  = 1 - gSeg(t, 0.40, 0.55)
            let alpha    = CGFloat(s.alpha * fx * fadeOut)
            ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: alpha))
            ctx.setLineWidth(CGFloat(s.thick)); ctx.setLineCap(.butt)
            ctx.beginPath()
            ctx.move(to:    CGPoint(x: streakX, y: max(0, yTop)))
            ctx.addLine(to: CGPoint(x: streakX, y: min(150, yBot)))
            ctx.strokePath()
        }
    }

    // RING: single white burst at 0.45 s, ~90 dots
    let ringT0 = 0.45
    let k = gSeg(t, ringT0, ringT0 + 1.35)
    if k > 0 && k < 1 {
        let rx   = gLerpF(14, 380, CGFloat(GE.out(k)))
        let ry   = rx * 0.34
        let fade = CGFloat((1-k) * (k < 0.08 ? k/0.08 : 1) * fx * p.card)
        for dot in greetParticles.ring {
            let r: CGFloat = 1 + CGFloat(dot.j)
            ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1,
                                     alpha: CGFloat(dot.al) * fade))
            let dx = CGFloat(GC0.x) + cos(CGFloat(dot.a)) * rx * r
            let dy = CGFloat(GC0.y) + sin(CGFloat(dot.a)) * ry * r
            ctx.fill(CGRect(x: dx, y: dy, width: CGFloat(dot.s), height: CGFloat(dot.s)))
        }
    }
}


struct AssistantBackdrop: View {
    var greetingStarted: Date?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion)) { timeline in
            Canvas { context, size in
                let t = reduceMotion ? 4.6 : greetingStarted.map { max(0, timeline.date.timeIntervalSince($0)) } ?? 4.6
                let p = BackdropPose(halo: GE.out(gSeg(t, 0.3, 0.7)), haloBlue: gSeg(t, 3.85, 4.15), card: gSeg(t, 0.18, 0.45))
                context.withCGContext { ctx in
                    ctx.scaleBy(x: size.width / 640, y: size.height / 150)
                    let hw: CGFloat = 29 * 1.34
    // Halo (golden → blue)
    if p.halo > 0 {
        let bl = CGFloat(p.haloBlue)
        let cr = gLerpF(232/255, 59/255, bl)
        let cg = gLerpF(195/255, 158/255, bl)
        let cb = gLerpF(154/255, 255/255, bl)
        let cs = CGColorSpaceCreateDeviceRGB()
        let px = CGFloat(p.x), py = CGFloat(p.y)
        let R1 = hw * 2.6
        let ic1 = CGColor(red: cr, green: cg, blue: cb, alpha: CGFloat(0.18 * p.halo))
        let oc1 = CGColor(red: cr, green: cg, blue: cb, alpha: 0)
        if let g1 = CGGradient(colorsSpace: cs, colors: [ic1,oc1] as CFArray, locations: [0,1]) {
            ctx.saveGState()
            ctx.addEllipse(in: CGRect(x: px-R1, y: py-R1, width: R1*2, height: R1*2))
            ctx.clip()
            ctx.drawRadialGradient(g1, startCenter: CGPoint(x: px,y: py), startRadius: 0,
                                   endCenter: CGPoint(x: px,y: py), endRadius: R1, options: [])
            ctx.restoreGState()
        }
        let R2 = hw * 4.2
        let ic2 = CGColor(red: cr, green: cg, blue: cb, alpha: CGFloat(0.07 * p.halo))
        let oc2 = CGColor(red: cr, green: cg, blue: cb, alpha: 0)
        if let g2 = CGGradient(colorsSpace: cs, colors: [ic2,oc2] as CFArray, locations: [0,1]) {
            ctx.saveGState()
            ctx.addEllipse(in: CGRect(x: px-R2, y: py-R2, width: R2*2, height: R2*2))
            ctx.clip()
            ctx.drawRadialGradient(g2, startCenter: CGPoint(x: px,y: py), startRadius: 0,
                                   endCenter: CGPoint(x: px,y: py), endRadius: R2, options: [])
            ctx.restoreGState()
        }
    }


                    drawParticles(ctx, t: t, tc: t, p: p)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
