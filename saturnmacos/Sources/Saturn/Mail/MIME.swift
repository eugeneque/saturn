import Foundation

/// Разбор писем: заголовки (с RFC 2047), multipart, base64 / quoted-printable, кодировки, HTML → текст.
enum MIME {
    static func headers(_ data: Data) -> [String: String] {
        let raw = decodeBytes(data, charset: "utf-8")
        var out: [String: String] = [:]
        var current: (String, String)?
        for line in raw.components(separatedBy: "\r\n").flatMap({ $0.components(separatedBy: "\n") }) {
            if line.first == " " || line.first == "\t" {
                current?.1 += " " + line.trimmingCharacters(in: .whitespaces)
                continue
            }
            if let c = current { out[c.0] = c.1 }
            guard let colon = line.firstIndex(of: ":") else { current = nil; continue }
            current = (line[..<colon].lowercased(), line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces))
        }
        if let c = current { out[c.0] = c.1 }
        return out.mapValues(decodeWords)
    }

    /// «=?UTF-8?B?…?=» и «=?koi8-r?Q?…?=» → текст.
    static func decodeWords(_ s: String) -> String {
        let pattern = "=\\?([^?]+)\\?([bBqQ])\\?([^?]*)\\?="
        guard let re = try? NSRegularExpression(pattern: pattern) else { return s }
        var result = ""
        var last = s.startIndex
        var prevWasWord = false
        for m in re.matches(in: s, range: NSRange(s.startIndex..., in: s)) {
            guard let r = Range(m.range, in: s), let cs = Range(m.range(at: 1), in: s),
                  let enc = Range(m.range(at: 2), in: s), let body = Range(m.range(at: 3), in: s) else { continue }
            let between = String(s[last..<r.lowerBound])
            // Пробелы между соседними закодированными словами не значимы.
            if !(prevWasWord && between.trimmingCharacters(in: .whitespaces).isEmpty) { result += between }
            let bytes: Data
            if s[enc].uppercased() == "B" {
                bytes = Data(base64Encoded: padded(String(s[body]))) ?? Data()
            } else {
                bytes = quotedPrintable(String(s[body]).replacingOccurrences(of: "_", with: " "))
            }
            result += decodeBytes(bytes, charset: String(s[cs]))
            last = r.upperBound
            prevWasWord = true
        }
        result += s[last...]
        return result
    }

    /// Тело письма: из multipart выбирает text/plain, иначе text/html без разметки.
    static func bodyText(_ body: Data, headers: [String: String]) -> String {
        let type = headers["content-type"] ?? "text/plain"
        let encoding = headers["content-transfer-encoding"] ?? ""
        if type.lowercased().hasPrefix("multipart/"), let boundary = param(type, "boundary") {
            let parts = split(body, boundary: boundary)
            var html: String?
            for part in parts {
                guard let sep = part.range(of: Data("\r\n\r\n".utf8)) ?? part.range(of: Data("\n\n".utf8)) else { continue }
                let h = MIME.headers(part[part.startIndex..<sep.lowerBound])
                let content = Data(part[sep.upperBound...])
                let t = (h["content-type"] ?? "text/plain").lowercased()
                if t.hasPrefix("text/plain") {
                    let s = bodyText(content, headers: h)
                    if !s.isEmpty { return s }
                } else if t.hasPrefix("text/html"), html == nil {
                    html = bodyText(content, headers: h)
                } else if t.hasPrefix("multipart/") {
                    let s = bodyText(content, headers: h)
                    if !s.isEmpty { return s }
                }
            }
            return html ?? ""
        }
        let decoded = transferDecoded(body, encoding: encoding)
        var text = decodeBytes(decoded, charset: param(type, "charset") ?? "utf-8")
        if type.lowercased().hasPrefix("text/html") { text = stripHTML(text) }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Письмо целиком

    struct Part: Hashable {
        let name: String
        let type: String
        let contentID: String?
        let data: Data
    }

    /// Письмо для просмотра: текст, HTML (если есть) и все нетекстовые части — вложения и картинки.
    struct Parsed {
        var text = ""
        var html: String?
        var parts: [Part] = []

        /// Картинки, на которые HTML ссылается через cid:, — сами вложения, а не отдельные файлы.
        var attachments: [Part] {
            parts.filter { p in p.contentID.map { html?.contains("cid:\($0)") != true } ?? true }
        }

        /// HTML, в котором cid:-картинки заменены data:-ссылками.
        var renderedHTML: String? {
            guard var out = html else { return nil }
            for p in parts {
                guard let cid = p.contentID, out.contains("cid:\(cid)") else { continue }
                out = out.replacingOccurrences(of: "cid:\(cid)", with: "data:\(p.type);base64,\(p.data.base64EncodedString())")
            }
            return out
        }
    }

    static func parse(_ raw: Data) -> Parsed {
        var out = Parsed()
        let (h, body) = splitHeaders(raw)
        walk(h, body, into: &out)
        return out
    }

    private static func walk(_ h: [String: String], _ body: Data, into out: inout Parsed) {
        let type = h["content-type"] ?? "text/plain"
        let lower = type.lowercased()
        if lower.hasPrefix("multipart/"), let boundary = param(type, "boundary") {
            for part in split(body, boundary: boundary) {
                let (ph, pb) = splitHeaders(part)
                walk(ph, pb, into: &out)
            }
            return
        }
        let disposition = h["content-disposition"] ?? ""
        let filename = param(disposition, "filename") ?? param(disposition, "filename*").map(rfc2231) ?? param(type, "name")
        let isAttachment = disposition.lowercased().hasPrefix("attachment") || (filename != nil && !lower.hasPrefix("text/"))
        if !isAttachment, lower.hasPrefix("text/plain"), out.text.isEmpty {
            out.text = bodyText(body, headers: h)
        } else if !isAttachment, lower.hasPrefix("text/html"), out.html == nil {
            let data = transferDecoded(body, encoding: h["content-transfer-encoding"] ?? "")
            out.html = decodeBytes(data, charset: param(type, "charset") ?? "utf-8")
        } else {
            let cid = h["content-id"]?.trimmingCharacters(in: CharacterSet(charactersIn: " <>"))
            let mime = String(lower.split(separator: ";").first ?? "application/octet-stream").trimmingCharacters(in: .whitespaces)
            out.parts.append(Part(name: filename ?? "вложение", type: mime, contentID: cid,
                                  data: transferDecoded(body, encoding: h["content-transfer-encoding"] ?? "")))
        }
    }

    private static func splitHeaders(_ data: Data) -> ([String: String], Data) {
        guard let sep = data.range(of: Data("\r\n\r\n".utf8)) ?? data.range(of: Data("\n\n".utf8)) else { return (headers(data), Data()) }
        return (headers(data[data.startIndex..<sep.lowerBound]), Data(data[sep.upperBound...]))
    }

    /// «UTF-8''%D0%9E%D1%82%D1%87%D1%91%D1%82.pdf» → «Отчёт.pdf».
    private static func rfc2231(_ s: String) -> String {
        let parts = s.components(separatedBy: "''")
        guard parts.count == 2 else { return s }
        return parts[1].removingPercentEncoding ?? parts[1]
    }

    static func transferDecoded(_ body: Data, encoding: String) -> Data {
        switch encoding.lowercased() {
        case "base64":
            let clean = String(decoding: body, as: UTF8.self).components(separatedBy: .whitespacesAndNewlines).joined()
            // Тело могло обрезаться на середине — декодируем целое число четвёрок.
            return Data(base64Encoded: String(clean.prefix(clean.count / 4 * 4))) ?? Data()
        case "quoted-printable":
            return quotedPrintable(String(decoding: body, as: UTF8.self))
        default:
            return body
        }
    }

    static func address(_ from: String) -> (name: String, email: String) {
        if let lt = from.lastIndex(of: "<"), let gt = from.lastIndex(of: ">"), lt < gt {
            let name = from[..<lt].trimmingCharacters(in: CharacterSet(charactersIn: " \""))
            return (name, String(from[from.index(after: lt)..<gt]))
        }
        return ("", from.trimmingCharacters(in: .whitespaces))
    }

    static func date(_ s: String) -> Date? {
        let clean = s.replacingOccurrences(of: "\\s*\\([^)]*\\)\\s*$", with: "", options: .regularExpression)
        for format in ["EEE, d MMM yyyy HH:mm:ss Z", "d MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm Z", "EEE, d MMM yyyy HH:mm:ss zzz"] {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = format
            if let d = f.date(from: clean) { return d }
        }
        return nil
    }

    // MARK: - Помощники

    static func param(_ header: String, _ name: String) -> String? {
        for part in header.split(separator: ";").dropFirst() {
            let kv = part.split(separator: "=", maxSplits: 1)
            if kv.count == 2, kv[0].trimmingCharacters(in: .whitespaces).lowercased() == name {
                return kv[1].trimmingCharacters(in: CharacterSet(charactersIn: " \""))
            }
        }
        return nil
    }

    private static func split(_ body: Data, boundary: String) -> [Data] {
        let marker = Data("--\(boundary)".utf8)
        var parts: [Data] = []
        var rest = body[...]
        while let r = rest.range(of: marker) {
            let chunk = rest[rest.startIndex..<r.lowerBound]
            if !chunk.isEmpty { parts.append(Data(chunk)) }
            rest = rest[r.upperBound...]
        }
        if !rest.isEmpty { parts.append(Data(rest)) }
        // Первый кусок — преамбула до первой границы.
        return parts.map { Data($0.drop(while: { $0 == 13 || $0 == 10 })) }.filter { !$0.starts(with: Data("--".utf8)) }
    }

    private static func padded(_ s: String) -> String {
        s + String(repeating: "=", count: (4 - s.count % 4) % 4)
    }

    static func quotedPrintable(_ s: String) -> Data {
        var out = Data()
        let bytes = Array(s.utf8)
        var i = 0
        while i < bytes.count {
            if bytes[i] == UInt8(ascii: "="), i + 2 < bytes.count || (i + 2 == bytes.count) {
                if i + 1 < bytes.count, bytes[i + 1] == 13 || bytes[i + 1] == 10 {
                    // Мягкий перенос строки.
                    i += bytes[i + 1] == 13 && i + 2 < bytes.count && bytes[i + 2] == 10 ? 3 : 2
                    continue
                }
                if i + 2 < bytes.count, let v = UInt8(String(decoding: bytes[(i + 1)...(i + 2)], as: UTF8.self), radix: 16) {
                    out.append(v); i += 3; continue
                }
            }
            out.append(bytes[i]); i += 1
        }
        return out
    }

    static func decodeBytes(_ data: Data, charset: String) -> String {
        let cs = charset.lowercased()
        let enc: String.Encoding
        switch cs {
        case "windows-1251", "cp1251": enc = .windowsCP1251
        case "koi8-r", "koi8-u": enc = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.KOI8_R.rawValue)))
        case "iso-8859-1", "latin1": enc = .isoLatin1
        case "us-ascii", "ascii": enc = .utf8
        default: enc = .utf8
        }
        return String(data: data, encoding: enc) ?? String(decoding: data, as: UTF8.self)
    }

    static func stripHTML(_ html: String) -> String {
        var s = html.replacingOccurrences(of: "(?is)<(style|script|head)[^>]*>.*?</\\1>", with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: "(?i)<br\\s*/?>|</p>|</div>|</tr>|</h[1-6]>|</li>", with: "\n", options: .regularExpression)
        s = s.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        for (e, c) in ["&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&laquo;": "«", "&raquo;": "»",
                       "&mdash;": "—", "&ndash;": "–", "&amp;": "&"] {
            s = s.replacingOccurrences(of: e, with: c)
        }
        s = s.replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression)
        return s.replacingOccurrences(of: "\\n\\s*\\n\\s*\\n+", with: "\n\n", options: .regularExpression)
    }
}
