import Foundation

/// Словарь встреч: как правильно пишутся фамилии, имена и термины — «Кордюкова», «Миртек», «Bitrix».
/// Строка — одна запись, после « — » можно добавить пояснение («Кордюкова Елена — HR»): его увидит модель.
/// Словарь работает в трёх местах: подсказка Whisper (он чаще пишет слово как надо), исправление расшифровки
/// по созвучию («Гардюкова», «Кардюковой» → «Кордюкова», «Кордюковой») и подсказка модели, которая пишет саммари.
struct Glossary {
    struct Entry: Hashable {
        let term: String
        let note: String
    }

    static let key = "meetings.glossary"

    let entries: [Entry]

    init(entries: [Entry]) { self.entries = entries }

    /// Текст из настроек и участники из календаря (их имена тоже правильные написания).
    init(text: String, attendees: [String] = []) {
        var seen = Set<String>(), list: [Entry] = []
        let lines = text.components(separatedBy: .newlines) + attendees
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty, !line.hasPrefix("#") else { continue }
            var term = line, note = ""
            for sep in [" — ", " – ", " - ", ": "] {
                if let r = line.range(of: sep) {
                    term = String(line[..<r.lowerBound]).trimmingCharacters(in: .whitespaces)
                    note = String(line[r.upperBound...]).trimmingCharacters(in: .whitespaces)
                    break
                }
            }
            // Адрес из календаря («ivanov@…») — не имя.
            guard !term.isEmpty, !term.contains("@"), seen.insert(term.lowercased()).inserted else { continue }
            list.append(Entry(term: term, note: note))
        }
        entries = list
    }

    var isEmpty: Bool { entries.isEmpty }

    /// Начальная подсказка Whisper: похожий на речь текст с нужными словами. Длиннее ~200 токенов Whisper её обрезает.
    var whisperPrompt: String? {
        guard !entries.isEmpty else { return nil }
        var out = "Совещание. Участники и термины: "
        for (i, e) in entries.enumerated() {
            let next = (i == 0 ? "" : ", ") + e.term
            if out.count + next.count > 400 { break }
            out += next
        }
        return out + "."
    }

    /// Подсказка модели: правильные написания и кто есть кто.
    var hint: String {
        guard !entries.isEmpty else { return "" }
        let list = entries.map { $0.note.isEmpty ? $0.term : "\($0.term) (\($0.note))" }.joined(separator: "; ")
        return "Правильные написания имён, фамилий и терминов: \(list). Если в расшифровке похожее по звучанию слово "
            + "(другая буква, другое окончание) — это они, пиши именно так. "
    }

    // MARK: - Исправление по созвучию

    private struct Word {
        let text: String
        /// Основы — слово без 0–2 последних гласных и «й»: к ним прибавляется окончание из расшифровки.
        let cores: [(text: String, key: String)]
        let cyrillic: Bool
    }

    /// Слова словаря длиной от 4 букв.
    private var words: [Word] {
        var out: [Word] = [], seen = Set<String>()
        for e in entries {
            for w in e.term.split(whereSeparator: { !$0.isLetter && $0 != "-" }) where w.count >= 4 {
                let text = String(w)
                guard seen.insert(text.lowercased()).inserted else { continue }
                var cores = [text], core = text
                // Несклоняемые на -о, -е, -и, -у («Алексеенко») так и остаются целиком.
                while cores.count < 3, let last = core.last, "аяйьАЯЙЬ".contains(last) || (cores.count == 2 && "иыИЫ".contains(last)),
                      core.count > 4 {
                    core.removeLast()
                    cores.append(core)
                }
                out.append(Word(text: text, cores: cores.map { ($0, Self.sound($0)) }, cyrillic: Self.cyrillic(text)))
            }
        }
        return out
    }

    /// Исправляет слова, похожие по звучанию на записи словаря, сохраняя окончание: «Гардюковой» → «Кордюковой».
    func fix(_ text: String) -> String {
        let words = self.words
        guard !words.isEmpty, !text.isEmpty else { return text }
        var out = ""
        var token = ""
        func flush() {
            if !token.isEmpty { out += Self.replace(token, words) ?? token }
            token = ""
        }
        for ch in text {
            if ch.isLetter { token.append(ch) } else { flush(); out.append(ch) }
        }
        flush()
        return out
    }

    /// Окончания, которые можно оставить от слова из расшифровки.
    private static let endings: Set<String> = ["", "а", "я", "у", "ю", "е", "и", "ы", "о", "й", "ой", "ей", "ою", "ею", "ом", "ем",
                                               "ым", "им", "ых", "их", "ов", "ев", "ая", "яя", "ую", "юю", "ий", "ый", "ое", "ого",
                                               "его", "ому", "ему", "ыми", "ими", "ам", "ям", "ах", "ях", "ами", "ями", "м", "х"]

    private static func cyrillic(_ s: String) -> Bool { s.unicodeScalars.contains { (0x0400...0x04FF).contains($0.value) } }

    private static func replace(_ token: String, _ words: [Word]) -> String? {
        guard token.count >= 4 else { return nil }
        let lower = token.lowercased()
        let capitalized = token.first?.isUppercase == true
        let script = cyrillic(token)
        // Лучший вариант: меньше отличий, потом без вставленных букв, потом короче основа — больше своего окончания.
        var best: (fixed: String, word: String, rank: [Int])?
        var tie = false
        for w in words where w.cyrillic == script {
            // Слово точно как в словаре: только вернуть заглавную букву («ступак» → «Ступак»).
            if lower == w.text.lowercased() { return token == w.text || capitalized ? nil : w.text }
            for core in w.cores {
                let n = core.text.count, low = max(4, n - 1), high = min(token.count, n + 1)
                guard low <= high else { continue }
                for length in low...high {
                    let rest = String(lower.dropFirst(length))
                    guard endings.contains(rest) else { continue }
                    let key = sound(String(lower.prefix(length)))
                    guard key.first == core.key.first else { continue }
                    let d = distance(key, core.key)
                    // Отличие — только в середине слова, и не больше одного звука; строчное слово («ступак») —
                    // только при полном совпадении звучания, иначе заденем обычные слова.
                    guard d == 0 || (capitalized && core.key.count >= 6 && d == 1 && key.last == core.key.last) else { continue }
                    let fixed = core.text + rest, rank = [d, abs(length - n), n]
                    if let b = best {
                        if rank.lexicographicallyPrecedes(b.rank) {
                            if b.word != w.text, b.rank[0] == d { tie = true } else if b.rank[0] > d { tie = false }
                            best = (fixed, w.text, rank)
                        } else if b.word != w.text, b.rank[0] == d, b.fixed.lowercased() != fixed.lowercased() { tie = true }
                    } else { best = (fixed, w.text, rank) }
                }
            }
        }
        // Похоже сразу на двоих из словаря — не угадываем.
        guard let b = best, !tie else { return nil }
        let result = token == token.uppercased() ? b.fixed.uppercased() : b.fixed
        return result == token ? nil : result
    }

    private static let latin: [Character: String] = [
        "a": "а", "b": "б", "c": "к", "d": "д", "e": "е", "f": "ф", "g": "г", "h": "х", "i": "и", "j": "дж", "k": "к", "l": "л",
        "m": "м", "n": "н", "o": "о", "p": "п", "q": "к", "r": "р", "s": "с", "t": "т", "u": "у", "v": "в", "w": "в", "x": "кс",
        "y": "и", "z": "з",
    ]
    private static let sounds: [Character: String] = [
        "ё": "а", "е": "и", "э": "и", "ы": "и", "я": "а", "о": "а", "ю": "у",
        "б": "п", "в": "ф", "г": "к", "д": "т", "ж": "ш", "з": "с", "щ": "ш", "ц": "с", "ь": "", "ъ": "", "й": "и",
    ]

    /// Как слово звучит: безударные о/а и е/и неразличимы, звонкие и глухие согласные — тоже, латиница — по-русски.
    /// «Кордюков», «Кардюков», «Гардюков» звучат одинаково — «картукаф».
    static func sound(_ s: String) -> String {
        var out = ""
        for ch in s.lowercased() {
            let piece = latin[ch].map { $0.map { sounds[$0] ?? String($0) }.joined() } ?? sounds[ch] ?? String(ch)
            for c in piece where out.last != c { out.append(c) }
        }
        return out
    }

    /// Расстояние Левенштейна.
    static func distance(_ a: String, _ b: String) -> Int {
        let a = Array(a), b = Array(b)
        if a.isEmpty { return b.count }
        if b.isEmpty { return a.count }
        var row = Array(0...b.count)
        for i in 1...a.count {
            var prev = row[0]
            row[0] = i
            for j in 1...b.count {
                let cur = row[j]
                row[j] = min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] == b[j - 1] ? 0 : 1))
                prev = cur
            }
        }
        return row[b.count]
    }
}
