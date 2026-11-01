import SwiftUI

/// Мягкий «акварельный» фон: размытые пятна цвета на тёплой бумаге. Для карточки Pro и блока «Первые шаги».
struct Painterly: View {
    enum Palette {
        case meadow, sky

        fileprivate var blobs: [(Color, CGFloat, CGFloat, CGFloat)] {
            switch self {
            case .meadow:
                return [(Color(hex: 0x9CC9E4), 0.82, 0.12, 0.62), (Color(hex: 0xF4C9A0), 0.95, 0.50, 0.55),
                        (Color(hex: 0xA9D4A0), 0.70, 0.88, 0.60), (Color(hex: 0xF7E3B0), 0.55, 0.30, 0.45),
                        (Color(hex: 0xC9D9F2), 0.30, 0.05, 0.40)]
            case .sky:
                return [(Color(hex: 0x9FC6E8), 0.15, 0.15, 0.70), (Color(hex: 0xF6D9A0), 0.70, 0.35, 0.65),
                        (Color(hex: 0xF0B9A8), 0.20, 0.95, 0.60), (Color(hex: 0xBCD3F0), 0.95, 0.90, 0.55)]
            }
        }
    }

    var palette: Palette = .meadow

    var body: some View {
        GeometryReader { g in
            ZStack {
                Color.dynamic(light: 0xF3F1EC, dark: 0x1A1B20)
                ForEach(Array(palette.blobs.enumerated()), id: \.offset) { _, b in
                    Ellipse().fill(b.0)
                        .frame(width: g.size.width * b.3 * 1.3, height: g.size.height * b.3 * 1.1)
                        .position(x: g.size.width * b.1, y: g.size.height * b.2)
                        .blur(radius: min(g.size.width, g.size.height) * 0.16)
                        .opacity(0.8)
                }
            }
            .clipped()
        }
    }
}
