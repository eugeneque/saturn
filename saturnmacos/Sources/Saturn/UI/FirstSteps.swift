import SwiftUI

/// «Первые шаги»: карточка внизу сайдбара для тех, кто только что прошёл знакомство.
/// Показывается, пока шаги не выполнены или её не закрыли; профили, созданные до неё, её не видят.
enum FirstSteps {
    static let onKey = "firstSteps.on"
    static let doneKey = "firstSteps.done"

    enum Step: String, CaseIterable {
        case page, mail, calendar, look

        var symbol: String {
            switch self {
            case .page: return "doc.text"
            case .mail: return "envelope"
            case .calendar: return "calendar"
            case .look: return "paintpalette"
            }
        }
        var title: String {
            switch self {
            case .page: return "Первая страница"
            case .mail: return "Подключите почту"
            case .calendar: return "Подключите календарь"
            case .look: return "Выберите планету"
            }
        }
        var detail: String {
            switch self {
            case .page: return "Запишите мысль, задачу или план: всё лежит в ваших пространствах."
            case .mail: return "Письма из всех ящиков будут рядом со страницами и встречами."
            case .calendar: return "События появятся на главной и в сайдбаре."
            case .look: return "Акцентный цвет и образ Artifact — под ваше настроение."
            }
        }
        var action: String {
            switch self {
            case .page: return "Создать"
            case .mail: return "Подключить"
            case .calendar: return "Подключить"
            case .look: return "Выбрать"
            }
        }
    }

    /// Включить блок для профиля (вызывается в конце знакомства).
    @MainActor static func start(_ library: Library) { library.setSetting(onKey, "1") }
}

struct FirstStepsCard: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var workspace: Workspace
    @EnvironmentObject var mail: MailCenter
    @EnvironmentObject var calendars: CalendarCenter
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    var connectCalendar: () -> Void

    @State private var index = 0
    @State private var chosen = false

    private var marked: Set<String> {
        Set((library.setting(FirstSteps.doneKey) ?? "").split(separator: ",").map(String.init))
    }

    private func isDone(_ s: FirstSteps.Step) -> Bool {
        if marked.contains(s.rawValue) { return true }
        switch s {
        case .mail: return !mail.accounts.isEmpty
        case .calendar: return !calendars.accounts.isEmpty
        case .page: return !library.pages.isEmpty
        case .look: return false
        }
    }

    private var steps: [FirstSteps.Step] { FirstSteps.Step.allCases }
    private var doneCount: Int { steps.filter(isDone).count }
    private var visible: Bool { library.setting(FirstSteps.onKey) == "1" && doneCount < steps.count }

    var body: some View {
        if visible {
            let step = steps[min(index, steps.count - 1)]
            VStack(spacing: 0) {
                ZStack {
                    Painterly(palette: .sky)
                    VStack(spacing: 8) {
                        Image(systemName: isDone(step) ? "checkmark" : step.symbol)
                            .font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.accent(planet))
                            .frame(width: 38, height: 38).background(Circle().fill(.white))
                            .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
                        Button { run(step) } label: {
                            Text(isDone(step) ? "Готово" : step.action)
                                .font(Theme.text(12, weight: .medium)).foregroundStyle(.white)
                                .padding(.horizontal, 12).frame(height: 24)
                                .background(Capsule().fill(Color(hex: 0x1C1C1E)))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .frame(height: 104)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                VStack(alignment: .leading, spacing: 4) {
                    Text(step.title).font(Theme.text(14, weight: .medium)).foregroundStyle(Theme.ink)
                    Text(step.detail).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true).lineLimit(3)
                    HStack(spacing: 8) {
                        ring
                        Text("\(doneCount) из \(steps.count)").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        Spacer()
                        Button("Пропустить") { dismiss() }
                            .buttonStyle(.plain).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
                        Button { next() } label: {
                            Text("Далее").font(Theme.text(11.5, weight: .medium)).foregroundStyle(Theme.ink)
                                .padding(.horizontal, 9).frame(height: 22)
                                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Theme.hover))
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.top, 6)
                }
                .padding(.horizontal, 10).padding(.top, 10).padding(.bottom, 8)
            }
            .padding(4)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
            .shadow(color: .black.opacity(0.05), radius: 8, y: 2)
            .padding(.bottom, 8)
            .onAppear {
                if !chosen { chosen = true; index = steps.firstIndex { !isDone($0) } ?? 0 }
            }
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    private var ring: some View {
        ZStack {
            Circle().stroke(Theme.line, lineWidth: 2)
            Circle().trim(from: 0, to: CGFloat(doneCount) / CGFloat(steps.count))
                .stroke(Theme.accent(planet), style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
        }
        .frame(width: 16, height: 16)
    }

    private func mark(_ s: FirstSteps.Step) {
        var set = marked
        set.insert(s.rawValue)
        library.setSetting(FirstSteps.doneKey, set.sorted().joined(separator: ","))
    }

    private func next() {
        withAnimation(.easeOut(duration: 0.2)) {
            let order = (1...steps.count).map { (index + $0) % steps.count }
            index = order.first { !isDone(steps[$0]) } ?? (index + 1) % steps.count
        }
    }

    private func dismiss() {
        withAnimation(.easeOut(duration: 0.2)) { library.setSetting(FirstSteps.onKey, nil) }
    }

    private func run(_ s: FirstSteps.Step) {
        switch s {
        case .page:
            let space = library.spaces.first?.id ?? library.createSpace(name: "Личное", icon: "🗂️")
            workspace.open(.page(library.createPage(space: space, folder: nil)))
        case .mail:
            workspace.open(.mail)
        case .calendar:
            connectCalendar()
        case .look:
            workspace.settingsSection = .general
            workspace.open(.settings)
        }
        if s == .page || s == .look { mark(s) }
        if isDone(s) || s == .page || s == .look { next() }
    }
}
