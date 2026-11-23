import AppKit
import SwiftUI

@MainActor
final class NotchState: ObservableObject {
    static let expandedSize = CGSize(width: Island.width, height: Island.height)
    static let greetingSize = CGSize(width: Island.width, height: Island.greetingHeight)
    static let panelSize = CGSize(width: 760, height: 420)
    /// Высота строки с новым треком под свёрнутой чёлкой.
    static let bannerHeight: CGFloat = 22
    /// Строка встречи под свёрнутой чёлкой: «записать?», расшифровка, «готово».
    static let promptHeight: CGFloat = 38
    static let promptWidth: CGFloat = 360

    @Published var expanded = false
    /// Вкладка раскрытой чёлки.
    enum Tab: Hashable { case home, shelf }
    @Published var tab: Tab = .home
    /// Свёрнута крестиком: не раскрываться снова, пока курсор не уйдёт с чёлки.
    @Published var dismissed = false

    func dismiss() {
        expanded = false
        hovering = false
        dismissed = true
    }
    @Published var greetingStarted: Date?
    var greeting: Bool { greetingStarted != nil && !expanded && !prompt && !draggingFile }

    func greet(at date: Date = Date()) {
        guard appeared, !expanded, !prompt, !draggingFile else { return }
        hovering = false
        greetingStarted = date
    }

    func finishGreeting() { greetingStarted = nil }
    @Published var draggingFile = false
    @Published var clipboardVisible = false
    /// Оставлено для снапшотов; в новой раскладке плеер — пилюля, шторка не вытягивается.
    @Published var tall = false
    /// Курсор над чёлкой, но она ещё не раскрылась — чуть «подаётся» навстречу.
    @Published var hovering = false
    /// Ложь, пока чёлка спрятана за физическим вырезом (запуск, скрытие).
    @Published var appeared = false
    /// Трек сменился — свёрнутая чёлка ненадолго вытягивается вниз и показывает его.
    @Published var banner = false
    /// Под чёлкой строка встречи с кнопками — пока она видна, чёлка не раскрывается от наведения.
    @Published var prompt = false
    @Published var notch = CGSize(width: 0, height: 32)
    /// Курсор в координатах панели (начало — левый верхний угол). Не @Published: читается каждым кадром.
    var mouse = CGPoint(x: -10_000, y: -10_000)

    var collapsedSize: CGSize {
        CGSize(width: notch.width + Island.ear * 2, height: notch.height)
    }

    var visibleSize: CGSize {
        if !appeared { return CGSize(width: notch.width, height: notch.height) }
        if expanded {
            return CGSize(width: max(Self.expandedSize.width, collapsedSize.width),
                          height: Self.expandedSize.height)
        }
        if greeting { return CGSize(width: max(Self.greetingSize.width, collapsedSize.width), height: Self.greetingSize.height) }
        var c = collapsedSize
        if prompt {
            c.height += Self.promptHeight
            c.width = max(c.width, Self.promptWidth)
        } else if banner { c.height += Self.bannerHeight }
        if clipboardVisible { c.height += Self.bannerHeight; c.width = max(c.width, 360) }
        return hovering ? CGSize(width: c.width + 12, height: c.height + 3) : c
    }

    var visibleRect: CGRect {
        let s = visibleSize
        return CGRect(x: (Self.panelSize.width - s.width) / 2, y: 0, width: s.width, height: s.height)
    }
}

final class NotchPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

/// Прозрачная панель поверх выреза камеры. Клики проходят насквозь везде, кроме видимой «чёлки».
@MainActor
final class NotchController {
    let panel: NotchPanel
    let state = NotchState()
    let clipboard = ClipboardShelf()
    private var mouseTimer: Timer?
    private var hoverSince: Date?
    private var leftAt: Date?
    private var appearanceToken = 0
    private var dragChangeCount = NSPasteboard(name: .drag).changeCount

    init<Content: View>(content: (NotchState) -> Content) {
        panel = NotchPanel(contentRect: NSRect(origin: .zero, size: NotchState.panelSize),
                           styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        panel.isMovable = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.ignoresMouseEvents = true

        let host = NSHostingView(rootView: content(state).environmentObject(state).environmentObject(clipboard))
        host.sizingOptions = []
        host.frame = NSRect(origin: .zero, size: NotchState.panelSize)
        host.autoresizingMask = [.width, .height]
        panel.contentView = host

        clipboard.start()
        layout()
        panel.orderFrontRegardless()
        appear(true)

        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.layout() }
        }
        mouseTimer = Self.trackingTimer { [weak self] in self?.trackMouse() }
    }

    /// Drag sessions run in eventTracking mode. A default-mode timer stops there,
    /// leaving the transparent panel ignoring mouse events for the entire drop.
    static func trackingTimer(_ action: @escaping @MainActor () -> Void) -> Timer {
        let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { _ in
            MainActor.assumeIsolated { action() }
        }
        RunLoop.main.add(timer, forMode: .common)
        RunLoop.main.add(timer, forMode: .eventTracking)
        return timer
    }

    var isVisible: Bool { panel.isVisible }

    func setVisible(_ visible: Bool) {
        if visible {
            panel.orderFrontRegardless()
            appear(true)
        } else {
            appear(false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                MainActor.assumeIsolated {
                    guard let self, !self.state.appeared else { return }
                    self.panel.orderOut(nil)
                }
            }
        }
    }

    /// Чёлка «вытекает» из-за выреза и прячется обратно.
    private func appear(_ on: Bool) {
        appearanceToken += 1
        let token = appearanceToken
        if !on {
            withAnimation(NotchMotion.close) {
                state.finishGreeting()
                state.expanded = false
                state.hovering = false
                state.appeared = false
            }
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self, token == self.appearanceToken else { return }
            withAnimation(NotchMotion.open) { self.state.appeared = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                guard let self, token == self.appearanceToken else { return }
                withAnimation(NotchMotion.open) { self.state.greet() }
            }
        }
    }

    /// Лёгкий тактильный отклик трекпада (Force Touch).
    private func tap(_ pattern: NSHapticFeedbackManager.FeedbackPattern) {
        NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
    }

    private func layout() {
        // Предпочитаем встроенный экран с вырезом; без выреза рисуем «пилюлю» в центре строки меню.
        let screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens[0]
        var notch = CGSize(width: 0, height: max(screen.frame.maxY - screen.visibleFrame.maxY, 24))
        if screen.safeAreaInsets.top > 0,
           let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            notch = CGSize(width: screen.frame.width - left.width - right.width, height: screen.safeAreaInsets.top)
        }
        state.notch = notch
        let size = NotchState.panelSize
        panel.setFrame(NSRect(x: screen.frame.midX - size.width / 2, y: screen.frame.maxY - size.height,
                              width: size.width, height: size.height), display: true)
    }

    private func trackMouse() {
        let p = NSEvent.mouseLocation
        let f = panel.frame
        let local = CGPoint(x: p.x - f.minX, y: f.maxY - p.y)
        state.mouse = local

        guard state.appeared else {
            if !panel.ignoresMouseEvents { panel.ignoresMouseEvents = true }
            return
        }
        let inside = state.visibleRect.insetBy(dx: -2, dy: -3).contains(local)
        if panel.ignoresMouseEvents == inside { panel.ignoresMouseEvents = !inside }

        let dragBoard = NSPasteboard(name: .drag)
        let mouseDown = NSEvent.pressedMouseButtons & 1 != 0
        let newDrag = dragBoard.changeCount != dragChangeCount
        dragChangeCount = dragBoard.changeCount
        let dragging = mouseDown && (state.draggingFile || (newDrag && dragBoard.types?.contains(.fileURL) == true))
        if state.draggingFile != dragging { state.draggingFile = dragging }
        if inside && dragging && !state.expanded {
            withAnimation(NotchMotion.open) { state.finishGreeting(); state.expanded = true; state.hovering = false }
        }
        let now = Date()
        // A greeting never delays access: clicking it opens the shelf immediately.
        if inside && state.greeting && mouseDown {
            withAnimation(NotchMotion.open) {
                state.finishGreeting()
                state.expanded = true
            }
        }
        if inside {
            leftAt = nil
            if hoverSince == nil {
                hoverSince = now
                if !state.expanded, !state.prompt, !state.greeting, !state.dismissed {
                    tap(.alignment)
                    withAnimation(NotchMotion.peek) { state.hovering = true }
                }
            }
            if !state.expanded, !state.prompt, !state.greeting, !state.dismissed, let since = hoverSince, now.timeIntervalSince(since) > 0.22 {
                tap(.generic)
                withAnimation(NotchMotion.open) {
                    state.expanded = true
                    state.hovering = false
                }
            }
        } else {
            hoverSince = nil
            if state.dismissed { state.dismissed = false }
            if state.hovering { withAnimation(NotchMotion.peek) { state.hovering = false } }
            if state.expanded {
                if leftAt == nil { leftAt = now }
                if let left = leftAt, now.timeIntervalSince(left) > 0.35 {
                    withAnimation(NotchMotion.close) { state.expanded = false }
                    leftAt = nil
                }
            }
        }
    }
}
