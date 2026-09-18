package com.auramail.app.ui.settings

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Web
import androidx.compose.runtime.Composable
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.ToggleRow
import kotlinx.serialization.json.put

/**
 * Notification preferences live on the server and apply everywhere. Device push for this phone arrives with the
 * notifications update; the rows are grouped so a "This phone" block can be added above "What to notify about".
 */
@Composable
fun NotificationsSection(vm: MainViewModel) {
    val n = vm.settings.notifications
    val off = !n.enabled
    fun set(key: String, v: Boolean) = vm.patch("notifications") { put(key, v) }
    SettingsPage(vm, SettingsId.Notifications) {
        GlassGroup {
            ToggleRow("Allow notifications", n.enabled, { set("enabled", it) }, subtitle = "Show alerts for new mail inside AuraMail and on your devices.", icon = Icons.Outlined.NotificationsActive)
        }
        GlassGroup("Push", description = "Get notified even when AuraMail isn’t open.") {
            ToggleRow("Use push notifications", n.push, { set("push", it) }, subtitle = "Your account-wide preference. Each browser or device keeps its own subscription.", icon = Icons.Outlined.PhoneAndroid, enabled = !off)
        }
        GlassGroup("What to notify about") {
            ToggleRow("Inbox only", n.inboxOnly, { set("inboxOnly", it) }, subtitle = "Skip mail sorted into other folders by your filters.", icon = Icons.Outlined.Inbox, enabled = !off)
            Hairline()
            ToggleRow("Show message preview", n.showPreview, { set("showPreview", it) }, subtitle = "Include the sender and subject in the alert. Turn off on shared screens.", icon = Icons.Outlined.Visibility, enabled = !off)
            Hairline()
            ToggleRow("Show alerts while AuraMail is open", n.showWhileOpen, { set("showWhileOpen", it) }, subtitle = "Also show the system notification when you’re already looking at AuraMail.", icon = Icons.Outlined.Web, enabled = !off)
            Hairline()
            ToggleRow("Play a sound", n.sound, { set("sound", it) }, subtitle = "A soft chime when new mail arrives while AuraMail is open.", icon = Icons.Outlined.VolumeUp, enabled = !off)
            Hairline()
            ToggleRow("Calendar suggestions", n.calendarSuggestions, { set("calendarSuggestions", it) }, subtitle = "When an email mentions a meeting or booking, offer to add it to your calendar.", icon = Icons.Outlined.CalendarMonth, enabled = !off)
        }
        Callout("Phone alerts are coming", "System notifications on this phone arrive in the next update. While the app is open you already get an in-app alert for new mail.")
    }
}
