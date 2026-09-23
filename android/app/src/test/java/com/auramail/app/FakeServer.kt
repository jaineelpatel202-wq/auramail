package com.auramail.app

import com.auramail.app.data.AIStatus
import com.auramail.app.data.Account
import com.auramail.app.data.AccountStatus
import com.auramail.app.data.Address
import com.auramail.app.data.AppJson
import com.auramail.app.data.AttachmentMeta
import com.auramail.app.data.DropboxIntegration
import com.auramail.app.data.FilterAction
import com.auramail.app.data.FilterCondition
import com.auramail.app.data.Folder
import com.auramail.app.data.ImapStatus
import com.auramail.app.data.IntegrationsState
import com.auramail.app.data.Label
import com.auramail.app.data.MailFilter
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.MessageSummary
import com.auramail.app.data.OAuthConfig
import com.auramail.app.data.OAuthIntegration
import com.auramail.app.data.Page
import com.auramail.app.data.PgpKey
import com.auramail.app.data.PresetEndpoint
import com.auramail.app.data.ProviderPreset
import com.auramail.app.data.ServerEndpoint
import com.auramail.app.data.Signature
import com.auramail.app.data.SmtpStatus
import com.auramail.app.data.SyncStatus
import com.auramail.app.data.ThreadDetail
import com.auramail.app.data.ThreadSummary
import com.auramail.app.data.User
import kotlinx.serialization.encodeToString
import okhttp3.Request

/** Canned API responses for screenshot tests — realistic data, no network. */
object FakeServer {
    private val now = System.currentTimeMillis()
    private const val H = 3_600_000L

    val me = User("u1", "Jaineel Patel", "jaineel@aura.test", "admin", createdAt = now - 200 * 24 * H, lastLoginAt = now - 2 * H)
    val accounts = listOf(
        Account("a1", "jaineel@gmail.com", "Personal", "#0a84ff", "gmail", sortOrder = 0, imap = ServerEndpoint("imap.gmail.com", 993, true, "jaineel@gmail.com"), smtp = ServerEndpoint("smtp.gmail.com", 465, true, "jaineel@gmail.com"), lastSyncAt = now - 300_000),
        Account("a2", "jaineel@studio.dev", "Work", "#bf5af2", "fastmail", sortOrder = 1, syncDays = 365, saveCopyToSent = "always", imap = ServerEndpoint("imap.fastmail.com", 993, true, "jaineel@studio.dev"), smtp = ServerEndpoint("smtp.fastmail.com", 465, true, "jaineel@studio.dev"), lastSyncAt = now - 60_000),
    )
    val folders = listOf(
        Folder("f1", "a1", "Inbox", "INBOX", "/", null, 0, "inbox", 12, 840),
        Folder("f2", "a1", "Sent", "[Gmail]/Sent Mail", "/", null, 0, "sent", 0, 320),
        Folder("f3", "a1", "Drafts", "[Gmail]/Drafts", "/", null, 0, "drafts", 0, 2),
        Folder("f4", "a1", "Clients", "Clients", "/", null, 0, null, 3, 120),
        Folder("f5", "a1", "Acme", "Clients/Acme", "/", "f4", 1, null, 2, 64),
        Folder("f6", "a1", "Trash", "[Gmail]/Trash", "/", null, 0, "trash", 0, 45),
        Folder("f7", "a2", "Inbox", "INBOX", ".", null, 0, "inbox", 4, 210),
        Folder("f8", "a2", "Archive", "Archive", ".", null, 0, "archive", 0, 1900),
        Folder("f9", "a2", "Junk", "Junk", ".", null, 0, "junk", 1, 9),
    )
    val labels = listOf(
        Label("l1", "Invoices", "emerald", 0, 2),
        Label("l2", "Travel", "teal", 1, 0),
        Label("l3", "Important", "rose", 2, 1),
    )
    val signatures = listOf(
        Signature("s1", null, "Default", "<b>Jaineel Patel</b><br>Founder · AuraMail", isDefaultNew = true, isDefaultReply = true),
        Signature("s2", "a2", "Work — full", "<table><tr><td><strong>Jaineel Patel</strong><br>Studio</td></tr></table>"),
    )

    private fun msg(id: String, from: Address, subject: String, snippet: String, ago: Long, seen: Boolean, acct: String = "a1", labels: List<String> = emptyList(), att: Boolean = false, flagged: Boolean = false) =
        MessageSummary(id, acct, "f1", "t$id", subject, from, listOf(Address("Jaineel", "jaineel@gmail.com")), emptyList(), snippet, now - ago, seen, flagged, hasAttachments = att, labelIds = labels)

    val threads = listOf(
        ThreadSummary("t1", msg("1", Address("Maya Chen", "maya@acme.co"), "Q3 roadmap review — notes and next steps", "Thanks everyone for joining. I've attached the slides and a summary of what we agreed on for the launch window…", 20 * 60_000, false, labels = listOf("l3"), att = true), 3, 1, true, false, listOf(Address("Maya Chen", "maya@acme.co"), Address("Leo", "leo@acme.co")), lastDate = now - 20 * 60_000, labelIds = listOf("l3")),
        ThreadSummary("t2", msg("2", Address("Stripe", "receipts@stripe.com"), "Your receipt from Linear #2291-4410", "Amount paid $96.00 · Date paid Sep 18, 2026 · Payment method Visa ending 4242", 2 * H, false, acct = "a2", labels = listOf("l1")), 1, 1, false, false, listOf(Address("Stripe", "receipts@stripe.com")), lastDate = now - 2 * H, labelIds = listOf("l1")),
        ThreadSummary("t3", msg("3", Address("Lufthansa", "online@booking.lufthansa.com"), "Your flight to Lisbon is confirmed", "Booking reference K7Q2MX · Frankfurt → Lisbon · Thu 25 Sep, 09:40", 5 * H, true, labels = listOf("l2"), flagged = true), 1, 0, false, true, listOf(Address("Lufthansa", "online@booking.lufthansa.com")), lastDate = now - 5 * H, labelIds = listOf("l2")),
        ThreadSummary("t4", msg("4", Address("Sam Rivera", "sam@studio.dev"), "Re: Design review for the glass theme", "Love the new backdrop! One thought on contrast in dark mode — can we bump the secondary text a notch?", 26 * H, true, acct = "a2"), 4, 0, false, false, listOf(Address("Sam Rivera", "sam@studio.dev"), Address("Ana", "ana@studio.dev")), isFollowUp = true, lastDate = now - 26 * H),
        ThreadSummary("t5", msg("5", Address("GitHub", "noreply@github.com"), "[auramail] Pull request #412 merged", "jaineel merged 3 commits into main from feature/native-parity", 50 * H, true), 1, 0, false, false, listOf(Address("GitHub", "noreply@github.com")), lastDate = now - 50 * H),
        ThreadSummary("t6", msg("6", Address("Priya Nair", "priya@gmail.com"), "Dinner on Saturday?", "Hey! Are you free this weekend? There's a new place near the river we should try.", 80 * H, true), 2, 0, false, false, listOf(Address("Priya Nair", "priya@gmail.com")), lastDate = now - 80 * H),
    )

    val filters = listOf(
        MailFilter("r1", "Acme invoices", "a1", true, 0, "all", listOf(FilterCondition("sender_domain", "equals", "acme.co"), FilterCondition("subject", "contains", "invoice")), listOf(FilterAction("move", folderId = "f5"), FilterAction("mark_read")), false, 42, now - 3 * H),
        MailFilter("r2", "Newsletters", null, true, 1, "any", listOf(FilterCondition("body", "contains", "unsubscribe")), listOf(FilterAction("categorize", category = "promotions")), true, 318, now - 26 * H),
        MailFilter("r3", "Has attachment", null, false, 2, "all", listOf(FilterCondition("has_attachment", "is_true", "")), listOf(FilterAction("flag")), false, 0, null),
    )

    val gemma = com.auramail.app.data.GemmaStatus(
        com.auramail.app.data.GemmaRuntime(true, true),
        listOf(
            com.auramail.app.data.GemmaModelInfo("gemma3-1b", "Gemma 3 1B", "chat", 806, 1400, true, true),
            com.auramail.app.data.GemmaModelInfo("gemma4-e2b", "Gemma 4 E2B", "chat", 3100, 5200, false, false),
            com.auramail.app.data.GemmaModelInfo("embeddinggemma-300m", "EmbeddingGemma 300M", "embed", 330, 600, false, true, com.auramail.app.data.GemmaDownload("downloading", 139_000_000, 330_000_000)),
        ),
        running = true, loaded = listOf("gemma3-1b"), totalMemoryMB = 4096,
    )
    val auraMemory = com.auramail.app.data.AuraMemory(
        listOf(
            com.auramail.app.data.AuraNote("n1", "My office is at 12 Rosa-Luxemburg-Str., Berlin", null, now - 3 * 24 * H),
            com.auramail.app.data.AuraNote("n2", "Sign work mail as “Jaineel — Studio”", "a2", now - 24 * H),
        ),
        listOf(
            com.auramail.app.data.AuraLesson("l1", "a1", "Q3 roadmap review", "Maya Chen", "Thanks, Maya — looks great. I’ll send notes on the launch window by Friday.", "gemma:gemma3-1b", now - 5 * H),
        ),
        com.auramail.app.data.AuraStats(2, 1, 412, 980),
    )

    val routes: Map<String, () -> String> = mapOf(
        "/api/auth/state" to { AppJson.encodeToString(com.auramail.app.data.AuthState(false, me)) },
        "/api/accounts" to { AppJson.encodeToString(served) },
        "/api/folders" to { AppJson.encodeToString(folders) },
        "/api/labels" to { AppJson.encodeToString(labels) },
        "/api/signatures" to { AppJson.encodeToString(signatures) },
        "/api/messages" to { AppJson.encodeToString(Page(threads, null, threads.size)) },
        "/api/filters" to { AppJson.encodeToString(filters) },
        "/api/status" to {
            AppJson.encodeToString(listOf(
                AccountStatus("a1", "jaineel@gmail.com", "Personal", "#0a84ff", ImapStatus("idle", "imap.gmail.com", now - 3 * H, null, 84, true, now - 4 * 60_000), SmtpStatus("ok", "smtp.gmail.com", now - H, null, 212), SyncStatus(lastSyncAt = now - 300_000, nextSyncAt = now + 10 * 60_000, messagesStored = 1331, folderCount = 6)),
                AccountStatus("a2", "jaineel@studio.dev", "Work", "#bf5af2", ImapStatus("syncing", "imap.fastmail.com", now - 60_000, null, 131, true), SmtpStatus("error", "smtp.fastmail.com", now - 2 * H, "535 Authentication failed: app password revoked", 390), SyncStatus(lastSyncAt = now - 26 * H, inProgress = true, progress = com.auramail.app.data.SyncProgress(640, 1000, "Archive"), messagesStored = 2104, folderCount = 3)),
            ))
        },
        "/api/accounts/presets" to {
            AppJson.encodeToString(listOf(
                ProviderPreset("gmail", "Gmail / Google Workspace", PresetEndpoint("imap.gmail.com", 993, true), PresetEndpoint("smtp.gmail.com", 465, true), "Use an App Password (Google Account → Security → 2-Step Verification → App passwords). Gmail saves sent mail automatically."),
                ProviderPreset("outlook", "Outlook / Microsoft 365", PresetEndpoint("outlook.office365.com", 993, true), PresetEndpoint("smtp.office365.com", 587, false), "IMAP must be enabled for the mailbox. Accounts with MFA need an app password."),
                ProviderPreset("yahoo", "Yahoo Mail", PresetEndpoint("imap.mail.yahoo.com", 993, true), PresetEndpoint("smtp.mail.yahoo.com", 465, true)),
                ProviderPreset("icloud", "iCloud Mail", PresetEndpoint("imap.mail.me.com", 993, true), PresetEndpoint("smtp.mail.me.com", 587, false)),
                ProviderPreset("zoho", "Zoho Mail", PresetEndpoint("imap.zoho.com", 993, true), PresetEndpoint("smtp.zoho.com", 465, true)),
                ProviderPreset("fastmail", "Fastmail", PresetEndpoint("imap.fastmail.com", 993, true), PresetEndpoint("smtp.fastmail.com", 465, true)),
                ProviderPreset("gmx", "GMX", PresetEndpoint("imap.gmx.com", 993, true), PresetEndpoint("mail.gmx.com", 587, false)),
                ProviderPreset("custom", "Other IMAP / SMTP", PresetEndpoint("", 993, true), PresetEndpoint("", 465, true)),
            ))
        },
        "/api/security/keys" to {
            AppJson.encodeToString(listOf(
                PgpKey("k1", "own", "jaineel@gmail.com", "Jaineel Patel", "8F3A1C2D9E7B6A5F4C3D2E1F0A9B8C7D6E5F4A3B", "ed25519", true, "a1", now - 90 * 24 * H, null),
                PgpKey("k2", "contact", "maya@acme.co", "Maya Chen", "1A2B3C4D5E6F7A8B9C0D1E2F3A4B5C6D7E8F9A0B", "rsa4096", false, null, now - 10 * 24 * H, now + 300 * 24 * H),
            ))
        },
        "/api/integrations" to { AppJson.encodeToString(IntegrationsState(OAuthIntegration(true, true, "jaineel@gmail.com", listOf("https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/drive.file", "email")), OAuthIntegration(false, false), DropboxIntegration(false))) },
        "/api/integrations/microsoft/config" to { AppJson.encodeToString(OAuthConfig(false, null, "common", "https://mail.example.com/api/integrations/microsoft/callback")) },
        "/api/integrations/google/config" to { AppJson.encodeToString(OAuthConfig(true, "1234-abc.apps.googleusercontent.com", null, "https://mail.example.com/api/integrations/google/callback")) },
        "/api/users" to {
            AppJson.encodeToString(listOf(me, User("u2", "Sam Rivera", "sam@studio.dev", "user", false, now - 50 * 24 * H, now - 30 * H), User("u3", "Guest Tester", "guest@studio.dev", "user", true, now - 10 * 24 * H, null)))
        },
        "/api/ai/status" to { AppJson.encodeToString(AIStatus("local", true, "aura-local-1", false, emptyList(), 128, null, gemma, com.auramail.app.data.AuraStats(2, 3, 412, 980))) },
        "/api/ai/aura" to { AppJson.encodeToString(auraMemory) },
        "/api/dashboard/overview" to { DashboardFixture.json(now) },
        "/api/notifications" to {
            AppJson.encodeToString(listOf(
                com.auramail.app.data.AppNotification("n1", "new_mail", "Maya Chen", "Q3 roadmap review — notes and next steps\nThanks everyone for joining.", "1", "t1", "a1", createdAt = now - 60_000),
                com.auramail.app.data.AppNotification("n3", "calendar", "Event found: Q3 launch review", "From “Q3 roadmap review” — Maya Chen", "1", "t1", "a1", com.auramail.app.data.CalendarEventDraft("Q3 launch review", "2026-09-24T15:00:00+02:00", "2026-09-24T16:00:00+02:00", false, "Room 4B · Berlin office"), createdAt = now - 20 * 60_000),
                com.auramail.app.data.AppNotification("n2", "send_failed", "Couldn’t send “Invoice #42”", "SMTP said: mailbox unavailable", null, null, "a2", createdAt = now - 3 * H),
                com.auramail.app.data.AppNotification("n4", "system", "Sync finished for jaineel@studio.dev", "2,104 messages in 3 folders.", isRead = true, createdAt = now - 26 * H),
            ))
        },
        "/api/contacts" to {
            val c = { id: String, email: String, name: String, sent: Int, recv: Int, first: Long, last: Long, fav: Boolean, accts: List<String>, notes: String, src: String ->
                com.auramail.app.data.Contact(id, email, name, email.substringAfter('@'), email.substringAfterLast('.'), sent, recv, now - first, now - last, fav, accts, notes, src)
            }
            AppJson.encodeToString(com.auramail.app.data.ContactsResponse(
                listOf(
                    c("c1", "maya@acme.co", "Maya Chen", 12, 40, 300 * 24 * H, 20 * 60_000, true, listOf("a1"), "Product lead at Acme. Prefers calls on Tuesdays.", "auto"),
                    c("c2", "sam@studio.dev", "Sam Rivera", 31, 28, 120 * 24 * H, 26 * H, true, listOf("a2"), "", "auto"),
                    c("c3", "priya@gmail.com", "Priya Nair", 6, 9, 90 * 24 * H, 80 * H, false, listOf("a1"), "", "auto"),
                    c("c4", "leo@acme.co", "Leo Park", 3, 11, 60 * 24 * H, 3 * H, false, listOf("a1"), "", "auto"),
                    c("c5", "books@accountant.example", "Hartmann Accounting", 14, 2, 400 * 24 * H, 2 * H, false, listOf("a1", "a2"), "Send receipts monthly.", "manual"),
                    c("c6", "receipts@stripe.com", "Stripe", 0, 22, 500 * 24 * H, 2 * H, false, listOf("a2"), "", "auto"),
                ),
                listOf(com.auramail.app.data.Facet(domain = "acme.co", count = 2), com.auramail.app.data.Facet(domain = "studio.dev", count = 1), com.auramail.app.data.Facet(domain = "gmail.com", count = 1)),
                listOf(com.auramail.app.data.Facet(tld = "co", count = 2), com.auramail.app.data.Facet(tld = "dev", count = 1), com.auramail.app.data.Facet(tld = "com", count = 2), com.auramail.app.data.Facet(tld = "example", count = 1)),
                6,
            ))
        },
        "/api/search" to {
            AppJson.encodeToString(com.auramail.app.data.SearchResponse(threads.map { it.latest }.take(4), 37, "cursor-2", 18.4))
        },
        "/api/ai/conversations" to {
            AppJson.encodeToString(listOf(
                com.auramail.app.data.AskConversation("c1", "When is the Lisbon flight?", listOf(com.auramail.app.data.AskMessage("user", "When is the Lisbon flight?", createdAt = now - H)), now - H),
                com.auramail.app.data.AskConversation("c2", "Invoices from Stripe this month", emptyList(), now - 30 * H),
            ))
        },
        "/api/ai/conversations/c1" to {
            val ref = com.auramail.app.data.AskReference("3", "t3", "a1", "Your flight to Lisbon is confirmed", Address("Lufthansa", "online@booking.lufthansa.com"), now - 5 * H, "Booking reference K7Q2MX · Frankfurt → Lisbon · Thu 25 Sep, 09:40")
            AppJson.encodeToString(com.auramail.app.data.AskConversation("c1", "When is the Lisbon flight?", listOf(
                com.auramail.app.data.AskMessage("user", "When is the Lisbon flight?", createdAt = now - H),
                com.auramail.app.data.AskMessage(
                    "assistant",
                    "### Your Lisbon flight\n\nYour flight is on **Thursday 25 September** at **09:40** from Frankfurt.\n\n- Booking reference: `K7Q2MX`\n- Route: Frankfurt → Lisbon\n- Airline: Lufthansa\n\nManage it at https://www.lufthansa.com.",
                    listOf(ref), now - H + 4_000,
                ),
            ), now - H))
        },
        "/api/ai/suggestions" to {
            AppJson.encodeToString(com.auramail.app.data.AISuggestionsResponse(listOf(
                com.auramail.app.data.ReplySuggestion("s1", "Thanks, looks great!", "Thanks, Maya — looks great. See you Thursday.", "learned"),
                com.auramail.app.data.ReplySuggestion("s2", "I’ll review the slides", "Thanks! I’ll review the slides and send notes by Friday.", "ai"),
                com.auramail.app.data.ReplySuggestion("s3", "Can we move it?", "Could we move the review to next week?", "quick"),
            )))
        },
        "/api/ai/summarize" to {
            AppJson.encodeToString(com.auramail.app.data.AISummary("Maya shared the Q3 roadmap slides and a summary of the launch window agreed in the review.", listOf("Launch moves to Oct 14", "Leo owns the migration plan"), listOf("Review the slides", "Send feedback by Friday")))
        },
        "/api/ai/extract-event" to {
            AppJson.encodeToString(com.auramail.app.data.ExtractEventResponse(com.auramail.app.data.CalendarEventDraft("Q3 launch review", "2026-09-24T15:00:00+02:00", "2026-09-24T16:00:00+02:00", false, "Room 4B · Berlin office")))
        },
        "/api/drafts" to {
            AppJson.encodeToString(listOf(com.auramail.app.data.Draft("d1", "a1", com.auramail.app.data.DraftRequest("a1", listOf(com.auramail.app.data.Address("Priya Nair", "priya@gmail.com")), subject = "Re: Dinner on Saturday?", html = "<p>Saturday works! How about 7?</p>"), now - 20 * 60_000)))
        },
        "/api/send/outbox" to {
            AppJson.encodeToString(listOf(
                com.auramail.app.data.OutboxItem("o1", "a1", "queued", now + 8_000, "Re: Q3 roadmap review", listOf(com.auramail.app.data.Address("Maya Chen", "maya@acme.co")), createdAt = now - 2_000),
                com.auramail.app.data.OutboxItem("o2", "a2", "failed", now - 3 * H, "Invoice #42", listOf(com.auramail.app.data.Address("", "billing@example.com")), "550 5.1.1 Mailbox unavailable", now - 3 * H),
                com.auramail.app.data.OutboxItem("o3", "a1", "sent", now - 5 * H, "Dinner on Saturday?", listOf(com.auramail.app.data.Address("Priya Nair", "priya@gmail.com")), createdAt = now - 5 * H),
            ))
        },
        "/api/filters/diverts" to {
            AppJson.encodeToString(listOf(
                com.auramail.app.data.DivertLogEntry("v1", "r4", "Forward invoices to accountant", "m9", "t2", "a2", com.auramail.app.data.Address("Stripe", "receipts@stripe.com"), "Your receipt from Linear #2291-4410", "books@accountant.example", "sent", null, now - 2 * H, now - 2 * H + 4_000),
                com.auramail.app.data.DivertLogEntry("v2", "r4", "Forward invoices to accountant", null, null, "a2", com.auramail.app.data.Address("AWS", "billing@aws.example"), "Invoice for August", "books@accountant.example", "failed", "SMTP: 421 Try again later", now - 26 * H, null),
                com.auramail.app.data.DivertLogEntry("v3", "r4", "Forward invoices to accountant", "m7", "t7", "a2", com.auramail.app.data.Address("Figma", "billing@figma.com"), "Receipt #88120", "books@accountant.example", "skipped", "Loop protection: the message came from a forwarding address", now - 50 * H, null),
            ))
        },
        "/api/calendar/meetings" to { AppJson.encodeToString(meetings) },
        "/api/calendar/entries" to { AppJson.encodeToString(calendarEntries) },
        "/api/push/fcm/status" to { AppJson.encodeToString(com.auramail.app.data.FcmStatus(true, 2, "auramail-demo", "settings")) },
        "/api/contacts/autocomplete" to { AppJson.encodeToString(listOf(com.auramail.app.data.Contact("c1", "maya@acme.co", "Maya Chen", sentCount = 12, receivedCount = 40))) },
        "/api/auth/sessions" to {
            AppJson.encodeToString(listOf(
                com.auramail.app.data.DeviceSession("a1b2c3d4e5f6a1b2c3d4e5f6", "AuraMail for Android", now - 20 * 24 * H, now - 60_000, true),
                com.auramail.app.data.DeviceSession("b1b2c3d4e5f6a1b2c3d4e5f6", "Safari on macOS", now - 40 * 24 * H, now - 3 * H, false),
                com.auramail.app.data.DeviceSession("c1b2c3d4e5f6a1b2c3d4e5f6", "Chrome on Windows", now - 90 * 24 * H, now - 12 * 24 * H, false),
            ))
        },
    )

    fun thread(id: String): String = AppJson.encodeToString(
        ThreadDetail(id, "Q3 roadmap review — notes and next steps", listOf(
            MessageDetail("m1", "a1", "f1", id, "Q3 roadmap review", Address("Maya Chen", "maya@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 26 * H, snippet = "Kicking off the review…", html = "<p>Kicking off the review.</p>"),
            MessageDetail("m2", "a1", "f1", id, "Q3 roadmap review", Address("Leo Park", "leo@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 3 * H, snippet = "Looks good to me.", html = "<p>Looks good to me.</p>"),
            MessageDetail("m3", "a1", "f1", id, "Q3 roadmap review", Address("Maya Chen", "maya@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 20 * 60_000, seen = false, snippet = "Thanks everyone…", isFollowUp = true, html = "<p>Thanks everyone for joining.</p><div class=\"gmail_quote\">On Tue, Leo wrote:<blockquote>Looks good to me.</blockquote></div>", attachments = listOf(AttachmentMeta("att1", "Q3-roadmap.pdf", "application/pdf", 482_000))),
        )),
    )

    /** What GET /api/accounts answers. Tests that seed a different set of accounts point this at theirs. */
    var served: List<Account> = accounts

    /* ───────── Mailbox sign-in (Google / Microsoft) ───────── */

    /** A mailbox linked with "Continue with Google" — no password, so the UI offers Reconnect instead. */
    val googleAccount = Account(
        "a3", "j.patel@nhs.net", "NHSmail", "#30d158", "outlook", sortOrder = 2,
        oauthProvider = "microsoft", oauthConnectedAt = now - 9 * 24 * H,
        imap = ServerEndpoint("outlook.office365.com", 993, true, "j.patel@nhs.net"),
        smtp = ServerEndpoint("smtp.office365.com", 587, false, "j.patel@nhs.net"),
        lastSyncAt = now - 120_000,
    )
    val revokedAccount = Account(
        "a4", "jaineel@gmail.com", "Personal", "#0a84ff", "gmail", sortOrder = 3,
        oauthProvider = "google", needsReconnect = true, oauthConnectedAt = now - 120 * 24 * H,
        imap = ServerEndpoint("imap.gmail.com", 993, true, "jaineel@gmail.com"),
        smtp = ServerEndpoint("smtp.gmail.com", 465, true, "jaineel@gmail.com"),
        lastSyncAt = now - 30 * H,
    )

    val meetings = listOf(
        com.auramail.app.data.Meeting(
            "mt1", "a1", "uid-1", "Q3 launch review", now + 26 * H, now + 27 * H,
            attendees = listOf(com.auramail.app.data.MeetingAttendee("a.clinician@nhs.net", "A Clinician"), com.auramail.app.data.MeetingAttendee("jane@nhs.net")),
            organizer = Address("Jaineel Patel", "jaineel@gmail.com"), location = "Room 4B", createdAt = now - 2 * H, updatedAt = now - 2 * H,
        ),
        com.auramail.app.data.Meeting(
            "mt2", "a2", "uid-2", "Design sync", now - 50 * H, now - 49 * H,
            attendees = listOf(com.auramail.app.data.MeetingAttendee("sam@studio.dev", "Sam Rivera")),
            organizer = Address("Jaineel Patel", "jaineel@studio.dev"), status = "cancelled", sequence = 1, createdAt = now - 80 * H, updatedAt = now - 60 * H,
        ),
    )

    /* ───────── Calendar: invitations from mail + meetings organised here ───────── */

    /** Midnight today in the JVM's zone, so fixtures always land on the day the test is running. */
    private val todayStart: Long =
        java.time.LocalDate.now().atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()

    private fun todayAt(hour: Int) = todayStart + hour * H

    private fun attendee(email: String, name: String? = null, status: String? = null) =
        com.auramail.app.data.CalendarAttendee(email, name, status)

    /**
     * Four entries land on today (so the grid shows "+1 more") and one on tomorrow. `ce1` is an invitation this
     * mailbox can still answer — the RSVP test taps Accept on it.
     */
    val calendarEntries = listOf(
        com.auramail.app.data.CalendarEntry(
            "ce1", "invite", "a1", "uid-inv-1", "Q3 launch review", todayAt(15), todayAt(16),
            location = "Room 4B · Berlin office",
            description = "Agenda: launch window, migration plan, owners.",
            organizer = Address("Maya Chen", "maya@acme.co"),
            attendees = listOf(attendee("maya@acme.co", "Maya Chen", "accepted"), attendee("jaineel@gmail.com", "Jaineel Patel", "needs-action")),
            messageId = "1", canRsvp = true,
        ),
        com.auramail.app.data.CalendarEntry(
            "ce2", "meeting", "a1", "uid-mt-1", "Ward round handover", todayAt(9), todayAt(10),
            location = "Teams",
            organizer = Address("Jaineel Patel", "jaineel@gmail.com"),
            attendees = listOf(attendee("a.clinician@nhs.net", "A Clinician")),
        ),
        com.auramail.app.data.CalendarEntry(
            "ce3", "invite", "a2", "uid-inv-2", "Design sync", todayAt(11), todayAt(12),
            organizer = Address("Sam Rivera", "sam@studio.dev"),
            attendees = listOf(attendee("sam@studio.dev", "Sam Rivera")),
            status = "cancelled", messageId = "4",
        ),
        // Spans three days, so it appears on each of them in the grid.
        com.auramail.app.data.CalendarEntry(
            "ce4", "invite", "a1", "uid-inv-3", "Lisbon conference", todayStart, todayStart + 3 * 24 * H,
            allDay = true, location = "Lisbon",
            organizer = Address("Lufthansa Events", "events@example.com"),
            recurring = true, rsvp = "tentative", messageId = "3", canRsvp = true,
        ),
        com.auramail.app.data.CalendarEntry(
            "ce5", "invite", "a2", "uid-inv-4", "Invoice call", todayStart + 24 * H + 10 * H, todayStart + 24 * H + 11 * H,
            organizer = Address("Hartmann Accounting", "books@accountant.example"),
            rsvp = "accepted", messageId = "2", canRsvp = true,
        ),
    )

    /** Bodies of every non-GET request the app made, keyed by path. Tests assert on what was actually sent. */
    val sent: MutableMap<String, String> = java.util.concurrent.ConcurrentHashMap()

    private fun bodyOf(req: Request): String = runCatching {
        val buffer = okio.Buffer()
        req.body?.writeTo(buffer)
        buffer.readUtf8()
    }.getOrDefault("")

    /** Splits a pasted attendee list exactly like the server does, so the response mirrors a real one. */
    private fun splitAttendees(raw: List<String>): List<com.auramail.app.data.MeetingAttendee> =
        raw.flatMap { item ->
            item.split(',', ';', '\n', '\r', '\t').map { it.trim() }.filter { it.isNotEmpty() }.flatMap { piece ->
                val angle = Regex("^(.*?)<([^>]+)>$").find(piece)
                if (angle != null) listOf(com.auramail.app.data.MeetingAttendee(angle.groupValues[2].trim(), angle.groupValues[1].trim().ifBlank { null }))
                else piece.split(' ').filter { it.contains('@') }.map { com.auramail.app.data.MeetingAttendee(it) }
            }
        }.distinctBy { it.email.lowercase() }

    private fun meetingResponse(body: String): String {
        val json = runCatching { AppJson.parseToJsonElement(body) as kotlinx.serialization.json.JsonObject }.getOrNull()
        fun str(key: String) = (json?.get(key) as? kotlinx.serialization.json.JsonPrimitive)?.content.orEmpty()
        val raw = (json?.get("attendees") as? kotlinx.serialization.json.JsonArray).orEmpty().map { (it as kotlinx.serialization.json.JsonPrimitive).content }
        val minutes = (json?.get("durationMinutes") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toIntOrNull() ?: 30
        val start = runCatching { java.time.Instant.parse(str("start")).toEpochMilli() }.getOrDefault(now)
        return AppJson.encodeToString(
            com.auramail.app.data.MeetingResponse(
                com.auramail.app.data.Meeting(
                    "mt-new", str("accountId"), "uid-new", str("title"), start, start + minutes * 60_000L,
                    attendees = splitAttendees(raw), organizer = Address("Jaineel Patel", "jaineel@gmail.com"),
                    createdAt = now, updatedAt = now,
                ),
                outboxId = "o9", sendAt = now,
            ),
        )
    }

    /** Routes that only answer non-GET requests (a POST to a path the GET map also serves). */
    private val postRoutes: Map<String, (String) -> String> = mapOf(
        "/api/accounts/oauth/start" to { _ -> "{\"url\":\"https://login.example.com/consent?state=fake\"}" },
        "/api/calendar/meetings" to ::meetingResponse,
    )

    fun respond(req: Request): Pair<Int, String>? {
        val path = req.url.encodedPath
        if (req.method != "GET") {
            val body = bodyOf(req)
            sent[path] = body
            postRoutes[path]?.let { return 200 to it(body) }
            // POST /api/accounts/{id}/reconnect → the consent URL for that mailbox.
            if (path.endsWith("/reconnect")) return 200 to "{\"url\":\"https://login.example.com/consent?state=fake\",\"email\":\"jaineel@gmail.com\"}"
            // POST /api/calendar/entries/{id}/rsvp → the entry with the answer recorded, exactly like the server.
            if (path.startsWith("/api/calendar/entries/") && path.endsWith("/rsvp")) {
                val id = path.removePrefix("/api/calendar/entries/").removeSuffix("/rsvp")
                val answer = runCatching {
                    ((AppJson.parseToJsonElement(body) as kotlinx.serialization.json.JsonObject)["response"] as kotlinx.serialization.json.JsonPrimitive).content
                }.getOrDefault("accepted")
                val entry = calendarEntries.firstOrNull { it.id == id } ?: calendarEntries[0]
                return 200 to AppJson.encodeToString(entry.copy(rsvp = answer))
            }
            if (path.startsWith("/api/calendar/meetings/") && path.endsWith("/cancel")) {
                val id = path.removePrefix("/api/calendar/meetings/").removeSuffix("/cancel")
                val m = meetings.firstOrNull { it.id == id } ?: meetings[0]
                return 200 to AppJson.encodeToString(com.auramail.app.data.MeetingResponse(m.copy(status = "cancelled", sequence = m.sequence + 1), outboxId = "o10"))
            }
        }
        if (path.startsWith("/api/threads/")) return 200 to thread(path.substringAfterLast('/'))
        // GET /api/calendar/entries/{id} → one entry.
        if (path.startsWith("/api/calendar/entries/")) {
            val id = path.substringAfterLast('/')
            return 200 to AppJson.encodeToString(calendarEntries.firstOrNull { it.id == id } ?: calendarEntries[0])
        }
        routes[path]?.let { return 200 to it() }
        if (req.method != "GET") return 200 to "{\"ok\":true}"
        return 404 to "{\"error\":\"Not found in fake server: $path\"}"
    }
}
