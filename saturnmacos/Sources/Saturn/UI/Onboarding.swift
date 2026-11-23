import SwiftUI
import UniformTypeIdentifiers

/// Первый вход в профиль: аватар, имя и ник → пространства → готово.
/// Слева — «момент» с заголовком шага, справа — рабочая поверхность с формой.
struct OnboardingView: View {
    @EnvironmentObject var account: AccountCenter
    @EnvironmentObject var profiles: ProfileStore

    enum Step: Int, CaseIterable { case profile, spaces, done }

    @State private var step = Step.profile
    // Профиль
    @State private var name = ""
    @State private var nickname = ""
    @State private var color = Paint.sky
    @State private var photo: NSImage?
    @State private var photoChanged = false
    // Пространства
    @State private var picked: [Suggestion] = []
    @State private var custom = ""
    @State private var created: [Space] = []
    @State private var saving = false

    struct Suggestion: Hashable {
        let icon: String
        let name: String
    }

    static let suggestions = [
        Suggestion(icon: "🪐", name: "Личное"), Suggestion(icon: "💼", name: "Работа"), Suggestion(icon: "📚", name: "Учёба"),
        Suggestion(icon: "🚀", name: "Проекты"), Suggestion(icon: "💡", name: "Идеи"), Suggestion(icon: "🌿", name: "Здоровье"),
        Suggestion(icon: "✈️", name: "Путешествия"), Suggestion(icon: "💰", name: "Финансы"), Suggestion(icon: "📖", name: "Чтение"),
        Suggestion(icon: "🏠", name: "Дом"),
    ]

    var body: some View {
        HStack(spacing: 0) {
            Moment(radius: 0) { story }
                .frame(width: 430)
            VStack(spacing: 0) {
                ScrollView {
                    Group {
                        switch step {
                        case .profile: profileStep
                        case .spaces: SpacesStep(library: profiles.library, picked: $picked, custom: $custom)
                        case .done: doneStep
                        }
                    }
                    .frame(maxWidth: 520, alignment: .leading)
                    .padding(.horizontal, 48).padding(.top, 72).padding(.bottom, 24)
                    .frame(maxWidth: .infinity)
                }
                Rectangle().fill(Theme.line).frame(height: 1)
                actions
            }
            .background(Theme.surface)
        }
        .foregroundStyle(Theme.ink)
        .ignoresSafeArea()
        .onAppear(perform: prefill)
    }

    // MARK: - Левая панель

    private var story: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer()
            ArtifactBrandMark(size: 56, color: .white).padding(.bottom, 26)
            MonoLabel("Шаг \(step.rawValue + 1) из \(Step.allCases.count)", color: .white.opacity(0.5)).padding(.bottom, 14)
            Group {
                switch step {
                case .profile: SerifTitle("Как вас", italic: "зовут?", size: 44)
                case .spaces: SerifTitle("Где будут", italic: "жить", "заметки?", size: 44)
                case .done: SerifTitle("Добро", italic: "пожаловать.", size: 44)
                }
            }
            .foregroundStyle(.white)
            Text(storyText)
                .font(Theme.text(14)).foregroundStyle(.white.opacity(0.62))
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 14)
            Spacer()
            HStack(spacing: 6) {
                ForEach(Step.allCases, id: \.self) { s in
                    Capsule().fill(.white.opacity(s == step ? 0.9 : 0.25)).frame(width: s == step ? 22 : 6, height: 6)
                }
            }
            .animation(.easeInOut(duration: 0.25), value: step)
        }
        .padding(44)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var storyText: String {
        switch step {
        case .profile: return "Аватар и имя видите вы, ник — ваш адрес в Artifact: по нему вас найдут, когда появятся общие пространства."
        case .spaces: return "Пространства — крупные разделы вашей базы: работа, учёба, личное. Внутри — папки и страницы. Добавить новые можно в любой момент."
        case .done: return "Подключите почту, календарь и модели в «Приложениях» — и Artifact начнёт собирать всё в одно место."
        }
    }

    // MARK: - Шаг 1: профиль

    private var draft: Profile {
        var p = profiles.current
        p.name = name.isEmpty ? p.name : name
        p.color = color.rawValue
        p.plan = .free // без кольца Pro: в превью важно само фото
        return p
    }

    private var profileStep: some View {
        VStack(alignment: .leading, spacing: 26) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Профиль")
                Text("Расскажите о себе").font(Theme.display(28)).tracking(-0.6)
            }
            HStack(spacing: 20) {
                ProfileAvatar(profile: draft, size: 92, image: photoChanged ? photo : nil)
                    .overlay(alignment: .bottomTrailing) {
                        Image(systemName: "camera.fill").font(.system(size: 11)).foregroundStyle(Theme.bg)
                            .frame(width: 28, height: 28).background(Circle().fill(Theme.ink))
                            .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 2.5))
                    }
                    .onTapGesture(perform: pickPhoto)
                    .help("Выбрать фото")
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Button("Выбрать фото", action: pickPhoto).buttonStyle(QuietButtonStyle())
                        if photoChanged ? photo != nil : profiles.current.avatar != nil {
                            Button("Убрать") { photo = nil; photoChanged = true }.buttonStyle(QuietButtonStyle())
                        }
                    }
                    HStack(spacing: 6) {
                        ForEach(Paint.allCases.filter { $0 != .agent }) { p in
                            Button { color = p } label: {
                                Circle().fill(Theme.accent(p)).frame(width: 18, height: 18)
                                    .overlay(Circle().strokeBorder(Theme.ink.opacity(color == p ? 0.8 : 0), lineWidth: 2).padding(-3))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    Text("Цвет — для аватара без фото").font(Theme.text(11.5)).foregroundStyle(Theme.faint)
                }
            }
            field("Имя", hint: "Так Artifact обращается к вам на дашборде.") {
                TextField("Как вас зовут", text: $name).textFieldStyle(OnboardingFieldStyle())
            }
            field("Никнейм", hint: nicknameHint) {
                HStack(spacing: 2) {
                    Text("@").font(Theme.text(15)).foregroundStyle(Theme.muted)
                    TextField("nickname", text: $nickname).textFieldStyle(.plain).font(Theme.text(15))
                        .onChange(of: nickname) { _, v in
                            let clean = String(v.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == ".") }.prefix(24))
                            if clean != v { nickname = clean }
                        }
                        .onSubmit(next)
                }
                .padding(.horizontal, 12).frame(height: 40)
                .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.bg))
                .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
            }
        }
    }

    private var nicknameValid: Bool { nickname.count >= 3 && nickname.count <= 24 }
    private var nicknameHint: String { "3–24 символа: латиница, цифры, точка и подчёркивание." }

    private func field<Content: View>(_ title: String, hint: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(Theme.text(13, weight: .medium))
            content()
            Text(hint).font(Theme.text(12)).foregroundStyle(Theme.muted)
        }
    }

    private func pickPhoto() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.message = "Фото для аватара"
        guard panel.runModal() == .OK, let url = panel.url, let image = NSImage(contentsOf: url) else { return }
        photo = image
        photoChanged = true
    }

    // MARK: - Шаг 3: готово

    private var doneStep: some View {
        VStack(alignment: .leading, spacing: 26) {
            HStack(spacing: 16) {
                ProfileAvatar(profile: profiles.current, size: 64)
                VStack(alignment: .leading, spacing: 3) {
                    Text(profiles.current.name).font(Theme.display(26)).tracking(-0.5)
                    Text("@\(profiles.current.nickname ?? nickname) · \(account.email)").font(Theme.text(13)).foregroundStyle(Theme.muted)
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                MonoLabel("Ваши пространства")
                FlowChips(items: profiles.library.spaces.map { ($0.icon, $0.name) })
            }
            VStack(alignment: .leading, spacing: 12) {
                MonoLabel("Что дальше")
                tip("envelope", "Почта и календарь", "Приложения → подключите ящики и Яндекс Календарь или CalDAV.")
                tip("waveform", "Встречи", "Artifact сам предложит записать звонок и напишет по нему страницу.")
                tip("cpu", "Локальные модели", "Настройки → «Автоматизация и ИИ»: загрузите модели для расшифровки и саммари.")
            }
        }
    }

    private func tip(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).font(.system(size: 13)).frame(width: 32, height: 32).background(Circle().fill(Theme.bg))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.text(13.5, weight: .medium))
                Text(text).font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - Кнопки

    private var actions: some View {
        HStack(spacing: 10) {
            if let error = account.error, step == .profile {
                Text(error).font(Theme.text(12.5)).foregroundStyle(.red).lineLimit(2)
            }
            Spacer()
            if step == .spaces {
                Button("Назад") { step = .profile }.buttonStyle(QuietButtonStyle())
            }
            Button(action: next) {
                HStack(spacing: 6) {
                    if saving || account.busy { ProgressView().controlSize(.small) }
                    Text(step == .done ? "Открыть Artifact" : step == .spaces && picked.isEmpty ? "Пропустить" : "Далее")
                }
                .frame(minWidth: 110)
            }
            .buttonStyle(PrimaryButtonStyle())
            .keyboardShortcut(.defaultAction)
            .disabled(saving || account.busy || (step == .profile && (name.trimmingCharacters(in: .whitespaces).isEmpty || !nicknameValid)))
        }
        .padding(.horizontal, 28)
        .frame(height: 64)
    }

    private func next() {
        switch step {
        case .profile:
            guard nicknameValid, !name.trimmingCharacters(in: .whitespaces).isEmpty, !saving else { return }
            saving = true
            Task {
                defer { saving = false }
                let n = name.trimmingCharacters(in: .whitespaces)
                guard await account.saveProfile(name: n, nickname: nickname) else { return }
                let saved = account.user?.nickname ?? nickname
                profiles.update {
                    $0.name = n
                    $0.nickname = saved
                    $0.color = color.rawValue
                    if !account.email.isEmpty { $0.email = account.email }
                }
                if photoChanged { profiles.setAvatar(photo) }
                withAnimation(.easeInOut(duration: 0.2)) { step = .spaces }
            }
        case .spaces:
            let lib = profiles.library
            for s in picked where !lib.spaces.contains(where: { $0.name.lowercased() == s.name.lowercased() }) {
                lib.createSpace(name: s.name, icon: s.icon)
            }
            picked = []
            withAnimation(.easeInOut(duration: 0.2)) { step = .done }
        case .done:
            FirstSteps.start(profiles.library)
            profiles.update { $0.onboarded = true }
        }
    }

    private func prefill() {
        let p = profiles.current
        let server = account.user
        name = (server?.name).flatMap { $0.isEmpty ? nil : $0 } ?? p.name
        color = Paint(rawValue: p.color) ?? .sky
        if let nick = p.nickname ?? server?.nickname, !nick.isEmpty {
            nickname = nick
        } else {
            // Подсказка из почты: anna.petrova@… → anna.petrova
            let local = account.email.split(separator: "@").first.map(String.init) ?? ""
            nickname = String(local.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == ".") }.prefix(24))
        }
    }
}

/// Шаг 2: готовые пространства (уже созданные отмечены) и своё.
private struct SpacesStep: View {
    @ObservedObject var library: Library
    @Binding var picked: [OnboardingView.Suggestion]
    @Binding var custom: String

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 6) {
                MonoLabel("Пространства")
                Text("Выберите, с чего начать").font(Theme.display(28)).tracking(-0.6)
            }
            if !library.spaces.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Уже есть").font(Theme.text(13, weight: .medium))
                    FlowChips(items: library.spaces.map { ($0.icon, $0.name) })
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                Text("Добавить").font(Theme.text(13, weight: .medium))
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    ForEach(available, id: \.self) { s in
                        let on = picked.contains(s)
                        Button {
                            if on { picked.removeAll { $0 == s } } else { picked.append(s) }
                        } label: {
                            HStack(spacing: 8) {
                                Text(s.icon)
                                Text(s.name).font(Theme.text(13.5)).lineLimit(1).minimumScaleFactor(0.85)
                                Spacer(minLength: 4)
                                Image(systemName: on ? "checkmark.circle.fill" : "plus.circle")
                                    .foregroundStyle(on ? Color.accentColor : Theme.faint)
                            }
                            .padding(.horizontal, 12).frame(height: 40)
                            .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous)
                                .fill(on ? Color.accentColor.opacity(0.1) : Theme.bg))
                            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous)
                                .strokeBorder(on ? Color.accentColor.opacity(0.5) : Theme.line))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Своё").font(Theme.text(13, weight: .medium))
                HStack(spacing: 8) {
                    TextField("Название пространства", text: $custom).textFieldStyle(OnboardingFieldStyle()).onSubmit(addCustom)
                    Button("Добавить", action: addCustom).buttonStyle(QuietButtonStyle())
                        .disabled(custom.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }

    /// Предложения без уже созданных; свои — в конце списка, отмеченными.
    private var available: [OnboardingView.Suggestion] {
        let existing = Set(library.spaces.map { $0.name.lowercased() })
        let base = OnboardingView.suggestions.filter { !existing.contains($0.name.lowercased()) }
        return base + picked.filter { !base.contains($0) }
    }

    private func addCustom() {
        let n = custom.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        let s = OnboardingView.Suggestion(icon: "🗂️", name: String(n.prefix(60)))
        if !picked.contains(s) { picked.append(s) }
        custom = ""
    }
}

/// Чипы «значок + название» в несколько строк.
private struct FlowChips: View {
    let items: [(String, String)]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 8, alignment: .leading)], alignment: .leading, spacing: 8) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 6) {
                    if !item.0.isEmpty { Text(item.0) }
                    Text(item.1).font(Theme.text(13)).lineLimit(1)
                }
                .padding(.horizontal, 10).frame(height: 30)
                .background(Capsule().fill(Theme.bg))
                .overlay(Capsule().strokeBorder(Theme.line))
            }
        }
    }
}

struct OnboardingFieldStyle: TextFieldStyle {
    func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .textFieldStyle(.plain)
            .font(Theme.text(15))
            .padding(.horizontal, 12).frame(height: 40)
            .background(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).fill(Theme.bg))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius, style: .continuous).strokeBorder(Theme.line))
    }
}
