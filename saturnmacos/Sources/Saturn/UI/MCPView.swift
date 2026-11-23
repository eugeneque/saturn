import AppKit
import SwiftUI

/// Artifact MCP: подключение своих агентов (Claude Code, Codex, Cursor…) к базе знаний.
struct MCPView: View {
    @EnvironmentObject var library: Library
    @State private var log: [(Date, String, String, String, Bool)] = []
    @State private var copied: String?

    private var command: String { Bundle.main.executablePath ?? "/Applications/Artifact.app/Contents/MacOS/Saturn" }
    private var enabled: Bool { library.setting("mcp.enabled") != "0" }
    private var writable: Bool { library.setting("mcp.write") == "1" }

    private var clients: [(String, String, String)] {
        let q = command.contains(" ") ? "\"\(command)\"" : command
        let json = """
        {
          "mcpServers": {
            "artifact": { "command": "\(command)", "args": ["--mcp"] }
          }
        }
        """
        return [
            ("Claude Code", "Выполните в терминале:", "claude mcp add artifact --scope user -- \(q) --mcp"),
            ("Codex", "Добавьте в ~/.codex/config.toml:", "[mcp_servers.saturn]\ncommand = \"\(command)\"\nargs = [\"--mcp\"]"),
            ("Cursor, Claude Desktop и другие", "Добавьте в конфиг MCP-серверов:", json),
        ]
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                Moment(corners: ("Model", "Context", "Protocol")) {
                    VStack(alignment: .leading, spacing: 12) {
                        MonoLabel("Artifact MCP", color: .white.opacity(0.55))
                        SerifTitle("Ваши агенты", italic: "знают то же, что и вы.", size: 34).foregroundStyle(.white)
                        Text("Подключите Claude Code, Codex или любого MCP-клиента — они смогут искать по базе, читать страницы и, если разрешите, записывать новые.")
                            .font(Theme.text(13.5)).foregroundStyle(.white.opacity(0.6)).frame(maxWidth: 560, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(32)
                }
                .frame(height: 240)

                VStack(spacing: 0) {
                    toggleRow("Доступ агентов", "Без него сервер отвечает отказом на любой запрос.", isOn: enabled) {
                        library.setSetting("mcp.enabled", $0 ? "1" : "0")
                    }
                    Rectangle().fill(Theme.line).frame(height: 1)
                    toggleRow("Разрешить запись", "Агенты смогут создавать страницы и дописывать в существующие.", isOn: writable) {
                        library.setSetting("mcp.write", $0 ? "1" : "0")
                    }
                    .disabled(!enabled)
                }
                .clipShape(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.line))

                VStack(alignment: .leading, spacing: 14) {
                    Text("Подключение").font(Theme.display(22)).tracking(-0.4)
                    ForEach(clients, id: \.0) { c in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text(c.0).font(Theme.text(14, weight: .semibold))
                                Spacer()
                                Button(copied == c.0 ? "Скопировано ✓" : "Скопировать") {
                                    NSPasteboard.general.clearContents()
                                    NSPasteboard.general.setString(c.2, forType: .string)
                                    copied = c.0
                                }
                                .buttonStyle(QuietButtonStyle())
                            }
                            Text(c.1).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
                            Text(c.2)
                                .font(.system(size: 12, design: .monospaced))
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(12)
                                .background(RoundedRectangle(cornerRadius: 10).fill(Theme.bg))
                                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line))
                        }
                        .card(padding: 16)
                    }
                    Text("Сервер работает с профилем, который сейчас открыт в Artifact. Агент запускает его сам — держать приложение открытым не нужно.")
                        .font(Theme.text(12)).foregroundStyle(Theme.faint)
                }

                VStack(alignment: .leading, spacing: 14) {
                    Text("Инструменты").font(Theme.display(22)).tracking(-0.4)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 10)], spacing: 10) {
                        tool("search", "Поиск по всем страницам", write: false)
                        tool("read_page", "Страница в Markdown", write: false)
                        tool("list_spaces", "Пространства и папки", write: false)
                        tool("list_pages", "Страницы раздела", write: false)
                        tool("create_page", "Новая страница из Markdown", write: true)
                        tool("append_to_page", "Дописать в страницу", write: true)
                    }
                }

                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Журнал").font(Theme.display(22)).tracking(-0.4)
                        Spacer()
                        Button { reloadLog() } label: { Image(systemName: "arrow.clockwise") }.buttonStyle(IconButtonStyle())
                    }
                    if log.isEmpty {
                        Text("Агенты ещё не обращались к Artifact.").font(Theme.text(13)).foregroundStyle(Theme.muted)
                            .frame(maxWidth: .infinity).padding(.vertical, 24).card()
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(log.enumerated()), id: \.offset) { i, e in
                                if i > 0 { Rectangle().fill(Theme.line).frame(height: 1) }
                                HStack(spacing: 12) {
                                    Circle().fill(e.4 ? Color.green : Color.red).frame(width: 6, height: 6)
                                    Text(e.2).font(.system(size: 12, design: .monospaced)).frame(width: 130, alignment: .leading)
                                    Text(e.3).font(Theme.text(12.5)).foregroundStyle(Theme.muted).lineLimit(1)
                                    Spacer()
                                    Text(e.1).font(Theme.text(12)).foregroundStyle(Theme.muted)
                                    Text(e.0, format: .relative(presentation: .named)).font(Theme.text(12)).foregroundStyle(Theme.faint)
                                        .frame(width: 110, alignment: .trailing)
                                }
                                .padding(.horizontal, 14).frame(height: 38)
                            }
                        }
                        .background(Theme.surface)
                        .clipShape(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius, style: .continuous).strokeBorder(Theme.line))
                    }
                }
            }
            .padding(.horizontal, 40).padding(.top, 34).padding(.bottom, 40)
            .frame(maxWidth: 980, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onAppear(perform: reloadLog)
    }

    private func reloadLog() {
        log = library.db.query("SELECT ts, client, tool, summary, ok FROM mcp_log ORDER BY id DESC LIMIT 30") {
            ($0.date(0), $0.text(1), $0.text(2), $0.text(3), $0.int(4) != 0)
        }
    }

    private func toggleRow(_ title: String, _ subtitle: String, isOn: Bool, set: @escaping (Bool) -> Void) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Theme.text(14, weight: .medium))
                Text(subtitle).font(Theme.text(12.5)).foregroundStyle(Theme.muted)
            }
            Spacer()
            Toggle("", isOn: Binding(get: { isOn }, set: set)).toggleStyle(.switch).labelsHidden()
        }
        .padding(.horizontal, 16).frame(height: 64)
        .background(Theme.surface)
    }

    private func tool(_ name: String, _ text: String, write: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: write ? "square.and.pencil" : "eye").foregroundStyle(Theme.muted).frame(width: 18)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.system(size: 12.5, weight: .medium, design: .monospaced))
                Text(text).font(Theme.text(12)).foregroundStyle(Theme.muted)
            }
            Spacer()
            if write { Chip(text: writable ? "запись" : "выкл", color: writable ? .orange : Theme.faint) }
        }
        .card(padding: 12)
        .opacity(write && !writable ? 0.6 : 1)
    }
}
