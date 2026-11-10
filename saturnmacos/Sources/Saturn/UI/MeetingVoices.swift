import SwiftUI

/// Голоса собеседников над записью встречи: «Собеседник 2 · 85 реплик» — по клику примеры реплик и поле для имени.
/// Подписанные имена сразу появляются в расшифровке, а «Пересчитать саммари» отдаёт их модели — задачи получат правильных людей.
struct MeetingVoicesBar: View {
    @EnvironmentObject var meetings: MeetingRecorder
    @EnvironmentObject var library: Library
    @AppStorage(Paint.planetKey) private var planet = Paint.sky
    let page: String

    @State private var editing: Int?
    @State private var draft = ""
    @State private var changed = false
    @State private var working = false

    var body: some View {
        let _ = meetings.touched
        let voices = meetings.voices(of: page)
        if voices.count > 1 {
            HStack(spacing: 8) {
                MonoLabel("Голоса")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(voices) { v in chip(v) }
                    }
                }
                if changed {
                    Button(working ? "Пересчитываю…" : "Пересчитать саммари") {
                        working = true
                        Task { await meetings.resummarize(page: page); working = false; changed = false }
                    }
                    .buttonStyle(QuietButtonStyle()).disabled(working)
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 10)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
        }
    }

    private func chip(_ v: MeetingRecorder.Voice) -> some View {
        Button {
            draft = v.name ?? ""
            editing = v.id
        } label: {
            HStack(spacing: 5) {
                Image(systemName: v.name == nil ? "person.wave.2" : "person.fill").font(.system(size: 11))
                Text(v.name ?? "Собеседник \(v.id + 1)").font(Theme.text(12.5, weight: .medium))
                Text("\(v.count)").font(Theme.text(11.5)).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Capsule().fill(v.name == nil ? Theme.hover : Theme.accent(planet).opacity(0.14)))
        }
        .buttonStyle(.plain)
        .popover(isPresented: Binding(get: { editing == v.id }, set: { if !$0 { editing = nil } }), arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Собеседник \(v.id + 1) · \(v.count) реплик").font(Theme.text(13, weight: .semibold))
                ForEach(v.samples, id: \.self) { s in
                    Text(s).font(Theme.text(12)).foregroundStyle(Theme.muted).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    TextField("Кто это? Например, Кордюкова", text: $draft).textFieldStyle(.roundedBorder)
                        .onSubmit { save(v) }
                    Button("Сохранить") { save(v) }.buttonStyle(PrimaryButtonStyle())
                }
            }
            .padding(16).frame(width: 380)
        }
    }

    private func save(_ v: MeetingRecorder.Voice) {
        // Имя — через словарь: «Кардюкова» станет «Кордюкова», если так записано там.
        let name = Glossary(text: library.setting(Glossary.key) ?? "").fix(draft)
        meetings.name(voice: v.id, as: name, page: page)
        editing = nil
        changed = true
    }
}
