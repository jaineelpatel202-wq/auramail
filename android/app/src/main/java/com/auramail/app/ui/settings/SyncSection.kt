package com.auramail.app.ui.settings

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.runtime.Composable
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.Stepper
import kotlinx.serialization.json.put

val SYNC_WINDOWS = listOf(7 to "Last week", 30 to "Last 30 days", 90 to "Last 3 months", 180 to "Last 6 months", 365 to "Last year", 1825 to "Last 5 years")

@Composable
fun SyncSection(vm: MainViewModel) {
    val s = vm.settings.sync
    SettingsPage(vm, SettingsId.Sync) {
        GlassGroup("Downloading mail") {
            SettingRow("History for new accounts", subtitle = "How far back a newly linked account downloads mail. Each account can change this later.", icon = Icons.Outlined.History, stacked = true) {
                val options = (if (SYNC_WINDOWS.none { it.first == s.initialDays }) listOf(s.initialDays to "Last ${s.initialDays} days") else emptyList()) + SYNC_WINDOWS
                SelectField(options, s.initialDays, { v -> vm.patch("sync") { put("initialDays", v) } })
            }
            Hairline()
            SettingRow("Check for new mail every", subtitle = "Used for servers without instant push (IMAP IDLE).", icon = Icons.Outlined.Schedule) {
                Stepper(s.pollMinutes, { v -> vm.patch("sync") { put("pollMinutes", v) } }, 1..120, format = { "$it min" })
            }
        }
        Callout("Accounts with IDLE get mail instantly", "Most providers push new mail to AuraMail as it arrives; the interval above is only a fallback.")
    }
}
