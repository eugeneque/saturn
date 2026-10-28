import AppKit
import SwiftUI

/// Подписка Pro: оплата проходит в браузере, браузер возвращает пользователя ссылкой saturn://pro/activate?key=…
enum ProPlan {
    /// Страница оплаты. Пока магазина нет — nil, и кнопка честно говорит, что оплата ещё не открыта.
    static let checkoutBase: URL? = nil
    static let price = "—"

    /// В ссылку уходит только id профиля, без имени и почты.
    static func checkoutURL(profile: String) -> URL? {
        guard let base = checkoutBase, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        c.queryItems = [URLQueryItem(name: "profile", value: profile), URLQueryItem(name: "return", value: "saturn://pro/activate")]
        return c.url
    }

    /// Ключ сохраняется, но план становится Pro только после проверки на сервере — её добавим вместе с магазином.
    @MainActor
    static func activate(key: String, profiles: ProfileStore) {
        Keychain.set(key, for: "\(profiles.current.id)/pro")
        profiles.update { $0.plan = .pending }
    }

    static let features: [(String, String, Bool)] = [
        ("square.stack", "Пространства и страницы без ограничений", false),
        ("envelope", "Больше почтовых ящиков", true),
        ("sparkles", "Обработка страниц моделями Saturn без своего ключа", true),
        ("arrow.triangle.2.circlepath", "Синхронизация между Mac", true),
        ("point.3.connected.trianglepath.dotted", "Saturn MCP с записью для агентов", false),
        ("paintpalette", "Эксклюзивные образы Saturn", true),
    ]
}

struct ProView: View {
    @EnvironmentObject var profiles: ProfileStore
    @State private var enteringKey = false
    @State private var key = ""
    @State private var notReady = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                Moment(corners: ("Ask questions.", "Saturn Pro", "Get answers.")) {
                    VStack(spacing: 14) {
                        SaturnAvatar(size: 64)
                        (Text("Saturn ") + Text("Pro").italic())
                            .font(Theme.display(56)).tracking(-1.5).foregroundStyle(.white)
                        Text("Для тех, кто держит в голове слишком много.")
                            .font(Theme.text(15)).foregroundStyle(.white.opacity(0.65))
                    }
                    .padding(40)
                }
                .frame(height: 340)

                HStack(alignment: .top, spacing: 16) {
                    plan(title: "Бесплатный", price: "0 ₽", note: "Навсегда", current: profiles.current.plan == .free, pro: false)
                    plan(title: "Pro", price: ProPlan.price, note: "в месяц", current: profiles.current.plan != .free, pro: true)
                }

                VStack(alignment: .leading, spacing: 12) {
                    Text("Что входит").font(Theme.display(22)).tracking(-0.4)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 12)], spacing: 12) {
                        ForEach(ProPlan.features, id: \.1) { f in
                            HStack(spacing: 12) {
                                Image(systemName: f.0).frame(width: 32, height: 32).background(Circle().fill(Theme.bg))
                                Text(f.1).font(Theme.text(13.5))
                                Spacer()
                                Chip(text: f.2 ? "Pro" : "Все", color: f.2 ? .accentColor : Theme.muted)
                            }
                            .card(padding: 12)
                        }
                    }
                }
            }
            .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
            .frame(maxWidth: 980, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .alert("Ключ Saturn Pro", isPresented: $enteringKey) {
            TextField("SATURN-XXXX-XXXX", text: $key)
            Button("Активировать") { if !key.isEmpty { ProPlan.activate(key: key, profiles: profiles) } }
            Button("Отмена", role: .cancel) {}
        } message: { Text("Ключ приходит на почту после оплаты.") }
        .alert("Оплата ещё не открыта", isPresented: $notReady) {
            Button("Понятно", role: .cancel) {}
        } message: { Text("Магазин Saturn Pro появится в одном из следующих обновлений. Сейчас все функции бесплатного плана доступны без ограничений.") }
    }

    private func plan(title: String, price: String, note: String, current: Bool, pro: Bool) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                MonoLabel(title)
                Spacer()
                if current { Chip(text: profiles.current.plan == .pending && pro ? "Ждёт проверки" : "Текущий", color: .accentColor) }
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(price).font(Theme.display(40)).tracking(-1)
                Text(note).font(Theme.text(13)).foregroundStyle(Theme.muted)
            }
            if pro {
                Button {
                    if let url = ProPlan.checkoutURL(profile: profiles.current.id) { NSWorkspace.shared.open(url) } else { notReady = true }
                } label: {
                    Label("Оформить в браузере", systemImage: "arrow.up.right").frame(maxWidth: .infinity)
                }
                .buttonStyle(PrimaryButtonStyle())
                Button("У меня есть ключ") { enteringKey = true }.buttonStyle(.plain)
                    .font(Theme.text(12.5, weight: .medium)).foregroundStyle(Theme.muted)
            } else {
                Text("Пространства, страницы, редактор, почта, свои модели и Saturn MCP.")
                    .font(Theme.text(12.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 20)
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous)
            .strokeBorder(pro ? Theme.ink.opacity(0.6) : .clear, lineWidth: 1.5))
    }
}
