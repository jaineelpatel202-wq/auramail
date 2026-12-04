package com.auramail.app.ui.settings

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.CenterFocusStrong
import androidx.compose.material.icons.outlined.HideImage
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.runtime.Composable
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.OptionCard
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.Stepper
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.Tone
import kotlinx.serialization.json.put

@Composable
fun ReadingSection(vm: MainViewModel) {
    val r = vm.settings.reading
    val body = vm.settings.appearance.emailBodyTheme
    SettingsPage(vm, SettingsId.Reading) {
        SectionHeader("Open emails", description = "Where an email appears when you open it from the list (used by the web app on large screens).")
        OptionCard("Beside the list", r.openMode == "split", { vm.patch("reading") { put("openMode", "split") } },
            description = "The email opens in a reading pane next to your message list.")
        OptionCard("Full screen", r.openMode == "fullscreen", { vm.patch("reading") { put("openMode", "fullscreen") } },
            description = "The email takes the whole mail area. Back returns to the list.")

        GlassGroup("Opening messages") {
            ToggleRow(
                "Mark as read when opened", r.markAsReadOnOpen, { v -> vm.patch("reading") { put("markAsReadOnOpen", v) } },
                subtitle = if (r.markAsReadOnOpen) "Messages are marked as read after you open them." else "Off — opening an email leaves it unread until you mark it yourself.",
            )
            if (r.markAsReadOnOpen) {
                Hairline()
                SettingRow(
                    "Wait before marking as read",
                    subtitle = if (r.markAsReadDelaySeconds == 0) "Immediately when the message opens." else "Only if the message stays open for ${r.markAsReadDelaySeconds} second${if (r.markAsReadDelaySeconds == 1) "" else "s"}.",
                ) {
                    Stepper(r.markAsReadDelaySeconds, { v -> vm.patch("reading") { put("markAsReadDelaySeconds", v) } }, 0..30, format = { if (it == 0) "Now" else "${it}s" })
                }
            }
        }

        GlassGroup("Inbox") {
            ToggleRow("Focused inbox", r.focusedInbox, { v -> vm.patch("reading") { put("focusedInbox", v) }; vm.refresh(silent = true) },
                subtitle = "Splits the inbox into Focused (people and work) and Other (newsletters, social, updates).", icon = Icons.Outlined.CenterFocusStrong)
        }

        GlassGroup("Conversations") {
            ToggleRow("Group messages into conversations", r.conversationView, { v -> vm.patch("reading") { put("conversationView", v) } },
                subtitle = "Replies — including the ones you sent — appear together in one thread.", icon = Icons.Outlined.Forum)
            Hairline()
            ToggleRow("Show follow-up tags", r.showFollowUpTags, { v -> vm.patch("reading") { put("showFollowUpTags", v) } },
                subtitle = "Label messages that continue an existing conversation.", icon = Icons.Outlined.Sell)
        }

        GlassGroup("Privacy") {
            ToggleRow("Block remote images", r.blockRemoteImages, { v -> vm.patch("reading") { put("blockRemoteImages", v) } },
                subtitle = "Stops senders from tracking when you open their email. You can still load images per message.", icon = Icons.Outlined.HideImage)
        }

        SectionHeader("Message body", description = "How the content of an email is displayed, especially in dark mode.")
        OptionCard("Paper", body == "paper", { vm.patch("appearance") { put("emailBodyTheme", "paper") } },
            description = "Always a white sheet with dark text — every email stays readable.", badge = { AuraBadge("Recommended", Tone.Success) })
        OptionCard("Adaptive", body == "adaptive", { vm.patch("appearance") { put("emailBodyTheme", "adaptive") } },
            description = "Re-colors emails to match dark mode. Some designs may look off.")
    }
}
