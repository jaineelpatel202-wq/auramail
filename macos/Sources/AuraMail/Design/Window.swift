import SwiftUI
import AppKit

/// Makes the hosting window's title bar transparent so the backdrop runs edge to edge
/// (the traffic lights float over the first glass panel, like System Settings).
struct WindowChrome: NSViewRepresentable {
    var hideTitle = true

    func makeNSView(context: Context) -> NSView { ChromeView(hideTitle: hideTitle) }
    func updateNSView(_ nsView: NSView, context: Context) {}

    final class ChromeView: NSView {
        let hideTitle: Bool
        init(hideTitle: Bool) { self.hideTitle = hideTitle; super.init(frame: .zero) }
        required init?(coder: NSCoder) { fatalError() }
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            apply()
            // SwiftUI finishes configuring scene windows after the first layout; apply again once it has.
            DispatchQueue.main.async { [weak self] in self?.apply() }
        }

        private func apply() {
            guard let w = window else { return }
            w.titlebarAppearsTransparent = true
            w.styleMask.insert(.fullSizeContentView)
            if hideTitle { w.titleVisibility = .hidden }
            w.titlebarSeparatorStyle = .none
            if hideTitle, let tb = w.toolbar, tb.items.isEmpty { w.toolbar = nil }
        }
    }
}

/// Floating toast pill (bottom of a window).
struct ToastBubble: View {
    let toast: Toast?
    var dismiss: () -> Void = {}
    @Environment(\.aura) private var t

    var body: some View {
        ZStack {
            if let toast {
                HStack(spacing: 14) {
                    Text(toast.text).auraFont(13, .medium).foregroundStyle(.ink).lineLimit(3)
                    if let label = toast.actionLabel {
                        Button(label) { dismiss(); toast.action?() }
                            .buttonStyle(.plain).auraFont(13, .bold).foregroundStyle(t.accentText)
                    }
                }
                .padding(.horizontal, 18).padding(.vertical, 11)
                .frame(maxWidth: 560)
                .glass(22, strong: true, floating: true)
                .padding(.bottom, 22)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .id(toast.id)
            }
        }
        .animation(t.spring, value: toast)
    }
}
