#if DEBUG
import AppKit

/// Debug builds only: with AURAMAIL_SELFTEST=1 (and AURAMAIL_SELFTEST_PASSWORD for the password re-prompt path),
/// exercise every settings endpoint through the real APIClient against the configured server, creating and then
/// deleting its own test data. Prints one PASS/FAIL line per check, then quits. Never flushes data or touches accounts.
@MainActor
enum DebugSelfTest {
    static func start(_ model: AppModel) {
        let env = ProcessInfo.processInfo.environment
        guard env["AURAMAIL_SELFTEST"] != nil else { return }
        let password = env["AURAMAIL_SELFTEST_PASSWORD"]
        Task {
            try? await Task.sleep(for: .seconds(3))
            let api = model.api
            var pass = 0, fail = 0
            func check(_ name: String, _ body: () async throws -> String) async {
                do { let note = try await body(); pass += 1; print("PASS \(name)\(note.isEmpty ? "" : " — \(note)")") }
                catch { fail += 1; print("FAIL \(name) — \(error.localizedDescription)") }
            }
            guard model.phase == .signedIn else { print("FAIL not signed in"); NSApp.terminate(nil); return }
            if env["AURAMAIL_SELFTEST"] == "3" {
                await phase3(model, check: check)
                finish(pass, fail)
                return
            }
            if env["AURAMAIL_SELFTEST"] == "2" {
                await phase2(model, check: check)
                finish(pass, fail)
                return
            }

            await check("GET settings") { let s = try await api.settings(); return "mode=\(s.appearance.mode) favourites=\(s.sidebar.favorites.count)" }
            await check("PUT settings (deep partial, same values)") {
                let s = model.settings
                let r = try await api.updateSettings(["appearance": ["density": s.appearance.density], "sidebar": ["favorites": s.sidebar.favorites.map(\.json)],
                                                      "sending": ["defaultAccountId": s.sending.defaultAccountId.map { $0 as Any } ?? NSNull()]])
                return "density=\(r.appearance.density)"
            }
            await check("GET presets") { "\(try await api.presets().count) presets" }
            await check("GET status") { "\(try await api.statuses().count) statuses" }
            await check("GET accounts") { "\(try await api.accounts().count) accounts" }
            await check("GET filters") { "\(try await api.filters().count) filters" }
            await check("GET security keys") { "\(try await api.pgpKeys().count) keys" }
            await check("GET integrations") { let i = try await api.integrations(); return "google configured=\(i.google.configured)" }
            await check("GET ai status") { let a = try await api.aiStatus(); return "\(a.provider) available=\(a.available)" }
            await check("POST ai cache clear") { "removed \(try await api.clearAICache().removed)" }
            await check("GET sessions") { "\(try await api.sessions().count) sessions" }
            await check("GET dashboard") { let d = try await api.dashboard(DashboardFilters()); return "received=\(d.totals.received) senders=\(d.bySender.count)" }
            if model.user?.isAdmin == true {
                await check("GET users") { "\(try await api.users().count) users" }
                await check("GET oauth config") { let c = try await api.oauthConfig("google"); return "redirect=\(c.redirectUri ?? "-")" }
            }
            await check("PATCH profile (same name)") { try await api.updateProfile(name: model.user?.name ?? "Test Admin").name }

            guard let acct = model.accounts.first else { print("SKIP account-scoped checks: no account"); finish(pass, fail); return }
            await check("PATCH account (same display name)") { try await api.updateAccount(acct.id, ["displayName": acct.displayName]).displayName }
            await check("POST accounts/test (stored)") { let r = try await api.testConnection(["accountId": acct.id]); return "imap=\(r.imap.ok) smtp=\(r.smtp.ok)" }

            // Labels
            var labelId: String?
            await check("label create") { let l = try await api.createLabel(name: "zz-selftest", color: "teal"); labelId = l.id; return l.id }
            if let id = labelId {
                await check("label rename/recolour/reorder") { let l = try await api.updateLabel(id, ["name": "zz-selftest-2", "color": "rose", "sortOrder": 99]); return "\(l.name) \(l.color)" }
                await check("label delete") { try await api.deleteLabel(id); return "" }
            }

            // Signatures
            var sigId: String?
            await check("signature create") { let s = try await api.createSignature(["name": "zz-selftest", "accountId": NSNull(), "html": "<p>Best,<br><b>Test</b></p>", "isDefaultNew": false, "isDefaultReply": false]); sigId = s.id; return s.id }
            if let id = sigId {
                await check("signature update") { let s = try await api.updateSignature(id, ["name": "zz-selftest-2", "accountId": acct.id]); return s.name }
                await check("signature delete") { try await api.deleteSignature(id); return "" }
            }

            // Filters (match nothing, so "run" changes no mail)
            var filterId: String?
            let cond: [[String: Any]] = [["field": "subject", "operator": "contains", "value": "zz-selftest-no-such-subject"]]
            await check("filter test") { "matched \(try await api.testFilter(["matchType": "all", "conditions": cond]).matched)" }
            await check("filter create") {
                let f = try await api.createFilter(["name": "zz-selftest", "accountId": NSNull(), "matchType": "all", "conditions": cond,
                                                    "actions": [["type": "mark_read"], ["type": "categorize", "category": "work"]], "stopProcessing": false, "enabled": true])
                filterId = f.id; return f.id
            }
            if let id = filterId {
                await check("filter pause") { "enabled=\(try await api.updateFilter(id, ["enabled": false]).enabled)" }
                await check("filter reorder") { let all = try await api.filters().map(\.id); return "\(try await api.reorderFilters(all).count) filters" }
                await check("filter run") { let r = try await api.runFilter(id); return "matched=\(r.matched) affected=\(r.affected)" }
                await check("filter forward needs password") {
                    do {
                        _ = try await api.updateFilter(id, ["actions": [["type": "forward", "to": "zz-selftest@example.com"]]])
                        return "server did not ask for a password"
                    } catch let e as APIError where e.passwordRequired {
                        guard let password else { return "passwordRequired=true (no password given to retry)" }
                        let f = try await api.updateFilter(id, ["actions": [["type": "forward", "to": "zz-selftest@example.com"]], "currentPassword": password])
                        return "passwordRequired=true, retry ok → \(f.actions.first?.type ?? "") \(f.actions.first?.to ?? "")"
                    }
                }
                await check("filter delete") { try await api.deleteFilter(id); return "" }
            }

            // Folders (IMAP on the sandbox)
            var folderId: String?
            await check("folder create") { let f = try await api.createFolder(accountId: acct.id, name: "zz-selftest", parentId: nil); folderId = f.id; return f.path }
            if let id = folderId {
                await check("folder rename") { try await api.renameFolder(id, name: "zz-selftest-2").path }
                await check("folder delete") { try await api.deleteFolder(id); return "" }
            }

            // OpenPGP
            var keyId: String?, armored = ""
            await check("pgp generate") { let k = try await api.generateKey(name: "Self Test", email: acct.email, accountId: acct.id, passphrase: nil); keyId = k.id; return formatFingerprint(k.fingerprint) }
            if let id = keyId {
                await check("pgp export public") { armored = try await api.publicKey(id); return armored.contains("BEGIN PGP PUBLIC KEY BLOCK") ? "armored ok" : "unexpected body" }
                await check("pgp delete") { try await api.deleteKey(id); return "" }
            }
            if !armored.isEmpty {
                var imported: String?
                await check("pgp import") { let k = try await api.importKey(armored: armored); imported = k.id; return "\(k.kind) \(k.email)" }
                if let id = imported { await check("pgp delete imported") { try await api.deleteKey(id); return "" } }
            }

            // Users (admin)
            if model.user?.isAdmin == true {
                var userId: String?
                await check("user create") { let u = try await api.createUser(name: "Self Test", email: "zz-selftest@aura.test", password: generatePassword(), role: "user"); userId = u.id; return u.email }
                if let id = userId {
                    await check("user edit (disable)") { "disabled=\(try await api.updateUser(id, ["disabled": true, "name": "Self Test 2"]).disabled ?? false)" }
                    await check("user delete") { try await api.deleteUser(id); return "" }
                }
            }

            // Integrations: Dropbox with an obviously fake token must be rejected cleanly
            await check("dropbox rejects bad token") {
                do { try await api.connectDropbox(token: "zz-not-a-real-token"); return "accepted?!" } catch let e as APIError { return "rejected (\(e.status)): \(e.message)" }
            }
            finish(pass, fail)
        }
    }

    /// Phase 2: mail actions, drafts, outbox, AI in mail, calendar, contacts, divert log, notifications, cloud.
    private static func phase2(_ model: AppModel, check: (String, () async throws -> String) async -> Void) async {
        let api = model.api
        let env = ProcessInfo.processInfo.environment
        guard let acct = try? await api.accounts().first else { print("SKIP no account"); return }
        let page = try? await api.threads(["view": "unified", "mailbox": "inbox", "threaded": "true", "limit": "50"])
        let threads = page?.items ?? []
        let designReview = threads.first { $0.latest.subject.contains("Design review") }
        let flight = threads.first { $0.latest.subject.contains("SK482") }
        let plain = threads.first { $0.latest.subject.contains("zz-selftest plain text") }

        // Message actions round-trip on one conversation (restored afterwards)
        if let t = designReview {
            let id = t.threadId, before = t.latest.category ?? "primary"
            await check("action categorize → finance") {
                try await api.act(ActionRequest(action: "categorize", threadIds: [id], category: "finance"))
                let after = try await api.threads(["view": "unified", "mailbox": "inbox", "threaded": "true", "limit": "50", "category": "finance"]).items
                return after.contains { $0.threadId == id } ? "listed under finance" : "NOT under finance"
            }
            await check("action categorize back") { try await api.act(ActionRequest(action: "categorize", threadIds: [id], category: before)); return before }
            await check("action flag/unflag") {
                try await api.act(ActionRequest(action: "flag", threadIds: [id])); try await api.act(ActionRequest(action: "unflag", threadIds: [id])); return ""
            }
            await check("action read/unread (restored)") {
                try await api.act(ActionRequest(action: "read", threadIds: [id])); try await api.act(ActionRequest(action: "unread", threadIds: [id])); return ""
            }
            await check("label/unlabel conversation") {
                let l = try await api.createLabel(name: "zz-selftest-p2", color: "amber")
                try await api.act(ActionRequest(action: "label", threadIds: [id], labelId: l.id))
                let labelled = try await api.threads(["view": "label", "labelId": l.id, "threaded": "true"]).items.count
                try await api.act(ActionRequest(action: "unlabel", threadIds: [id], labelId: l.id))
                try await api.deleteLabel(l.id)
                return "label view listed \(labelled)"
            }
            await check("AI summarize thread") { let s = try await api.summarize(threadId: id, messageId: nil); return "\(s.keyPoints.count) key points, \(s.actionItems.count) action items" }
            await check("AI suggestions") { "\(try await api.suggestions(messageId: t.latest.id).count) suggestions" }
            await check("AI draft reply") { let r = try await api.aiDraft(["mode": "reply", "messageId": t.latest.id, "tone": "friendly", "length": "short"]); return "\(r.provider): \(r.text.prefix(40))…" }
        }
        if let t = flight {
            var event: CalendarEventDraft?
            await check("AI extract event") { event = try await api.extractEvent(messageId: t.latest.id); return event.map { "\($0.title) @ \($0.start)" } ?? "none" }
            if let ev = event {
                await check("calendar event (link fallback)") { let r = try await api.createEvent(provider: "link", event: ev); return "created=\(r.created) template=\(r.templateUrl.prefix(40))…" }
                await check("calendar .ics") { let d = try await api.icsFile(ev); return String(decoding: d, as: UTF8.self).contains("BEGIN:VCALENDAR") ? "\(d.count) bytes VCALENDAR" : "not ics" }
            }
        }
        await check("AI rewrite (shorten)") { try await api.aiRewrite(text: "Hi Sam, I just wanted to let you know that I will be a little bit late to the meeting tomorrow morning.", action: "shorten").text }
        await check("AI writing check") { "\(try await api.writingCheck("Their going to recieve the the report tomorow.").count) suggestions" }
        await check("contacts autocomplete") { try await api.autocomplete("pri").map(\.email).joined(separator: ", ") }

        // Server drafts
        var draftId: String?
        await check("draft create") {
            let d = try await api.saveDraft(id: nil, accountId: acct.id, request: DraftRequest(accountId: acct.id, to: [Address(name: "", address: "sam@aura.test")], subject: "zz-selftest draft", html: "<p>one</p>", mode: "new"))
            draftId = d.id; return d.id
        }
        if let id = draftId {
            await check("draft update (autosave)") { try await api.saveDraft(id: id, accountId: acct.id, request: DraftRequest(accountId: acct.id, subject: "zz-selftest draft 2", html: "<p>two</p>", mode: "new")).request.subject ?? "" }
            await check("drafts list") { "\(try await api.drafts().count) drafts" }
            await check("draft delete") { try await api.deleteDraft(id); return "" }
        }

        // Undo send: queue then cancel from the outbox
        await check("send + cancel (undo)") {
            let r = try await api.sendMail(SendRequest(accountId: acct.id, to: [Address(name: "", address: "sam@aura.test")], cc: [], bcc: [], subject: "zz-selftest cancel me",
                                                       html: "<p>never sent</p>", text: "never sent", mode: "new", relatedMessageId: nil, attachments: []))
            let queued = try await api.outbox().first { $0.id == r.outboxId }?.status ?? "?"
            let c = try await api.cancelSend(r.outboxId)
            return "outbox status \(queued) → cancel ok=\(c.ok)"
        }
        await check("outbox list") { let o = try await api.outbox(); return "\(o.count) items: " + Set(o.map(\.status)).sorted().joined(separator: "/") }

        // Divert log
        await check("divert log") { let d = try await api.diverts(); return "\(d.count) entries" + (d.first.map { " (latest \($0.status) → \($0.forwardedTo))" } ?? "") }
        await check("divert log clear (>30 days only)") { "removed \(try await api.clearDiverts())" }

        await check("notifications list") { let n = try await api.notifications(); return "\(n.count) notifications" + (n.first.map { " (latest \($0.type))" } ?? "") }

        // Cloud without a connection must fail cleanly
        await check("cloud files without connection") {
            do { _ = try await api.cloudFiles(provider: "dropbox", query: ""); return "listed?!" } catch let e as APIError { return "rejected (\(e.status)): \(e.message)" }
        }
        await check("save to cloud without connection") {
            guard let t = threads.first(where: { $0.hasAttachments }), let d = try? await api.thread(t.threadId), let m = d.messages.first(where: { !$0.attachments.isEmpty }) else { return "no attachment to try" }
            do { _ = try await api.saveToCloud(provider: "google_drive", messageId: m.id, attachmentId: m.attachments[0].id); return "saved?!" } catch let e as APIError { return "rejected (\(e.status)): \(e.message)" }
        }

        // Clean up my own plain-text test email: Trash, then delete forever from Trash
        if let t = plain, env["AURAMAIL_SELFTEST_KEEP"] == nil {
            await check("trash then delete forever (own test mail)") {
                try await api.act(ActionRequest(action: "trash", threadIds: [t.threadId]))
                try await Task.sleep(for: .seconds(2))
                let trash = try await api.threads(["view": "unified", "mailbox": "trash", "threaded": "true", "limit": "50"]).items
                guard let tt = trash.first(where: { $0.latest.subject.contains("zz-selftest plain text") }) else { return "not found in Trash" }
                try await api.act(ActionRequest(action: "delete", threadIds: [tt.threadId]))
                return "deleted"
            }
        }
    }

    /// Phase 3: Ask AI, Contacts, Notifications centre, Status, Advanced search.
    private static func phase3(_ model: AppModel, check: (String, () async throws -> String) async -> Void) async {
        let api = model.api
        guard let acct = try? await api.accounts().first else { print("SKIP no account"); return }

        // Ask AI
        var convo: String?
        await check("ask (new conversation)") {
            let r = try await api.ask(question: "Which invoices are due this month?", conversationId: nil, accountId: nil)
            convo = r.conversationId
            return "\(r.references.count) source(s), provider \(r.provider ?? "?"): \(r.answer.prefix(50))…"
        }
        if let id = convo {
            await check("ask follow-up (same conversation, account scope)") {
                let r = try await api.ask(question: "Who sent it?", conversationId: id, accountId: acct.id)
                return r.conversationId == id ? "same conversation" : "NEW conversation?!"
            }
            await check("conversations list") { "\(try await api.askConversations().count) conversations" }
            await check("conversation detail") { let c = try await api.askConversation(id); return "\(c.messages.count) messages, refs on answer: \(c.messages.last?.references?.count ?? 0)" }
            await check("conversation delete") { try await api.deleteAskConversation(id); return "" }
        }

        // Contacts
        await check("contacts list + facets") { let r = try await api.contacts(q: "", domain: nil, tld: nil, favorite: false, sort: "recent"); return "\(r.total) contacts, \(r.domains.count) domains, \(r.tlds.count) TLDs" }
        await check("contacts filter domain + sort name") { let r = try await api.contacts(q: "", domain: "acme-corp.com", tld: nil, favorite: false, sort: "name"); return r.contacts.map(\.email).joined(separator: ", ") }
        await check("contacts filter tld + search") { let r = try await api.contacts(q: "a", domain: nil, tld: ".io", favorite: false, sort: "frequency"); return "\(r.contacts.count) match(es)" }
        var cid: String?
        await check("contact create") { let c = try await api.createContact(email: "zz-selftest-contact@example.com", name: "Self Test", notes: "hello"); cid = c.id; return c.source }
        if let id = cid {
            await check("contact edit name/notes/favourite") { let c = try await api.updateContact(id, ["name": "Self Test 2", "notes": "updated", "isFavorite": true]); return "\(c.name) fav=\(c.isFavorite)" }
            await check("contacts favourites filter") { "\(try await api.contacts(q: "", domain: nil, tld: nil, favorite: true, sort: "recent").contacts.count) favourite(s)" }
            await check("contact delete") { try await api.deleteContact(id); return "" }
        }

        // Notifications centre
        await check("notifications list") { let n = try await api.notifications(); return "\(n.count) (\(n.filter { !$0.isRead }.count) unread)" }
        if let mine = (try? await api.notifications())?.first(where: { $0.body.contains("zz-selftest") && !$0.isRead }) {
            await check("notification mark read") { try await api.markNotificationRead(mine.id); return (try await api.notifications()).first { $0.id == mine.id }?.isRead == true ? "read" : "still unread" }
        }

        // Status
        await check("status list") { let s = try await api.statuses(); return s.map { "\($0.email ?? "") imap=\($0.imap.state) smtp=\($0.smtp.state)" }.joined(separator: "; ") }
        await check("status check now") { let s = try await api.checkStatus(acct.id); return "imap=\(s.imap.state) smtp=\(s.smtp.state) \(s.smtp.latencyMs.map { "\($0) ms" } ?? "")" }

        // Advanced search
        await check("search: has attachment") {
            var f = SearchFilters(); f.hasAttachment = true
            let r = try await api.search(f.query("", cursor: nil)); return "\(r.total) match(es) in \(Int(r.tookMs ?? 0)) ms"
        }
        await check("search: from + category + dates") {
            var f = SearchFilters(); f.from = "priya"; f.category = "work"; f.after = Date(timeIntervalSince1970: 1788000000); f.before = Date()
            let r = try await api.search(f.query("", cursor: nil)); return "\(r.items.count) match(es)"
        }
        await check("search: folder scope + unread") {
            let inbox = try await api.folders().first { $0.accountId == acct.id && $0.specialUse == "inbox" }
            var f = SearchFilters(); f.scope = "folder"; f.accountId = acct.id; f.folderId = inbox?.id; f.unread = true
            let r = try await api.search(f.query("", cursor: nil)); return "\(r.items.count) unread in INBOX"
        }
        await check("search: cursor pagination") {
            var q = SearchFilters().query("alex", cursor: nil); q["limit"] = "2"
            let p1 = try await api.search(q)
            guard let c = p1.nextCursor else { return "one page (\(p1.items.count))" }
            q["cursor"] = c
            let p2 = try await api.search(q)
            return "page1 \(p1.items.count), page2 \(p2.items.count), overlap \(Set(p1.items.map(\.id)).intersection(p2.items.map(\.id)).count)"
        }
    }

    private static func finish(_ pass: Int, _ fail: Int) {
        print("SELFTEST DONE pass=\(pass) fail=\(fail)")
        NSApp.terminate(nil)
    }
}
#endif
