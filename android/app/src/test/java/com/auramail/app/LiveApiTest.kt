package com.auramail.app

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.auramail.app.data.*
import com.auramail.app.ui.dashboard.currentWeekStart
import com.auramail.app.ui.dashboard.weekTzOffset
import com.auramail.app.ui.MainViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.net.Socket

/**
 * Exercises the settings endpoints the app uses against the local throwaway server (http://127.0.0.1:4190).
 * Skipped when that server isn't running. Only creates and deletes its own labels/filters/signatures and restores
 * the one setting it changes — no flush, no account deletion.
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class LiveApiTest {
    private fun api(): Api {
        MainViewModel.autoBoot = false
        Api.testResponder = null
        Api.io = Dispatchers.IO
        val api = Api(ApplicationProvider.getApplicationContext())
        api.setServer("http://127.0.0.1:4190")
        return api
    }

    @Test
    fun settingsEndpoints() = runBlocking {
        assumeTrue(runCatching { Socket("127.0.0.1", 4190).close() }.isSuccess)
        val api = api()
        val me = api.login("admin@aura.test", "Correct-Horse-Battery-92!").user!!
        assertTrue(me.isAdmin)
        val log = StringBuilder()

        val settings = api.settings()
        val before = settings.sync.pollMinutes
        val patched = api.updateSettings(buildJsonObject { putJsonObject("sync") { put("pollMinutes", if (before == 7) 8 else 7) } })
        assertTrue(patched.sync.pollMinutes != before)
        api.updateSettings(buildJsonObject { putJsonObject("sync") { put("pollMinutes", before) } })
        log.append("settings ok; ")

        val accounts = api.accounts(); log.append("accounts=${accounts.size}; ")
        log.append("presets=${api.presets().size}; statuses=${api.statuses().size}; folders=${api.folders().size}; ")
        if (accounts.isNotEmpty()) {
            val t = api.testConnection(buildJsonObject { put("accountId", accounts[0].id) })
            log.append("test imap=${t.imap.ok} smtp=${t.smtp.ok}; ")
        }

        val label = api.createLabel("android-test-label", "teal")
        assertEquals("teal", api.patchLabel(label.id, buildJsonObject { put("color", "teal") }).color)
        api.deleteLabel(label.id)
        log.append("labels ok; ")

        val filterBody = buildJsonObject {
            put("name", "android-test-filter")
            put("accountId", jsonNullable(null))
            put("matchType", "all")
            put("conditions", buildJsonArray { add(buildJsonObject { put("field", "subject"); put("operator", "contains"); put("value", "zzz-android-test") }) })
            put("actions", buildJsonArray { add(buildJsonObject { put("type", "mark_read") }) })
        }
        val f = api.createFilter(filterBody)
        val tested = api.testFilter(buildJsonObject { put("matchType", "all"); put("conditions", filterBody["conditions"]!!) })
        log.append("filter test matched=${tested.matched}; ")
        val ids = api.filters().map { it.id }
        api.reorderFilters(listOf(f.id) + ids.filter { it != f.id })
        api.patchFilter(f.id, buildJsonObject { put("enabled", false) })
        // Forwarding to a new address must require the password.
        val fwd = buildJsonObject { put("actions", buildJsonArray { add(buildJsonObject { put("type", "forward"); put("to", "android-test@example.com") }) }) }
        val denied = runCatching { api.patchFilter(f.id, fwd) }.exceptionOrNull()
        assertTrue("expected passwordRequired, got $denied", denied is ApiException && denied.passwordRequired)
        api.patchFilter(f.id, JsonObject(fwd + ("currentPassword" to JsonPrimitive("Correct-Horse-Battery-92!"))))
        api.deleteFilter(f.id)
        log.append("filters ok (reorder, forward password prompt); ")

        val sig = api.createSignature(buildJsonObject { put("name", "android-test-sig"); put("accountId", jsonNullable(null)); put("html", "<b>t</b>") })
        api.patchSignature(sig.id, buildJsonObject { put("html", "<i>t</i>") })
        api.deleteSignature(sig.id)
        log.append("signatures ok; ")

        log.append("keys=${api.pgpKeys().size}; integrations google.configured=${api.integrations().google.configured}; ")
        log.append("users=${api.users().size}; ai=${api.aiStatus().provider}; sessions=${api.sessions().size} (current=${api.sessions().count { it.current }}); ")
        val dash = api.dashboard(DashboardFilters(currentWeekStart()), weekTzOffset(currentWeekStart()))
        log.append("dashboard received=${dash.totals.received} days=${dash.byDay.size}")
        println("LIVE API: $log")
        api.logout()
    }

    /** Phase 2: drafts, outbox, AI in mail, calendar, contacts, divert log, notifications, push status, bulk actions. */
    @Test
    fun mailEndpoints() = runBlocking {
        assumeTrue(runCatching { Socket("127.0.0.1", 4190).close() }.isSuccess)
        val api = api()
        api.login("admin@aura.test", "Correct-Horse-Battery-92!")
        val log = StringBuilder()

        // Drafts CRUD
        val d = api.createDraft(null, DraftRequest(to = listOf(Address("", "someone@example.com")), subject = "android-test-draft", html = "<p>hi</p>"))
        val d2 = api.updateDraft(d.id, null, DraftRequest(subject = "android-test-draft 2", html = "<p>hello</p>"))
        assertEquals("android-test-draft 2", d2.request.subject)
        assertTrue(api.drafts().any { it.id == d.id })
        api.deleteDraft(d.id)
        log.append("drafts ok; outbox=${api.outbox().size}; ")

        // A real message to exercise AI + calendar on.
        val page = api.threads(mapOf("view" to "unified", "mailbox" to "inbox", "threaded" to true, "limit" to 5))
        log.append("threads=${page.items.size}; ")
        val t = page.items.firstOrNull()
        if (t != null) {
            val detail = api.thread(t.threadId)
            val m = detail.messages.last()
            val sum = api.summarize(if (detail.messages.size > 1) t.threadId else null, m.id)
            log.append("summary=${sum.summary.take(40)}… keyPoints=${sum.keyPoints.size}; ")
            log.append("suggestions=${api.suggestions(m.id).suggestions.size}; ")
            val ev = api.extractEvent(m.id).event
            log.append("event=${ev?.title}; ")
            val ics = api.eventIcs(ev ?: CalendarEventDraft("Test", "2026-10-01T10:00:00Z", "2026-10-01T11:00:00Z"))
            assertTrue(ics.contains("BEGIN:VCALENDAR"))
            val link = api.createCalendarEvent("link", ev ?: CalendarEventDraft("Test", "2026-10-01T10:00:00Z", "2026-10-01T11:00:00Z"))
            assertTrue(link.templateUrl.startsWith("http"))
            // Bulk-style action: set a category, then restore it.
            val before = t.latest.category
            api.act(ActionRequest(action = "categorize", threadIds = listOf(t.threadId), category = if (before == "work") "personal" else "work"))
            api.act(ActionRequest(action = "categorize", threadIds = listOf(t.threadId), category = before))
            log.append("categorize+restore ok; ")
        }
        val draft = api.aiDraft(buildJsonObject { put("mode", "new"); put("instruction", "Invite the team to lunch on Friday"); put("tone", "friendly"); put("length", "short") })
        assertTrue(draft.html.isNotBlank() || draft.text.isNotBlank())
        val rw = api.aiRewrite("i think we should meet tomorow to discus the plan", "fix_grammar")
        val wc = api.writingCheck("i think we should meet tomorow to discus the plan")
        log.append("aiDraft ok (${draft.provider}); rewrite='${rw.text.take(40)}'; writingCheck=${wc.size}; ")
        log.append("autocomplete=${api.autocomplete("a").size}; diverts=${api.diverts().size}; notifications=${api.notifications().size}; ")
        val fcm = api.fcmStatus()
        log.append("fcm configured=${fcm.configured} devices=${fcm.devices}")
        println("LIVE MAIL API: $log")
        api.logout()
    }

    /**
     * Phase 3: Ask AI, contacts, notifications, status and advanced search. Creates and deletes only its own
     * conversation and contact; notifications are only read (read-all / clear would change the test account's data).
     */
    @Test
    fun areaEndpoints() = runBlocking {
        assumeTrue(runCatching { Socket("127.0.0.1", 4190).close() }.isSuccess)
        val api = api()
        api.login("admin@aura.test", "Correct-Horse-Battery-92!")
        val log = StringBuilder()

        // Ask AI: question → follow-up in the same conversation → list/get → delete our own conversation.
        val a1 = api.ask("When did I last receive an email?", null, null)
        assertTrue(a1.answer.isNotBlank())
        val a2 = api.ask("And who was it from?", a1.conversationId, api.accounts().firstOrNull()?.id)
        assertEquals(a1.conversationId, a2.conversationId)
        val conv = api.askConversation(a1.conversationId)
        assertEquals(4, conv.messages.size)
        assertTrue(api.askConversations().any { it.id == a1.conversationId })
        api.deleteAskConversation(a1.conversationId)
        assertTrue(api.askConversations().none { it.id == a1.conversationId })
        log.append("ask ok (${a1.provider}, refs=${a1.references.size}, answer='${a1.answer.take(60).replace('\n', ' ')}…'); ")

        // Contacts: facets + filters, then create → patch → delete our own contact.
        val all = api.contacts(null, null, null, false, "recent")
        log.append("contacts=${all.total} domains=${all.domains.size} tlds=${all.tlds.size}; ")
        all.domains.firstOrNull()?.domain?.let { dom -> assertTrue(api.contacts(null, dom, null, false, "name").contacts.all { it.domain == dom }) }
        api.contacts("a", null, null, true, "frequency")
        val email = "android-phase3-${System.currentTimeMillis()}@example.invalid"
        val created = api.createContact(email, "Android Test", "created by LiveApiTest")
        assertEquals("manual", created.source)
        val patched = api.patchContact(created.id, buildJsonObject { put("name", "Android Test 2"); put("notes", "patched"); put("isFavorite", true) })
        assertEquals("Android Test 2", patched.name)
        assertTrue(patched.isFavorite)
        assertTrue(api.contacts(email, null, null, true, "recent").contacts.any { it.id == created.id })
        api.deleteContact(created.id)
        assertTrue(api.contacts(email, null, null, false, "recent").contacts.none { it.id == created.id })
        log.append("contact create/patch/delete ok; ")

        // Notifications: list only.
        val notes = api.notifications()
        log.append("notifications=${notes.size} unread=${notes.count { !it.isRead }} types=${notes.map { it.type }.toSet()}; ")

        // Status + check now.
        val statuses = api.statuses()
        statuses.firstOrNull()?.let { s ->
            val checked = api.checkStatus(s.accountId)
            assertEquals(s.accountId, checked.accountId)
            log.append("status imap=${checked.imap.state} smtp=${checked.smtp.state} latency=${checked.imap.latencyMs}; ")
        }

        // Advanced search: filters, scopes and cursor pagination.
        val base = com.auramail.app.ui.search.SearchFilters()
        val first = api.accounts().first()
        val paged = base.copy(scope = "account", accountId = first.id, unread = true)
        val r1 = api.search(paged.toQuery("", null).plus("limit" to 2))
        log.append("search total=${r1.total} took=${r1.tookMs}ms cursor=${r1.nextCursor != null}; ")
        r1.nextCursor?.let { cur ->
            val r2 = api.search(paged.toQuery("", cur).plus("limit" to 2))
            assertTrue(r2.items.isNotEmpty() && r2.items.none { n -> r1.items.any { it.id == n.id } })
            log.append("page2=${r2.items.size}; ")
        }
        val acct = api.accounts().firstOrNull()
        if (acct != null) {
            val scoped = api.search(base.copy(scope = "account", accountId = acct.id, unread = true, hasAttachment = false).toQuery("", null))
            assertTrue(scoped.items.all { it.accountId == acct.id && !it.seen })
            val folder = api.folders().firstOrNull { it.accountId == acct.id && it.specialUse == "inbox" }
            if (folder != null) {
                val inFolder = api.search(base.copy(scope = "folder", accountId = acct.id, folderId = folder.id, after = "2000-01-01", before = "2100-01-01", category = "primary").toQuery("", null))
                assertTrue(inFolder.items.all { it.folderId == folder.id })
                log.append("scoped=${scoped.total} folder=${inFolder.total}; ")
            }
        }
        val from = api.search(base.copy(from = "a", hasAttachment = true).toQuery("", null))
        log.append("from+attachment=${from.total}")
        println("LIVE AREAS API: $log")
        api.logout()
    }
}
