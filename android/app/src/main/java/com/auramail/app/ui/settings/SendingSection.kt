package com.auramail.app.ui.settings

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.ReplyAll
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.auramail.app.data.jsonNullable
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.Stepper
import com.auramail.app.ui.design.ToggleRow
import kotlinx.serialization.json.put

private val UNDO_PRESETS = listOf(0, 5, 10, 20, 30)

@Composable
fun SendingSection(vm: MainViewModel) {
    val s = vm.settings.sending
    var customOpen by remember { mutableStateOf(false) }
    val showCustom = customOpen || s.undoSendSeconds !in UNDO_PRESETS
    val segment = if (showCustom) "custom" else "${s.undoSendSeconds}"
    SettingsPage(vm, SettingsId.Sending) {
        GlassGroup("Undo send", description = "Outgoing email waits in your outbox for a moment so you can take it back.") {
            SettingRow(
                "Hold outgoing mail for",
                subtitle = if (s.undoSendSeconds == 0) "Off — messages are sent immediately." else "You have ${s.undoSendSeconds} seconds to press Undo after sending.",
                icon = Icons.AutoMirrored.Outlined.Undo,
                stacked = true,
            ) {
                SegmentedControl(
                    UNDO_PRESETS.map { "$it" to if (it == 0) "Off" else "${it}s" } + ("custom" to "Custom"),
                    segment,
                    { v ->
                        if (v == "custom") customOpen = true
                        else {
                            customOpen = false
                            vm.patch("sending") { put("undoSendSeconds", v.toInt()) }
                        }
                    },
                    small = true,
                )
            }
            if (showCustom) {
                Hairline()
                // The server clamps this to 0–60 seconds.
                SettingRow("Custom delay", subtitle = "Between 0 and 60 seconds.") {
                    Stepper(s.undoSendSeconds, { v -> vm.patch("sending") { put("undoSendSeconds", v) } }, 0..60, format = { "${it}s" })
                }
            }
        }
        GlassGroup("Composing") {
            SettingRow("Default sending account", subtitle = "Used for new messages. Replies always come from the account that received the email.", stacked = true) {
                SelectField(
                    listOf<Pair<String?, String>>(null to "Current mailbox’s account") + vm.accounts.map { it.id to if (it.displayName.isNotBlank()) "${it.displayName} — ${it.email}" else it.email },
                    s.defaultAccountId,
                    { id -> vm.updateSetting(kotlinx.serialization.json.buildJsonObject { put("sending", kotlinx.serialization.json.buildJsonObject { put("defaultAccountId", jsonNullable(id)) }) }) },
                )
            }
            Hairline()
            SettingRow("Default reply action", subtitle = "The main reply button when reading an email.", stacked = true) {
                SegmentedControl(listOf("reply" to "Reply", "replyAll" to "Reply all"), s.defaultReply, { v -> vm.patch("sending") { put("defaultReply", v) } },
                    icons = listOf(Icons.AutoMirrored.Outlined.Reply, Icons.AutoMirrored.Outlined.ReplyAll))
            }
            Hairline()
            ToggleRow("Encrypt by default", s.encryptByDefault, { v -> vm.patch("sending") { put("encryptByDefault", v) } },
                subtitle = "Encrypt with OpenPGP whenever every recipient has a public key. Set up keys under Encryption.", icon = Icons.Outlined.Lock)
        }
    }
}
