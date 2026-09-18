package com.auramail.app

import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.auramail.app.data.Address
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.Mailbox
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.compose.ComposeScreen
import com.auramail.app.ui.mail.MailboxScreen
import com.auramail.app.ui.mail.OutboxScreen
import com.auramail.app.ui.mail.ThreadScreen
import com.auramail.app.ui.settings.DivertLogScreen
import com.auramail.app.ui.settings.SettingsSectionScreen
import org.junit.Test

open class MailPhase2Test : ScreenshotBase() {
    @Test fun selection() {
        seed()
        vm.toggleSelect("t1"); vm.toggleSelect("t3")
        shot("40-mailbox-selection") { MailboxScreen(vm) }
    }

    @Test fun drafts() {
        seed()
        vm.open(Mailbox.Unified("drafts"))
        shot("41-drafts") { MailboxScreen(vm) }
    }

    @Test fun threadAi() {
        seed()
        shot("42-thread-ai", tall = 1500) { ThreadScreen(vm, Route.Thread("t1", "Q3 roadmap review")) }
    }

    @Test fun threadSummary() {
        if (darkMode) return
        seed()
        shot("43-thread-summary", tall = 1600, dark = false) { ThreadScreen(vm, Route.Thread("t1", "Q3 roadmap review")) }
        compose.onNodeWithText("Summarize").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        capture("43-thread-summary-open")
    }

    @Test fun composer() {
        seed()
        shot("44-compose", tall = 1300) {
            ComposeScreen(vm, ComposeDraft(to = listOf(Address("Maya Chen", "maya@acme.co"), Address("", "leo@acme.co")), subject = "Launch plan", body = "Hi both,\n\nHere’s the plan for next week."))
        }
    }

    @Test fun composerAi() {
        seed()
        shot("45-compose-ai", tall = 1300) { ComposeScreen(vm, ComposeDraft(mode = "reply", to = listOf(Address("Maya Chen", "maya@acme.co")), subject = "Re: Q3 roadmap", openAi = true)) }
    }

    @Test fun outbox() { seed(); shot("46-outbox", tall = 1000) { OutboxScreen(vm) } }
    @Test fun divertLog() { seed(); shot("47-divert-log", tall = 1200) { DivertLogScreen(vm, null, null) } }
    @Test fun notifications() { seed(); shot("48-notifications", tall = 2600) { SettingsSectionScreen(vm, SettingsId.Notifications) } }
}

class MailPhase2DarkTest : MailPhase2Test() {
    override val darkMode = true
}
