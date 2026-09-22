import SwiftUI

/// Recipient tokens with contact autocomplete (GET /contacts/autocomplete) — web RecipientInput.
/// Return, comma, semicolon or Tab turn the typed text into a token; Backspace on empty removes the last one.
struct RecipientField: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let label: String
    @Binding var tokens: [Address]
    var trailing: AnyView? = nil
    /// Width of the leading label column (wider labels, e.g. "Attendees", need more room).
    var labelWidth: CGFloat = 58
    /// The composer separates its header rows with a hairline; sheets that draw their own box turn it off.
    var underline = true
    @State private var text = ""
    @State private var hits: [ContactHit] = []
    @State private var highlight = 0
    @State private var lookup: Task<Void, Never>?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(label).auraFont(13).foregroundStyle(.ink2).frame(width: labelWidth, alignment: .leading)
                FlowLayout(spacing: 6) {
                    ForEach(Array(tokens.enumerated()), id: \.offset) { i, a in token(a, i) }
                    TextField(tokens.isEmpty ? "Name or email" : "", text: $text)
                        .textFieldStyle(.plain).auraFont(13.5)
                        .frame(minWidth: 160)
                        .focused($focused)
                        .onSubmit { commit(pick: true) }
                        .onChange(of: text) { _, v in
                            if v.contains(",") || v.contains(";") || v.contains("\n") { commit(pick: false); return }
                            search(v)
                        }
                        .onKeyPress(.downArrow) { if hits.isEmpty { return .ignored }; highlight = min(hits.count - 1, highlight + 1); return .handled }
                        .onKeyPress(.upArrow) { if hits.isEmpty { return .ignored }; highlight = max(0, highlight - 1); return .handled }
                        .onKeyPress(.tab) { if text.trimmingCharacters(in: .whitespaces).isEmpty { return .ignored }; commit(pick: true); return .handled }
                        .onKeyPress(.escape) { if hits.isEmpty { return .ignored }; hits = []; return .handled }
                        .onKeyPress(.delete) { if text.isEmpty, !tokens.isEmpty { tokens.removeLast(); return .handled }; return .ignored }
                }
                .padding(.vertical, 8)
                if let trailing { trailing }
            }
            .frame(minHeight: 40)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            if focused && !hits.isEmpty {
                VStack(spacing: 1) {
                    ForEach(Array(hits.enumerated()), id: \.element.id) { i, h in
                        Button { add(Address(name: h.name, address: h.email)) } label: {
                            HStack(spacing: 9) {
                                Avatar(address: Address(name: h.name, address: h.email), size: 24)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(h.name.isEmpty ? h.email : h.name).auraFont(13, .medium).foregroundStyle(.ink)
                                    if !h.name.isEmpty { Text(h.email).auraFont(11.5).foregroundStyle(.ink2) }
                                }
                                Spacer()
                                if h.isFavorite == true { Image(systemName: "star.fill").auraFont(10).foregroundStyle(.orange) }
                            }
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(i == highlight ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 8))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(4)
                .background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hairline))
                .padding(.leading, labelWidth + 10).padding(.bottom, 8)
            }
            if underline { Rectangle().fill(Color.hairline).frame(height: 1) }
        }
        .onChange(of: focused) { _, f in if !f { commit(pick: false); hits = [] } }
    }

    private func token(_ a: Address, _ i: Int) -> some View {
        let valid = isValidEmail(a.address)
        return HStack(spacing: 4) {
            Text(a.name.isEmpty ? a.address : a.name).auraFont(12.5, .medium).lineLimit(1)
            Button { tokens.remove(at: i) } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)) }.buttonStyle(.plain).opacity(0.7)
        }
        .foregroundStyle(valid ? t.accentText : Color.danger)
        .padding(.leading, 9).padding(.trailing, 7).frame(height: 24)
        .background(valid ? t.accentSoft : Color.danger.opacity(0.12), in: Capsule())
        .help(a.full)
    }

    private func search(_ q: String) {
        lookup?.cancel()
        let term = q.trimmingCharacters(in: .whitespaces)
        guard term.count >= 1 else { hits = []; return }
        lookup = Task {
            try? await Task.sleep(for: .milliseconds(140))
            guard !Task.isCancelled else { return }
            let found = (try? await model.api.autocomplete(term)) ?? []
            guard !Task.isCancelled else { return }
            hits = found.filter { h in !tokens.contains { $0.address.lowercased() == h.email.lowercased() } }
            highlight = 0
        }
    }

    private func add(_ a: Address) {
        if !tokens.contains(where: { $0.address.lowercased() == a.address.lowercased() }) { tokens.append(a) }
        text = ""; hits = []
    }

    private func commit(pick: Bool) {
        if pick, !hits.isEmpty, hits.indices.contains(highlight) {
            let h = hits[highlight]; add(Address(name: h.name, address: h.email)); return
        }
        let raw = text.trimmingCharacters(in: CharacterSet(charactersIn: " ,;"))
        guard !raw.isEmpty else { text = ""; return }
        let (ok, bad) = parseAddresses(raw)
        ok.forEach(add)
        bad.forEach { tokens.append(Address(name: "", address: $0)) }   // shown in red until fixed
        text = ""; hits = []
    }
}

/// Wrapping layout for tokens.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 600
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { x = 0; y += row + spacing; row = 0 }
            x += min(s.width, width) + spacing; row = max(row, s.height)
        }
        return CGSize(width: width, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for (i, v) in subviews.enumerated() {
            var s = v.sizeThatFits(.unspecified)
            let last = i == subviews.count - 1
            if x > bounds.minX && x + s.width > bounds.maxX { x = bounds.minX; y += row + spacing; row = 0 }
            if last { s.width = max(s.width, bounds.maxX - x) }   // the text field takes the rest of the line
            v.place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(width: min(s.width, bounds.width), height: s.height))
            x += s.width + spacing; row = max(row, s.height)
        }
    }
}
