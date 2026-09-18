import SwiftUI
import Charts

/* ───────── Tokens (web viz.css) ───────── */

enum Viz {
    static var received: Color { .dyn("2a78d6", "3987e5") }
    static var sent: Color { .dyn("d95926", "d95926") }
    static var grid: Color { .dyn("0f172a", "ffffff", 0.08, 0.08) }
    /// One-hue sequential ramp: background, ink
    static func heat(_ level: Int) -> (Color, Color) {
        switch level {
        case 1: return (.dyn("cde2fb", "15315a"), .dyn("0a0c10", "f6f7f9"))
        case 2: return (.dyn("9ec5f4", "184f95"), .dyn("0a0c10", "f6f7f9"))
        case 3: return (.dyn("6da7ec", "256abf"), .dyn("0a0c10", "ffffff"))
        case 4: return (.dyn("2a78d6", "3987e5"), .dyn("ffffff", "07080c"))
        case 5: return (.dyn("1c5cab", "86b6ef"), .dyn("ffffff", "07080c"))
        default: return (.wash, .ink3)
        }
    }
    static func bin(_ count: Int, _ max: Int) -> Int {
        if count <= 0 { return 0 }
        if max <= 5 { return min(5, count) }
        return Swift.max(1, min(5, Int((Double(count) / Double(max) * 5).rounded(.up))))
    }
}

let categoryMeta: [String: (String, String)] = [
    "primary": ("Primary", "blue"), "work": ("Work", "indigo"), "finance": ("Finance", "emerald"), "social": ("Social", "pink"),
    "promotions": ("Promotions", "orange"), "updates": ("Updates", "cyan"), "travel": ("Travel", "teal"), "personal": ("Personal", "violet"), "forums": ("Forums", "amber"),
]

/* ───────── Page ───────── */

struct DashboardView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var data: DashboardOverview?
    @State private var base: DashboardOverview?
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        let f = model.dashboardFilters
        Group {
            if model.accounts.isEmpty {
                EmptyState(symbol: "chart.bar.xaxis", title: "Your weekly overview lives here",
                           message: "Link an email account and AuraMail will chart who writes to you, when, and how your inboxes are doing — across every account at once.")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .glass(20)
            } else {
                GeometryReader { geo in
                    let wide = geo.size.width > 1060
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            header(f)
                            DashboardFilterBar(filters: f, senders: (base ?? data)?.bySender ?? [], domains: (base ?? data)?.byDomain ?? []) { model.dashboardFilters = $0 }
                                .padding(14)
                                .glass(18, strong: true)
                            if let error, data == nil {
                                ErrorState(title: "Couldn’t load the overview", message: error) { Task { await load() } }.glass(20)
                            } else {
                                KpiGrid(data: data)
                                pair(wide, 0.64) {
                                    ActivityCard(data: data)
                                } right: {
                                    AccountBreakdownCard(data: data, selected: f.accountId) { set(\.accountId, $0) }
                                }
                                pair(wide, 0.42) {
                                    SenderRankingCard(data: data, selected: f.sender) { set(\.sender, $0) }
                                } right: {
                                    SenderHeatmapCard(data: data, week: f.week, selected: f.sender) { set(\.sender, $0) }
                                }
                                pair(geo.size.width > 820, 0.5) {
                                    CategoryCard(data: data, selected: f.category) { set(\.category, $0) }
                                } right: {
                                    DomainCard(data: data, selected: f.domain) { set(\.domain, $0) }
                                }
                                SendersTableCard(data: data) { set(\.sender, $0) } open: { address in
                                    model.area = .mail
                                    model.searchText = "from:\(address)"
                                    model.runSearch()
                                }
                            }
                        }
                        .opacity(loading && data != nil ? 0.72 : 1)
                        .animation(.easeOut(duration: 0.2), value: loading)
                        .padding(.horizontal, 6).padding(.top, 36).padding(.bottom, 30)
                        .frame(maxWidth: 1400)
                        .frame(maxWidth: .infinity)
                    }
                    .scrollIndicators(.automatic)
                }
            }
        }
        .task(id: f) { await load() }
    }

    private func header(_ f: DashboardFilters) -> some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Weekly overview").auraFont(28, .bold).foregroundStyle(.ink)
                HStack(spacing: 6) {
                    let n = data?.totals.accounts ?? model.accounts.count
                    Text("\(f.accountId != nil ? "One account" : "All \(n) linked account\(n == 1 ? "" : "s")") · \(DashboardWeek.label(f.week))")
                    if loading { ProgressView().controlSize(.mini) }
                }
                .auraFont(13.5).foregroundStyle(.ink2)
            }
            Spacer()
            WeekNavigator(week: f.week) { w in var n = f; n.week = w; model.dashboardFilters = n }
        }
        .padding(.horizontal, 6)
    }

    @ViewBuilder private func pair<L: View, R: View>(_ wide: Bool, _ ratio: CGFloat, @ViewBuilder left: () -> L, @ViewBuilder right: () -> R) -> some View {
        if wide {
            let l = left(), r = right()
            GeometryReader { g in
                HStack(alignment: .top, spacing: 16) {
                    l.frame(width: (g.size.width - 16) * ratio)
                    r.frame(maxWidth: .infinity)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        } else {
            VStack(spacing: 16) { left(); right() }
        }
    }

    private func set(_ key: WritableKeyPath<DashboardFilters, String?>, _ value: String?) {
        var n = model.dashboardFilters
        n[keyPath: key] = value
        withAnimation(t.spring) { model.dashboardFilters = n }
    }

    private func load() async {
        let f = model.dashboardFilters
        guard !model.accounts.isEmpty else { return }
        loading = true
        defer { loading = false }
        do {
            let d = try await model.api.dashboard(f)
            guard f == model.dashboardFilters else { return }
            withAnimation(t.spring) { data = d }
            error = nil
            // Keep sender/domain options from collapsing to the active selection.
            if f.sender != nil || f.domain != nil {
                var b = f; b.sender = nil; b.domain = nil
                base = try? await model.api.dashboard(b)
            } else { base = nil }
        } catch is CancellationError {
        } catch let e as URLError where e.code == .cancelled {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/* ───────── Header controls ───────── */

struct WeekNavigator: View {
    let week: String
    let onChange: (String) -> Void
    var body: some View {
        let isCurrent = week == DashboardWeek.current()
        HStack(spacing: 8) {
            HStack(spacing: 2) {
                IconButton(symbol: "chevron.left", help: "Previous week") { onChange(DashboardWeek.shift(week, -1)) }
                HStack(spacing: 6) {
                    Image(systemName: "calendar").auraFont(12).foregroundStyle(.ink2)
                    Text(DashboardWeek.label(week)).auraFont(13, .semibold).monospacedDigit().foregroundStyle(.ink)
                        .contentTransition(.numericText())
                }
                .frame(minWidth: 170)
                IconButton(symbol: "chevron.right", help: "Next week") { onChange(DashboardWeek.shift(week, 1)) }.disabled(isCurrent).opacity(isCurrent ? 0.35 : 1)
            }
            .padding(3)
            .glass(12, shadow: false)
            Button("This week") { onChange(DashboardWeek.current()) }.auraButton(isCurrent ? .ghost : .secondary, .small).disabled(isCurrent)
        }
    }
}

struct DashboardFilterBar: View {
    @Environment(AppModel.self) private var model
    let filters: DashboardFilters
    let senders: [DashboardOverview.Sender]
    let domains: [DashboardOverview.DomainCount]
    let onChange: (DashboardFilters) -> Void

    var body: some View {
        let account = filters.accountId.flatMap { model.account($0) }
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                FilterPicker(label: "Account", symbol: "tray.2", value: filters.accountId, display: account?.title, allLabel: "All accounts",
                             options: model.accounts.map { .init(value: $0.id, label: $0.title, detail: $0.displayName.isEmpty ? nil : $0.email, color: Color(hex: $0.color)) }) { v in
                    var n = filters; n.accountId = v; onChange(n)
                }
                FilterPicker(label: "Category", symbol: "tag", value: filters.category, display: filters.category.flatMap { categoryMeta[$0]?.0 }, allLabel: "All categories",
                             options: FilterText.categories.map { .init(value: $0.0, label: $0.1) }) { v in var n = filters; n.category = v; onChange(n) }
                FilterPicker(label: "Sender", symbol: "at", value: filters.sender, display: filters.sender, allLabel: "Any sender", searchable: true, customPrompt: "Name or email address",
                             options: senders.map { .init(value: $0.address, label: $0.name.isEmpty ? $0.address : $0.name, detail: $0.name.isEmpty ? nil : $0.address, count: $0.count) }) { v in
                    var n = filters; n.sender = v; onChange(n)
                }
                FilterPicker(label: "Domain", symbol: "globe", value: filters.domain, display: filters.domain, allLabel: "Any domain", searchable: true, customPrompt: "e.g. acme-corp.com",
                             options: domains.map { .init(value: $0.domain, label: $0.domain, count: $0.count) }) { v in var n = filters; n.domain = v; onChange(n) }
                Spacer(minLength: 0)
                if filters.accountId != nil || filters.category != nil || filters.sender != nil || filters.domain != nil {
                    Button("Clear all") { var n = filters; n.accountId = nil; n.category = nil; n.sender = nil; n.domain = nil; onChange(n) }.auraButton(.ghost, .small)
                }
            }
        }
    }
}

struct PickerOption: Identifiable, Hashable {
    let value: String
    let label: String
    var detail: String? = nil
    var count: Int? = nil
    var color: Color? = nil
    var id: String { value }
}

/// Filter button with a popover list (optionally searchable, accepting a custom value) — web FilterPicker.
struct FilterPicker: View {
    let label: String
    let symbol: String
    let value: String?
    let display: String?
    let allLabel: String
    var searchable = false
    var customPrompt = ""
    let options: [PickerOption]
    let onChange: (String?) -> Void
    @State private var open = false
    @State private var query = ""
    @Environment(\.aura) private var t

    var body: some View {
        let active = value != nil
        Button { open.toggle() } label: {
            HStack(spacing: 6) {
                Image(systemName: symbol).auraFont(12, .semibold)
                Text(active ? (display ?? value!) : label).lineLimit(1).truncationMode(.middle).frame(maxWidth: 220, alignment: .leading).fixedSize()
                Image(systemName: "chevron.down").auraFont(9, .bold).opacity(0.7)
            }
            .fixedSize()
            .auraFont(12.5, .semibold)
            .foregroundStyle(active ? t.accentText : Color.ink)
            .padding(.horizontal, 11).frame(height: 30)
            .background(active ? t.accentSoft : Color.glassStrong, in: Capsule())
            .overlay(Capsule().strokeBorder(active ? t.accent.opacity(0.5) : Color.inputBorder))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .popover(isPresented: $open, arrowEdge: .bottom) { list }
    }

    private var list: some View {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = options.filter { q.isEmpty || $0.label.lowercased().contains(q) || $0.value.lowercased().contains(q) }
        return VStack(alignment: .leading, spacing: 4) {
            if searchable { SearchField(text: $query, prompt: customPrompt) { if !q.isEmpty { pick(shown.first?.value ?? query.trimmingCharacters(in: .whitespaces)) } }.padding(.bottom, 4) }
            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    row(nil, allLabel, nil, nil, nil)
                    ForEach(shown) { o in row(o.value, o.label, o.detail, o.count, o.color) }
                    if searchable, !q.isEmpty, !options.contains(where: { $0.value.lowercased() == q }) {
                        Button { pick(query.trimmingCharacters(in: .whitespaces)) } label: {
                            Label("Use “\(query.trimmingCharacters(in: .whitespaces))”", systemImage: "plus").auraFont(13, .medium).foregroundStyle(t.accentText)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 30).contentShape(Rectangle())
                        }
                        .buttonStyle(HoverRowStyle(radius: 8))
                    }
                    if shown.isEmpty && !searchable { Text("Nothing to choose yet").auraFont(12.5).foregroundStyle(.ink3).padding(10) }
                }
            }
            .frame(maxHeight: 320)
        }
        .padding(10)
        .frame(width: searchable ? 320 : 250)
    }

    private func row(_ v: String?, _ title: String, _ detail: String?, _ count: Int?, _ color: Color?) -> some View {
        let on = value == v
        return Button { pick(v) } label: {
            HStack(spacing: 8) {
                if let color { Circle().fill(color).frame(width: 8, height: 8) }
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).auraFont(13, on ? .semibold : .regular).foregroundStyle(.ink).lineLimit(1)
                    if let detail { Text(detail).auraFont(11.5).foregroundStyle(.ink2).lineLimit(1) }
                }
                Spacer(minLength: 6)
                if let count { Text("\(count)").auraFont(11.5, .medium).monospacedDigit().foregroundStyle(.ink3) }
                if on { Image(systemName: "checkmark").auraFont(11, .bold).foregroundStyle(t.accentText) }
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle(radius: 8))
    }

    private func pick(_ v: String?) {
        open = false
        query = ""
        onChange(v)
    }
}

/* ───────── Cards ───────── */

struct ChartCard<Content: View, Actions: View>: View {
    let title: String
    var description: String? = nil
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).auraFont(15, .semibold).foregroundStyle(.ink)
                    if let description { Text(description).auraFont(12.5).foregroundStyle(.ink2) }
                }
                Spacer(minLength: 8)
                actions
            }
            content
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glass(20)
    }
}

extension ChartCard where Actions == EmptyView {
    init(title: String, description: String? = nil, @ViewBuilder content: () -> Content) {
        self.init(title: title, description: description, actions: { EmptyView() }, content: content)
    }
}

private struct CardEmpty: View {
    let text: String
    var body: some View {
        Text(text).auraFont(13).foregroundStyle(.ink2).frame(maxWidth: .infinity, minHeight: 120).background(Color.wash, in: RoundedRectangle(cornerRadius: 14))
    }
}

private struct Skeleton: View {
    var height: CGFloat = 40
    var body: some View { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.washActive).frame(height: height) }
}

/* KPI tiles */

private struct KpiGrid: View {
    let data: DashboardOverview?
    var body: some View {
        Grid3x2 {
            if let d = data {
                let tt = d.totals
                let pct: (Int) -> Int = { n in tt.received > 0 ? Int((Double(n) / Double(tt.received) * 100).rounded()) : 0 }
                KpiTile(symbol: "tray.fill", label: "Received", value: tt.received, highlight: true, spark: (d.byDay.map(\.received), Viz.received)) { Delta(current: tt.received, previous: d.previousTotals.received) }
                KpiTile(symbol: "paperplane.fill", label: "Sent", value: tt.sent, spark: (d.byDay.map(\.sent), Viz.sent)) { Delta(current: tt.sent, previous: d.previousTotals.sent) }
                KpiTile(symbol: "envelope.badge", label: "Unread", value: tt.unread) { foot(tt.received > 0 ? "\(pct(tt.unread))% of received" : "Nothing waiting") }
                KpiTile(symbol: "arrowshape.turn.up.left.2.fill", label: "Follow-ups", value: tt.followUps) { foot("Replies in ongoing threads") }
                KpiTile(symbol: "paperclip", label: "With attachments", value: tt.withAttachments) { foot(tt.received > 0 ? "\(pct(tt.withAttachments))% of received" : "No files this week") }
                KpiTile(symbol: "checkmark.shield.fill", label: "Spam blocked", value: tt.spam) { foot("Kept out of your inbox") }
            } else {
                ForEach(0..<6, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: 14) { Skeleton(height: 26).frame(width: 110); Skeleton(height: 32).frame(width: 70); Skeleton(height: 14).frame(width: 130) }
                        .padding(18).frame(maxWidth: .infinity, minHeight: 138, alignment: .topLeading).glass(20)
                        .frame(minWidth: 185)
                }
            }
        }
    }
    private func foot(_ s: String) -> some View { Text(s).auraFont(12.5).foregroundStyle(.ink2) }
}

/// Six tiles as two rows of three (or one row of six when there's room), equal heights per row.
private struct Grid3x2<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        _VariadicView.Tree(Grid3x2Root()) { content }
    }
}

private struct Grid3x2Root: _VariadicView_MultiViewRoot {
    func body(children: _VariadicView.Children) -> some View {
        ViewThatFits(in: .horizontal) {
            Grid(horizontalSpacing: 14, verticalSpacing: 14) {
                GridRow { ForEach(children) { $0.frame(minWidth: 185, maxHeight: .infinity) } }
            }
            Grid(horizontalSpacing: 14, verticalSpacing: 14) {
                GridRow { ForEach(Array(children.prefix(3))) { $0.frame(maxHeight: .infinity) } }
                GridRow { ForEach(Array(children.dropFirst(3))) { $0.frame(maxHeight: .infinity) } }
            }
        }
    }
}

private struct KpiTile<Footer: View>: View {
    let symbol: String
    let label: String
    let value: Int
    var highlight = false
    var spark: ([Int], Color)? = nil
    @ViewBuilder var footer: Footer
    @Environment(\.aura) private var t
    @State private var hover = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: symbol).auraFont(13, .semibold).foregroundStyle(.ink).frame(width: 30, height: 30).background(Color.wash, in: RoundedRectangle(cornerRadius: 9))
                Text(label).auraFont(12.5, .medium).foregroundStyle(.ink2)
            }
            HStack(alignment: .bottom) {
                Text(value.formatted(.number.notation(value >= 10_000 ? .compactName : .automatic))).auraFont(32, .semibold).foregroundStyle(.ink)
                    .contentTransition(.numericText(value: Double(value)))
                Spacer(minLength: 4)
                if let spark { Sparkline(values: spark.0, color: spark.1).frame(width: 90, height: 30) }
            }
            footer.frame(minHeight: 18, alignment: .leading)
        }
        .padding(18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(alignment: .topTrailing) {
            if highlight { RadialGradient(colors: [t.accent.opacity(0.22), .clear], center: .center, startRadius: 0, endRadius: 90).frame(width: 180, height: 180).offset(x: 50, y: -60) }
        }
        .glass(20, strong: highlight)
        .scaleEffect(hover && !t.reduceMotion ? 1.015 : 1)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: hover)
        .onHover { hover = $0 }
    }
}

private struct Delta: View {
    let current: Int
    let previous: Int
    var body: some View {
        if previous == 0 && current == 0 {
            Text("No mail last week either").auraFont(12.5).foregroundStyle(.ink3)
        } else if previous == 0 {
            Text("New activity vs last week").auraFont(12.5).foregroundStyle(.ink2)
        } else {
            let pct = Int((Double(current - previous) / Double(previous) * 100).rounded())
            HStack(spacing: 5) {
                HStack(spacing: 2) {
                    Image(systemName: pct > 0 ? "arrow.up.right" : pct < 0 ? "arrow.down.right" : "minus").auraFont(10.5, .bold)
                    Text("\(abs(pct))%").auraFont(12, .semibold)
                }
                .foregroundStyle(.ink)
                .padding(.horizontal, 6).frame(height: 20).background(Color.washActive, in: RoundedRectangle(cornerRadius: 6))
                Text("vs last week").auraFont(12.5).foregroundStyle(.ink2)
            }
        }
    }
}

private struct Sparkline: View {
    let values: [Int]
    let color: Color
    var body: some View {
        GeometryReader { g in
            let maxV = CGFloat(max(1, values.max() ?? 1))
            let pts = values.enumerated().map { i, v in CGPoint(x: g.size.width * CGFloat(i) / CGFloat(max(1, values.count - 1)), y: g.size.height - 3 - CGFloat(v) / maxV * (g.size.height - 6)) }
            if pts.count > 1 {
                Path { p in p.addLines(pts); p.addLine(to: CGPoint(x: g.size.width, y: g.size.height)); p.addLine(to: CGPoint(x: 0, y: g.size.height)); p.closeSubpath() }
                    .fill(color.opacity(0.12))
                Path { p in p.addLines(pts) }.stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                Circle().fill(color).frame(width: 8, height: 8).overlay(Circle().strokeBorder(Color.glassStrong, lineWidth: 2)).position(pts.last!)
            }
        }
    }
}

/* Activity chart */

private struct ActivityCard: View {
    let data: DashboardOverview?
    @State private var view = "chart"
    @State private var hoverDay: String?

    struct Point: Identifiable { let day: String; let label: String; let series: String; let value: Int; var id: String { day + series } }

    var body: some View {
        let days = data?.byDay ?? []
        let received = data?.totals.received ?? 0, sent = data?.totals.sent ?? 0
        let points = days.flatMap { d -> [Point] in
            let l = dayLabel(d.date, "EEE d")
            return [Point(day: d.date, label: l, series: "Received", value: d.received), Point(day: d.date, label: l, series: "Sent", value: d.sent)]
        }
        ChartCard(title: "Daily activity", description: "Emails received and sent each day") {
            Segmented(options: [.init(value: "chart", label: "Chart", symbol: "chart.bar"), .init(value: "table", label: "Table", symbol: "tablecells")], selection: view, small: true) { view = $0 }
        } content: {
            if data == nil {
                Skeleton(height: 260)
            } else if view == "table" {
                VStack(spacing: 0) {
                    tableRow("Day", "Received", "Sent", header: true)
                    ForEach(days) { d in Rectangle().fill(Color.hairline).frame(height: 1); tableRow(dayLabel(d.date, "EEEE, MMM d"), d.received.formatted(), d.sent.formatted()) }
                    Rectangle().fill(Color.hairline).frame(height: 1)
                    tableRow("Total", received.formatted(), sent.formatted(), bold: true)
                }
                .card(14)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 18) {
                        legend("Received", Viz.received, received)
                        legend("Sent", Viz.sent, sent)
                    }
                    if days.allSatisfy({ $0.received == 0 && $0.sent == 0 }) {
                        CardEmpty(text: "No emails this week for the current filters.")
                    } else {
                        Chart {
                            ForEach(points) { p in
                                AreaMark(x: .value("Day", p.label), y: .value("Emails", p.value), series: .value("Series", p.series), stacking: .unstacked)
                                    .foregroundStyle(LinearGradient(colors: [color(p.series).opacity(0.18), color(p.series).opacity(0.02)], startPoint: .top, endPoint: .bottom))
                                    .interpolationMethod(.monotone)
                                LineMark(x: .value("Day", p.label), y: .value("Emails", p.value), series: .value("Series", p.series))
                                    .foregroundStyle(color(p.series))
                                    .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                                    .interpolationMethod(.monotone)
                                if hoverDay == p.day {
                                    PointMark(x: .value("Day", p.label), y: .value("Emails", p.value))
                                        .foregroundStyle(color(p.series)).symbolSize(70)
                                }
                            }
                            if let h = hoverDay, let d = days.first(where: { $0.date == h }) {
                                RuleMark(x: .value("Day", dayLabel(d.date, "EEE d")))
                                    .foregroundStyle(Color.ink3.opacity(0.4))
                                    .annotation(position: .top, alignment: .center, spacing: 6, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                                        VStack(alignment: .leading, spacing: 5) {
                                            Text(dayLabel(d.date, "EEEE, MMM d")).auraFont(12, .medium).foregroundStyle(.ink2)
                                            tip(Viz.received, d.received, "received")
                                            tip(Viz.sent, d.sent, "sent")
                                        }
                                        .padding(10).glass(12, strong: true)
                                    }
                            }
                        }
                        .chartYAxis { AxisMarks(position: .leading) { _ in AxisGridLine().foregroundStyle(Viz.grid); AxisValueLabel().foregroundStyle(Color.ink2) } }
                        .chartXAxis { AxisMarks { _ in AxisValueLabel().foregroundStyle(Color.ink2) } }
                        .chartOverlay { proxy in
                            GeometryReader { g in
                                Rectangle().fill(.clear).contentShape(Rectangle())
                                    .onContinuousHover { phase in
                                        switch phase {
                                        case .active(let loc):
                                            let x = loc.x - (proxy.plotFrame.map { g[$0].origin.x } ?? 0)
                                            if let label: String = proxy.value(atX: x) { hoverDay = days.first { dayLabel($0.date, "EEE d") == label }?.date }
                                        case .ended: hoverDay = nil
                                        }
                                    }
                            }
                        }
                        .frame(height: 260)
                    }
                }
            }
        }
    }

    private func color(_ series: String) -> Color { series == "Sent" ? Viz.sent : Viz.received }

    private func legend(_ s: String, _ c: Color, _ n: Int) -> some View {
        HStack(spacing: 7) {
            Capsule().fill(c).frame(width: 16, height: 3)
            Text(s).foregroundStyle(.ink2)
            Text(n.formatted()).fontWeight(.semibold).monospacedDigit().foregroundStyle(.ink)
        }
        .auraFont(12.5)
    }

    private func tip(_ c: Color, _ n: Int, _ label: String) -> some View {
        HStack(spacing: 7) {
            Capsule().fill(c).frame(width: 12, height: 2.5)
            Text(n.formatted()).auraFont(14, .semibold).monospacedDigit().foregroundStyle(.ink)
            Text(label).auraFont(12).foregroundStyle(.ink2)
        }
    }

    private func tableRow(_ a: String, _ b: String, _ c: String, header: Bool = false, bold: Bool = false) -> some View {
        HStack {
            Text(a).frame(maxWidth: .infinity, alignment: .leading)
            Text(b).frame(width: 90, alignment: .trailing)
            Text(c).frame(width: 90, alignment: .trailing)
        }
        .auraFont(header ? 11.5 : 13, header || bold ? .semibold : .regular)
        .monospacedDigit()
        .foregroundStyle(header ? Color.ink2 : Color.ink)
        .padding(.horizontal, 14).padding(.vertical, 9)
        .background(header || bold ? Color.wash : .clear)
    }
}

func dayLabel(_ iso: String, _ template: String) -> String {
    let f = DateFormatter()
    f.setLocalizedDateFormatFromTemplate(template)
    return f.string(from: DashboardWeek.date(iso))
}

/* By account */

private struct AccountBreakdownCard: View {
    let data: DashboardOverview?
    let selected: String?
    let onSelect: (String?) -> Void
    @Environment(\.aura) private var t

    var body: some View {
        let accounts = (data?.byAccount ?? []).sorted { $0.received > $1.received }
        let total = accounts.reduce(0) { $0 + $1.received }
        let maxBoth = max(1, accounts.flatMap { [$0.received, $0.sent] }.max() ?? 1)
        ChartCard(title: "By account", description: "Share of received mail per linked account") {
            if data == nil { VStack(spacing: 10) { ForEach(0..<3, id: \.self) { _ in Skeleton(height: 60) } } }
            else if accounts.isEmpty { CardEmpty(text: "No accounts in this view.") }
            else {
                VStack(alignment: .leading, spacing: 14) {
                    if total > 0 && accounts.count > 1 {
                        GeometryReader { g in
                            HStack(spacing: 2) {
                                ForEach(accounts.filter { $0.received > 0 }) { a in
                                    Rectangle().fill(Color(hex: a.color)).opacity(selected != nil && selected != a.accountId ? 0.35 : 1)
                                        .frame(width: max(2, (g.size.width - CGFloat(accounts.count) * 2) * CGFloat(a.received) / CGFloat(total)))
                                }
                            }
                        }
                        .frame(height: 12).clipShape(Capsule())
                    }
                    VStack(spacing: 2) {
                        ForEach(accounts) { a in
                            let on = selected == a.accountId
                            Button { onSelect(on ? nil : a.accountId) } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack(spacing: 9) {
                                        Circle().fill(Color(hex: a.color)).frame(width: 9, height: 9)
                                        VStack(alignment: .leading, spacing: 0) {
                                            Text(a.displayName.isEmpty ? a.email : a.displayName).auraFont(13, .semibold).foregroundStyle(on ? t.accentText : Color.ink).lineLimit(1)
                                            if !a.displayName.isEmpty { Text(a.email).auraFont(11.5).foregroundStyle(.ink2).lineLimit(1) }
                                        }
                                        Spacer()
                                        if on { Image(systemName: "checkmark").auraFont(12, .bold).foregroundStyle(t.accentText) }
                                        Text("\(total > 0 ? Int((Double(a.received) / Double(total) * 100).rounded()) : 0)%").auraFont(18, .semibold).foregroundStyle(.ink)
                                    }
                                    Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 5) {
                                        barRow("Received", a.received, maxBoth, Viz.received)
                                        barRow("Sent", a.sent, maxBoth, Viz.sent)
                                        GridRow {
                                            Text("Unread").auraFont(11.5).foregroundStyle(.ink2)
                                            Color.clear.frame(height: 1)
                                            Text(a.unread.formatted()).auraFont(12, .semibold).monospacedDigit().foregroundStyle(.ink).gridColumnAlignment(.trailing)
                                        }
                                    }
                                    .padding(.leading, 18)
                                }
                                .padding(10)
                                .background(on ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 12))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(HoverRowStyle(selected: on, radius: 12))
                        }
                    }
                }
            }
        }
    }

    private func barRow(_ label: String, _ v: Int, _ maxV: Int, _ c: Color) -> some View {
        GridRow {
            Text(label).auraFont(11.5).foregroundStyle(.ink2).frame(width: 58, alignment: .leading)
            Bar(value: v, max: maxV, color: c, height: 6)
            Text(v.formatted()).auraFont(12, .semibold).monospacedDigit().foregroundStyle(.ink).frame(minWidth: 30, alignment: .trailing)
        }
    }
}

struct Bar: View {
    let value: Int
    let max: Int
    let color: Color
    var height: CGFloat = 8
    var faded = false
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.wash)
                Capsule().fill(color).opacity(faded ? 0.35 : 1)
                    .frame(width: Swift.max(value > 0 ? 3 : 0, g.size.width * CGFloat(value) / CGFloat(Swift.max(1, max))))
            }
        }
        .frame(height: height)
    }
}

/* Senders */

private struct SenderRankingCard: View {
    let data: DashboardOverview?
    let selected: String?
    let onSelect: (String?) -> Void
    @Environment(\.aura) private var t

    var body: some View {
        let senders = Array((data?.bySender ?? []).prefix(10))
        let maxC = max(1, senders.map(\.count).max() ?? 1)
        ChartCard(title: "Emails received by sender", description: selected != nil ? "Click the highlighted sender again to clear the filter" : "Top senders this week · click one to filter the dashboard") {
            if data == nil { VStack(spacing: 8) { ForEach(0..<6, id: \.self) { _ in Skeleton(height: 34) } } }
            else if senders.isEmpty { CardEmpty(text: "No received emails match these filters.") }
            else {
                VStack(spacing: 2) {
                    ForEach(Array(senders.enumerated()), id: \.element.id) { i, s in
                        let on = selected?.lowercased() == s.address.lowercased()
                        Button { onSelect(on ? nil : s.address) } label: {
                            HStack(spacing: 10) {
                                Text("\(i + 1)").auraFont(11.5, .medium).monospacedDigit().foregroundStyle(.ink3).frame(width: 16, alignment: .trailing)
                                Avatar(address: Address(name: s.name, address: s.address), size: 26)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(s.name.isEmpty ? String(s.address.split(separator: "@").first ?? "") : s.name).auraFont(12.5, .semibold).foregroundStyle(on ? t.accentText : Color.ink).lineLimit(1)
                                    Text(s.address).auraFont(11.5).foregroundStyle(.ink2).lineLimit(1)
                                }
                                .frame(width: 150, alignment: .leading)
                                Bar(value: s.count, max: maxC, color: Viz.received, height: 16, faded: selected != nil && !on)
                                HStack(spacing: 3) {
                                    if on { Image(systemName: "checkmark").auraFont(10, .bold).foregroundStyle(t.accentText) }
                                    Text(s.count.formatted()).auraFont(12.5, .semibold).monospacedDigit().foregroundStyle(.ink)
                                }
                                .frame(width: 40, alignment: .trailing)
                            }
                            .padding(.horizontal, 8).padding(.vertical, 5)
                            .background(on ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 10))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(HoverRowStyle(selected: on, radius: 10))
                        .help("\(s.name.isEmpty ? s.address : "\(s.name) <\(s.address)>") — \(s.count) email\(s.count == 1 ? "" : "s")")
                    }
                }
            }
        }
    }
}

private struct SenderHeatmapCard: View {
    let data: DashboardOverview?
    let week: String
    let selected: String?
    let onSelect: (String?) -> Void
    @Environment(\.aura) private var t

    var body: some View {
        let rows = data?.senderByDay ?? []
        let maxC = rows.flatMap(\.counts).max() ?? 0
        let days: [Date] = (data?.byDay.count == 7 ? data!.byDay.map { DashboardWeek.date($0.date) } : DashboardWeek.days(week))
        ChartCard(title: "Sender activity by day", description: "When your top senders reached you this week") {
            if data == nil { Skeleton(height: 280) }
            else if rows.isEmpty { CardEmpty(text: "No sender activity to map yet.") }
            else {
                VStack(alignment: .trailing, spacing: 12) {
                    Grid(horizontalSpacing: 4, verticalSpacing: 4) {
                        GridRow {
                            Color.clear.frame(height: 1).gridCellUnsizedAxes(.vertical)
                            ForEach(days, id: \.self) { d in
                                VStack(spacing: 0) {
                                    Text(d.formatted(.dateTime.weekday(.abbreviated))).foregroundStyle(.ink2)
                                    Text(d.formatted(.dateTime.day())).monospacedDigit().foregroundStyle(.ink3)
                                }
                                .auraFont(11.5, .medium)
                            }
                            Text("Total").auraFont(11.5, .medium).foregroundStyle(.ink2).gridColumnAlignment(.trailing)
                        }
                        ForEach(rows) { r in
                            let on = selected?.lowercased() == r.address.lowercased()
                            let who = r.name.isEmpty ? r.address : r.name
                            GridRow {
                                Button { onSelect(on ? nil : r.address) } label: {
                                    Text(who).auraFont(12.5, .medium).foregroundStyle(on ? t.accentText : Color.ink).lineLimit(1)
                                        .padding(.horizontal, 7).padding(.vertical, 4)
                                        .frame(maxWidth: 170, alignment: .leading)
                                        .background(on ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 8))
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(HoverRowStyle(selected: on, radius: 8))
                                .help(r.address)
                                .gridColumnAlignment(.leading)
                                ForEach(Array(r.counts.prefix(7).enumerated()), id: \.offset) { di, c in
                                    let level = Viz.bin(c, maxC)
                                    let colors = Viz.heat(level)
                                    Text(c > 0 ? "\(c)" : "").auraFont(12, .semibold).monospacedDigit().foregroundStyle(colors.1)
                                        .frame(minWidth: 34, maxWidth: .infinity).frame(height: 34)
                                        .background(colors.0, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        .opacity(selected != nil && !on ? 0.5 : 1)
                                        .help("\(c) email\(c == 1 ? "" : "s") from \(who) on \(di < days.count ? days[di].formatted(.dateTime.weekday(.wide).month().day()) : "")")
                                }
                                Text("\(r.counts.reduce(0, +))").auraFont(12.5, .semibold).monospacedDigit().foregroundStyle(.ink)
                            }
                        }
                    }
                    HStack(spacing: 5) {
                        Text("Fewer")
                        ForEach(1...5, id: \.self) { l in RoundedRectangle(cornerRadius: 4).fill(Viz.heat(l).0).frame(width: 14, height: 14) }
                        Text("More")
                    }
                    .auraFont(11.5).foregroundStyle(.ink2)
                }
            }
        }
    }
}

/* Category & domains */

private struct RankItem: Identifiable { let key: String; let label: String; let count: Int; var tone: String? = nil; var id: String { key } }

private struct RankList: View {
    let items: [RankItem]
    let selected: String?
    var symbol: String? = nil
    let onSelect: (String?) -> Void
    @Environment(\.aura) private var t

    var body: some View {
        let maxC = max(1, items.map(\.count).max() ?? 1)
        let total = items.reduce(0) { $0 + $1.count }
        VStack(spacing: 2) {
            ForEach(items) { it in
                let on = selected == it.key
                Button { onSelect(on ? nil : it.key) } label: {
                    HStack(spacing: 12) {
                        HStack(spacing: 8) {
                            if let tone = it.tone { LabelChip(name: it.label, color: tone) }
                            else {
                                if let symbol { Image(systemName: symbol).auraFont(11).foregroundStyle(.ink2).frame(width: 24, height: 24).background(Color.wash, in: RoundedRectangle(cornerRadius: 7)) }
                                Text(it.label).auraFont(12.5, .medium).foregroundStyle(on ? t.accentText : Color.ink).lineLimit(1)
                            }
                        }
                        .frame(width: 160, alignment: .leading)
                        Bar(value: it.count, max: maxC, color: Viz.received, height: 8, faded: selected != nil && !on)
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(it.count.formatted()).auraFont(12.5, .semibold).monospacedDigit().foregroundStyle(.ink)
                            Text("\(total > 0 ? Int((Double(it.count) / Double(total) * 100).rounded()) : 0)%").auraFont(11.5).monospacedDigit().foregroundStyle(.ink3).frame(width: 34, alignment: .trailing)
                        }
                        .frame(width: 76, alignment: .trailing)
                    }
                    .padding(.horizontal, 9).padding(.vertical, 7)
                    .background(on ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 10))
                    .contentShape(Rectangle())
                }
                .buttonStyle(HoverRowStyle(selected: on, radius: 10))
            }
        }
    }
}

private struct CategoryCard: View {
    let data: DashboardOverview?
    let selected: String?
    let onSelect: (String?) -> Void
    var body: some View {
        let items = (data?.byCategory ?? []).filter { $0.count > 0 }.sorted { $0.count > $1.count }
            .map { RankItem(key: $0.category, label: categoryMeta[$0.category]?.0 ?? $0.category, count: $0.count, tone: categoryMeta[$0.category]?.1 ?? "graphite") }
        ChartCard(title: "By category", description: "How this week’s mail was sorted") {
            if data == nil { VStack(spacing: 8) { ForEach(0..<5, id: \.self) { _ in Skeleton(height: 30) } } }
            else if items.isEmpty { CardEmpty(text: "No categorised mail this week.") }
            else { RankList(items: items, selected: selected, onSelect: onSelect) }
        }
    }
}

private struct DomainCard: View {
    let data: DashboardOverview?
    let selected: String?
    let onSelect: (String?) -> Void
    var body: some View {
        let items = (data?.byDomain ?? []).prefix(8).map { RankItem(key: $0.domain, label: $0.domain, count: $0.count) }
        ChartCard(title: "Top domains", description: "Organisations writing to you most") {
            if data == nil { VStack(spacing: 8) { ForEach(0..<5, id: \.self) { _ in Skeleton(height: 30) } } }
            else if items.isEmpty { CardEmpty(text: "No domains yet this week.") }
            else { RankList(items: Array(items), selected: selected, symbol: "globe", onSelect: onSelect) }
        }
    }
}

/* All senders table */

private struct SendersTableCard: View {
    @Environment(AppModel.self) private var model
    let data: DashboardOverview?
    let filter: (String) -> Void
    let open: (String) -> Void
    @State private var query = ""
    @State private var sortKey = "count"
    @State private var ascending = false
    @State private var limit = 25

    var body: some View {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        let list = (data?.bySender ?? []).filter { needle.isEmpty || $0.address.lowercased().contains(needle) || $0.name.lowercased().contains(needle) || $0.domain.lowercased().contains(needle) }
        let rows = list.sorted { a, b in
            let r: Bool
            switch sortKey {
            case "name": r = (a.name.isEmpty ? a.address : a.name).localizedCaseInsensitiveCompare(b.name.isEmpty ? b.address : b.name) == .orderedAscending
            case "domain": r = a.domain == b.domain ? a.count > b.count : a.domain < b.domain
            case "lastDate": r = a.lastDate < b.lastDate
            default: r = a.count == b.count ? a.lastDate > b.lastDate : a.count < b.count
            }
            return ascending ? r : !r
        }
        let maxC = max(1, rows.map(\.count).max() ?? 1)
        ChartCard(title: "All senders this week", description: data.map { "\($0.bySender.count.formatted()) sender\($0.bySender.count == 1 ? "" : "s") · open a row to see their emails" }) {
            SearchField(text: $query, prompt: "Filter senders").frame(width: 220)
        } content: {
            if data == nil { VStack(spacing: 8) { ForEach(0..<5, id: \.self) { _ in Skeleton(height: 34) } } }
            else if rows.isEmpty { CardEmpty(text: needle.isEmpty ? "No senders this week." : "No senders match “\(query)”.") }
            else {
                VStack(spacing: 0) {
                    HStack(spacing: 12) {
                        sortHeader("Sender", "name").frame(maxWidth: .infinity, alignment: .leading)
                        sortHeader("Domain", "domain").frame(width: 160, alignment: .leading)
                        sortHeader("Emails", "count").frame(width: 150, alignment: .leading)
                        sortHeader("Last email", "lastDate").frame(width: 110, alignment: .leading)
                        Color.clear.frame(width: 60)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(Color.wash)
                    ForEach(rows.prefix(limit)) { s in
                        Rectangle().fill(Color.hairline).frame(height: 1)
                        HoverRow { hover in
                            HStack(spacing: 12) {
                                HStack(spacing: 9) {
                                    Avatar(address: Address(name: s.name, address: s.address), size: 26)
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text(s.name.isEmpty ? s.address : s.name).auraFont(12.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                                        if !s.name.isEmpty { Text(s.address).auraFont(11.5).foregroundStyle(.ink2).lineLimit(1) }
                                    }
                                    if model.accounts.count > 1 {
                                        HStack(spacing: 2) { ForEach(s.accountIds, id: \.self) { id in Circle().fill(model.account(id).map { Color(hex: $0.color) } ?? .gray).frame(width: 6, height: 6) } }
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Text(s.domain).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1).frame(width: 160, alignment: .leading)
                                HStack(spacing: 8) {
                                    Bar(value: s.count, max: maxC, color: Viz.received, height: 6)
                                    Text(s.count.formatted()).auraFont(12.5, .semibold).monospacedDigit().frame(width: 30, alignment: .trailing)
                                }
                                .frame(width: 150)
                                Text(shortDate(s.lastDate)).auraFont(12.5).foregroundStyle(.ink2).frame(width: 110, alignment: .leading)
                                HStack(spacing: 0) {
                                    if hover {
                                        IconButton(symbol: "line.3.horizontal.decrease", help: "Filter the dashboard to this sender", size: 26) { filter(s.address) }
                                        IconButton(symbol: "arrow.up.right", help: "See their emails", size: 26) { open(s.address) }
                                    }
                                }
                                .frame(width: 60, alignment: .trailing)
                            }
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .contentShape(Rectangle())
                            .onTapGesture { open(s.address) }
                        }
                    }
                }
                .card(14)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                if rows.count > limit {
                    Button("Show \(min(25, rows.count - limit)) more") { limit += 25 }.auraButton(.secondary, .small).frame(maxWidth: .infinity)
                }
            }
        }
    }

    private func sortHeader(_ title: String, _ key: String) -> some View {
        Button {
            if sortKey == key { ascending.toggle() } else { sortKey = key; ascending = key == "name" || key == "domain" }
        } label: {
            HStack(spacing: 4) {
                Text(title.uppercased())
                Image(systemName: sortKey != key ? "arrow.up.arrow.down" : ascending ? "arrow.up" : "arrow.down").auraFont(9, .bold)
            }
            .auraFont(11, .semibold).foregroundStyle(sortKey == key ? Color.ink : Color.ink2)
        }
        .buttonStyle(.plain)
    }
}
