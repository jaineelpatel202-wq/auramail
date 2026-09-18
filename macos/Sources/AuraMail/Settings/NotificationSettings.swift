import SwiftUI

struct NotificationSettings: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let n = model.settings.notifications
        let off = !n.enabled
        SectionPage(section: .notifications) {
            SettingsCard {
                ToggleRow(title: "Allow notifications", description: "Show alerts for new mail inside AuraMail and on your devices.",
                          icon: "bell.badge", isOn: n.enabled) { model.save(["notifications": ["enabled": $0]]) }
            }

            SettingsGroup(title: "This Mac", description: "Stored on this Mac only.") {
                SettingsCard {
                    ToggleRow(title: "Keep running in background", description: "When you close the window AuraMail stays in the menu bar, so new-mail and failed-send notifications keep arriving. Quit from the menu bar icon.",
                              icon: "menubar.rectangle", isOn: model.keepRunning) { model.keepRunning = $0 }
                    SettingRow(title: "System notifications", description: "macOS may ask for permission the first time. Manage banners and sounds in System Settings → Notifications → AuraMail.", icon: "bell.and.waves.left.and.right") {
                        Button("Open System Settings") {
                            if let u = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") { NSWorkspace.shared.open(u) }
                        }.auraButton(.secondary, .small).fixedSize()
                    }
                }
            }

            SettingsGroup(title: "Push", description: "Get notified even when AuraMail isn’t open.") {
                SettingsCard {
                    ToggleRow(title: "Use push notifications", description: "Your account-wide preference. Each signed-in browser or device keeps its own subscription.",
                              icon: "iphone.radiowaves.left.and.right", disabled: off, isOn: n.push) { model.save(["notifications": ["push": $0]]) }
                }
            }

            SettingsGroup(title: "What to notify about") {
                SettingsCard {
                    ToggleRow(title: "Inbox only", description: "Skip mail sorted into other folders by your filters.", icon: "tray", disabled: off, isOn: n.inboxOnly) {
                        model.save(["notifications": ["inboxOnly": $0]])
                    }
                    ToggleRow(title: "Show message preview", description: "Include the sender and subject in the alert. Turn off on shared screens.", icon: "eye", disabled: off, isOn: n.showPreview) {
                        model.save(["notifications": ["showPreview": $0]])
                    }
                    ToggleRow(title: "Show alerts while AuraMail is open", description: "Also show the system notification (Notification Center on a Mac) when you’re already looking at AuraMail. Off: only the in-app pop-up appears.",
                              icon: "macwindow", disabled: off, isOn: n.showWhileOpen) { model.save(["notifications": ["showWhileOpen": $0]]) }
                    ToggleRow(title: "Play a sound", description: "A soft chime when new mail arrives while AuraMail is open.", icon: "speaker.wave.2", disabled: off, isOn: n.sound) {
                        model.save(["notifications": ["sound": $0]])
                    }
                    ToggleRow(title: "Calendar suggestions", description: "When an email mentions a meeting or booking, offer to add it to your calendar.",
                              icon: "calendar", disabled: off, isOn: n.calendarSuggestions) { model.save(["notifications": ["calendarSuggestions": $0]]) }
                }
            }
        }
    }
}
