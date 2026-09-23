package com.auramail.app

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.auramail.app.data.AppJson
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.meetings.MeetingScreen
import com.auramail.app.ui.settings.AccountDetailScreen
import com.auramail.app.ui.settings.AccountWizardScreen
import com.auramail.app.ui.settings.SettingsSectionScreen
import com.auramail.app.ui.settings.SignInOutcome
import com.auramail.app.ui.settings.mailboxSignInOutcome
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The editable field inside an AuraTextField carrying [tag] (the tag sits on the field's frame). */
private fun ComposeContentTestRule.textFieldIn(tag: String) = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(tag)))

/**
 * Parity with the web client: linking a mailbox by signing in (no password) and the "New meeting" screen.
 */
open class MeetingsAndMailboxSignInTest : ScreenshotBase() {

    /* ───────── Feature 1: link a mailbox by signing in ───────── */

    @Test fun oauthAccountPanel() {
        val account = FakeServer.googleAccount
        seed(Route.AccountDetail(account.id), accounts = listOf(account))
        shot("60-account-oauth", tall = 1700) { AccountDetailScreen(vm, account.id) }
        compose.onNodeWithText("Signed in with Microsoft").assertExists()
        // An OAuth mailbox has no password to edit — the panel says so and offers a fresh sign-in instead.
        compose.onNodeWithText("AuraMail holds an access token for ${account.email} — there is no password to manage.").assertExists()
        compose.onNodeWithText("Sign in again").assertExists()
    }

    @Test fun oauthAccountNeedsReconnect() {
        val account = FakeServer.revokedAccount
        seed(Route.AccountDetail(account.id), accounts = listOf(account))
        shot("61-account-needs-reconnect", tall = 1700) { AccountDetailScreen(vm, account.id) }
        compose.onNodeWithText("Signed in with Google").assertExists()
        compose.onAllNodesWithText("Needs reconnect").onFirst().assertExists()
        compose.onNodeWithText("Google ended this session. Sign in again to resume syncing and sending.").assertExists()
        compose.onNodeWithText("Reconnect").assertExists()
    }

    @Test fun accountRowWarnsAboutReconnect() {
        seed(Route.Section(SettingsId.Accounts), accounts = listOf(FakeServer.googleAccount, FakeServer.revokedAccount))
        shot("62-accounts-oauth", tall = 1600) { SettingsSectionScreen(vm, SettingsId.Accounts) }
        compose.onAllNodesWithText("Needs reconnect").onFirst().assertExists()
        compose.onNodeWithText("Reconnect").assertExists()
    }

    @Test fun wizardOffersSignIn() {
        seed(Route.AccountWizard)
        shot("63-wizard-sign-in", tall = 1800) { AccountWizardScreen(vm) }
        compose.onNodeWithText("Continue with Google").assertExists()
        compose.onNodeWithText("Continue with Microsoft").assertExists()
        compose.onNodeWithText("or set up with a password").assertExists()

        // The callback needs an AuraMail session in the *browser*, so say so — and name the server — before leaving.
        compose.onNodeWithText("Continue with Google").performClick()
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        capture("63b-wizard-sign-in-prompt")
        compose.onNodeWithText("Sign in to Google").assertExists()
        compose.onAllNodesWithText(vm.api.serverUrl.substringAfter("://")).onFirst().assertExists()
        compose.onNodeWithText("Open AuraMail in the browser first").assertExists()
        compose.onNodeWithText("Continue to Google").assertExists()
    }

    /**
     * Android can't read the provider's redirect, so a sign-in is confirmed by re-reading the account list. A mailbox
     * that was already healthy is proved by `oauthConnectedAt` moving forward.
     */
    @Test fun reconnectIsConfirmedByTheServer() {
        val healthy = FakeServer.googleAccount
        val before = listOf(healthy)

        // Re-signing in to a working mailbox: nothing else changes, only the timestamp.
        assertEquals(
            SignInOutcome.Reconnected(healthy.copy(oauthConnectedAt = healthy.oauthConnectedAt!! + 60_000)),
            mailboxSignInOutcome(before, listOf(healthy.copy(oauthConnectedAt = healthy.oauthConnectedAt!! + 60_000)), healthy.id),
        )
        // Backing out of the browser changes nothing at all — say so and offer Retry.
        assertEquals(SignInOutcome.Unchanged, mailboxSignInOutcome(before, before, healthy.id))
        // A revoked grant that is fixed still counts, even on a server that doesn't report the timestamp.
        val revoked = FakeServer.revokedAccount.copy(oauthConnectedAt = null)
        assertEquals(
            SignInOutcome.Reconnected(revoked.copy(needsReconnect = false)),
            mailboxSignInOutcome(listOf(revoked), listOf(revoked.copy(needsReconnect = false)), revoked.id),
        )
        // A brand-new mailbox is a link, not a reconnect.
        assertEquals(SignInOutcome.Linked(healthy), mailboxSignInOutcome(emptyList(), before, null))
    }

    /* ───────── Feature 2: meetings ───────── */

    @Test fun meetingScreen() {
        seed(Route.NewMeeting())
        shot("64-new-meeting", tall = 2600) { MeetingScreen(vm) }
        compose.onNodeWithText("Send invitation").assertExists()
        // The connected Google calendar in the fixture unlocks the "also add it" option.
        compose.onNodeWithText("Also add it to my connected calendar").assertExists()
        compose.onNodeWithText("Recent meetings").assertExists()
        compose.onNodeWithText("Design sync").assertExists()
    }

    /** A pasted attendee list must reach the server as one address per entry, however it was separated. */
    @Test fun meetingSendsPastedAttendees() {
        if (darkMode) return
        val pasted = "Ana Silva <ana@nhs.net>; bob@nhs.net, carol@nhs.net\ndave@nhs.net eve@nhs.net"
        seed(Route.NewMeeting(pasted))
        shot("65-new-meeting-attendees", tall = 2600, dark = false) { MeetingScreen(vm, pasted) }

        compose.textFieldIn("meeting-title").performTextInput("Ward round handover")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        compose.onNodeWithText("Send invitation").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()

        val body = FakeServer.sent["/api/calendar/meetings"]
        assertNotNull("the meeting screen should POST /api/calendar/meetings", body)
        val json = AppJson.parseToJsonElement(body!!) as JsonObject
        assertEquals("Ward round handover", (json["title"] as JsonPrimitive).content)
        assertEquals("a1", (json["accountId"] as JsonPrimitive).content)
        assertEquals("30", (json["durationMinutes"] as JsonPrimitive).content)
        assertEquals(
            listOf("Ana Silva <ana@nhs.net>", "bob@nhs.net", "carol@nhs.net", "dave@nhs.net", "eve@nhs.net"),
            (json["attendees"] as JsonArray).map { (it as JsonPrimitive).content },
        )
        assertTrue("start must be an ISO instant", (json["start"] as JsonPrimitive).content.endsWith("Z"))
    }

    /** A mailbox that needs reconnecting can't send an invitation, so it is never the default sender. */
    @Test fun meetingUsesASendableMailbox() {
        if (darkMode) return
        val accounts = listOf(FakeServer.revokedAccount, FakeServer.accounts[1])
        seed(Route.NewMeeting("jane@nhs.net"), accounts = accounts)
        shot("66-new-meeting-reconnect", tall = 2600, dark = false) { MeetingScreen(vm, "jane@nhs.net") }
        compose.textFieldIn("meeting-title").performTextInput("Triage huddle")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        compose.onNodeWithText("Send invitation").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        val json = AppJson.parseToJsonElement(FakeServer.sent.getValue("/api/calendar/meetings")) as JsonObject
        // a4 needs reconnecting, so a2 — the first mailbox that can actually send — is chosen.
        assertEquals("a2", (json["accountId"] as JsonPrimitive).content)
    }
}

class MeetingsAndMailboxSignInDarkTest : MeetingsAndMailboxSignInTest() {
    override val darkMode = true
}
