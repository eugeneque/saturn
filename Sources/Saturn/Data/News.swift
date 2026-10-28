import Foundation

/// Новостные ленты: российские и американские издания по RSS. Без ключей и аккаунтов, только https.
struct NewsSource: Identifiable, Hashable {
    enum Region: String, CaseIterable, Identifiable {
        case russia, usa
        var id: String { rawValue }
        var title: String { self == .russia ? "Россия" : "США" }
        var flag: String { self == .russia ? "🇷🇺" : "🇺🇸" }
    }

    let id: String
    let name: String
    let region: Region
    let url: String
    /// Фирменный цвет — для значка источника.
    let color: UInt32

    static let all: [NewsSource] = [
        NewsSource(id: "ria", name: "РИА Новости", region: .russia, url: "https://ria.ru/export/rss2/archive/index.xml", color: 0x2A6CD6),
        NewsSource(id: "tass", name: "ТАСС", region: .russia, url: "https://tass.ru/rss/v2.xml", color: 0x1F4E9B),
        NewsSource(id: "interfax", name: "Интерфакс", region: .russia, url: "https://www.interfax.ru/rss.asp", color: 0xC8102E),
        NewsSource(id: "rbc", name: "РБК", region: .russia, url: "https://rssexport.rbc.ru/rbcnews/news/30/full.rss", color: 0x00A651),
        NewsSource(id: "kommersant", name: "Коммерсантъ", region: .russia, url: "https://www.kommersant.ru/RSS/news.xml", color: 0xB8B8B8),
        NewsSource(id: "vedomosti", name: "Ведомости", region: .russia, url: "https://www.vedomosti.ru/rss/news", color: 0xE8A33D),
        NewsSource(id: "lenta", name: "Лента.ру", region: .russia, url: "https://lenta.ru/rss/news", color: 0x5B8DEF),
        NewsSource(id: "meduza", name: "Медуза", region: .russia, url: "https://meduza.io/rss/all", color: 0xB88B58),
        NewsSource(id: "nyt", name: "The New York Times", region: .usa, url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml", color: 0xD9D9D9),
        NewsSource(id: "wsj", name: "Wall Street Journal", region: .usa, url: "https://feeds.a.dj.com/rss/RSSWorldNews.xml", color: 0x9C9C9C),
        NewsSource(id: "npr", name: "NPR", region: .usa, url: "https://feeds.npr.org/1001/rss.xml", color: 0xD62021),
        NewsSource(id: "cnbc", name: "CNBC", region: .usa, url: "https://www.cnbc.com/id/100003114/device/rss/rss.html", color: 0x005594),
        NewsSource(id: "bloomberg", name: "Bloomberg", region: .usa, url: "https://feeds.bloomberg.com/markets/news.rss", color: 0x7B61FF),
        NewsSource(id: "abc", name: "ABC News", region: .usa, url: "https://abcnews.go.com/abcnews/topstories", color: 0x3A6EA5),
        NewsSource(id: "cbs", name: "CBS News", region: .usa, url: "https://www.cbsnews.com/latest/rss/main", color: 0x4C8BF5),
        NewsSource(id: "fox", name: "Fox News", region: .usa, url: "https://moxie.foxnews.com/google-publisher/latest.xml", color: 0x1E5AA8),
    ]

    static func find(_ id: String) -> NewsSource? { all.first { $0.id == id } }
}

struct NewsItem: Identifiable, Hashable {
    let id: String
    let source: String
    let title: String
    let summary: String
    let link: URL
    let date: Date
    let image: URL?

    var feed: NewsSource? { NewsSource.find(source) }
}

@MainActor
final class NewsStore: ObservableObject {
    static let shared = NewsStore()

    @Published private(set) var items: [NewsItem] = []
    @Published private(set) var loading = false
    @Published private(set) var updated: Date?
    /// Источники, которые не ответили при последнем обновлении.
    @Published private(set) var failed: Set<String> = []
    @Published var disabled: Set<String> {
        didSet { AppPaths.defaults.set(Array(disabled), forKey: Self.disabledKey) }
    }
    /// Прочитанное — приглушается в ленте.
    @Published private(set) var read: Set<String> = []

    private static let disabledKey = "saturn.news.disabled"

    init() {
        disabled = Set(AppPaths.defaults.stringArray(forKey: Self.disabledKey) ?? [])
        Timer.scheduledTimer(withTimeInterval: 15 * 60, repeats: true) { _ in
            Task { @MainActor in await NewsStore.shared.refresh() }
        }
    }

    var sources: [NewsSource] { NewsSource.all.filter { !disabled.contains($0.id) } }

    var visible: [NewsItem] { items.filter { !disabled.contains($0.source) } }

    func refreshIfNeeded() {
        if let updated, Date().timeIntervalSince(updated) < 10 * 60 { return }
        Task { await refresh() }
    }

    func toggle(_ source: NewsSource) {
        if disabled.contains(source.id) { disabled.remove(source.id) } else { disabled.insert(source.id) }
        if !disabled.contains(source.id), !items.contains(where: { $0.source == source.id }) { Task { await refresh() } }
    }

    func markRead(_ item: NewsItem) { read.insert(item.id) }

    func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        let list = sources
        var fresh: [NewsItem] = []
        var bad: Set<String> = []
        await withTaskGroup(of: (String, [NewsItem]?).self) { group in
            for s in list { group.addTask { (s.id, await Self.fetch(s)) } }
            for await (id, result) in group {
                if let result { fresh += result } else { bad.insert(id) }
            }
        }
        // Источник не ответил — оставляем его прежние новости.
        let kept = items.filter { bad.contains($0.source) }
        var seen = Set<String>()
        items = (fresh + kept)
            .filter { seen.insert($0.id).inserted && $0.date <= Date().addingTimeInterval(600) }
            .sorted { $0.date > $1.date }
        failed = bad
        updated = Date()
    }

    private nonisolated static func fetch(_ source: NewsSource) async -> [NewsItem]? {
        var req = URLRequest(url: URL(string: source.url)!, timeoutInterval: 20)
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Saturn", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode ?? 200 < 400 else { return nil }
        let parsed = FeedParser.parse(data)
        guard !parsed.isEmpty else { return nil }
        return parsed.prefix(40).compactMap { e in
            guard let link = URL(string: e.link.trimmingCharacters(in: .whitespacesAndNewlines)), !e.title.isEmpty else { return nil }
            return NewsItem(id: source.id + "|" + link.absoluteString, source: source.id, title: e.title, summary: e.summary,
                            link: link, date: e.date ?? Date.distantPast, image: e.image.flatMap(URL.init(string:)))
        }
    }
}

// MARK: - RSS / Atom

/// Разбор RSS 2.0 и Atom: заголовок, ссылка, дата, текст без HTML и картинка (enclosure, media:*, <image>).
final class FeedParser: NSObject, XMLParserDelegate {
    struct Entry {
        var title = "", link = "", summary = "", image: String?
        var date: Date?
    }

    private var entries: [Entry] = []
    private var current: Entry?
    private var text = ""
    private var dateText = ""

    static func parse(_ data: Data) -> [Entry] {
        let p = FeedParser()
        let xml = XMLParser(data: data)
        xml.delegate = p
        xml.shouldProcessNamespaces = false
        xml.parse()
        return p.entries
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
                attributes: [String: String] = [:]) {
        text = ""
        switch name {
        case "item", "entry":
            current = Entry()
            dateText = ""
        case "enclosure":
            if current?.image == nil, let url = attributes["url"], (attributes["type"] ?? "image").hasPrefix("image") { current?.image = url }
        case "media:content", "media:thumbnail":
            if let url = attributes["url"], attributes["medium"] ?? "image" == "image" || attributes["type"]?.hasPrefix("image") == true {
                // media:content обычно крупнее превью — берём его в приоритет.
                if current?.image == nil || name == "media:content" { current?.image = url }
            }
        case "link":
            // Atom: <link rel="alternate" href="…"/>
            if let href = attributes["href"], attributes["rel"] ?? "alternate" == "alternate" { current?.link = href }
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, foundCDATA CDATABlock: Data) {
        text += String(data: CDATABlock, encoding: .utf8) ?? ""
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        guard current != nil else { return }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch name {
        case "title": current?.title = Self.plain(value)
        case "link": if !value.isEmpty { current?.link = value }
        case "description", "summary", "content", "yandex:full-text":
            if current?.summary.isEmpty == true {
                current?.summary = String(Self.plain(value).prefix(400))
                if current?.image == nil { current?.image = Self.firstImage(value) }
            }
        case "image": if current?.image == nil, value.hasPrefix("http") { current?.image = value }
        case "pubDate", "published", "updated", "dc:date":
            if current?.date == nil { current?.date = Self.date(value) }
        case "item", "entry":
            if let c = current { entries.append(c) }
            current = nil
        default: break
        }
        text = ""
    }

    // MARK: Помощники

    private static let rfc822: [DateFormatter] = ["EEE, dd MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm:ss Z", "dd MMM yyyy HH:mm:ss Z",
                                                  "EEE, dd MMM yyyy HH:mm:ss zzz", "EEE, dd MMM yyyy HH:mm Z"].map {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = $0
        return f
    }
    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()
    private static let isoFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    static func date(_ s: String) -> Date? {
        for f in rfc822 { if let d = f.date(from: s) { return d } }
        return iso.date(from: s) ?? isoFraction.date(from: s)
    }

    /// Текст без тегов и HTML-сущностей, с одинарными пробелами.
    static func plain(_ html: String) -> String {
        var s = html.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
        let entities = ["&nbsp;": " ", "&amp;": "&", "&quot;": "\"", "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">",
                        "&laquo;": "«", "&raquo;": "»", "&mdash;": "—", "&ndash;": "–", "&hellip;": "…", "&#8217;": "’", "&#8220;": "“", "&#8221;": "”"]
        for (k, v) in entities { s = s.replacingOccurrences(of: k, with: v) }
        // Числовые сущности: &#1234; и &#x4D2;
        while let r = s.range(of: "&#x?[0-9a-fA-F]+;", options: .regularExpression) {
            let body = s[r].dropFirst(2).dropLast()
            let scalar = body.first == "x" || body.first == "X"
                ? UInt32(body.dropFirst(), radix: 16) : UInt32(body)
            s.replaceSubrange(r, with: scalar.flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? "")
        }
        return s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    static func firstImage(_ html: String) -> String? {
        guard let r = html.range(of: "<img[^>]+src=\"([^\"]+)\"", options: .regularExpression) else { return nil }
        let tag = String(html[r])
        guard let s = tag.range(of: "src=\"")?.upperBound else { return nil }
        return String(tag[s...].prefix { $0 != "\"" })
    }
}
