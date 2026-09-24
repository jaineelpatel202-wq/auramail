import SwiftUI

struct ReadingSettings: View {
    @Environment(AppModel.self) private var model
    @State private var delay: Double = 0

    var body: some View {
        let r = model.settings.reading
        let bodyTheme = model.settings.appearance.emailBodyTheme
        SectionPage(section: .reading) {
            SettingsGroup(title: "Open emails", description: "Where an email appears when you click it in the list.") {
                HStack(alignment: .top, spacing: 14) {
                    OptionCard(selected: r.openMode == "split", title: "Beside the list",
                               description: "The email opens in a reading pane next to your message list.") {
                        model.save(["reading": ["openMode": "split"]])
                    } preview: { LayoutSketch(split: true) }
                    OptionCard(selected: r.openMode == "fullscreen", title: "Full screen",
                               description: "The email takes the whole mail area. Back or Esc returns to the list.") {
                        model.save(["reading": ["openMode": "fullscreen"]])
                    } preview: { LayoutSketch(split: false) }
                }
            }

            SettingsGroup(title: "Opening messages") {
                SettingsCard {
                    ToggleRow(title: "Mark as read when opened",
                              description: r.markAsReadOnOpen ? "Messages are marked as read after you open them." : "Off — opening an email leaves it unread until you mark it yourself.",
                              isOn: r.markAsReadOnOpen) { model.save(["reading": ["markAsReadOnOpen": $0]]) }
                    if r.markAsReadOnOpen {
                        SettingRow(title: "Wait before marking as read",
                                   description: r.markAsReadDelaySeconds == 0 ? "Immediately when the message opens." : "Only if the message stays open for \(r.markAsReadDelaySeconds) second\(r.markAsReadDelaySeconds == 1 ? "" : "s").") {
                            HStack(spacing: 10) {
                                Slider(value: $delay, in: 0...30, step: 1) { editing in
                                    if !editing, Int(delay) != r.markAsReadDelaySeconds { model.save(["reading": ["markAsReadDelaySeconds": Int(delay)]]) }
                                }
                                .frame(width: 170)
                                Text(Int(delay) == 0 ? "Now" : "\(Int(delay))s").auraFont(13, .medium).monospacedDigit().frame(width: 36, alignment: .trailing)
                            }
                        }
                    }
                }
            }

            SettingsGroup(title: "Conversations") {
                SettingsCard {
                    ToggleRow(title: "Group messages into conversations", description: "Replies — including the ones you sent — appear together in one thread.",
                              icon: "bubble.left.and.bubble.right", isOn: r.conversationView) { model.save(["reading": ["conversationView": $0]]) }
                    ToggleRow(title: "Show follow-up tags", description: "Label messages that continue an existing conversation.",
                              icon: "tag", isOn: r.showFollowUpTags) { model.save(["reading": ["showFollowUpTags": $0]]) }
                    SettingRow(title: "Message order",
                               description: r.threadOrder == "oldest"
                                   ? "Threads read from the beginning, latest reply last."
                                   : "The latest reply sits at the top of the thread.") {
                        Segmented(options: [.init(value: "newest", label: "Latest"), .init(value: "oldest", label: "Oldest")],
                                  selection: r.threadOrder) { model.save(["reading": ["threadOrder": $0]]) }
                    }
                }
            }

            SettingsGroup(title: "Privacy") {
                SettingsCard {
                    ToggleRow(title: "Block remote images", description: "Stops senders from tracking when you open their email. You can still load images per message.",
                              icon: "photo.badge.exclamationmark", isOn: r.blockRemoteImages) { model.save(["reading": ["blockRemoteImages": $0]]) }
                }
            }

            SettingsGroup(title: "Message body", description: "How the content of an email is displayed, especially in dark mode.") {
                HStack(alignment: .top, spacing: 14) {
                    OptionCard(selected: bodyTheme == "paper", title: "Paper", description: "Always a white sheet with dark text — every email stays readable.", badge: "Recommended") {
                        model.save(["appearance": ["emailBodyTheme": "paper"]])
                    } preview: { BodySketch(paper: true) }
                    OptionCard(selected: bodyTheme == "adaptive", title: "Adaptive", description: "Re-colors emails to match dark mode. Some designs may look off.") {
                        model.save(["appearance": ["emailBodyTheme": "adaptive"]])
                    } preview: { BodySketch(paper: false) }
                }
            }
        }
        .onAppear { delay = Double(r.markAsReadDelaySeconds) }
        .onChange(of: r.markAsReadDelaySeconds) { _, v in delay = Double(v) }
    }
}

private struct LayoutSketch: View {
    let split: Bool
    @Environment(\.aura) private var t
    var body: some View {
        let bar = Color.ink3.opacity(0.35)
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 5).fill(Color.washActive).frame(width: 20)
            if split {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach([0.8, 0.6, 0.7, 0.6], id: \.self) { w in Capsule().fill(bar).frame(width: 70 * w, height: 5) }
                    Spacer(minLength: 0)
                }
                .padding(8).frame(width: 86).background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 5))
            }
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(Color(hex: "111318").opacity(0.7)).frame(width: 70, height: 7)
                Capsule().fill(Color(hex: "4b5160").opacity(0.4)).frame(height: 5)
                Capsule().fill(Color(hex: "4b5160").opacity(0.4)).frame(width: 90, height: 5)
                Capsule().fill(t.accent).frame(width: 36, height: 5)
                Spacer(minLength: 0)
            }
            .padding(9).frame(maxWidth: .infinity).background(Color.white, in: RoundedRectangle(cornerRadius: 5))
            if !split {
                VStack(spacing: 6) { ForEach(0..<3, id: \.self) { _ in Capsule().fill(bar).frame(height: 5) }; Spacer(minLength: 0) }
                    .padding(6).frame(width: 46).background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 5))
            }
        }
        .padding(6)
        .frame(height: 88)
        .background(Color.wash, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.hairline))
        .padding(.horizontal, 16).padding(.bottom, 16)
    }
}

private struct BodySketch: View {
    let paper: Bool
    @Environment(\.aura) private var t
    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(.white.opacity(0.35)).frame(width: 50, height: 5)
                Capsule().fill(.white.opacity(0.2)).frame(width: 38, height: 5)
                Capsule().fill(.white.opacity(0.2)).frame(width: 44, height: 5)
                Spacer(minLength: 0)
            }
            .padding(9).frame(width: 76, alignment: .leading)
            Rectangle().fill(.white.opacity(0.1)).frame(width: 1)
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(Color(hex: paper ? "111318" : "f1f3f6")).frame(width: 80, height: 7)
                Capsule().fill(Color(hex: paper ? "4b5160" : "aab1bd")).frame(height: 5)
                Capsule().fill(Color(hex: paper ? "4b5160" : "aab1bd")).frame(width: 100, height: 5)
                Capsule().fill(t.accent).frame(width: 40, height: 5)
                Spacer(minLength: 0)
            }
            .padding(10).frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(hex: paper ? "ffffff" : "20232c"), in: RoundedRectangle(cornerRadius: 6)).padding(7)
        }
        .frame(height: 88)
        .background(Color(hex: "15171e"), in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal, 16).padding(.bottom, 16)
    }
}
