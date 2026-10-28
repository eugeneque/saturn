import Foundation

/// Даты и время в русском тексте: «30 октября в 15:00», «28.10», «2026-11-03», «завтра», «в следующую пятницу»,
/// «через 2 недели», «к понедельнику». Без модели — правилами, поэтому работает на каждое нажатие клавиши.
/// Его же зовут записи встреч: там «завтра» считается от дня встречи.
enum DateDetector {
    struct Match: Hashable {
        /// Границы в UTF-16 — как у строк JavaScript в редакторе.
        let range: NSRange
        let text: String
        /// Начало: полночь дня, если время не названо.
        let start: Date
        /// Конец, если назван промежуток «с 14:00 до 15:30».
        let end: Date?
        let hasTime: Bool
    }

    private static let months: [(String, Int)] = [
        ("январ", 1), ("янв", 1), ("феврал", 2), ("фев", 2), ("март", 3), ("мар", 3), ("апрел", 4), ("апр", 4),
        ("ма", 5), ("июн", 6), ("июл", 7), ("август", 8), ("авг", 8), ("сентябр", 9), ("сент", 9), ("сен", 9),
        ("октябр", 10), ("окт", 10), ("ноябр", 11), ("ноя", 11), ("декабр", 12), ("дек", 12),
    ]
    private static let monthPattern = #"(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|янв|фев|мар|апр|июн|июл|авг|сент|сен|окт|ноя|дек)\.?"#

    /// Дни недели во всех падежах, что встречаются после «в», «до», «к»: «пятницу», «пятницы», «пятнице».
    private static let weekdays: [(String, Int)] = [
        ("понедельник", 2), ("вторник", 3), ("сред", 4), ("четверг", 5), ("пятниц", 6), ("суббот", 7), ("воскресень", 1),
    ]
    private static let weekdayPattern = #"(?:понедельник[а-я]*|вторник[а-я]*|сред[а-я]|четверг[а-я]*|пятниц[а-я]|суббот[а-я]|воскресень[а-я])"#

    /// Время: «15:00», «в 9.30», «в 10 утра», «в 7 вечера», «в 15 часов».
    private static let timePattern = #"(?:(?:в|к|с|около|до|на)\s+)?(?:(?<h>[01]?\d|2[0-3])[:.](?<m>[0-5]\d)(?!\d)|(?<h2>[01]?\d|2[0-3])\s*(?<part>утра|дня|вечера|ночи|час(?:а|ов)?|ч\b))"#
    private static let rangeEndPattern = #"\s*(?:-|–|—|до)\s*(?<eh>[01]?\d|2[0-3])[:.](?<em>[0-5]\d)(?!\d)"#

    private static let dayPatterns: [String] = [
        // 30 октября 2026 г.
        #"(?<!\d)(?<d>[0-3]?\d)\s+(?<mon>\#(monthPattern))(?:\s+(?<y>20\d\d)(?:\s*(?:г\.?|года))?)?(?![а-я])"#,
        // 2026-11-03
        #"(?<!\d)(?<iy>20\d\d)-(?<im>[01]\d)-(?<id>[0-3]\d)(?!\d)"#,
        // 28.10 или 28.10.2026 — месяц двумя цифрами, чтобы «3.5 млн» не стало датой.
        #"(?<![\d.])(?<dd>[0-3]?\d)\.(?<dm>[01]\d)(?:\.(?<dy>(?:20)?\d\d))?(?![\d.]\d)"#,
        // завтра, послезавтра, сегодня
        #"(?<![а-я])(?<rel>сегодня|завтра|послезавтра)(?![а-я])"#,
        // в (следующую) пятницу, к понедельнику, до среды
        #"(?<![а-я])(?:в|во|до|к|ко)\s+(?<next>следующ[а-я]+\s+|эт[а-я]+\s+)?(?<wd>\#(weekdayPattern))(?![а-я])"#,
        // через 3 дня, через неделю, через 2 недели, через месяц
        #"(?<![а-я])через\s+(?<n>\d+\s+|пару\s+)?(?<unit>дн[а-я]*|день|недел[а-я]+|месяц[а-я]*)(?![а-я])"#,
    ]

    private static let regexes: [NSRegularExpression] = dayPatterns.map {
        try! NSRegularExpression(pattern: $0, options: [.caseInsensitive])
    }
    private static let timeAfter = try! NSRegularExpression(pattern: #"^\s*,?\s*"# + timePattern + "(?:" + rangeEndPattern + ")?",
                                                           options: [.caseInsensitive])
    private static let timeBefore = try! NSRegularExpression(pattern: timePattern + #"\s*,?\s*$"#, options: [.caseInsensitive])

    static func detect(_ text: String, now: Date = Date(), calendar: Calendar = .current) -> [Match] {
        let ns = text as NSString
        var found: [Match] = []
        var taken = IndexSet()
        for regex in regexes {
            for m in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
                guard !taken.intersects(integersIn: m.range.location..<(m.range.location + m.range.length)),
                      let day = resolveDay(m, in: ns, now: now, calendar: calendar) else { continue }
                var range = m.range
                var start = day, end: Date?, hasTime = false

                // Время сразу после даты: «30 октября в 15:00», «завтра, 9:30 — 10:00».
                let tail = NSRange(location: range.location + range.length, length: min(40, ns.length - range.location - range.length))
                if let t = timeAfter.firstMatch(in: text, range: tail), let (h, mi) = time(t, in: ns) {
                    start = calendar.date(bySettingHour: h, minute: mi, second: 0, of: day) ?? day
                    hasTime = true
                    range.length = t.range.location + t.range.length - range.location
                    if let eh = int(t, "eh", ns), let em = int(t, "em", ns) {
                        end = calendar.date(bySettingHour: eh, minute: em, second: 0, of: day)
                    }
                } else {
                    // Или перед ней: «в 15:00 завтра».
                    let lo = max(0, range.location - 30)
                    let head = NSRange(location: lo, length: range.location - lo)
                    if let t = timeBefore.firstMatch(in: text, range: head), let (h, mi) = time(t, in: ns) {
                        start = calendar.date(bySettingHour: h, minute: mi, second: 0, of: day) ?? day
                        hasTime = true
                        range = NSRange(location: t.range.location, length: range.location + range.length - t.range.location)
                    }
                }
                if let e = end, e <= start { end = nil }
                // Пробелы и запятые по краям в подсветку не берём.
                range = trim(range, in: ns)
                guard !taken.intersects(integersIn: range.location..<(range.location + range.length)) else { continue }
                taken.insert(integersIn: range.location..<(range.location + range.length))
                found.append(Match(range: range, text: ns.substring(with: range), start: start, end: end, hasTime: hasTime))
            }
        }
        return found.sorted { $0.range.location < $1.range.location }
    }

    /// Разбирает любую подпись даты целиком («30 октября», «завтра в 10:00») — для дат, которые назвала модель.
    static func parse(_ text: String, now: Date = Date()) -> Match? {
        detect(text, now: now).first
    }

    // MARK: - День

    private static func resolveDay(_ m: NSTextCheckingResult, in ns: NSString, now: Date, calendar cal: Calendar) -> Date? {
        let today = cal.startOfDay(for: now)
        func make(_ y: Int?, _ mo: Int, _ d: Int) -> Date? {
            guard (1...12).contains(mo), (1...31).contains(d) else { return nil }
            var c = DateComponents(year: y ?? cal.component(.year, from: today), month: mo, day: d)
            guard var date = cal.date(from: c), cal.component(.day, from: date) == d else { return nil }
            // Без года: дата, прошедшая больше двух месяцев назад, — уже следующего года («5 января» в октябре).
            if y == nil, date < cal.date(byAdding: .month, value: -2, to: today)! {
                c.year! += 1
                date = cal.date(from: c) ?? date
            }
            return date
        }

        if let d = int(m, "d", ns), let mon = string(m, "mon", ns)?.lowercased() {
            guard let month = months.first(where: { mon.hasPrefix($0.0) })?.1 else { return nil }
            return make(int(m, "y", ns), month, d)
        }
        if let y = int(m, "iy", ns), let mo = int(m, "im", ns), let d = int(m, "id", ns) { return make(y, mo, d) }
        if let d = int(m, "dd", ns), let mo = int(m, "dm", ns) {
            let y = int(m, "dy", ns).map { $0 < 100 ? 2000 + $0 : $0 }
            return make(y, mo, d)
        }
        if let rel = string(m, "rel", ns)?.lowercased() {
            let shift = ["сегодня": 0, "завтра": 1, "послезавтра": 2][rel] ?? 0
            return cal.date(byAdding: .day, value: shift, to: today)
        }
        if let wd = string(m, "wd", ns)?.lowercased(), let target = weekdays.first(where: { wd.hasPrefix($0.0) })?.1 {
            let current = cal.component(.weekday, from: today)
            var ahead = (target - current + 7) % 7
            if ahead == 0 { ahead = 7 }
            // «В следующую пятницу» — пятница следующей недели, а не ближайшая.
            if string(m, "next", ns)?.lowercased().hasPrefix("следующ") == true {
                let daysToSunday = (8 - current) % 7
                if ahead <= daysToSunday { ahead += 7 }
            }
            return cal.date(byAdding: .day, value: ahead, to: today)
        }
        if let unit = string(m, "unit", ns)?.lowercased() {
            let raw = string(m, "n", ns)?.trimmingCharacters(in: .whitespaces).lowercased()
            let n = raw == "пару" ? 2 : raw.flatMap { Int($0) } ?? 1
            guard n > 0, n < 400 else { return nil }
            if unit.hasPrefix("недел") { return cal.date(byAdding: .day, value: 7 * n, to: today) }
            if unit.hasPrefix("месяц") { return cal.date(byAdding: .month, value: n, to: today) }
            return cal.date(byAdding: .day, value: n, to: today)
        }
        return nil
    }

    // MARK: - Время

    private static func time(_ t: NSTextCheckingResult, in ns: NSString) -> (Int, Int)? {
        if let h = int(t, "h", ns), let m = int(t, "m", ns) { return (h, m) }
        guard var h = int(t, "h2", ns), let part = string(t, "part", ns)?.lowercased() else { return nil }
        switch part {
        case "дня" where h < 12, "вечера" where h < 12: h += 12
        case "ночи" where h == 12: h = 0
        default: break
        }
        return (h, 0)
    }

    private static func trim(_ r: NSRange, in ns: NSString) -> NSRange {
        var lo = r.location, hi = r.location + r.length
        let junk = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ",—–-"))
        func isJunk(_ i: Int) -> Bool { UnicodeScalar(ns.character(at: i)).map(junk.contains) ?? false }
        while lo < hi, isJunk(lo) { lo += 1 }
        while hi > lo, isJunk(hi - 1) { hi -= 1 }
        return NSRange(location: lo, length: hi - lo)
    }

    private static func string(_ m: NSTextCheckingResult, _ name: String, _ ns: NSString) -> String? {
        let r = m.range(withName: name)
        return r.location == NSNotFound ? nil : ns.substring(with: r)
    }

    private static func int(_ m: NSTextCheckingResult, _ name: String, _ ns: NSString) -> Int? {
        string(m, name, ns).flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }
    }
}

extension DateDetector.Match {
    /// «пт, 30 октября · 15:00–16:00» — для подсказок и событий.
    var label: String {
        var s = start.formatted(.dateTime.weekday(.abbreviated).day().month(.wide))
        if hasTime {
            s += " · " + start.formatted(.dateTime.hour().minute())
            if let end { s += "–" + end.formatted(.dateTime.hour().minute()) }
        }
        return s
    }
}
