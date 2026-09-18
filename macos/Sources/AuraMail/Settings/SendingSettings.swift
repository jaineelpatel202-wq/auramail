import SwiftUI

struct SendingSettings: View {
    @Environment(AppModel.self) private var model
    @State private var customOpen = false
    @State private var custom = ""
    private let presets = [0, 5, 10, 20, 30]

    var body: some View {
        let s = model.settings.sending
        let isPreset = presets.contains(s.undoSendSeconds)
        let showCustom = customOpen || !isPreset
        SectionPage(section: .sending) {
            SettingsGroup(title: "Undo send", description: "Outgoing email waits in your outbox for a moment so you can take it back.") {
                SettingsCard {
                    SettingRow(title: "Hold outgoing mail for",
                               description: s.undoSendSeconds == 0 ? "Off — messages are sent immediately." : "You have \(s.undoSendSeconds) seconds to press Undo after sending.",
                               icon: "arrow.uturn.backward") {
                        Segmented(options: presets.map { SegOption(value: String($0), label: $0 == 0 ? "Off" : "\($0)s") } + [SegOption(value: "custom", label: "Custom")],
                                  selection: showCustom ? "custom" : String(s.undoSendSeconds), small: true) { v in
                            if v == "custom" { customOpen = true; custom = String(s.undoSendSeconds); return }
                            customOpen = false
                            model.save(["sending": ["undoSendSeconds": Int(v) ?? 10]])
                        }
                    }
                    if showCustom {
                        SettingRow(title: "Custom delay", description: "Between 0 and 60 seconds.") {
                            HStack(spacing: 8) {
                                AuraField(placeholder: "10", text: $custom, onSubmit: commitCustom, onBlur: commitCustom)
                                    .frame(width: 70).multilineTextAlignment(.trailing)
                                Text("seconds").auraFont(13).foregroundStyle(.ink2)
                            }
                        }
                    }
                }
            }

            SettingsGroup(title: "Composing") {
                SettingsCard {
                    SettingRow(title: "Default sending account", description: "Used for new messages. Replies always come from the account that received the email.") {
                        MenuPicker(options: [("", "Current mailbox’s account")] + model.accounts.map { ($0.id, $0.label) },
                                   selection: s.defaultAccountId ?? "", width: 260) { v in
                            model.save(["sending": ["defaultAccountId": v.isEmpty ? (NSNull() as Any) : (v as Any)]])
                        }
                    }
                    SettingRow(title: "Default reply action", description: "The main reply button in the reading pane.") {
                        Segmented(options: [.init(value: "reply", label: "Reply", symbol: "arrowshape.turn.up.left"),
                                            .init(value: "replyAll", label: "Reply all", symbol: "arrowshape.turn.up.left.2")],
                                  selection: s.defaultReply) { model.save(["sending": ["defaultReply": $0]]) }
                    }
                    ToggleRow(title: "Encrypt by default", description: "Encrypt with OpenPGP whenever every recipient has a public key. Set up keys under Encryption.",
                              icon: "lock", isOn: s.encryptByDefault) { model.save(["sending": ["encryptByDefault": $0]]) }
                }
            }
        }
        .onAppear { custom = String(s.undoSendSeconds) }
    }

    private func commitCustom() {
        let n = max(0, min(60, Int(custom.trimmingCharacters(in: .whitespaces)) ?? 0))
        custom = String(n)
        if n != model.settings.sending.undoSendSeconds { model.save(["sending": ["undoSendSeconds": n]]) }
    }
}
