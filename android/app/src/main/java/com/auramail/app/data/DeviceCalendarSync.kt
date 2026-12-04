package com.auramail.app.data

import android.Manifest
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import androidx.core.content.ContextCompat
import com.auramail.app.AuraMailApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/*
 * Copies AuraMail's calendar — invitations, meetings organised in AuraMail, and the appointments AuraMail finds in
 * ordinary email — into the phone's own default calendar (Google Calendar, Samsung Calendar, …) through Android's
 * CalendarContract, and keeps it in step every 15 minutes in the background.
 *
 * Off until the user turns it on (Settings → Calendar & cloud), because it is the one thing the app writes outside
 * itself. Only events AuraMail created are ever touched: each is remembered by id here, so the user's own events are
 * never changed or removed. An event the user deletes on the phone stays deleted.
 */
object DeviceCalendarSync {
    private const val PREFS = "device_calendar"
    private const val JOB_ID = 0xA0CA1
    private const val PAST_MS = 7L * 24 * 3_600_000
    private const val FUTURE_MS = 365L * 24 * 3_600_000
    private val mutex = Mutex()

    val PERMISSIONS = arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)

    @Serializable
    private data class Synced(
        /** CalendarContract event id; -1 once the user deleted it on the phone (we leave it deleted) */
        val eventId: Long,
        val hash: Int,
        val start: Long,
    )

    data class PhoneCalendar(val id: Long, val name: String, val account: String, val primary: Boolean)

    data class Result(val added: Int, val updated: Int, val removed: Int, val calendar: String?)

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun enabled(ctx: Context): Boolean = prefs(ctx).getBoolean("enabled", false)

    fun hasPermission(ctx: Context): Boolean = PERMISSIONS.all { ContextCompat.checkSelfPermission(ctx, it) == PackageManager.PERMISSION_GRANTED }

    fun lastSync(ctx: Context): Long = prefs(ctx).getLong("lastSync", 0L)

    fun lastError(ctx: Context): String? = prefs(ctx).getString("lastError", null)

    /** Turn syncing on (permission must already be granted) and run it straight away. */
    fun enable(ctx: Context) {
        prefs(ctx).edit().putBoolean("enabled", true).apply()
        schedule(ctx)
        syncSoon(ctx)
    }

    /** Turn syncing off and take every event AuraMail put in the phone's calendar back out. */
    suspend fun disable(ctx: Context) = mutex.withLock {
        prefs(ctx).edit().putBoolean("enabled", false).apply()
        ctx.getSystemService(JobScheduler::class.java)?.cancel(JOB_ID)
        if (hasPermission(ctx)) {
            for ((_, s) in readMap(ctx)) if (s.eventId > 0) runCatching { deleteEvent(ctx, s.eventId) }
        }
        prefs(ctx).edit().remove("map").remove("lastSync").remove("lastError").apply()
    }

    /** Called when the app starts: make sure the background job exists if syncing is on. */
    fun ensureScheduled(ctx: Context) {
        if (enabled(ctx) && hasPermission(ctx)) {
            schedule(ctx)
            syncSoon(ctx)
        }
    }

    fun syncSoon(ctx: Context) {
        val app = ctx.applicationContext as? AuraMailApp ?: return
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch { runCatching { sync(app, app.api) } }
    }

    private fun schedule(ctx: Context) {
        val scheduler = ctx.getSystemService(JobScheduler::class.java) ?: return
        if (scheduler.getPendingJob(JOB_ID) != null) return
        val job = JobInfo.Builder(JOB_ID, ComponentName(ctx, DeviceCalendarJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(TimeUnit.MINUTES.toMillis(15))
            .setPersisted(false)
            .build()
        runCatching { scheduler.schedule(job) }
    }

    /** The calendars on the phone the app may write to. */
    fun writableCalendars(ctx: Context): List<PhoneCalendar> {
        if (!hasPermission(ctx)) return emptyList()
        val out = mutableListOf<PhoneCalendar>()
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.IS_PRIMARY,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.VISIBLE,
        )
        ctx.contentResolver.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val access = c.getInt(4)
                val visible = c.getInt(5) == 1
                if (access < CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR || !visible) continue
                out += PhoneCalendar(c.getLong(0), c.getString(1) ?: "Calendar", c.getString(2) ?: "", c.getInt(3) == 1)
            }
        }
        return out
    }

    /**
     * The phone's default calendar: the one the user picked here, else the one Android marks primary (the main
     * calendar of the phone's Google or Samsung account), else the first one that can be written to.
     */
    fun targetCalendar(ctx: Context): PhoneCalendar? {
        val all = writableCalendars(ctx)
        val picked = prefs(ctx).getLong("calendarId", -1L)
        return all.firstOrNull { it.id == picked }
            ?: all.firstOrNull { it.primary && it.account.contains('@') }
            ?: all.firstOrNull { it.primary }
            ?: all.firstOrNull { it.account.contains('@') }
            ?: all.firstOrNull()
    }

    /** Use a different phone calendar: events already copied move with the next sync. */
    suspend fun pickCalendar(ctx: Context, id: Long) {
        mutex.withLock {
            if (hasPermission(ctx)) for ((_, s) in readMap(ctx)) if (s.eventId > 0) runCatching { deleteEvent(ctx, s.eventId) }
            prefs(ctx).edit().putLong("calendarId", id).remove("map").apply()
        }
        syncSoon(ctx)
    }

    /** Bring the phone's calendar in line with AuraMail's. Safe to run at any time and as often as you like. */
    suspend fun sync(ctx: Context, api: Api, now: Long = System.currentTimeMillis()): Result? = mutex.withLock {
        if (!enabled(ctx) || !hasPermission(ctx) || !api.hasSession) return@withLock null
        val target = targetCalendar(ctx) ?: run {
            prefs(ctx).edit().putString("lastError", "No calendar on this phone can be written to").apply()
            return@withLock null
        }
        val from = now - PAST_MS
        val to = now + FUTURE_MS
        val entries = try {
            api.calendarEntries(from, to)
        } catch (e: Exception) {
            prefs(ctx).edit().putString("lastError", e.message ?: "Couldn’t reach AuraMail").apply()
            return@withLock null
        }
        val map = readMap(ctx).toMutableMap()
        var added = 0
        var updated = 0
        var removed = 0

        val wanted = entries.filter { !it.cancelled && it.rsvp != CalendarRsvp.DECLINED }.associateBy { it.id }
        for ((id, e) in wanted) {
            val hash = hashOf(e)
            val known = map[id]
            when {
                known == null -> {
                    val eventId = insertEvent(ctx, target.id, e) ?: continue
                    map[id] = Synced(eventId, hash, e.start)
                    added++
                }
                known.eventId < 0 -> Unit // deleted on the phone: leave it that way
                known.hash != hash -> {
                    if (updateEvent(ctx, known.eventId, e)) {
                        map[id] = Synced(known.eventId, hash, e.start)
                        updated++
                    } else {
                        map[id] = known.copy(eventId = -1)
                    }
                }
                !eventExists(ctx, known.eventId) -> map[id] = known.copy(eventId = -1)
            }
        }
        // Gone from AuraMail (cancelled, declined, removed) — only judge entries inside the window we asked about
        for ((id, s) in map.toMap()) {
            if (id in wanted) continue
            if (s.start < to) {
                if (s.eventId > 0) {
                    runCatching { deleteEvent(ctx, s.eventId) }
                    removed++
                }
                map.remove(id)
            }
        }
        writeMap(ctx, map)
        prefs(ctx).edit().putLong("lastSync", now).remove("lastError").apply()
        Result(added, updated, removed, target.name)
    }

    /* ───────────── CalendarContract ───────────── */

    private fun values(e: CalendarEntry): ContentValues = ContentValues().apply {
        put(CalendarContract.Events.TITLE, e.title.ifBlank { "Appointment" })
        if (e.allDay) {
            // All-day events must start and end on UTC midnights, in UTC
            val day = 24L * 3_600_000
            val start = e.start - Math.floorMod(e.start, day)
            put(CalendarContract.Events.DTSTART, start)
            put(CalendarContract.Events.DTEND, maxOf(start + day, e.end - Math.floorMod(e.end, day)))
            put(CalendarContract.Events.ALL_DAY, 1)
            put(CalendarContract.Events.EVENT_TIMEZONE, "UTC")
        } else {
            put(CalendarContract.Events.DTSTART, e.start)
            put(CalendarContract.Events.DTEND, maxOf(e.end, e.start + 60_000))
            put(CalendarContract.Events.ALL_DAY, 0)
            put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
        }
        put(CalendarContract.Events.EVENT_LOCATION, e.location ?: "")
        val note = when (e.source) {
            "detected" -> "Added by AuraMail from an email" + (e.organizer.address.takeIf { it.isNotBlank() }?.let { " from $it" } ?: "") + "."
            "meeting" -> "Meeting you organised in AuraMail."
            else -> "Invitation received in AuraMail" + (e.organizer.address.takeIf { it.isNotBlank() }?.let { " from $it" } ?: "") + "."
        }
        put(CalendarContract.Events.DESCRIPTION, listOfNotNull(e.description?.takeIf { it.isNotBlank() }, note).joinToString("\n\n"))
        put(CalendarContract.Events.STATUS, if (e.rsvp == CalendarRsvp.TENTATIVE) CalendarContract.Events.STATUS_TENTATIVE else CalendarContract.Events.STATUS_CONFIRMED)
        put(CalendarContract.Events.HAS_ALARM, if (e.reminders.isEmpty()) 0 else 1)
    }

    /** Replace the phone event's reminders with the ones AuraMail holds (one alert per entry). */
    private fun writeReminders(ctx: Context, eventId: Long, e: CalendarEntry) {
        runCatching {
            ctx.contentResolver.delete(CalendarContract.Reminders.CONTENT_URI, "${CalendarContract.Reminders.EVENT_ID} = ?", arrayOf(eventId.toString()))
            for (minutes in e.reminders.distinct().take(5)) {
                ctx.contentResolver.insert(CalendarContract.Reminders.CONTENT_URI, ContentValues().apply {
                    put(CalendarContract.Reminders.EVENT_ID, eventId)
                    put(CalendarContract.Reminders.MINUTES, minutes)
                    put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
                })
            }
        }
    }

    private fun insertEvent(ctx: Context, calendarId: Long, e: CalendarEntry): Long? = runCatching {
        val v = values(e).apply { put(CalendarContract.Events.CALENDAR_ID, calendarId) }
        ctx.contentResolver.insert(CalendarContract.Events.CONTENT_URI, v)?.let { ContentUris.parseId(it) }
            ?.also { id -> if (e.reminders.isNotEmpty()) writeReminders(ctx, id, e) }
    }.getOrNull()

    private fun updateEvent(ctx: Context, eventId: Long, e: CalendarEntry): Boolean = runCatching {
        (ctx.contentResolver.update(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId), values(e), null, null) > 0)
            .also { ok -> if (ok) writeReminders(ctx, eventId, e) }
    }.getOrDefault(false)

    private fun deleteEvent(ctx: Context, eventId: Long) {
        ctx.contentResolver.delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId), null, null)
    }

    private fun eventExists(ctx: Context, eventId: Long): Boolean = runCatching {
        ctx.contentResolver.query(
            ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId),
            arrayOf(CalendarContract.Events._ID, CalendarContract.Events.DELETED),
            null, null, null,
        )?.use { c -> c.moveToFirst() && c.getInt(1) == 0 } ?: false
    }.getOrDefault(true)

    internal fun hashOf(e: CalendarEntry): Int =
        listOf(e.title, e.start, e.end, e.allDay, e.location, e.description, e.rsvp, e.source, e.reminders).hashCode()

    /* ───────────── What we've copied (ids only — no event details are kept here) ───────────── */

    private val mapSerializer = MapSerializer(String.serializer(), Synced.serializer())

    private fun readMap(ctx: Context): Map<String, Synced> =
        prefs(ctx).getString("map", null)?.let { runCatching { AppJson.decodeFromString(mapSerializer, it) }.getOrNull() } ?: emptyMap()

    private fun writeMap(ctx: Context, map: Map<String, Synced>) {
        prefs(ctx).edit().putString("map", AppJson.encodeToString(mapSerializer, map)).apply()
    }
}

/** The 15-minute background job (JobScheduler, so no extra libraries are needed). */
class DeviceCalendarJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onStartJob(params: JobParameters?): Boolean {
        val app = applicationContext as? AuraMailApp ?: return false
        scope.launch {
            runCatching { DeviceCalendarSync.sync(app, app.api) }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean = true
}
