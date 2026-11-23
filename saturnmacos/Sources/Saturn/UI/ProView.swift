import AppKit
import SwiftUI

/// Подписка Pro: оплата проходит в браузере, браузер возвращает пользователя ссылкой saturn://pro/activate?key=…
enum ProPlan {
    /// Страница оплаты. Пока магазина нет — nil, и кнопка честно говорит, что оплата ещё не открыта.
    static let checkoutBase: URL? = nil
    /// Цена Pro в рублях за месяц. Пока магазина нет — nil: вместо цены «Скоро», переключатель «Год» скрыт.
    static let monthlyPrice: Int? = nil
    static let yearlyDiscount = 15

    static func price(yearly: Bool) -> String? {
        guard let monthlyPrice else { return nil }
        let value = yearly ? Double(monthlyPrice) * (1 - Double(yearlyDiscount) / 100) : Double(monthlyPrice)
        return "\(Int(value.rounded())) ₽"
    }

    /// В ссылку уходит только id профиля, без имени и почты.
    static func checkoutURL(profile: String) -> URL? {
        guard let base = checkoutBase, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        c.queryItems = [URLQueryItem(name: "profile", value: profile), URLQueryItem(name: "return", value: "saturn://pro/activate")]
        return c.url
    }

    static let features: [(String, String, Bool)] = [
        ("square.stack", "Пространства и страницы без ограничений", false),
        ("envelope", "Больше почтовых ящиков", true),
        ("sparkles", "Обработка страниц моделями Artifact без своего ключа", true),
        ("arrow.triangle.2.circlepath", "Синхронизация между Mac", true),
        ("point.3.connected.trianglepath.dotted", "Artifact MCP с записью для агентов", false),
        ("paintpalette", "Эксклюзивные образы Artifact", true),
    ]
}

struct ProView: View {
    @EnvironmentObject var profiles: ProfileStore
    @State private var notReady = false
    @State private var yearly = false

    private var isPro: Bool { profiles.current.plan == .pro }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                header
                if ProPlan.monthlyPrice != nil { billingToggle }
                HStack(alignment: .top, spacing: 16) {
                    freeCard
                    proCard
                }
                .frame(maxWidth: 760)
                AccountPanel().frame(maxWidth: 760)
            }
            .padding(.horizontal, 40).padding(.top, 44).padding(.bottom, 48)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.bg)
        .alert("Оплата ещё не открыта", isPresented: $notReady) {
            Button("Понятно", role: .cancel) {}
        } message: { Text("Магазин Artifact Pro появится в одном из следующих обновлений. А пока Pro можно получить, записавшись на тестирование.") }
    }

    // MARK: Шапка

    private var header: some View {
        VStack(spacing: 14) {
            HStack(spacing: 6) {
                Capsule().fill(Theme.muted).frame(width: 9, height: 5)
                Text("Тарифы").font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            }
            VStack(spacing: 0) {
                Text("Простые тарифы.").foregroundStyle(Theme.ink)
                Text("Без сюрпризов.").foregroundStyle(Theme.muted)
            }
            .font(Theme.display(44)).tracking(-1.2)
            .multilineTextAlignment(.center)
        }
    }

    private var billingToggle: some View {
        HStack(spacing: 12) {
            Text("Месяц").font(Theme.text(13.5)).foregroundStyle(yearly ? Theme.muted : Theme.ink)
            Button { withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { yearly.toggle() } } label: {
                ZStack(alignment: yearly ? .trailing : .leading) {
                    Capsule().fill(Theme.hover).overlay(Capsule().strokeBorder(Theme.line))
                    Capsule().fill(Theme.muted.opacity(0.75)).frame(width: 20, height: 20).padding(.horizontal, 3)
                }
                .frame(width: 46, height: 26)
            }
            .buttonStyle(.plain)
            Text("Год −\(ProPlan.yearlyDiscount)%").font(Theme.text(13.5)).foregroundStyle(yearly ? Theme.ink : Theme.muted)
        }
    }

    // MARK: Карточки

    private var freeCard: some View {
        planCard(title: "Бесплатный", price: "0 ₽", note: "/мес",
                 blurb: "Для тех, кто собирает дела, заметки и почту в одном месте.",
                 features: ["Пространства, страницы и редактор", "Почта и календарь", "Свои модели и ключи", "Artifact MCP для чтения"],
                 current: !isPro, pro: false)
    }

    private var proCard: some View {
        planCard(title: "Pro", price: ProPlan.price(yearly: yearly) ?? "Скоро", note: ProPlan.monthlyPrice == nil ? "" : "/мес",
                 blurb: "Для тех, кто держит в голове слишком много.",
                 features: ["Всё из бесплатного", "Модели Artifact без своего ключа", "Больше почтовых ящиков", "Синхронизация между Mac",
                            "Artifact MCP с записью для агентов", "Эксклюзивные образы Artifact"],
                 current: isPro, pro: true)
    }

    private func planCard(title: String, price: String, note: String, blurb: String, features: [String], current: Bool, pro: Bool) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text(title).font(Theme.text(16))
                Spacer()
                if current { badge("Текущий") } else if pro { badge("Популярный") }
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(price).font(Theme.display(44)).tracking(-1.2)
                if !note.isEmpty { Text(note).font(Theme.text(13)).foregroundStyle(Theme.muted) }
            }
            Text(blurb).font(Theme.text(14)).foregroundStyle(Theme.muted).lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true).frame(minHeight: 40, alignment: .topLeading)
            VStack(alignment: .leading, spacing: 11) {
                ForEach(features, id: \.self) { f in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.muted)
                        Text(f).font(Theme.text(13.5)).foregroundStyle(Theme.ink.opacity(0.8))
                    }
                }
            }
            Spacer(minLength: 4)
            if pro {
                Button {
                    if let url = ProPlan.checkoutURL(profile: profiles.current.id) { NSWorkspace.shared.open(url) } else { notReady = true }
                } label: {
                    Text(isPro ? "Pro активен" : "Оформить в браузере").frame(maxWidth: .infinity).frame(height: 28)
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(isPro)
            } else {
                Text(isPro ? "Доступен всегда" : "Ваш план").font(Theme.text(12.5, weight: .medium)).foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity).frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.bg.opacity(0.6)))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.line))
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, minHeight: 440, alignment: .topLeading)
        .background {
            ZStack {
                RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.surface)
                if pro {
                    Painterly(palette: .meadow)
                        .mask(LinearGradient(colors: [.clear, .clear, .black.opacity(0.9)], startPoint: .leading, endPoint: .trailing))
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .opacity(0.9)
                }
            }
        }
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.line))
        .shadow(color: .black.opacity(pro ? 0.08 : 0.03), radius: pro ? 22 : 8, y: pro ? 10 : 2)
    }

    private func badge(_ text: String) -> some View {
        Text(text).font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            .padding(.horizontal, 8).frame(height: 22)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Theme.bg.opacity(0.7)))
            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.line))
    }
}
