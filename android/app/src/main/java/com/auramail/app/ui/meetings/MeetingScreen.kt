package com.auramail.app.ui.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Meeting
import com.auramail.app.data.cancelMeeting
import com.auramail.app.data.createMeeting
import com.auramail.app.data.integrations
import com.auramail.app.data.meetings
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.longDate
import com.auramail.app.ui.common.parseAddresses
import com.auramail.app.ui.compose.RecipientField
import com.auramail.app.ui.compose.RecipientState
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * "New meeting" — AuraMail emails a calendar invitation from the chosen mailbox (POST /api/calendar/meetings).
 * Mirrors client/src/features/meetings/MeetingDialog.tsx.
 */

private val DURATIONS = listOf(15, 30, 45, 60, 90, 120)

fun durationLabel(minutes: Int): String = when {
    minutes < 60 -> "$minutes minutes"
    minutes == 60 -> "1 hour"
    minutes % 60 == 0 -> "${minutes / 60} hours"
    else -> "${minutes / 60} h ${minutes % 60} min"
}

/** The next half hour, an hour from now — the same default the web dialog uses. */
internal fun defaultSlot(now: LocalDateTime = LocalDateTime.now()): LocalDateTime {
    val base = now.plusHours(1).withSecond(0).withNano(0)
    return if (base.minute > 30) base.plusHours(1).withMinute(0) else base.withMinute(30)
}

/** Local date + time (what the user picked) → the ISO instant the server stores. */
internal fun toIso(date: LocalDate, time: LocalTime, zone: ZoneId = ZoneId.systemDefault()): String =
    DateTimeFormatter.ISO_INSTANT.format(date.atTime(time).atZone(zone).toInstant())

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MeetingScreen(vm: MainViewModel, initialAttendees: String = "") {
    val c = Aura.colors
    val slot = remember { defaultSlot() }
    var title by remember { mutableStateOf("") }
    var date by remember { mutableStateOf(slot.toLocalDate()) }
    var time by remember { mutableStateOf(slot.toLocalTime()) }
    var duration by remember { mutableStateOf(30) }
    var location by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var addToCalendar by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<String?>(null) }
    // Pasted lists become chips: commas, semicolons, new lines, tabs, spaces and "Name <a@b.com>".
    val attendees = remember { RecipientState(parseAddresses(initialAttendees, splitSpaces = true).first, splitSpaces = true) }

    val integrations = rememberLoaded { vm.api.integrations() }
    val calendarConnected = integrations.data?.let { it.google.connected || it.microsoft.connected } == true
    val sendable = vm.accounts.filter { !it.needsReconnect }
    var accountId by remember(vm.accounts.size) { mutableStateOf(sendable.firstOrNull()?.id ?: vm.accounts.firstOrNull()?.id ?: "") }
    val meetings = rememberLoaded { vm.api.meetings(10) }

    fun submit() {
        attendees.commit()
        val list = attendees.list.toList()
        when {
            title.isBlank() -> return vm.toast("Give the meeting a title")
            list.isEmpty() -> return vm.toast("Add at least one attendee")
            accountId.isBlank() -> return vm.toast("Choose which mailbox sends the invitation")
        }
        sending = true
        vm.launch("Couldn’t send the invitation") {
            try {
                val res = vm.api.createMeeting(
                    accountId = accountId,
                    title = title.trim(),
                    start = toIso(date, time),
                    // The server parses pasted address strings itself, so send them as typed.
                    attendees = list.map { it.full },
                    durationMinutes = duration,
                    location = location.trim().ifBlank { null },
                    description = description.trim().ifBlank { null },
                    addToMyCalendar = addToCalendar && calendarConnected,
                )
                val n = res.meeting.attendees.size
                vm.toast(
                    "Invitation sent to $n ${if (n == 1) "person" else "people"}" +
                        (res.calendarError?.let { " · $it" } ?: if (res.calendarLink != null) " · Added to your calendar." else ""),
                )
                vm.back()
            } finally {
                sending = false
            }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar("New meeting", subtitle = "Invite people by email", onNav = { vm.back() })
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                "AuraMail emails a calendar invitation from your mailbox — attendees get Accept and Decline in their own mail app.",
                Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2,
            )
            GlassCard {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    AuraTextField(
                        title, { title = it }, Modifier.testTag("meeting-title"),
                        label = "Title", placeholder = "Ward round handover",
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        ReadonlyPick("Date", date.format(DATE_FMT), Icons.Outlined.CalendarMonth, Modifier.weight(1f)) { picker = "date" }
                        ReadonlyPick("Start", time.format(TIME_FMT), Icons.Outlined.Schedule, Modifier.weight(1f)) { picker = "time" }
                    }
                    SelectField(DURATIONS.map { it to durationLabel(it) }, duration, { duration = it }, label = "Length")
                }
            }

            GlassGroup("Attendees") {
                RecipientField(vm, "To", attendees)
                Text(
                    "Paste a whole list — commas, semicolons, new lines, spaces and “Name <a@b.com>” all work.",
                    Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                    style = MaterialTheme.typography.bodySmall, color = c.text2,
                )
            }

            GlassCard {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    AuraTextField(location, { location = it }, label = "Location or link", placeholder = "Teams, room 4, or a link", keyboardType = KeyboardType.Uri)
                    SelectField(
                        vm.accounts.map { a -> a.id to (a.email + if (a.needsReconnect) " (needs reconnect)" else "") },
                        accountId, { accountId = it },
                        label = "Send from",
                        hint = if (sendable.isEmpty()) "Reconnect a mailbox to send invitations" else null,
                        disabledOptions = vm.accounts.filter { it.needsReconnect }.map { it.id }.toSet(),
                    )
                    AuraTextField(description, { description = it }, label = "Details", placeholder = "Agenda, dial-in details, what to bring…", singleLine = false, minLines = 3)
                }
            }

            // Only offered when a calendar is actually connected under Settings → Calendar & cloud.
            if (calendarConnected) {
                GlassCard {
                    ToggleRow(
                        "Also add it to my connected calendar", addToCalendar, { addToCalendar = it },
                        subtitle = "Creates the event in the Google or Microsoft calendar you connected.",
                        icon = Icons.Outlined.Event,
                    )
                }
            }

            Text(
                "${attendees.list.size} ${if (attendees.list.size == 1) "attendee" else "attendees"} · ${durationLabel(duration)}",
                Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2,
            )
            AuraButton("Send invitation", ::submit, Modifier.fillMaxWidth(), icon = Icons.Outlined.CalendarMonth, loading = sending, enabled = vm.accounts.isNotEmpty())

            RecentMeetings(vm, meetings)
        }
    }

    when (picker) {
        "date" -> {
            val state = rememberDatePickerState(initialSelectedDateMillis = date.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
            DatePickerDialog(
                onDismissRequest = { picker = null },
                confirmButton = {
                    TextButton({
                        state.selectedDateMillis?.let { date = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
                        picker = null
                    }) { Text("Done") }
                },
                dismissButton = { TextButton({ picker = null }) { Text("Cancel") } },
            ) { DatePicker(state) }
        }
        "time" -> {
            val state = rememberTimePickerState(initialHour = time.hour, initialMinute = time.minute, is24Hour = false)
            AlertDialog(
                onDismissRequest = { picker = null },
                confirmButton = {
                    TextButton({
                        time = LocalTime.of(state.hour, state.minute)
                        picker = null
                    }) { Text("Done") }
                },
                dismissButton = { TextButton({ picker = null }) { Text("Cancel") } },
                title = { Text("Start time") },
                text = { TimePicker(state) },
            )
        }
    }
}

private val DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.getDefault())
private val TIME_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())

/** A field-shaped button that opens a picker. */
@Composable
private fun ReadonlyPick(label: String, value: String, icon: androidx.compose.ui.graphics.vector.ImageVector, modifier: Modifier, onClick: () -> Unit) {
    val c = Aura.colors
    Column(modifier) {
        Text(label, Modifier.padding(start = 2.dp, bottom = 6.dp), style = MaterialTheme.typography.labelLarge, color = c.text2)
        AuraButton(value, onClick, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = icon)
    }
}

/** Recent meetings with a Cancel action (`POST /calendar/meetings/{id}/cancel` tells the attendees). */
@Composable
private fun RecentMeetings(vm: MainViewModel, meetings: com.auramail.app.ui.design.Loaded<List<Meeting>>) {
    val c = Aura.colors
    val list = meetings.data.orEmpty()
    var confirm by remember { mutableStateOf<Meeting?>(null) }
    var busy by remember { mutableStateOf(false) }
    if (list.isEmpty()) return
    GlassGroup("Recent meetings", description = "Cancelling emails everyone an update so the event disappears from their calendar.") {
        list.forEachIndexed { i, m ->
            if (i > 0) Hairline()
            SettingRow(
                m.title.ifBlank { "Meeting" },
                subtitle = listOfNotNull(
                    longDate(m.start),
                    "${m.attendees.size} ${if (m.attendees.size == 1) "attendee" else "attendees"}",
                    if (m.status == "cancelled") "Cancelled" else null,
                ).joinToString(" · "),
                icon = if (m.status == "cancelled") Icons.Outlined.EventBusy else Icons.Outlined.Event,
            ) {
                if (m.status != "cancelled") {
                    AuraButton("Cancel", { confirm = m }, kind = ButtonKind.DangerGhost, small = true)
                }
            }
        }
    }
    Text(
        "Shows the last ${list.size} invitation${if (list.size == 1) "" else "s"} sent from this account.",
        Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2,
        maxLines = 2, overflow = TextOverflow.Ellipsis,
    )
    confirm?.let { m ->
        ConfirmDialog(
            title = "Cancel “${m.title}”?",
            message = "Everyone invited gets a cancellation email and the event is removed from their calendar. This can’t be undone.",
            confirmLabel = "Cancel meeting",
            danger = true,
            busy = busy,
            onDismiss = { confirm = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t cancel the meeting") {
                    try {
                        vm.api.cancelMeeting(m.id)
                        vm.toast("“${m.title}” cancelled")
                        confirm = null
                        meetings.reload()
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}
