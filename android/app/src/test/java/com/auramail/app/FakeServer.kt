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

    val routes: Map<String, () -> String> = mapOf(
        "/api/auth/state" to { AppJson.encodeToString(com.auramail.app.data.AuthState(false, me)) },
        "/api/accounts" to { AppJson.encodeToString(accounts) },
        "/api/folders" to { AppJson.encodeToString(folders) },
        "/api/labels" to { AppJson.encodeToString(labels) },
        "/api/signatures" to { AppJson.encodeToString(signatures) },
        "/api/messages" to { AppJson.encodeToString(Page(threads, null, threads.size)) },
        "/api/filters" to { AppJson.encodeToString(filters) },
        "/api/status" to {
            AppJson.encodeToString(listOf(
                AccountStatus("a1", "jaineel@gmail.com", ImapStatus("idle", "imap.gmail.com", idleSupported = true), SmtpStatus("ok"), SyncStatus(lastSyncAt = now - 300_000, messagesStored = 1331, folderCount = 6)),
                AccountStatus("a2", "jaineel@studio.dev", ImapStatus("syncing", "imap.fastmail.com"), SmtpStatus("ok"), SyncStatus(inProgress = true, progress = com.auramail.app.data.SyncProgress(640, 1000, "Archive"))),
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
        "/api/ai/status" to { AppJson.encodeToString(AIStatus("local", true, "aura-local-1", false, emptyList(), 128, null)) },
        "/api/dashboard/overview" to { DashboardFixture.json(now) },
    )

    fun thread(id: String): String = AppJson.encodeToString(
        ThreadDetail(id, "Q3 roadmap review — notes and next steps", listOf(
            MessageDetail("m1", "a1", "f1", id, "Q3 roadmap review", Address("Maya Chen", "maya@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 26 * H, snippet = "Kicking off the review…", html = "<p>Kicking off the review.</p>"),
            MessageDetail("m2", "a1", "f1", id, "Q3 roadmap review", Address("Leo Park", "leo@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 3 * H, snippet = "Looks good to me.", html = "<p>Looks good to me.</p>"),
            MessageDetail("m3", "a1", "f1", id, "Q3 roadmap review", Address("Maya Chen", "maya@acme.co"), listOf(Address("Jaineel", "jaineel@gmail.com")), date = now - 20 * 60_000, seen = false, snippet = "Thanks everyone…", html = "<p>Thanks everyone for joining.</p>", attachments = listOf(AttachmentMeta("att1", "Q3-roadmap.pdf", "application/pdf", 482_000))),
        )),
    )

    fun respond(req: Request): Pair<Int, String>? {
        val path = req.url.encodedPath
        if (path.startsWith("/api/threads/")) return 200 to thread(path.substringAfterLast('/'))
        routes[path]?.let { return 200 to it() }
        if (req.method != "GET") return 200 to "{\"ok\":true}"
        return 404 to "{\"error\":\"Not found in fake server: $path\"}"
    }
}
