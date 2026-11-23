import SwiftUI

private let recRed = Color(red: 1.0, green: 0.27, blue: 0.3)

private extension MeetingRecorder {
    var serviceTitle: String {
        guard let m = meeting, m.app.id != MeetingApp.generic.id else { return "Встреча" }
        return m.app.title
    }
}

/// Значок сервиса встречи: иконка приложения, где идёт звонок, или микрофон.
private struct MeetingIcon: View {
    let meeting: DetectedMeeting?
    var size: CGFloat = 20

    var body: some View {
        if let icon = meeting?.icon {
            Image(nsImage: icon).resizable().frame(width: size, height: size)
        } else {
            Image(systemName: "mic.fill")
                .font(.system(size: size * 0.5, weight: .bold))
                .foregroundStyle(.white.opacity(0.8))
                .frame(width: size, height: size)
                .background(Circle().fill(.white.opacity(0.12)))
        }
    }
}

private struct PillButton: View {
    let title: String
    var symbol: String?
    var fill: Color = .white.opacity(0.14)
    var ink: Color = .white
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let symbol { Image(systemName: symbol).font(.system(size: 9, weight: .bold)) }
                Text(title).font(.system(size: 11, weight: .semibold, design: .rounded))
            }
            .foregroundStyle(ink)
            .padding(.horizontal, 10)
            .frame(height: 22)
            .background(Capsule().fill(fill))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

private struct CloseButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "xmark")
                .font(.system(size: 8.5, weight: .bold))
                .foregroundStyle(.white.opacity(0.55))
                .frame(width: 22, height: 22)
                .background(Circle().fill(.white.opacity(0.08)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }
}

/// Строка под свёрнутой чёлкой: «Встреча в Zoom — записать?», ход расшифровки, «готово — открыть».
struct MeetingPrompt: View {
    @EnvironmentObject var meetings: MeetingRecorder

    var body: some View {
        HStack(spacing: 8) {
            switch meetings.phase {
            case .offer:
                MeetingIcon(meeting: meetings.meeting, size: 18)
                text("Встреча в \(meetings.serviceTitle)", sub: "Записать и расшифровать?")
                PillButton(title: "Записать", symbol: "record.circle", fill: recRed, action: meetings.start)
                CloseButton(action: meetings.dismiss)
            case .processing:
                ProgressRing(value: meetings.progress)
                text(meetings.stage + "…", sub: "\(Int(meetings.progress * 100))% · на устройстве")
            case .done:
                Image(systemName: "checkmark.circle.fill").font(.system(size: 16)).foregroundStyle(.green)
                text("Расшифровка готова", sub: meetings.serviceTitle)
                PillButton(title: "Открыть", action: meetings.openResult)
                CloseButton(action: meetings.dismiss)
            case .failed(let message):
                Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 14)).foregroundStyle(.yellow)
                text("Не получилось записать", sub: message)
                CloseButton(action: meetings.dismiss)
            default:
                EmptyView()
            }
        }
        .padding(.horizontal, 12)
    }

    private func text(_ title: String, sub: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.system(size: 11.5, weight: .semibold, design: .rounded)).foregroundStyle(.white)
            Text(sub).font(.system(size: 10, design: .rounded)).foregroundStyle(.white.opacity(0.5))
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Правое «ухо» свёрнутой чёлки во время записи: красная точка и таймер.
struct RecGlyph: View {
    let started: Date

    var body: some View {
        HStack(spacing: 3) {
            RecDot(size: 6)
            Text(started, style: .timer)
                .font(.system(size: 9.5, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(.white.opacity(0.9))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct RecDot: View {
    var size: CGFloat = 7
    @State private var on = false

    var body: some View {
        Circle()
            .fill(recRed)
            .frame(width: size, height: size)
            .opacity(on ? 0.35 : 1)
            .onAppear { withAnimation(.easeInOut(duration: 0.8).repeatForever()) { on = true } }
    }
}

private struct ProgressRing: View {
    let value: Double

    var body: some View {
        ZStack {
            Circle().stroke(.white.opacity(0.15), lineWidth: 2.5)
            Circle().trim(from: 0, to: max(value, 0.03))
                .stroke(.white, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.smooth, value: value)
        }
        .frame(width: 16, height: 16)
    }
}

/// Карточка встречи в раскрытой чёлке: предложение, запись с уровнями двух дорожек, расшифровка, результат.
struct MeetingCard: View {
    @EnvironmentObject var meetings: MeetingRecorder

    var body: some View {
        HStack(spacing: 10) {
            MeetingIcon(meeting: meetings.meeting, size: 34)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                    .foregroundStyle(.white)
                subtitle
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundStyle(.white.opacity(0.55))
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            actions
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .transition(.opacity)
    }

    private var title: String {
        switch meetings.phase {
        case .offer: return "Встреча в \(meetings.serviceTitle)"
        case .recording: return "Записываю · \(meetings.serviceTitle)"
        case .processing: return meetings.stage
        case .done: return "Расшифровка готова"
        case .failed: return "Не получилось записать"
        case .idle: return ""
        }
    }

    @ViewBuilder private var subtitle: some View {
        switch meetings.phase {
        case .offer: Text("Записать и расшифровать на устройстве?")
        case .recording:
            HStack(spacing: 8) {
                if let started = meetings.started { Text(started, style: .timer).monospacedDigit().foregroundStyle(.white.opacity(0.85)) }
                LevelMeter(label: "Я") { meetings.levels.me }
                LevelMeter(label: "Они") { meetings.levels.others }
            }
        case .processing: Text("\(Int(meetings.progress * 100))% · звук не уходит с устройства")
        case .done: Text("Страница в пространстве «Встречи»")
        case .failed(let message): Text(message)
        case .idle: EmptyView()
        }
    }

    @ViewBuilder private var actions: some View {
        switch meetings.phase {
        case .offer:
            PillButton(title: "Записать", symbol: "record.circle", fill: recRed, action: meetings.start)
            CloseButton(action: meetings.dismiss)
        case .recording:
            PillButton(title: "Стоп", symbol: "stop.fill", fill: .white.opacity(0.9), ink: .black, action: meetings.stop)
        case .processing:
            ProgressRing(value: meetings.progress)
        case .done:
            PillButton(title: "Открыть", action: meetings.openResult)
            CloseButton(action: meetings.dismiss)
        case .failed:
            CloseButton(action: meetings.dismiss)
        case .idle:
            EmptyView()
        }
    }
}

/// Пять сегментов громкости дорожки; уровень опрашивается 15 раз в секунду.
private struct LevelMeter: View {
    let label: String
    let level: () -> Float

    var body: some View {
        HStack(spacing: 3) {
            Text(label).font(.system(size: 9.5, weight: .semibold, design: .rounded)).foregroundStyle(.white.opacity(0.45))
            TimelineView(.animation(minimumInterval: 1.0 / 15)) { _ in
                // RMS речи — примерно 0.01…0.2; логарифм растягивает шкалу.
                let lit = Int(((log10(max(Double(level()), 1e-4)) + 3) / 2.2 * 5).rounded())
                HStack(spacing: 1.5) {
                    ForEach(0..<5, id: \.self) { i in
                        RoundedRectangle(cornerRadius: 1)
                            .fill(i < lit ? (i >= 4 ? recRed : Color.green) : .white.opacity(0.15))
                            .frame(width: 3, height: 8)
                    }
                }
            }
        }
    }
}
