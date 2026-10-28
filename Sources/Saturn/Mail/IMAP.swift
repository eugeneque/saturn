import Foundation
import Network

/// Минимальный IMAP-клиент поверх TLS: вход, выбор INBOX и выборка последних писем. Только чтение.
final class IMAPClient {
    struct Response {
        /// Текст ответа, где каждый литерал {n} заменён на «\u{0}<номер>».
        var text: String
        var literals: [Data]
    }

    enum IMAPError: LocalizedError {
        case connection(String), server(String), timeout
        var errorDescription: String? {
            switch self {
            case .connection(let s): return "Не удалось подключиться: \(s)"
            case .server(let s): return s
            case .timeout: return "Сервер не ответил вовремя"
            }
        }
    }

    private let connection: NWConnection
    private let queue = DispatchQueue(label: "saturn.imap")
    private var buffer = Data()
    private var tag = 0

    init(host: String, port: Int) {
        connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(integerLiteral: UInt16(port)), using: .tls)
    }

    deinit { connection.cancel() }

    func connect() async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            var resumed = false
            connection.stateUpdateHandler = { state in
                guard !resumed else { return }
                switch state {
                case .ready: resumed = true; cont.resume()
                case .failed(let e), .waiting(let e): resumed = true; cont.resume(throwing: IMAPError.connection(e.localizedDescription))
                default: break
                }
            }
            connection.start(queue: queue)
        }
        // Приветствие сервера.
        _ = try await readLine()
    }

    func login(_ user: String, _ password: String) async throws {
        _ = try await command("LOGIN \(quote(user)) \(quote(password))")
    }

    /// Выбирает папку и возвращает число писем в ней.
    func select(_ mailbox: String = "INBOX") async throws -> Int {
        let responses = try await command("SELECT \(quote(mailbox))")
        for r in responses {
            let parts = r.text.split(separator: " ")
            if parts.count >= 3, parts[2] == "EXISTS", let n = Int(parts[1]) { return n }
        }
        return 0
    }

    func fetch(_ set: String, uid: Bool) async throws -> [Response] {
        let items = "(UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.24000>)"
        return try await command("\(uid ? "UID " : "")FETCH \(set) \(items)").filter { $0.text.contains(" FETCH ") }
    }

    /// Письмо целиком, как оно лежит на сервере; nil — если его там уже нет.
    func fetchRaw(uid: Int64) async throws -> Data? {
        try await command("UID FETCH \(uid) (BODY.PEEK[])").first { $0.text.contains(" FETCH ") }?.literals.first
    }

    func logout() async {
        _ = try? await command("LOGOUT")
        connection.cancel()
    }

    // MARK: - Протокол

    private func quote(_ s: String) -> String {
        "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
    }

    private func command(_ cmd: String) async throws -> [Response] {
        tag += 1
        let t = "S\(tag)"
        try await send(Data("\(t) \(cmd)\r\n".utf8))
        var out: [Response] = []
        while true {
            let r = try await readResponse()
            if r.text.hasPrefix(t + " ") {
                let status = r.text.dropFirst(t.count + 1)
                if status.hasPrefix("OK") { return out }
                throw IMAPError.server(String(status.drop(while: { $0 != " " }).dropFirst()))
            }
            out.append(r)
        }
    }

    /// Строка ответа вместе со всеми литералами `{n}\r\n<n байт>`, которые в неё вложены.
    private func readResponse() async throws -> Response {
        var text = ""
        var literals: [Data] = []
        while true {
            let line = try await readLine()
            if let open = line.lastIndex(of: "{"), line.hasSuffix("}"), let n = Int(line[line.index(after: open)..<line.index(before: line.endIndex)]) {
                text += line[..<open] + "\u{0}\(literals.count)"
                literals.append(try await readBytes(n))
            } else {
                text += line
                return Response(text: text, literals: literals)
            }
        }
    }

    private func readLine() async throws -> String {
        while true {
            if let r = buffer.range(of: Data("\r\n".utf8)) {
                let line = buffer[buffer.startIndex..<r.lowerBound]
                buffer.removeSubrange(buffer.startIndex..<r.upperBound)
                return String(decoding: line, as: UTF8.self)
            }
            try await receive()
        }
    }

    private func readBytes(_ n: Int) async throws -> Data {
        while buffer.count < n { try await receive() }
        let out = buffer.prefix(n)
        buffer.removeFirst(n)
        return Data(out)
    }

    private func receive() async throws {
        let chunk: Data = try await withCheckedThrowingContinuation { cont in
            connection.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) { data, _, complete, error in
                if let error { cont.resume(throwing: IMAPError.connection(error.localizedDescription)) } else if let data, !data.isEmpty {
                    cont.resume(returning: data)
                } else if complete {
                    cont.resume(throwing: IMAPError.connection("соединение закрыто"))
                } else {
                    cont.resume(returning: Data())
                }
            }
        }
        buffer.append(chunk)
    }

    private func send(_ data: Data) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            connection.send(content: data, completion: .contentProcessed { error in
                if let error { cont.resume(throwing: IMAPError.connection(error.localizedDescription)) } else { cont.resume() }
            })
        }
    }
}
