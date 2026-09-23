package com.auramail.app.ui.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.HelpOutline
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Mail
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.data.CalendarEntry
import com.auramail.app.data.CalendarRsvp
import com.auramail.app.data.calendarEntries
import com.auramail.app.data.rsvpToCalendarEntry
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * Calendar — invitations that arrived as .ics attachments in your mail, alongside meetings organised in AuraMail.
 * Mirrors client/src/features/calendar/CalendarPage.tsx; no calendar API is involved.
 */

private const val DAY_MS = 86_400_000L
private val WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

private val MONTH_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.getDefault())
private val DAY_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.getDefault())
private val TIME_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())

private fun zone(): ZoneId = ZoneId.systemDefault()

private fun LocalDate.startMillis(): Long = atStartOfDay(zone()).toInstant().toEpochMilli()

private fun dateOf(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(zone()).toLocalDate()

private fun clockTime(millis: Long): String = Instant.ofEpochMilli(millis).atZone(zone()).toLocalTime().format(TIME_FMT)

/** "All day", or "09:40 AM – 10:40 AM". */
internal fun describeWhen(e: CalendarEntry): String =
    if (e.allDay) "All day" else "${clockTime(e.start)} – ${clockTime(e.end)}"

/** The Monday-to-Sunday grid covering a whole month: always six rows, so the calendar never jumps about. */
internal fun gridDays(month: YearMonth): List<LocalDate> {
    val first = month.atDay(1)
    val lead = (first.dayOfWeek.value + 6) % 7
    val start = first.minusDays(lead.toLong())
    return (0 until 42).map { start.plusDays(it.toLong()) }
}

/**
 * An entry spanning several days appears on each of them (the web does the same). Sorted by start time, so the day's
 * agenda reads top to bottom.
 */
internal fun entriesByDay(entries: List<CalendarEntry>): Map<LocalDate, List<CalendarEntry>> {
    val map = mutableMapOf<LocalDate, MutableList<CalendarEntry>>()
    for (e in entries) {
        var day = dateOf(e.start)
        var guard = 0
        while (day.startMillis() < e.end && guard < 40) {
            map.getOrPut(day) { mutableListOf() }.add(e)
            day = day.plusDays(1)
            guard++
        }
        // A zero-length entry still belongs to the day it starts on.
        if (guard == 0) map.getOrPut(dateOf(e.start)) { mutableListOf() }.add(e)
    }
    return map.mapValues { (_, list) -> list.sortedBy { it.start } }
}

/** "Going" / "Maybe" / "Not going" — what this mailbox answered. */
internal fun rsvpBadge(rsvp: String?): Pair<String, Tone>? = when (rsvp) {
    CalendarRsvp.ACCEPTED -> "Going" to Tone.Success
    CalendarRsvp.TENTATIVE -> "Maybe" to Tone.Warning
    CalendarRsvp.DECLINED -> "Not going" to Tone.Neutral
    else -> null
}

@Composable
fun CalendarScreen(vm: MainViewModel) {
    val c = Aura.colors
    val today = remember { LocalDate.now() }
    var month by remember { mutableStateOf(YearMonth.from(today)) }
    var selected by remember { mutableStateOf(today) }
    var open by remember { mutableStateOf<CalendarEntry?>(null) }

    // A week either side of the month, so the grid's leading and trailing days aren't empty.
    val from = month.atDay(1).startMillis() - 7 * DAY_MS
    val to = month.plusMonths(1).atDay(1).startMillis() + 7 * DAY_MS
    val loaded = rememberLoaded(from, to) { vm.api.calendarEntries(from, to) }
    val byDay = remember(loaded.data) { entriesByDay(loaded.data.orEmpty()) }
    val agenda = byDay[selected].orEmpty()

    Column(Modifier.fillMaxSize()) {
        GlassTopBar(
            "Calendar",
            subtitle = "Invitations from your mail, and meetings you organise",
            nav = NavIcon.Menu,
            onNav = LocalOpenDrawer.current,
        ) {
            GlassIconButton(Icons.Outlined.EventAvailable, "New meeting", { vm.navigate(Route.NewMeeting()) })
        }

        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PlainIconButton(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", { month = month.minusMonths(1) })
            Text(
                month.format(MONTH_FMT),
                Modifier.weight(1f),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = c.text,
                textAlign = TextAlign.Center,
                maxLines = 1,
            )
            PlainIconButton(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", { month = month.plusMonths(1) })
            Spacer(Modifier.width(6.dp))
            AuraButton("Today", { month = YearMonth.from(today); selected = today }, kind = ButtonKind.Secondary, small = true)
        }

        val error = loaded.error
        if (error != null && loaded.data == null) {
            ErrorState("Couldn’t load your calendar. $error") { loaded.reload() }
            return@Column
        }

        BoxWithConstraints(Modifier.fillMaxSize()) {
            val wide = maxWidth >= 640.dp
            if (wide) {
                Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                        MonthGrid(month, selected, today, byDay, loaded.loading) { selected = it }
                    }
                    Column(
                        Modifier.width(340.dp).fillMaxHeight().verticalScroll(rememberScrollState()).navigationBarsPadding(),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Agenda(vm, selected, agenda, loaded.loading) { open = it }
                    }
                }
            } else {
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)
                        .padding(bottom = 24.dp).navigationBarsPadding(),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    MonthGrid(month, selected, today, byDay, loaded.loading) { selected = it }
                    Agenda(vm, selected, agenda, loaded.loading) { open = it }
                }
            }
        }
    }

    open?.let { entry ->
        EntrySheet(vm, entry, onDismiss = { open = null }, onUpdated = { open = it; loaded.reload() })
    }
}

/* ───────────── Month grid ───────────── */

@Composable
private fun MonthGrid(
    month: YearMonth,
    selected: LocalDate,
    today: LocalDate,
    byDay: Map<LocalDate, List<CalendarEntry>>,
    loading: Boolean,
    onSelect: (LocalDate) -> Unit,
) {
    val c = Aura.colors
    GlassCard(Modifier.testTag("calendar-grid"), padding = androidx.compose.foundation.layout.PaddingValues(6.dp)) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // A phone cell is only ~50dp wide: the start time would leave no room for the title, so it is dropped.
            val showTime = maxWidth / 7 >= 88.dp
            Column(Modifier.fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
                    WEEKDAYS.forEach { d ->
                        Text(
                            d,
                            Modifier.weight(1f),
                            style = MaterialTheme.typography.labelMedium,
                            color = c.text2,
                            textAlign = TextAlign.Center,
                            maxLines = 1,
                        )
                    }
                }
                val days = gridDays(month)
                val cell = if (Aura.compact) 70.dp else 78.dp
                for (week in 0 until 6) {
                    Row(Modifier.fillMaxWidth()) {
                        for (i in 0 until 7) {
                            val day = days[week * 7 + i]
                            DayCell(day, day == selected, day == today, day.month == month.month, byDay[day].orEmpty(), loading, showTime, cell, Modifier.weight(1f)) { onSelect(day) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DayCell(
    day: LocalDate,
    selected: Boolean,
    isToday: Boolean,
    inMonth: Boolean,
    list: List<CalendarEntry>,
    loading: Boolean,
    showTime: Boolean,
    height: androidx.compose.ui.unit.Dp,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val c = Aura.colors
    val shape = RoundedCornerShape(10.dp)
    Column(
        modifier
            .height(height)
            .padding(1.dp)
            .clip(shape)
            .background(if (selected) c.accentSoft else Color.Transparent)
            .border(if (selected) 1.2.dp else 0.dp, if (selected) c.accent else Color.Transparent, shape)
            .pressable(label = "${day.dayOfMonth} ${day.month.name}", scaleDown = false, onClick = onClick)
            .padding(horizontal = 2.dp, vertical = 3.dp),
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text(
                "${day.dayOfMonth}",
                Modifier
                    .then(if (isToday) Modifier.clip(CircleShape).background(c.accent).padding(horizontal = 5.dp, vertical = 1.dp) else Modifier),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (isToday || selected) FontWeight.Bold else FontWeight.Medium,
                color = when {
                    isToday -> c.onAccent
                    !inMonth -> c.text3
                    else -> c.text
                },
                maxLines = 1,
            )
        }
        if (loading) return@Column
        list.take(3).forEach { e -> DayChip(e, inMonth, showTime) }
        if (list.size > 3) {
            Text(
                "+${list.size - 3}",
                Modifier.fillMaxWidth().padding(start = 2.dp),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 11.sp),
                color = c.text2,
                maxLines = 1,
            )
        }
    }
}

/** One event on a day cell. Meetings you organised are tinted with the accent; invitations use a neutral fill. */
@Composable
private fun DayChip(e: CalendarEntry, inMonth: Boolean, showTime: Boolean) {
    val c = Aura.colors
    val bg = when {
        e.cancelled -> Color.Transparent
        e.organisedByMe -> c.accent.copy(alpha = if (c.dark) 0.28f else 0.16f)
        else -> c.fillActive
    }
    Text(
        if (e.allDay || !showTime) e.title else "${clockTime(e.start)} ${e.title}",
        Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(bg).padding(horizontal = 3.dp),
        style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 12.sp),
        fontWeight = if (e.organisedByMe) FontWeight.SemiBold else FontWeight.Normal,
        color = when {
            e.cancelled -> c.text3
            e.organisedByMe -> c.accentText
            !inMonth -> c.text2
            else -> c.text
        },
        textDecoration = if (e.cancelled) TextDecoration.LineThrough else null,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/* ───────────── Agenda for the selected day ───────────── */

@Composable
private fun ColumnScope.Agenda(
    vm: MainViewModel,
    day: LocalDate,
    list: List<CalendarEntry>,
    loading: Boolean,
    onOpen: (CalendarEntry) -> Unit,
) {
    val c = Aura.colors
    Column(Modifier.fillMaxWidth().padding(start = 6.dp, top = 4.dp)) {
        Text(day.format(DAY_FMT), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = c.text)
        Text(
            when {
                loading -> "Loading…"
                list.isEmpty() -> "Nothing scheduled"
                else -> "${list.size} ${if (list.size == 1) "event" else "events"}"
            },
            style = MaterialTheme.typography.bodyMedium,
            color = c.text2,
        )
    }
    when {
        loading && list.isEmpty() -> LoadingState()
        list.isEmpty() -> EmptyState(
            Icons.Outlined.CalendarMonth,
            "Nothing scheduled",
            message = "Invitations people email you appear here automatically, alongside meetings you organise in AuraMail.",
            actionLabel = "New meeting",
            actionIcon = Icons.Outlined.EventAvailable,
            onAction = { vm.navigate(Route.NewMeeting()) },
        )
        else -> list.forEach { e -> AgendaRow(e) { onOpen(e) } }
    }
}

@Composable
private fun AgendaRow(e: CalendarEntry, onClick: () -> Unit) {
    val c = Aura.colors
    Column(
        Modifier.fillMaxWidth().testTag("agenda-${e.id}").glass(16.dp)
            .pressable(label = e.title, scaleDown = false, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Text(
                e.title.ifBlank { "Event" },
                Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.SemiBold,
                color = if (e.cancelled) c.text2 else c.text,
                textDecoration = if (e.cancelled) TextDecoration.LineThrough else null,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (e.organisedByMe) AuraBadge("Organised by you", Tone.Accent)
            rsvpBadge(e.rsvp)?.let { (label, tone) -> AuraBadge(label, tone) }
            if (e.cancelled) AuraBadge("Cancelled", Tone.Danger)
        }
        MetaRow(Icons.Outlined.Schedule, describeWhen(e))
        if (!e.location.isNullOrBlank()) MetaRow(Icons.Outlined.LocationOn, e.location)
        if (e.recurring) MetaRow(Icons.Outlined.Repeat, "Repeats — AuraMail shows the first occurrence")
    }
}

@Composable
private fun MetaRow(icon: ImageVector, text: String) {
    val c = Aura.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, null, Modifier.size(15.dp), tint = c.text2)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/* ───────────── Detail sheet ───────────── */

@Composable
private fun EntrySheet(vm: MainViewModel, entry: CalendarEntry, onDismiss: () -> Unit, onUpdated: (CalendarEntry) -> Unit) {
    val c = Aura.colors
    var busy by remember { mutableStateOf<String?>(null) }
    val mailbox = vm.account(entry.accountId)?.email ?: "this mailbox"

    fun answer(response: String) {
        busy = response
        vm.launch("Couldn’t send your reply") {
            try {
                val updated = vm.api.rsvpToCalendarEntry(entry.id, response)
                onUpdated(updated)
                vm.toast(
                    when (updated.rsvp) {
                        CalendarRsvp.DECLINED -> "Declined — the organiser has been told"
                        CalendarRsvp.TENTATIVE -> "Answered “maybe”"
                        else -> "Accepted — the organiser has been told"
                    },
                )
            } finally {
                busy = null
            }
        }
    }

    GlassSheet(onDismiss) {
        Text(
            entry.title.ifBlank { "Event" },
            style = MaterialTheme.typography.titleLarge,
            color = if (entry.cancelled) c.text2 else c.text,
            textDecoration = if (entry.cancelled) TextDecoration.LineThrough else null,
        )
        Text("${dateOf(entry.start).format(DAY_FMT)} · ${describeWhen(entry)}", style = MaterialTheme.typography.bodyMedium, color = c.text2)

        Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
            if (entry.organisedByMe) AuraBadge("Organised by you", Tone.Accent)
            rsvpBadge(entry.rsvp)?.let { (label, tone) -> AuraBadge(label, tone) }
            if (entry.cancelled) AuraBadge("Cancelled", Tone.Danger)
            if (entry.recurring) AuraBadge("Repeats", Tone.Neutral)
        }

        if (!entry.location.isNullOrBlank()) MetaRow(Icons.Outlined.LocationOn, entry.location)
        if (entry.organizer.address.isNotBlank()) {
            MetaRow(Icons.Outlined.People, "Organised by ${entry.organizer.display}")
        }
        if (entry.attendees.isNotEmpty()) {
            Text(
                entry.attendees.joinToString(", ") { it.display },
                Modifier.padding(start = 21.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = c.text2,
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
            )
        }
        MetaRow(Icons.Outlined.Mail, mailbox)

        if (!entry.description.isNullOrBlank()) {
            Text(
                entry.description,
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.fill).padding(12.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = c.text,
                maxLines = 10,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (entry.canRsvp) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RsvpButton("Accept", Icons.Outlined.Check, CalendarRsvp.ACCEPTED, entry.rsvp, busy, Modifier.weight(1f), ::answer)
                RsvpButton("Maybe", Icons.Outlined.HelpOutline, CalendarRsvp.TENTATIVE, entry.rsvp, busy, Modifier.weight(1f), ::answer)
                RsvpButton("Decline", Icons.Outlined.Close, CalendarRsvp.DECLINED, entry.rsvp, busy, Modifier.weight(1f), ::answer)
            }
        }

        if (entry.messageId != null) {
            AuraButton(
                "Open the email",
                { onDismiss(); vm.navigate(Route.Search(entry.title)) },
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Ghost,
                icon = Icons.Outlined.Mail,
            )
        }
    }
}

@Composable
private fun RsvpButton(
    label: String,
    icon: ImageVector,
    response: String,
    current: String?,
    busy: String?,
    modifier: Modifier,
    onAnswer: (String) -> Unit,
) {
    AuraButton(
        label,
        { onAnswer(response) },
        modifier,
        kind = if (current == response) ButtonKind.Primary else ButtonKind.Secondary,
        icon = icon,
        loading = busy == response,
        enabled = busy == null,
        small = true,
    )
}
