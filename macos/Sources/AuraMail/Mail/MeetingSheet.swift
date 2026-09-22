import SwiftUI

/// "New meeting": emails a calendar invitation (iCalendar REQUEST) from one of the linked mailboxes, so attendees
/// get Accept / Decline in their own mail app. Web equivalent: features/meetings/MeetingDialog.tsx.
struct MeetingSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    /// Pre-filled attendees (e.g. from a thread).
    var initialAttendees: [Address] = []

    private static let durations = [15, 30, 45, 60, 90, 120]

    @State private var title = ""
    @State private var day = MeetingSheet.defaultSlot()
    @State private var time = MeetingSheet.defaultSlot()
    @State private var duration = 30
    @State private var location = ""
    @State private var details = ""
    @State private var attendees: [Address] = []
    @State private var accountId = ""
    @State private var addToCalendar = false
    @State private var calendarConnected = false
    @State private var saving = false
    @State private var error: String?
    @State private var showRecent = false
    @State private var recent: [Meeting] = []
    @State private var recentError: String?
    @State private var confirm: ConfirmRequest?

    private var sendable: [Account] { model.accounts.filter { $0.needsReconnect != true } }

    var body: some View {
        SheetScaffold(title: "New meeting",
                      subtitle: "AuraMail emails a calendar invitation from your mailbox — attendees get Accept and Decline in their own mail app.",
                      width: 620) {
            form
        } footer: {
            HStack(spacing: 12) {
                Image(systemName: "person.2").auraFont(11.5).foregroundStyle(.ink3)
                Text("\(attendees.count) \(attendees.count == 1 ? "attendee" : "attendees")").auraFont(12).foregroundStyle(.ink2)
                Image(systemName: "clock").auraFont(11.5).foregroundStyle(.ink3)
                Text(shortLength(duration)).auraFont(12).foregroundStyle(.ink2)
            }
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: "Send invitation", symbol: "calendar.badge.plus", kind: .primary, busy: saving) { await submit() }
        }
        .confirmation($confirm)
        .task {
            attendees = initialAttendees
            accountId = sendable.first?.id ?? model.accounts.first?.id ?? ""
            calendarConnected = await connectedCalendar()
        }
    }

    /* ───────── Form ───────── */

    @ViewBuilder private var form: some View {
        VStack(alignment: .leading, spacing: 16) {
            FormField(label: "Title") {
                AuraField(placeholder: "Ward round handover", text: $title)
            }
            HStack(alignment: .top, spacing: 14) {
                FormField(label: "Date") {
                    DatePicker("", selection: $day, displayedComponents: .date).labelsHidden().datePickerStyle(.field)
                }
                FormField(label: "Start") {
                    DatePicker("", selection: $time, displayedComponents: .hourAndMinute).labelsHidden().datePickerStyle(.field)
                }
                FormField(label: "Length") {
                    MenuPicker(options: MeetingSheet.durations.map { ($0, lengthLabel($0)) }, selection: duration, width: nil) { duration = $0 }
                }
            }
            FormField(label: "Attendees", hint: "Paste a whole list — commas, semicolons, new lines, spaces and “Name <a@b.com>” all work.") {
                RecipientField(label: "", tokens: $attendees, labelWidth: 0, underline: false)
                    .padding(.horizontal, 10)
                    .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.inputBorder))
            }
            HStack(alignment: .top, spacing: 14) {
                FormField(label: "Location or link") {
                    AuraField(placeholder: "Teams, room 4, or a link", text: $location)
                }
                FormField(label: "Send from", hint: sendable.isEmpty ? "Reconnect a mailbox to send invitations" : nil) {
                    accountPicker
                }
            }
            FormField(label: "Details") {
                TextEditor(text: $details)
                    .font(.system(size: 13)).scrollContentBackground(.hidden).padding(6).frame(height: 86)
                    .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.inputBorder))
            }
            if calendarConnected {
                Toggle("Also add it to my connected calendar", isOn: $addToCalendar).toggleStyle(.checkbox).auraFont(13)
            }
            if let error {
                Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
            }
            recentSection
        }
        .padding(.top, 2)
    }

    private var accountPicker: some View {
        let selected = model.accounts.first { $0.id == accountId }
        return Menu {
            ForEach(model.accounts) { a in
                Button(a.needsReconnect == true ? "\(a.label) — needs reconnect" : a.label) { accountId = a.id }
                    .disabled(a.needsReconnect == true)
            }
        } label: {
            HStack(spacing: 6) {
                Text(selected?.label ?? "Choose a mailbox").auraFont(13).foregroundStyle(selected == nil ? .ink3 : .ink).lineLimit(1)
                Spacer(minLength: 4)
                Image(systemName: "chevron.up.chevron.down").auraFont(9.5, .semibold).foregroundStyle(.ink3)
            }
            .padding(.horizontal, 10).frame(height: 32)
            .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.inputBorder))
            .contentShape(Rectangle())
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden)
    }

    /* ───────── Meetings you already sent ───────── */

    @ViewBuilder private var recentSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { showRecent.toggle(); if showRecent { Task { await loadRecent() } } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right").auraFont(10, .bold).rotationEffect(.degrees(showRecent ? 90 : 0))
                    Text("Meetings you’ve sent")
                }
                .auraFont(12, .medium).foregroundStyle(.ink2)
            }
            .buttonStyle(.plain)
            if showRecent {
                if let recentError {
                    Text(recentError).auraFont(12).foregroundStyle(.danger)
                } else if recent.isEmpty {
                    Text("No invitations sent from AuraMail yet.").auraFont(12).foregroundStyle(.ink3)
                } else {
                    VStack(spacing: 6) { ForEach(recent) { meetingRow($0) } }
                }
            }
        }
    }

    private func meetingRow(_ m: Meeting) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(m.title).auraFont(13, .medium).foregroundStyle(.ink).lineLimit(1)
                Text("\(fullDateTime(m.start)) · \(m.attendees.count) \(m.attendees.count == 1 ? "attendee" : "attendees")")
                    .auraFont(11.5).foregroundStyle(.ink2).lineLimit(1)
            }
            Spacer(minLength: 6)
            if m.isCancelled { Pill(text: "Cancelled", tone: .danger) }
            else { Button("Cancel meeting") { askCancel(m) }.auraButton(.dangerGhost, .small) }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .card(10)
    }

    private func loadRecent() async {
        recentError = nil
        do { recent = try await model.api.meetings(limit: 15) } catch { recentError = error.localizedDescription }
    }

    private func askCancel(_ m: Meeting) {
        confirm = ConfirmRequest(title: "Cancel “\(m.title)”?",
                                 message: "AuraMail emails everyone a cancellation, so the meeting disappears from their calendars.",
                                 confirmLabel: "Cancel meeting", destructive: true) {
            Task {
                do { _ = try await model.api.cancelMeeting(m.id); model.show("Cancellation sent"); model.loadOutbox(); await loadRecent() }
                catch { model.show("Couldn’t cancel: \(error.localizedDescription)") }
            }
        }
    }

    /* ───────── Send ───────── */

    private func submit() async {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let list = attendees.filter { isValidEmail($0.address) }
        guard !name.isEmpty else { error = "Give the meeting a title"; return }
        guard !list.isEmpty else { error = "Add at least one attendee"; return }
        guard !accountId.isEmpty else { error = "Choose which mailbox sends the invitation"; return }
        guard let start = startInstant() else { error = "Pick a date and time"; return }
        error = nil
        saving = true
        defer { saving = false }
        let input = MeetingInput(accountId: accountId, title: name, start: start, durationMinutes: duration,
                                 location: location.trimmingCharacters(in: .whitespaces),
                                 description: details.trimmingCharacters(in: .whitespacesAndNewlines),
                                 attendees: list.map(\.full), addToMyCalendar: addToCalendar)
        do {
            let res = try await model.api.createMeeting(input)
            let n = res.meeting.attendees.count
            var text = "Invitation sent to \(n) \(n == 1 ? "person" : "people")"
            if let err = res.calendarError { text += " — calendar: \(err)" }
            else if res.calendarLink != nil { text += " — also added to your calendar" }
            model.loadOutbox()
            dismiss()
            model.show(text)
        } catch { self.error = error.localizedDescription }
    }

    /// The local date from the date picker plus the local time from the time picker, as an ISO 8601 instant.
    private func startInstant() -> String? {
        var c = Calendar.current
        c.timeZone = .current
        let d = c.dateComponents([.year, .month, .day], from: day)
        let t = c.dateComponents([.hour, .minute], from: time)
        var merged = DateComponents()
        merged.year = d.year; merged.month = d.month; merged.day = d.day
        merged.hour = t.hour; merged.minute = t.minute; merged.second = 0
        guard let date = c.date(from: merged) else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f.string(from: date)
    }

    private func connectedCalendar() async -> Bool {
        guard let s = try? await model.api.integrations() else { return false }
        return s.google.connected || s.microsoft.connected
    }

    /// The next half hour, at least an hour from now (web defaultSlot).
    private static func defaultSlot() -> Date {
        let c = Calendar.current
        let d = Date().addingTimeInterval(3600)
        let minute = c.component(.minute, from: d)
        let onTheHour = c.date(bySettingHour: c.component(.hour, from: d), minute: 0, second: 0, of: d) ?? d
        return onTheHour.addingTimeInterval(minute > 30 ? 3600 : 1800)
    }

    private func lengthLabel(_ m: Int) -> String {
        if m < 60 { return "\(m) minutes" }
        if m == 60 { return "1 hour" }
        let h = Double(m) / 60
        return h == h.rounded() ? "\(Int(h)) hours" : String(format: "%.1f hours", h)
    }

    private func shortLength(_ m: Int) -> String {
        if m < 60 { return "\(m) min" }
        let h = Double(m) / 60
        return h == h.rounded() ? "\(Int(h)) h" : String(format: "%.1f h", h)
    }

    private func fullDateTime(_ ms: Double) -> String {
        let f = DateFormatter()
        f.dateStyle = .medium
        f.timeStyle = .short
        return f.string(from: Date(timeIntervalSince1970: ms / 1000))
    }
}
