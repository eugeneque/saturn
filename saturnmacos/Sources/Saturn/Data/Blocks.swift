import Foundation

/// Документ редактора — JSON Editor.js: `{"blocks":[{"type":"paragraph","data":{"text":"…"}}]}`.
/// Здесь — перевод в простой текст (для поиска), в Markdown и обратно (для MCP и моделей).
enum Blocks {
    static func blocks(_ json: String) -> [[String: Any]] {
        guard let data = json.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        return obj["blocks"] as? [[String: Any]] ?? []
    }

    static func json(_ blocks: [[String: Any]]) -> String {
        let doc: [String: Any] = ["time": Int(Date().timeIntervalSince1970 * 1000), "blocks": blocks, "version": "2.31.7"]
        guard let data = try? JSONSerialization.data(withJSONObject: doc) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: - В текст

    static func plain(_ json: String) -> String {
        markdown(json, plain: true)
    }

    static func markdown(_ json: String, plain: Bool = false) -> String {
        markdown(blocks: blocks(json), plain: plain)
    }

    static func markdown(blocks list: [[String: Any]], plain: Bool) -> String {
        var out: [String] = []
        for b in list {
            let d = b["data"] as? [String: Any] ?? [:]
            switch b["type"] as? String {
            case "paragraph":
                out.append(text(d["text"], plain))
            case "header":
                let level = d["level"] as? Int ?? 2
                out.append((plain ? "" : String(repeating: "#", count: level) + " ") + text(d["text"], plain))
            case "list":
                let style = d["style"] as? String ?? "unordered"
                out.append(listLines(d["items"] as? [Any] ?? [], style: style, depth: 0, plain: plain).joined(separator: "\n"))
            case "table":
                let rows = (d["content"] as? [[Any]] ?? []).map { $0.map { text($0, plain) } }
                if plain {
                    out.append(rows.map { $0.joined(separator: " ") }.joined(separator: "\n"))
                } else if let first = rows.first {
                    var lines = ["| " + first.joined(separator: " | ") + " |", "|" + String(repeating: " --- |", count: first.count)]
                    lines += rows.dropFirst().map { "| " + $0.joined(separator: " | ") + " |" }
                    out.append(lines.joined(separator: "\n"))
                }
            case "quote":
                let t = text(d["text"], plain), c = text(d["caption"], plain)
                out.append(plain ? "\(t) \(c)" : "> " + t + (c.isEmpty ? "" : "\n> — " + c))
            case "warning":
                let t = text(d["title"], plain), m = text(d["message"], plain)
                out.append(plain ? "\(t) \(m)" : "> **\(t)** \(m)")
            case "code":
                let code = d["code"] as? String ?? ""
                var lang = d["language"] as? String ?? ""
                if lang == "auto" || lang == "plaintext" { lang = d["detected"] as? String ?? "" }
                out.append(plain ? code : "```\(lang)\n\(code)\n```")
            case "delimiter":
                if !plain { out.append("---") }
            case "columns":
                // Колонки в Markdown — просто друг за другом.
                for col in d["columns"] as? [[String: Any]] ?? [] {
                    out.append(markdown(blocks: col["blocks"] as? [[String: Any]] ?? [], plain: plain))
                }
            case "pageLink":
                let title = d["title"] as? String ?? ""
                out.append(plain ? title : "→ [[\(title.isEmpty ? "Без названия" : title)]]")
            case "database":
                out.append(database(d, plain: plain))
            case "bookmark":
                let url = d["url"] as? String ?? "", title = d["title"] as? String ?? ""
                if !url.isEmpty { out.append(plain ? "\(title) \(url)" : "[\(title.isEmpty ? url : title)](\(url))") }
            case "toggle":
                // Раскрывающийся список: заголовок (или пункт) и вложенные блоки под ним.
                let level = d["level"] as? Int ?? 0, t = text(d["text"], plain)
                out.append(plain ? t : (level > 0 ? String(repeating: "#", count: level) + " " : "- ") + t)
                out.append(markdown(blocks: d["blocks"] as? [[String: Any]] ?? [], plain: plain))
            case "media":
                let kind = d["kind"] as? String ?? "image", caption = text(d["caption"], plain), name = d["name"] as? String ?? ""
                let src = (d["url"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (d["file"] as? String ?? "")
                guard !src.isEmpty else { break }
                if plain { out.append([caption, name].filter { !$0.isEmpty }.joined(separator: " ")) }
                else { out.append(kind == "image" ? "![\(caption)](\(src))" : "[\(name.isEmpty ? kind : name)](\(src))") }
            case "embed":
                if let url = d["url"] as? String, !url.isEmpty, !plain { out.append("<\(url)>") }
            case "equation":
                let tex = d["tex"] as? String ?? ""
                if !tex.isEmpty { out.append(plain ? tex : "$$\n\(tex)\n$$") }
            case "html":
                let html = d["html"] as? String ?? ""
                if !html.isEmpty && !plain { out.append("```html\n\(html)\n```") }
            default:
                break
            }
        }
        return out.filter { !$0.isEmpty }.joined(separator: plain ? "\n" : "\n\n")
    }

    /// База данных — заголовок и таблица: строки × свойства.
    private static func database(_ d: [String: Any], plain: Bool) -> String {
        let props = d["props"] as? [[String: Any]] ?? []
        let rows = d["rows"] as? [[String: Any]] ?? []
        func value(_ row: [String: Any], _ p: [String: Any]) -> String {
            let cells = row["cells"] as? [String: Any] ?? [:]
            let id = p["id"] as? String ?? ""
            let options = p["options"] as? [[String: Any]] ?? []
            let name = { (opt: Any) in options.first { $0["id"] as? String == opt as? String }?["name"] as? String ?? "" }
            switch (p["type"] as? String, cells[id]) {
            case (_, nil): return ""
            case ("select", let v?): return name(v)
            case ("multi", let v?): return (v as? [Any] ?? []).map(name).filter { !$0.isEmpty }.joined(separator: ", ")
            case ("checkbox", let v?): return (v as? Bool ?? false) ? (plain ? "" : "✓") : ""
            case (_, let v?): return "\(v)".replacingOccurrences(of: "|", with: "/")
            }
        }
        let title = d["title"] as? String ?? ""
        let table = rows.map { row in props.map { value(row, $0) } }
        if plain { return ([title] + table.map { $0.joined(separator: " ") }).joined(separator: "\n") }
        var lines = title.isEmpty ? [] : ["**\(title)**", ""]
        lines.append("| " + props.map { $0["name"] as? String ?? "" }.joined(separator: " | ") + " |")
        lines.append("|" + String(repeating: " --- |", count: props.count))
        lines += table.map { "| " + $0.joined(separator: " | ") + " |" }
        return lines.joined(separator: "\n")
    }

    /// Новая страница-база: блок без данных — редактор заполнит его заготовкой.
    static let database = json([["type": "database", "data": [:]]])

    private static func listLines(_ items: [Any], style: String, depth: Int, plain: Bool) -> [String] {
        var lines: [String] = []
        for (i, raw) in items.enumerated() {
            // list 2.x: {content, meta, items}; старый формат — просто строки.
            let item = raw as? [String: Any]
            let content = text(item?["content"] ?? raw, plain)
            let checked = (item?["meta"] as? [String: Any])?["checked"] as? Bool ?? false
            let marker: String
            switch style {
            case "ordered": marker = "\(i + 1)."
            case "checklist": marker = checked ? "- [x]" : "- [ ]"
            default: marker = "-"
            }
            lines.append(String(repeating: "  ", count: depth) + (plain ? content : "\(marker) \(content)"))
            lines += listLines(item?["items"] as? [Any] ?? [], style: style, depth: depth + 1, plain: plain)
        }
        return lines
    }

    private static func text(_ any: Any?, _ plain: Bool) -> String {
        let html = any as? String ?? ""
        var s = html
        if !plain {
            s = s.replacingOccurrences(of: "<b>", with: "**").replacingOccurrences(of: "</b>", with: "**")
                .replacingOccurrences(of: "<i>", with: "*").replacingOccurrences(of: "</i>", with: "*")
                .replacingOccurrences(of: "<code class=\"inline-code\">", with: "`").replacingOccurrences(of: "</code>", with: "`")
                .replacingOccurrences(of: "</?(s|strike)>", with: "~~", options: .regularExpression)
                .replacingOccurrences(of: "<span class=\"sc-math\">([\\s\\S]*?)</span>", with: "\\$$1\\$", options: .regularExpression)
                .replacingOccurrences(of: "<a [^>]*href=\"([^\"]+)\"[^>]*>([\\s\\S]*?)</a>", with: "[$2]($1)", options: .regularExpression)
        }
        s = s.replacingOccurrences(of: "<br>", with: plain ? " " : "\n")
        s = s.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        for (entity, char) in ["&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&amp;": "&"] {
            s = s.replacingOccurrences(of: entity, with: char)
        }
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Из Markdown

    /// Простой разбор Markdown: заголовки, списки, чек-листы, цитаты, код, разделители, таблицы, абзацы.
    static func fromMarkdown(_ md: String) -> [[String: Any]] {
        var blocks: [[String: Any]] = []
        var paragraph: [String] = []
        var list: (style: String, items: [[String: Any]])?
        var table: [[String]] = []
        var code: [String]?
        var codeLang = "auto"

        func flushParagraph() {
            if !paragraph.isEmpty { blocks.append(["type": "paragraph", "data": ["text": inline(paragraph.joined(separator: "<br>"))]]) }
            paragraph = []
        }
        func flushList() {
            if let l = list { blocks.append(["type": "list", "data": ["style": l.style, "meta": [:], "items": l.items]]) }
            list = nil
        }
        func flushTable() {
            if !table.isEmpty { blocks.append(["type": "table", "data": ["withHeadings": true, "content": table]]) }
            table = []
        }
        func flushAll() { flushParagraph(); flushList(); flushTable() }

        for raw in md.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if var c = code {
                if line.hasPrefix("```") {
                    blocks.append(["type": "code", "data": ["code": c.joined(separator: "\n"), "language": codeLang]]); code = nil
                } else {
                    c.append(raw); code = c
                }
                continue
            }
            if line.hasPrefix("```") {
                flushAll()
                code = []
                let lang = line.dropFirst(3).trimmingCharacters(in: .whitespaces).lowercased()
                codeLang = lang.isEmpty ? "auto" : ["js": "javascript", "ts": "typescript", "py": "python", "sh": "bash", "html": "xml"][lang] ?? lang
                continue
            }
            if line.isEmpty { flushAll(); continue }

            if let m = line.range(of: "^#{1,6} ", options: .regularExpression) {
                flushAll()
                let level = min(line.distance(from: line.startIndex, to: m.upperBound) - 1, 3)
                blocks.append(["type": "header", "data": ["text": inline(String(line[m.upperBound...])), "level": level]])
            } else if line == "---" || line == "***" {
                flushAll(); blocks.append(["type": "delimiter", "data": [:]])
            } else if line.hasPrefix(">") {
                flushAll()
                blocks.append(["type": "quote", "data": ["text": inline(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)),
                                                        "caption": "", "alignment": "left"]])
            } else if line.hasPrefix("|") {
                flushParagraph(); flushList()
                let cells = line.trimmingCharacters(in: CharacterSet(charactersIn: "|")).components(separatedBy: "|")
                    .map { $0.trimmingCharacters(in: .whitespaces) }
                if !cells.allSatisfy({ $0.allSatisfy { "-: ".contains($0) } }) { table.append(cells.map(inline)) }
            } else if let (style, checked, content) = listItem(line) {
                flushParagraph(); flushTable()
                if list?.style != style { flushList(); list = (style, []) }
                list?.items.append(["content": inline(content), "meta": style == "checklist" ? ["checked": checked] : [:], "items": []])
            } else {
                flushList(); flushTable()
                paragraph.append(line)
            }
        }
        if let c = code { blocks.append(["type": "code", "data": ["code": c.joined(separator: "\n"), "language": codeLang]]) }
        flushAll()
        return blocks
    }

    private static func listItem(_ line: String) -> (String, Bool, String)? {
        if line.hasPrefix("- [ ] ") { return ("checklist", false, String(line.dropFirst(6))) }
        if line.lowercased().hasPrefix("- [x] ") { return ("checklist", true, String(line.dropFirst(6))) }
        if line.hasPrefix("- ") || line.hasPrefix("* ") { return ("unordered", false, String(line.dropFirst(2))) }
        if let r = line.range(of: "^\\d+[.)] ", options: .regularExpression) { return ("ordered", false, String(line[r.upperBound...])) }
        return nil
    }

    private static func inline(_ s: String) -> String {
        var t = s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<(?!br>)", with: "&lt;", options: .regularExpression)
        t = t.replacingOccurrences(of: "\\*\\*(.+?)\\*\\*", with: "<b>$1</b>", options: .regularExpression)
        t = t.replacingOccurrences(of: "(?<![*\\w])\\*(?!\\s)(.+?)\\*", with: "<i>$1</i>", options: .regularExpression)
        t = t.replacingOccurrences(of: "~~(.+?)~~", with: "<s>$1</s>", options: .regularExpression)
        t = t.replacingOccurrences(of: "`(.+?)`", with: "<code class=\"inline-code\">$1</code>", options: .regularExpression)
        t = t.replacingOccurrences(of: "\\[(.+?)\\]\\((https?://[^)]+)\\)", with: "<a href=\"$2\">$1</a>", options: .regularExpression)
        return t
    }

    // MARK: - Приветственная страница

    static let welcome = json(fromMarkdown("""
    Artifact — ваша личная база знаний. Пространства слева, внутри — папки и страницы. Каждая страница открывается во вкладке сверху.

    ## Что умеет редактор
    Нажмите «/» в пустой строке или «+» слева от неё, чтобы выбрать блок.

    - [x] Заголовки трёх уровней
    - [x] Списки и чек-листы
    - [ ] Таблицы, цитаты, код и выноски

    | Блок | Как вызвать |
    | --- | --- |
    | Заголовок | «/» → Заголовок |
    | Таблица | «/» → Таблица |
    | Маркер | выделить текст → **Маркер** или ⌘⇧H |

    > Знание — это связи между тем, что вы уже знаете.

    ---

    Подключите почту на странице «Почта», модели — в «Приложениях», а своих агентов — через Artifact MCP.
    """))
}
