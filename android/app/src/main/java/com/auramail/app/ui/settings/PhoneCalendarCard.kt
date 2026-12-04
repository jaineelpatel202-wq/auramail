package com.auramail.app.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.auramail.app.data.DeviceCalendarSync
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/**
 * "Add to this phone's calendar": copies AuraMail's calendar (invitations, meetings, and appointments AuraMail found
 * in email) into the phone's default calendar and keeps it in step in the background. See DeviceCalendarSync.
 */
@Composable
fun PhoneCalendarCard(vm: MainViewModel) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val enabled = remember(tick) { DeviceCalendarSync.enabled(ctx) && DeviceCalendarSync.hasPermission(ctx) }
    val target = remember(tick) { if (enabled) DeviceCalendarSync.targetCalendar(ctx) else null }
    val calendars = remember(tick) { if (enabled) DeviceCalendarSync.writableCalendars(ctx) else emptyList() }
    val last = remember(tick) { DeviceCalendarSync.lastSync(ctx) }
    val error = remember(tick) { DeviceCalendarSync.lastError(ctx) }
    var choosing by remember { mutableStateOf(false) }

    fun syncNow() {
        busy = true
        scope.launch {
            val r = runCatching { DeviceCalendarSync.sync(ctx, vm.api) }.getOrNull()
            message = r?.let { "Up to date: ${it.added} added, ${it.updated} updated, ${it.removed} removed." }
            busy = false
            tick++
        }
    }

    val askPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.all { it }) {
            DeviceCalendarSync.enable(ctx)
            syncNow()
        } else {
            message = "AuraMail needs calendar access to add appointments to this phone’s calendar."
        }
        tick++
    }

    GlassGroup(
        "This phone’s calendar",
        description = "Appointments and invitations from your email go straight into the phone’s own calendar, and stay up to date by themselves (checked every 15 minutes). Your own events are never touched.",
    ) {
        ToggleRow(
            "Add to this phone’s calendar",
            enabled,
            { on ->
                if (on) {
                    if (DeviceCalendarSync.hasPermission(ctx)) {
                        DeviceCalendarSync.enable(ctx)
                        syncNow()
                    } else {
                        askPermission.launch(DeviceCalendarSync.PERMISSIONS)
                    }
                } else {
                    scope.launch {
                        DeviceCalendarSync.disable(ctx)
                        message = "Removed AuraMail’s events from this phone’s calendar."
                        tick++
                    }
                }
            },
            subtitle = "Copies events onto this phone — the only thing AuraMail stores outside the app.",
            icon = Icons.Outlined.CalendarMonth,
        )
        if (enabled) {
            Hairline()
            SettingRow(
                "Calendar",
                subtitle = target?.let { if (it.account.isNotBlank() && it.account != it.name) "${it.name} · ${it.account}" else it.name } ?: "No calendar on this phone can be written to",
                icon = Icons.Outlined.CalendarToday,
                onClick = if (calendars.size > 1) ({ choosing = !choosing }) else null,
            ) {
                if (calendars.size > 1) Text(if (choosing) "Done" else "Change", color = Aura.colors.accentText)
            }
            if (choosing) {
                for (cal in calendars) {
                    Hairline()
                    SettingRow(
                        cal.name,
                        subtitle = cal.account.takeIf { it.isNotBlank() && it != cal.name },
                        onClick = {
                            choosing = false
                            scope.launch {
                                DeviceCalendarSync.pickCalendar(ctx, cal.id)
                                tick++
                            }
                        },
                    ) {
                        if (cal.id == target?.id) Text("✓", color = Aura.colors.accentText)
                    }
                }
            }
            Hairline()
            SettingRow(
                "Sync now",
                subtitle = message ?: error ?: if (last > 0) "Last synced ${DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(last))}" else "Not synced yet",
                icon = Icons.Outlined.Sync,
                stacked = true,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 2.dp)) {
                    AuraButton("Sync now", { syncNow() }, kind = ButtonKind.Secondary, loading = busy, small = true)
                }
            }
        }
    }
}
