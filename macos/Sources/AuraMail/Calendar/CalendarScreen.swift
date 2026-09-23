import SwiftUI

/// Calendar (web features/calendar/CalendarPage.tsx): a month built from your own mail — invitations that arrived as
/// `.ics` attachments, plus the meetings you organised in AuraMail. No calendar account is involved.
struct CalendarScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    /// Any day inside the month on show.
    @State private var month = Date()
    @State private var selectedDay = auraCal.startOfDay(for: Date())
    @State private var entries: [CalendarEntry] = []
    @State private var loading = true
    @State private var error: String?
    @State private var openEntry: CalendarEntry?
    @State private var reload = 0

    private var monthStart: Date {
        auraCal.date(from: auraCal.dateComponents([.year, .month], from: month)) ?? auraCal.startOfDay(for: month)
    }
    private var monthEnd: Date { auraCal.date(byAdding: .month, value: 1, to: monthStart) ?? monthStart }
    /// A week either side, so the grid's leading and trailing days aren't empty.
    private var windowFrom: Date { auraCal.date(byAdding: .day, value: -7, to: monthStart) ?? monthStart }
    private var windowTo: Date { auraCal.date(byAdding: .day, value: 7, to: monthEnd) ?? monthEnd }

    var body: some View {
        // Grouped once per redraw — every day cell reads from it.
        let grouped = groupByDay(entries)
        let days = gridDays
        let today = auraCal.startOfDay(for: Date())

        return VStack(spacing: 10) {
            header
            HStack(alignment: .top, spacing: 10) {
                monthPanel(days, grouped, today: today)
                agenda(grouped[auraCal.startOfDay(for: selectedDay)] ?? [])
                    .frame(width: 340)
            }
            .frame(maxHeight: .infinity)
        }
        .sheet(item: $openEntry) { entry in
            CalendarEntrySheet(entry: entry) { updated in
                if let i = entries.firstIndex(where: { $0.id == updated.id }) { entries[i] = updated }
                openEntry = updated
            }
        }
        // A meeting sent from the sheet lands in the calendar straight away.
        .onChange(of: model.meeting?.id) { _, now in if now == nil { reload += 1 } }
        .task(id: "\(monthStart.timeIntervalSince1970)|\(reload)") { await load() }
    }

    /* ───────── Header ───────── */

    private var header: some View {
        HStack(spacing: 8) {
            IconButton(symbol: "chevron.left", help: "Previous month") { step(-1) }
            Text(monthLabel.string(from: monthStart)).auraFont(20, .bold).foregroundStyle(.ink)
                .frame(minWidth: 186, alignment: .leading)
            IconButton(symbol: "chevron.right", help: "Next month") { step(1) }
            Button("Today") {
                withAnimation(t.spring) {
                    month = Date()
                    selectedDay = auraCal.startOfDay(for: Date())
                }
            }
            .auraButton(.secondary, .small)
            .help("Jump back to today")
            Spacer()
            if loading { ProgressView().controlSize(.small) }
            Button { model.meeting = MeetingRequest() } label: { Label("New meeting", systemImage: "calendar.badge.plus") }
                .auraButton(.primary, .small)
                .help("Email a calendar invitation from one of your mailboxes")
        }
        .padding(.horizontal, 6).padding(.top, 34)
    }

    private func step(_ months: Int) {
        withAnimation(t.spring) { month = auraCal.date(byAdding: .month, value: months, to: monthStart) ?? month }
    }

    /* ───────── Month grid ───────── */

    private func monthPanel(_ days: [Date], _ grouped: [Date: [CalendarEntry]], today: Date) -> some View {
        VStack(spacing: 0) {
            if let error {
                ErrorState(title: "Couldn’t load your calendar", message: error) { reload += 1 }
                    .frame(maxHeight: .infinity)
            } else {
                VStack(spacing: 6) {
                    HStack(spacing: 6) {
                        ForEach(weekdayNames, id: \.self) { name in
                            Text(name).auraFont(11.5, .semibold).foregroundStyle(.ink3).frame(maxWidth: .infinity)
                        }
                    }
                    VStack(spacing: 6) {
                        ForEach(0..<6, id: \.self) { row in
                            HStack(spacing: 6) {
                                ForEach(0..<7, id: \.self) { column in
                                    let day = days[row * 7 + column]
                                    DayCell(day: day,
                                            entries: grouped[day] ?? [],
                                            inMonth: auraCal.isDate(day, equalTo: monthStart, toGranularity: .month),
                                            isToday: day == today,
                                            selected: day == auraCal.startOfDay(for: selectedDay)) {
                                        withAnimation(t.spring) { selectedDay = day }
                                    }
                                }
                            }
                            .frame(maxHeight: .infinity)
                        }
                    }
                }
                .padding(12)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .glass(20)
    }

    /// The 42 Monday-to-Sunday cells covering the month on show.
    private var gridDays: [Date] {
        let first = auraCal.startOfDay(for: monthStart)
        let lead = (auraCal.component(.weekday, from: first) + 5) % 7
        var day = auraCal.date(byAdding: .day, value: -lead, to: first) ?? first
        var out: [Date] = []
        for _ in 0..<42 {
            out.append(day)
            day = auraCal.date(byAdding: .day, value: 1, to: day) ?? day.addingTimeInterval(86_400)
        }
        return out
    }

    private var weekdayNames: [String] {
        let symbols = auraCal.shortWeekdaySymbols
        guard symbols.count == 7 else { return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] }
        return Array(symbols[1...]) + [symbols[0]]   // Sunday-first → Monday-first
    }

    /// An entry spanning several days appears on each of them.
    private func groupByDay(_ list: [CalendarEntry]) -> [Date: [CalendarEntry]] {
        var map: [Date: [CalendarEntry]] = [:]
        for entry in list {
            var day = auraCal.startOfDay(for: Date(auraMs: entry.start))
            let last = Date(auraMs: max(entry.end, entry.start))
            var span = 0
            repeat {
                map[day, default: []].append(entry)
                span += 1
                guard span < 40, let next = auraCal.date(byAdding: .day, value: 1, to: day) else { break }
                day = next
            } while day < last
        }
        for (day, list) in map { map[day] = list.sorted { $0.start < $1.start } }
        return map
    }

    /* ───────── The selected day ───────── */

    private func agenda(_ list: [CalendarEntry]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(auraFullDay.string(from: selectedDay)).auraFont(15, .semibold).foregroundStyle(.ink)
                Text(loading ? "Loading…" : list.isEmpty ? "Nothing scheduled" : "\(list.count) \(list.count == 1 ? "event" : "events")")
                    .auraFont(12.5).foregroundStyle(.ink2)
            }
            .padding(.horizontal, 16).padding(.top, 16)

            if list.isEmpty {
                if !loading {
                    EmptyState(symbol: "calendar",
                               title: "Nothing on this day",
                               message: "Invitations people email you appear here automatically, alongside meetings you organise in AuraMail.")
                }
                Spacer(minLength: 0)
            } else {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(list) { entry in
                            AgendaRow(entry: entry, selected: openEntry?.id == entry.id) { openEntry = entry }
                        }
                    }
                    .padding(.horizontal, 12).padding(.bottom, 14)
                }
                .scrollIndicators(.never)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .glass(20)
    }

    /* ───────── Loading ───────── */

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            entries = try await model.api.calendarEntries(from: windowFrom.auraMs, to: windowTo.auraMs)
            error = nil
        } catch {
            self.error = error.localizedDescription
            entries = []
        }
    }
}

/* ───────────────────────── One day in the grid ───────────────────────── */

private struct DayCell: View {
    let day: Date
    let entries: [CalendarEntry]
    let inMonth: Bool
    let isToday: Bool
    let selected: Bool
    let select: () -> Void
    @Environment(\.aura) private var t
    @State private var hover = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button(action: select) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(auraCal.component(.day, from: day))")
                    .auraFont(11.5, .semibold).monospacedDigit()
                    .foregroundStyle(isToday ? Color.white : Color.ink)
                    .frame(width: 19, height: 19)
                    .background { if isToday { Circle().fill(t.accent) } }
                ForEach(entries.prefix(3), id: \.id) { entry in chip(entry) }
                if entries.count > 3 {
                    Text("+\(entries.count - 3) more").auraFont(10, .medium).foregroundStyle(.ink3).padding(.horizontal, 3)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(4)
            .background(selected ? AnyShapeStyle(t.accentSoft) : hover ? AnyShapeStyle(Color.washHover) : AnyShapeStyle(Color.clear), in: shape)
            .overlay { if selected { shape.strokeBorder(t.accent, lineWidth: 1.5) } }
            .opacity(inMonth ? 1 : 0.45)
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel("\(auraFullDay.string(from: day)), \(entries.count) \(entries.count == 1 ? "event" : "events")")
    }

    /// Meetings you organised are tinted with the accent; invitations you received use a neutral fill.
    private func chip(_ entry: CalendarEntry) -> some View {
        Text(entry.allDay ? entry.name : "\(auraTime.string(from: Date(auraMs: entry.start))) \(entry.name)")
            .auraFont(10.5, .medium)
            .strikethrough(entry.isCancelled)
            .foregroundStyle(entry.isCancelled ? Color.ink3 : entry.isMine ? t.accentText : Color.ink)
            .lineLimit(1).truncationMode(.tail)
            .padding(.horizontal, 4).padding(.vertical, 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(entry.isCancelled ? AnyShapeStyle(Color.clear) : entry.isMine ? AnyShapeStyle(t.accentSoft) : AnyShapeStyle(Color.washActive),
                        in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .help(entry.isMine ? "\(entry.name) — organised by you" : entry.name)
    }
}

/* ───────────────────────── One row of the day's agenda ───────────────────────── */

private struct AgendaRow: View {
    let entry: CalendarEntry
    let selected: Bool
    let open: () -> Void
    @Environment(\.aura) private var t
    @State private var hover = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        Button(action: open) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(entry.name).auraFont(13, .semibold)
                        .strikethrough(entry.isCancelled)
                        .foregroundStyle(entry.isCancelled ? Color.ink2 : Color.ink)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if entry.isCancelled { Pill(text: "Cancelled", tone: .danger) }
                    if entry.isMine { Pill(text: "Organised by you", tone: .accent) }
                    if let rsvp = entry.rsvp { Pill(text: rsvp.badge, tone: auraTone(rsvp)) }
                }
                HStack(spacing: 10) {
                    label("clock", auraWhen(entry))
                    if entry.recurring { label("repeat", "Repeats") }
                }
                if let place = entry.location, !place.isEmpty { label("mappin.and.ellipse", place) }
            }
            .padding(.horizontal, 11).padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(hover ? Color.washHover : Color.wash, in: shape)
            .overlay(shape.strokeBorder(selected ? t.accent : Color.hairline, lineWidth: selected ? 1.5 : 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }

    private func label(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: 4) {
            Image(systemName: symbol).auraFont(10.5).foregroundStyle(.ink3)
            Text(text).auraFont(12).foregroundStyle(.ink2).lineLimit(1)
        }
    }
}

/* ───────────────────────── The whole invitation ───────────────────────── */

struct CalendarEntrySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    private let onUpdate: (CalendarEntry) -> Void
    @State private var entry: CalendarEntry
    @State private var busy: CalendarRsvp?
    @State private var error: String?

    init(entry: CalendarEntry, onUpdate: @escaping (CalendarEntry) -> Void) {
        _entry = State(initialValue: entry)
        self.onUpdate = onUpdate
    }

    var body: some View {
        SheetScaffold(title: entry.name,
                      subtitle: "\(auraFullDay.string(from: Date(auraMs: entry.start))) · \(auraWhen(entry))",
                      width: 580) {
            details
        } footer: {
            if entry.canRsvp {
                ForEach(CalendarRsvp.allCases, id: \.self) { answer in
                    AsyncButton(title: title(answer),
                                symbol: symbol(answer),
                                kind: entry.rsvp == answer ? .primary : .secondary,
                                size: .small,
                                busy: busy == answer) { await reply(answer) }
                        .disabled(busy != nil)
                }
            } else if entry.isCancelled {
                Pill(text: "Cancelled", tone: .danger)
            }
            Spacer()
            if entry.messageId != nil {
                Button { findEmail() } label: { Label("Find the email", systemImage: "envelope") }.auraButton(.ghost, .small)
            }
            Button("Close") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
        }
    }

    @ViewBuilder private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Pill(text: entry.isMine ? "Organised by you" : "Invitation", tone: entry.isMine ? .accent : .neutral)
                if let rsvp = entry.rsvp { Pill(text: rsvp.badge, tone: auraTone(rsvp)) }
            }
            if entry.isCancelled {
                Callout(symbol: "xmark.circle", title: "This event was cancelled", tone: .danger) {
                    Text("The organiser called it off, so there is nothing left to answer.")
                }
            }

            Rows(inset: 0) {
                row("clock", "When", auraLongWhen(entry))
                if let place = entry.location, !place.isEmpty { row("mappin.and.ellipse", "Where", place) }
                row("person.crop.circle", "Organiser", organiser)
                if !entry.attendees.isEmpty {
                    row("person.2", "Attendees", entry.attendees.map(\.display).joined(separator: ", "))
                }
                row("envelope", "Mailbox", model.account(entry.accountId)?.email ?? "this mailbox")
                if entry.recurring {
                    row("repeat", "Repeats", "AuraMail shows the first occurrence of a repeating invitation.")
                }
            }

            if let text = entry.description?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Details").auraFont(11.5, .semibold).foregroundStyle(.ink3)
                    ScrollView {
                        Text(text).auraFont(12.5).foregroundStyle(.ink)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                    }
                    .frame(maxHeight: 160)
                    .scrollBounceBehavior(.basedOnSize)
                    .card(12)
                }
            }
            if let error {
                Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 2)
    }

    private func row(_ symbol: String, _ label: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol).auraFont(12).foregroundStyle(.ink3).frame(width: 16).padding(.top, 2)
            Text(label).auraFont(12.5).foregroundStyle(.ink2).frame(width: 78, alignment: .leading)
            Text(value).auraFont(12.5).foregroundStyle(.ink).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 7)
    }

    private var organiser: String {
        let who = entry.organizer
        if who.address.isEmpty { return who.name.isEmpty ? "Not stated" : who.name }
        return who.name.isEmpty ? who.address : "\(who.name) <\(who.address)>"
    }

    private func title(_ answer: CalendarRsvp) -> String {
        switch answer {
        case .accepted: return "Accept"
        case .tentative: return "Maybe"
        case .declined: return "Decline"
        }
    }

    private func symbol(_ answer: CalendarRsvp) -> String {
        switch answer {
        case .accepted: return "checkmark"
        case .tentative: return "questionmark"
        case .declined: return "xmark"
        }
    }

    private func reply(_ answer: CalendarRsvp) async {
        busy = answer
        defer { busy = nil }
        do {
            let updated = try await model.api.rsvpCalendarEntry(entry.id, answer)
            entry = updated
            error = nil
            onUpdate(updated)
            model.show(answer == .declined ? "Declined — the organiser has been told"
                        : answer == .tentative ? "Answered “maybe”"
                        : "Accepted — the organiser has been told")
        } catch {
            self.error = "Couldn’t send your reply: \(error.localizedDescription)"
        }
    }

    /// Messages open from search by subject, the same trick the web page uses.
    private func findEmail() {
        let subject = entry.name
        dismiss()
        model.area = .mail
        model.searchText = subject
        model.runSearch()
    }
}

/* ───────────────────────── Dates ───────────────────────── */

/// Monday-first, so the grid matches the web calendar whatever the Mac's locale says.
let auraCal: Calendar = {
    var c = Calendar.current
    c.firstWeekday = 2
    return c
}()

private let auraTime: DateFormatter = {
    let f = DateFormatter()
    f.dateStyle = .none
    f.timeStyle = .short
    return f
}()

private let auraFullDay: DateFormatter = {
    let f = DateFormatter()
    f.setLocalizedDateFormatFromTemplate("EEEEdMMMM")
    return f
}()

private let monthLabel: DateFormatter = {
    let f = DateFormatter()
    f.setLocalizedDateFormatFromTemplate("MMMMy")
    return f
}()

private func auraWhen(_ entry: CalendarEntry) -> String {
    guard !entry.allDay else { return "All day" }
    return "\(auraTime.string(from: Date(auraMs: entry.start))) – \(auraTime.string(from: Date(auraMs: entry.end)))"
}

/// The same, but naming the finishing day when the entry runs past midnight.
private func auraLongWhen(_ entry: CalendarEntry) -> String {
    let start = Date(auraMs: entry.start)
    let end = Date(auraMs: entry.end)
    if entry.allDay {
        let lastDay = auraCal.startOfDay(for: end.addingTimeInterval(-1))
        let firstDay = auraCal.startOfDay(for: start)
        return lastDay > firstDay
            ? "All day, \(auraFullDay.string(from: firstDay)) – \(auraFullDay.string(from: lastDay))"
            : "All day, \(auraFullDay.string(from: firstDay))"
    }
    if auraCal.isDate(start, inSameDayAs: end) {
        return "\(auraFullDay.string(from: start)), \(auraTime.string(from: start)) – \(auraTime.string(from: end))"
    }
    return "\(auraFullDay.string(from: start)) \(auraTime.string(from: start)) – \(auraFullDay.string(from: end)) \(auraTime.string(from: end))"
}

private func auraTone(_ rsvp: CalendarRsvp) -> Tone {
    switch rsvp {
    case .accepted: return .success
    case .declined: return .neutral
    case .tentative: return .warning
    }
}

extension Date {
    init(auraMs ms: Double) { self.init(timeIntervalSince1970: ms / 1000) }
    var auraMs: Double { timeIntervalSince1970 * 1000 }
}
