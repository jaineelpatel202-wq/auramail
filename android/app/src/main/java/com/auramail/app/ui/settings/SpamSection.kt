package com.auramail.app.ui.settings

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.School
import androidx.compose.runtime.Composable
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.OptionCard
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import kotlinx.serialization.json.put

private val LEVELS = listOf(
    Triple("low", "Low", "Only catches obvious spam. Nothing legitimate gets lost, but some junk may slip through."),
    Triple("medium", "Balanced", "The best trade-off for most inboxes."),
    Triple("high", "Aggressive", "Catches more junk. Check the Junk folder now and then for false positives."),
)

@Composable
fun SpamSection(vm: MainViewModel) {
    val s = vm.settings.spam
    SettingsPage(vm, SettingsId.Spam) {
        GlassGroup {
            ToggleRow("Spam protection", s.enabled, { v -> vm.patch("spam") { put("enabled", v) } },
                subtitle = "Every incoming message is scored on this server by a classifier plus sender and content heuristics.")
            Hairline()
            ToggleRow("Move spam to Junk automatically", s.moveToJunk, { v -> vm.patch("spam") { put("moveToJunk", v) } },
                subtitle = "When off, suspected spam stays in the inbox with a warning label.", icon = Icons.Outlined.DriveFileMove, enabled = s.enabled)
        }
        SectionHeader("Sensitivity")
        LEVELS.forEach { (value, title, description) ->
            OptionCard(title, s.sensitivity == value, { vm.patch("spam") { put("sensitivity", value) } }, description = description, enabled = s.enabled,
                badge = if (value == "medium") ({ AuraBadge("Recommended", Tone.Success) }) else null)
        }
        Callout("It learns from you", "Use Report junk and Not junk on messages — the classifier retrains on your choices, privately and per user.", icon = Icons.Outlined.School)
    }
}
