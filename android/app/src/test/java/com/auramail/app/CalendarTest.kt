package com.auramail.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.auramail.app.data.AppJson
import com.auramail.app.data.CalendarEntry
import com.auramail.app.ui.AppArea
import com.auramail.app.ui.Route
import com.auramail.app.ui.calendar.CalendarScreen
import com.auramail.app.ui.calendar.entriesByDay
import com.auramail.app.ui.calendar.gridDays
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Parity with client/src/features/calendar/CalendarPage.tsx: the month grid, the selected day's agenda and answering
 * an invitation.
 */
open class CalendarTest : ScreenshotBase() {

    private val today: LocalDate = LocalDate.now()
    private val monthTitle = YearMonth.from(today).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.getDefault()))
    private val dayTitle = today.format(DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.getDefault()))

    /** The month grid and the agenda for today, built from the invitations and meetings in the mailbox. */
    @Test fun monthGridAndAgenda() {
        seed(Route.Area(AppArea.Calendar))
        shot("70-calendar", tall = 1800) { CalendarScreen(vm) }

        // Monday-first grid, titled with the month.
        compose.onNodeWithTag("calendar-grid").assertExists()
        compose.onNodeWithText(monthTitle).assertExists()
        compose.onNodeWithText("Mon").assertExists()
        compose.onNodeWithText("Sun").assertExists()
        compose.onNodeWithText("Today").assertExists()

        // Four entries land on today, so the cell shows three chips and "+1".
        compose.onNodeWithText("+1").assertExists()

        // The agenda for the selected day (today) lists all four.
        compose.onNodeWithText(dayTitle).assertExists()
        compose.onNodeWithText("4 events").assertExists()
        compose.onNodeWithTag("agenda-ce1").assertExists()
        compose.onNodeWithTag("agenda-ce2").assertExists()
        compose.onNodeWithTag("agenda-ce3").assertExists()
        compose.onNodeWithTag("agenda-ce4").assertExists()
        compose.onAllNodesWithText("Q3 launch review").onFirst().assertExists()

        // A meeting organised here is marked as such; a cancelled invitation says so; an all-day entry has no clock time.
        compose.onNodeWithText("Organised by you").assertExists()
        compose.onNodeWithText("Cancelled").assertExists()
        compose.onNodeWithText("All day").assertExists()
        compose.onNodeWithText("Maybe").assertExists()
        compose.onNodeWithText("Repeats — AuraMail shows the first occurrence").assertExists()
    }

    /** Back and forward move the grid a month at a time; the agenda keeps the day it was showing. */
    @Test fun monthNavigation() {
        if (darkMode) return
        seed(Route.Area(AppArea.Calendar))
        shot("71-calendar-next-month", tall = 1800, dark = false) { CalendarScreen(vm) }

        compose.onNodeWithContentDescription("Next month").performClick()
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        val next = YearMonth.from(today).plusMonths(1).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.getDefault()))
        compose.onNodeWithText(next).assertExists()

        compose.onNodeWithText("Today").performClick()
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.onNodeWithText(monthTitle).assertExists()
    }

    /** Tapping an entry opens the detail sheet; Accept posts the right body and the answer shows in the UI. */
    @Test fun openingAnEntryAndAccepting() {
        if (darkMode) return
        seed(Route.Area(AppArea.Calendar))
        shot("72-calendar-entry", tall = 1800, dark = false) { CalendarScreen(vm) }

        compose.onNodeWithTag("agenda-ce1").performClick()
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        capture("72b-calendar-entry-sheet")

        // Everything the web dialog shows: where, who, which mailbox, the details and the three answers.
        // Once in the agenda row behind the sheet, once in the sheet itself.
        compose.onAllNodesWithText("Room 4B · Berlin office").assertCountEquals(2)
        compose.onNodeWithText("Organised by Maya Chen").assertExists()
        compose.onNodeWithText("jaineel@gmail.com").assertExists()
        compose.onNodeWithText("Agenda: launch window, migration plan, owners.").assertExists()
        compose.onNodeWithText("Accept").assertExists()
        compose.onNodeWithText("Decline").assertExists()
        // "Maybe" is both this sheet's button and the badge on the tentatively-accepted conference below it.
        compose.onAllNodesWithText("Maybe").assertCountEquals(2)

        compose.onNodeWithText("Accept").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()

        val body = FakeServer.sent["/api/calendar/entries/ce1/rsvp"]
        assertNotNull("Accept should POST /api/calendar/entries/ce1/rsvp", body)
        assertEquals("accepted", ((AppJson.parseToJsonElement(body!!) as JsonObject)["response"] as JsonPrimitive).content)

        // The sheet keeps the updated entry the server answered with.
        compose.onNodeWithText("Going").assertExists()
    }

    /** A cancelled invitation can't be answered — it shows a badge instead of the RSVP buttons. */
    @Test fun cancelledEntryHasNoRsvp() {
        if (darkMode) return
        seed(Route.Area(AppArea.Calendar))
        shot("73-calendar-cancelled", tall = 1800, dark = false) { CalendarScreen(vm) }

        compose.onNodeWithTag("agenda-ce3").performClick()
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        // Once in the agenda row, once in the sheet — and no way to answer.
        compose.onAllNodesWithText("Cancelled").assertCountEquals(2)
        compose.onAllNodesWithText("Accept").assertCountEquals(0)
    }

    /** On a wide screen (tablet, unfolded) the agenda sits beside the grid instead of under it. */
    @Test fun wideScreenPutsTheAgendaBesideTheGrid() {
        if (darkMode) return
        seed(Route.Area(AppArea.Calendar))
        org.robolectric.RuntimeEnvironment.setQualifiers("w1100dp-h1000dp-xhdpi")
        shot("74-calendar-wide", dark = false) { CalendarScreen(vm) }

        compose.onNodeWithTag("calendar-grid").assertExists()
        compose.onNodeWithTag("agenda-ce1").assertExists()
        compose.onNodeWithText("4 events").assertExists()
        // The cells are roomy enough here to carry the start time as well as the title.
        compose.onAllNodesWithText("9:00 AM Ward round handover").onFirst().assertExists()
    }

    /* ───────── Pure logic ───────── */

    /** The grid always starts on a Monday and always holds six full weeks. */
    @Test fun gridIsMondayFirst() {
        val days = gridDays(YearMonth.of(2026, 9))
        assertEquals(42, days.size)
        assertEquals(DayOfWeek.MONDAY, days.first().dayOfWeek)
        assertTrue("the 1st of the month is in the first week", days.take(7).any { it == LocalDate.of(2026, 9, 1) })
        assertTrue("the last day of the month is covered", days.contains(LocalDate.of(2026, 9, 30)))
    }

    /** An entry spanning several days appears on every day it covers. */
    @Test fun multiDayEntriesAppearOnEachDay() {
        val zone = ZoneId.systemDefault()
        fun ms(d: LocalDate) = d.atStartOfDay(zone).toInstant().toEpochMilli()
        val start = LocalDate.of(2026, 9, 21)
        val entry = CalendarEntry("x1", "invite", "a1", "uid-x", "Lisbon conference", ms(start), ms(start.plusDays(3)), allDay = true)
        val byDay = entriesByDay(listOf(entry))

        assertEquals(listOf(start, start.plusDays(1), start.plusDays(2)), byDay.keys.sorted())
        assertEquals(listOf("x1"), byDay.getValue(start.plusDays(2)).map { it.id })
        // The day after it ends is untouched.
        assertEquals(null, byDay[start.plusDays(3)])
    }
}

class CalendarDarkTest : CalendarTest() {
    override val darkMode = true
}
