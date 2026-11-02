import SwiftUI

/// Конструктор маскота: фигура, цвет, лицо и аксессуар. Изменения сразу видны в шторке.
struct MascotStudio: View {
    @AppStorage(Mascot.key) private var mascot = Mascot.standard
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    @State private var mood = ActivityHub.Mood.idle
    @State private var pointer = Pointer()

    private final class Pointer { var p = CGPoint(x: -10_000, y: -10_000) }
    private static let moods: [(ActivityHub.Mood, String)] = [
        (.idle, "Покой"), (.working, "Работа"), (.thinking, "Думает"), (.vibing, "Музыка"),
        (.happy, "Радость"), (.watching, "Видео"), (.sleeping, "Сон"),
    ]
    private let accent = ActivityHub.accent(for: "claude")

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            stage
            HStack(spacing: 10) {
                TextField("", text: $mascot.name, prompt: Text("Имя маскота"))
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 220)
                Spacer()
                Button { let name = mascot.name; mascot = .random(); mascot.name = name } label: {
                    Label("Случайный", systemImage: "dice")
                }
                .buttonStyle(QuietButtonStyle())
                Button("Сбросить") { mascot = .standard }
                    .buttonStyle(QuietButtonStyle())
                    .disabled(mascot == .standard)
            }
            section("Фигура") {
                ForEach(MascotShape.allCases) { shape in
                    tile(shape.title, selected: mascot.shape == shape, variant: { $0.shape = shape }) { mascot.shape = shape }
                }
            }
            colors
            section("Лицо") {
                ForEach(MascotFace.allCases) { face in
                    tile(face.title, selected: mascot.face == face, variant: { $0.face = face; $0.accessory = .none }) { mascot.face = face }
                }
            }
            section("Аксессуар") {
                ForEach(MascotAccessory.allCases) { item in
                    tile(item.title, selected: mascot.accessory == item, variant: { $0.accessory = item }) { mascot.accessory = item }
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Акцент интерфейса").font(Theme.text(13, weight: .semibold))
                HStack(spacing: 8) {
                    ForEach(Paint.allCases.filter { $0 != .agent }) { p in
                        Button { planet = p } label: {
                            Circle().fill(Theme.accent(p)).frame(width: 18, height: 18)
                                .overlay(Circle().strokeBorder(Theme.ink.opacity(planet == p ? 0.8 : 0), lineWidth: 2).padding(-3))
                        }
                        .buttonStyle(.plain)
                        .help(p.title)
                    }
                }
            }
        }
        .padding(.vertical, 12)
    }

    /// Живое превью на чёрном, как в шторке: следит за курсором и показывает выбранное состояние.
    private var stage: some View {
        VStack(spacing: 12) {
            ZStack(alignment: .topTrailing) {
                SaturnView(mood: mood, accent: mood == .vibing ? MusicHub.appTint(.spotify) : accent,
                           mouse: { pointer.p }, mascot: mascot, music: mood == .vibing ? 112 : nil)
                    .frame(width: 240, height: 200)
                    .frame(maxWidth: .infinity)
                notch
                    .padding(14)
            }
            .coordinateSpace(name: "notch")
            .onContinuousHover(coordinateSpace: .named("notch")) { phase in
                if case .active(let p) = phase { pointer.p = p } else { pointer.p = CGPoint(x: -10_000, y: -10_000) }
            }
            Text(mascot.displayName)
                .font(.system(size: 17, weight: .semibold, design: .rounded))
                .foregroundStyle(.white)
            HStack(spacing: 6) {
                ForEach(Self.moods, id: \.0) { item in
                    Button { mood = item.0 } label: {
                        Text(item.1)
                            .font(.system(size: 11.5, weight: .medium, design: .rounded))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .foregroundStyle(.white.opacity(mood == item.0 ? 0.95 : 0.55))
                            .background(Capsule().fill(.white.opacity(mood == item.0 ? 0.16 : 0.05)))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.space))
    }

    /// Так маскот выглядит в свёрнутой шторке у камеры.
    private var notch: some View {
        HStack(spacing: 0) {
            SaturnView(mood: mood, accent: accent, mouse: { pointer.p }, compact: true, mascot: mascot,
                       music: mood == .vibing ? 112 : nil)
                .frame(width: 34, height: 30)
            Spacer(minLength: 46)
            Circle().fill(.white.opacity(0.18)).frame(width: 6, height: 6).padding(.trailing, 14)
        }
        .frame(width: 120, height: 30)
        .background(UnevenRoundedRectangle(bottomLeadingRadius: 12, bottomTrailingRadius: 12, style: .continuous).fill(.black))
        .overlay(UnevenRoundedRectangle(bottomLeadingRadius: 12, bottomTrailingRadius: 12, style: .continuous)
            .strokeBorder(.white.opacity(0.08), lineWidth: 0.5))
        .help("Так маскот выглядит в шторке")
    }

    private var colors: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Цвет").font(Theme.text(13, weight: .semibold))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 34, maximum: 40), spacing: 10)], alignment: .leading, spacing: 10) {
                ForEach(MascotPalette.allCases.filter { $0 != .custom }) { palette in
                    Button { mascot.palette = palette } label: { swatch(palette.colors, selected: mascot.palette == palette) }
                        .buttonStyle(.plain)
                        .help(palette.title)
                }
                ColorPicker(selection: Binding(get: { mascot.customRGB.color },
                                               set: { mascot.customRGB = RGB($0); mascot.palette = .custom }),
                            supportsOpacity: false) { EmptyView() }
                    .labelsHidden()
                    .frame(width: 30, height: 30)
                    .overlay(Circle().strokeBorder(Theme.ink.opacity(mascot.palette == .custom ? 0.8 : 0), lineWidth: 2).padding(-4)
                        .allowsHitTesting(false))
                    .help("Свой цвет")
            }
        }
    }

    private func swatch(_ c: [RGB], selected: Bool) -> some View {
        ZStack {
            Circle().fill(LinearGradient(colors: [c[0].color, c[1].color], startPoint: .topLeading, endPoint: .bottomTrailing))
            Circle().fill(RadialGradient(colors: [c[2].color, c[2].color.opacity(0)], center: .init(x: 0.75, y: 0.8),
                                         startRadius: 0, endRadius: 18))
        }
        .frame(width: 30, height: 30)
        .overlay(Circle().strokeBorder(Theme.ink.opacity(selected ? 0.8 : 0), lineWidth: 2).padding(-4))
        .padding(4)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(Theme.text(13, weight: .semibold))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 72, maximum: 110), spacing: 10)], alignment: .leading, spacing: 10) {
                content()
            }
        }
    }

    private func tile(_ title: String, selected: Bool, variant: (inout Mascot) -> Void, pick: @escaping () -> Void) -> some View {
        var m = mascot
        variant(&m)
        return Button(action: pick) {
            VStack(spacing: 6) {
                Canvas { ctx, size in
                    MascotArt.draw(ctx, in: CGRect(origin: .zero, size: size), pose: MascotArt.still(), mascot: m)
                }
                .frame(height: 64)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.space))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(selected ? Theme.accent(planet) : .clear, lineWidth: 2))
                Text(title)
                    .font(Theme.text(11.5, weight: selected ? .medium : .regular))
                    .foregroundStyle(selected ? Theme.ink : Theme.muted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
