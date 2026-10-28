import Foundation

/// Метаданные ссылки для упоминаний и закладок в редакторе: заголовок, описание, картинка, значок и имя сервиса.
/// Читается `<head>` страницы (Open Graph, Twitter Card, `<title>`, `<link rel=icon>`); у YouTube — oEmbed,
/// потому что сама страница часто отдаёт заглушку согласия на cookies.
enum LinkPreview {
    static func fetch(_ raw: String) async -> [String: String] {
        guard let url = URL(string: raw), let host = url.host?.lowercased() else { return [:] }
        var meta = ["url": raw, "site": siteName(host) ?? bareHost(host), "icon": "\(url.scheme ?? "https")://\(host)/favicon.ico"]

        if let video = youTubeID(url), let o = await oEmbed("https://www.youtube.com/oembed?format=json&url=" + escaped(raw)) {
            meta["title"] = o["title"] as? String ?? ""
            meta["description"] = o["author_name"] as? String ?? ""
            meta["image"] = "https://i.ytimg.com/vi/\(video)/hqdefault.jpg"
            meta["icon"] = "https://www.youtube.com/favicon.ico"
            return meta
        }

        var request = URLRequest(url: url, timeoutInterval: 10)
        request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
                         forHTTPHeaderField: "User-Agent")
        request.setValue("ru,en;q=0.8", forHTTPHeaderField: "Accept-Language")
        guard let (data, response) = try? await URLSession.shared.data(for: request) else { return meta }
        let base = response.url ?? url

        if let type = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type"), type.hasPrefix("image/") {
            meta["image"] = raw
            meta["title"] = url.lastPathComponent
            return meta
        }

        let html = decode(data.prefix(600_000), response: response)
        let head = html.range(of: "</head>", options: .caseInsensitive).map { String(html[..<$0.lowerBound]) } ?? html
        let tags = metaTags(head)
        func first(_ keys: String...) -> String? { keys.lazy.compactMap { tags[$0] }.first { !$0.isEmpty } }

        let title = first("og:title", "twitter:title") ?? match("<title[^>]*>([\\s\\S]*?)</title>", in: head)
        if let title { meta["title"] = clean(title) }
        if let d = first("og:description", "twitter:description", "description") { meta["description"] = clean(d) }
        if let image = first("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"),
           let abs = URL(string: entities(image), relativeTo: base)?.absoluteString { meta["image"] = abs }
        if siteName(host) == nil, let site = first("og:site_name", "application-name") { meta["site"] = clean(site) }
        if let icon = favicon(head), let abs = URL(string: entities(icon), relativeTo: base)?.absoluteString { meta["icon"] = abs }
        return meta
    }

    // MARK: - Сервисы

    /// Знакомые сервисы называются по-человечески, остальные — по og:site_name или домену.
    private static let services: [(String, String)] = [
        ("youtube.com", "YouTube"), ("youtu.be", "YouTube"), ("music.youtube.com", "YouTube Music"), ("github.com", "GitHub"),
        ("gist.github.com", "GitHub Gist"), ("figma.com", "Figma"), ("notion.so", "Notion"), ("notion.site", "Notion"),
        ("x.com", "X"), ("twitter.com", "X"), ("t.me", "Telegram"), ("vk.com", "ВКонтакте"), ("vkvideo.ru", "VK Видео"),
        ("habr.com", "Хабр"), ("wikipedia.org", "Википедия"), ("docs.google.com", "Google Docs"),
        ("drive.google.com", "Google Drive"), ("music.yandex.ru", "Яндекс Музыка"), ("music.yandex.com", "Яндекс Музыка"),
        ("open.spotify.com", "Spotify"), ("spotify.com", "Spotify"), ("medium.com", "Medium"), ("reddit.com", "Reddit"),
        ("stackoverflow.com", "Stack Overflow"), ("linear.app", "Linear"), ("vimeo.com", "Vimeo"), ("instagram.com", "Instagram"),
        ("dribbble.com", "Dribbble"), ("behance.net", "Behance"), ("apple.com", "Apple"), ("npmjs.com", "npm"),
        ("arxiv.org", "arXiv"), ("dzen.ru", "Дзен"), ("rutube.ru", "Rutube"), ("twitch.tv", "Twitch"), ("tiktok.com", "TikTok"),
        ("linkedin.com", "LinkedIn"), ("miro.com", "Miro"), ("trello.com", "Trello"), ("loom.com", "Loom"),
    ]

    static func siteName(_ host: String) -> String? {
        services.first { host == $0.0 || host.hasSuffix("." + $0.0) }?.1
    }

    private static func bareHost(_ host: String) -> String {
        host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    private static func youTubeID(_ url: URL) -> String? {
        guard let host = url.host?.lowercased() else { return nil }
        if host == "youtu.be" { return url.pathComponents.dropFirst().first }
        guard host.hasSuffix("youtube.com") else { return nil }
        if let v = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "v" })?.value { return v }
        let parts = url.pathComponents
        if let i = parts.firstIndex(where: { ["shorts", "embed", "live"].contains($0) }), i + 1 < parts.count { return parts[i + 1] }
        return nil
    }

    private static func oEmbed(_ endpoint: String) async -> [String: Any]? {
        guard let url = URL(string: endpoint),
              let (data, _) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 8)) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    private static func escaped(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s
    }

    // MARK: - Разбор HTML

    private static func decode(_ data: Data, response: URLResponse) -> String {
        if let name = response.textEncodingName?.lowercased(), name.contains("1251"),
           let s = String(data: data, encoding: .windowsCP1251) { return s }
        return String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
    }

    /// `<meta property|name="…" content="…">` → словарь (ключи в нижнем регистре, первое значение выигрывает).
    private static func metaTags(_ html: String) -> [String: String] {
        var out: [String: String] = [:]
        for tag in matches("<meta\\s[^>]*>", in: html) {
            guard let key = attribute("property", tag) ?? attribute("name", tag) ?? attribute("itemprop", tag),
                  let content = attribute("content", tag) else { continue }
            let k = key.lowercased()
            if out[k] == nil { out[k] = content }
        }
        return out
    }

    /// Лучший значок: apple-touch-icon (крупный), затем обычный icon.
    private static func favicon(_ html: String) -> String? {
        let links = matches("<link\\s[^>]*>", in: html).compactMap { tag -> (String, String)? in
            guard let rel = attribute("rel", tag)?.lowercased(), rel.contains("icon"), let href = attribute("href", tag) else { return nil }
            return (rel, href)
        }
        return (links.first { $0.0.contains("apple-touch-icon") } ?? links.first { !$0.0.contains("mask") })?.1
    }

    private static func attribute(_ name: String, _ tag: String) -> String? {
        match("\\s\(name)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", in: tag)
    }

    private static func match(_ pattern: String, in s: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        for i in 1..<max(m.numberOfRanges, 1) {
            if let r = Range(m.range(at: i), in: s) { return String(s[r]) }
        }
        return nil
    }

    private static func matches(_ pattern: String, in s: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        return re.matches(in: s, range: NSRange(s.startIndex..., in: s)).compactMap { Range($0.range, in: s).map { String(s[$0]) } }
    }

    private static func clean(_ s: String) -> String {
        entities(s).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    private static func entities(_ s: String) -> String {
        guard s.contains("&") else { return s }
        var t = s
        for (e, c) in ["&quot;": "\"", "&#39;": "'", "&#x27;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " ",
                       "&mdash;": "—", "&ndash;": "–", "&laquo;": "«", "&raquo;": "»", "&hellip;": "…"] {
            t = t.replacingOccurrences(of: e, with: c)
        }
        // Числовые ссылки: &#1234; и &#x4D2;
        if let re = try? NSRegularExpression(pattern: "&#(x?)([0-9a-fA-F]+);") {
            for m in re.matches(in: t, range: NSRange(t.startIndex..., in: t)).reversed() {
                guard let r = Range(m.range, in: t), let hex = Range(m.range(at: 1), in: t), let num = Range(m.range(at: 2), in: t),
                      let code = UInt32(t[num], radix: t[hex].isEmpty ? 10 : 16), let scalar = Unicode.Scalar(code) else { continue }
                t.replaceSubrange(r, with: String(Character(scalar)))
            }
        }
        return t.replacingOccurrences(of: "&amp;", with: "&")
    }
}
