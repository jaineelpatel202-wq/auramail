import SwiftUI

/// Download windows offered for accounts (web SYNC_WINDOWS).
/// 0 means everything the server still has — the walk back through history keeps going until it runs out.
let syncWindows: [(Int, String)] = [(7, "Last week"), (30, "Last 30 days"), (90, "Last 3 months"), (180, "Last 6 months"), (365, "Last year"), (1825, "Last 5 years"), (0, "All mail")]

struct SyncSettings: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let s = model.settings.sync
        let windows = syncWindows.contains { $0.0 == s.initialDays } ? syncWindows : syncWindows + [(s.initialDays, "Last \(s.initialDays) days")]
        SectionPage(section: .sync) {
            Callout(symbol: "bolt.fill", title: "New mail arrives instantly", tone: .accent) {
                Text("Accounts whose server supports IMAP IDLE push new mail the moment it lands. The check interval below is the fallback for everything else.")
            }
            SettingsGroup(title: "Syncing") {
                SettingsCard {
                    SettingRow(title: "Download mail from", description: "How far back new accounts start syncing. You can change it per account under Linked accounts.", icon: "calendar") {
                        MenuPicker(options: windows.map { ($0.0, $0.1) }, selection: s.initialDays, width: 190) { model.save(["sync": ["initialDays": $0]]) }
                    }
                    SettingRow(title: "Check for new mail every", description: "How often AuraMail polls accounts that can’t push mail.", icon: "clock.arrow.circlepath") {
                        Segmented(options: [1, 5, 15, 30, 60].map { SegOption(value: $0, label: $0 == 60 ? "1 h" : "\($0) min") }
                                  + ([1, 5, 15, 30, 60].contains(s.pollMinutes) ? [] : [SegOption(value: s.pollMinutes, label: "\(s.pollMinutes) min")]),
                                  selection: s.pollMinutes, small: true) { model.save(["sync": ["pollMinutes": $0]]) }
                    }
                }
            }
            if !model.accounts.isEmpty {
                SettingsGroup(title: "Accounts") {
                    SettingsCard {
                        ForEach(model.accounts) { a in
                            let st = describeStatus(model.status(a.id), syncEnabled: a.syncEnabled ?? true)
                            SettingRow(title: a.title, description: "\(a.email) · \(lastSyncText(model.status(a.id)?.sync.lastSyncAt ?? a.lastSyncAt))") {
                                HStack(spacing: 10) {
                                    StatusDot(label: st.label, color: st.color, busy: st.busy)
                                    AsyncButton(title: "Sync now", symbol: "arrow.clockwise", size: .small) {
                                        do { try await model.api.syncAccount(a.id); model.notify("Sync started for \(a.email)"); model.reloadStatuses() }
                                        catch { model.notify("Couldn’t start sync", error) }
                                    }
                                    .disabled(a.syncEnabled == false)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
