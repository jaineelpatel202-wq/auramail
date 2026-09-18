import SwiftUI

struct SpamSettings: View {
    @Environment(AppModel.self) private var model
    private let levels: [(String, String, String)] = [
        ("low", "Low", "Only catches obvious spam. Nothing legitimate gets lost, but some junk may slip through."),
        ("medium", "Balanced", "The best trade-off for most inboxes."),
        ("high", "Aggressive", "Catches more junk. Check the Junk folder now and then for false positives."),
    ]

    var body: some View {
        let s = model.settings.spam
        SectionPage(section: .spam) {
            SettingsCard {
                ToggleRow(title: "Spam protection", description: "Every incoming message is scored on this server by a classifier plus sender and content heuristics.",
                          icon: "shield.lefthalf.filled", isOn: s.enabled) { model.save(["spam": ["enabled": $0]]) }
                ToggleRow(title: "Move spam to Junk automatically", description: "When off, suspected spam stays in the inbox with a warning label.",
                          icon: "tray.and.arrow.down", disabled: !s.enabled, isOn: s.moveToJunk) { model.save(["spam": ["moveToJunk": $0]]) }
            }
            SettingsGroup(title: "Sensitivity") {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(levels, id: \.0) { l in
                        OptionCard(selected: s.sensitivity == l.0, title: l.1, description: l.2, badge: l.0 == "medium" ? "Recommended" : nil, disabled: !s.enabled) {
                            model.save(["spam": ["sensitivity": l.0]])
                        }
                        .frame(maxHeight: .infinity, alignment: .top)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            Callout(symbol: "graduationcap.fill", title: "It learns from you") {
                Text("Use **Report junk** and **Not junk** on messages — the classifier retrains on your choices, privately and per user.")
            }
        }
    }
}
