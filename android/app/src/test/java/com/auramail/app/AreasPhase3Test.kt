package com.auramail.app

import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.auramail.app.ui.AppArea
import com.auramail.app.ui.Route
import com.auramail.app.ui.ask.AskScreen
import com.auramail.app.ui.contacts.ContactsScreen
import com.auramail.app.ui.notifications.NotificationsScreen
import com.auramail.app.ui.search.SearchScreen
import com.auramail.app.ui.status.StatusScreen
import org.junit.Test

/** Phase 3 areas: Ask AI, Contacts, Notifications centre, Status and advanced search. */
open class AreasPhase3Test : ScreenshotBase() {
    @Test fun askIntro() { seed(Route.Area(AppArea.Ask)); shot("50-ask-intro", tall = 1000) { AskScreen(vm) } }

    @Test fun askConversation() {
        seed(Route.Area(AppArea.Ask))
        vm.askConversationId = "c1"
        shot("51-ask-conversation", tall = 1100) { AskScreen(vm) }
    }

    @Test fun contacts() { seed(Route.Area(AppArea.Contacts)); shot("52-contacts", tall = 1000) { ContactsScreen(vm) } }

    @Test fun contactDetail() {
        seed(Route.Area(AppArea.Contacts))
        shot("53-contact-detail-list", tall = 1400) { ContactsScreen(vm) }
        compose.onNodeWithText("Maya Chen").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        compose.onNodeWithText("View emails").assertExists()
        capture("53-contact-detail")
    }

    @Test fun notifications() { seed(Route.Area(AppArea.Notifications)); shot("54-notifications-centre", tall = 1100) { NotificationsScreen(vm) } }

    @Test fun status() { seed(Route.Area(AppArea.Status)); shot("55-status", tall = 1900) { StatusScreen(vm) } }

    @Test fun searchIdle() {
        seed()
        vm.rememberSearch("invoice from:stripe")
        vm.rememberSearch("lisbon flight")
        shot("56-search-idle", tall = 1100) { SearchScreen(vm) }
    }

    @Test fun searchResults() { seed(); shot("57-search-results", tall = 1000) { SearchScreen(vm, "roadmap") } }

    @Test fun searchFilters() {
        seed()
        shot("58-search-filters-base", tall = 1100) { SearchScreen(vm, "invoice") }
        compose.onNodeWithText("Filters").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        capture("58-search-filters")
    }
}

class AreasPhase3DarkTest : AreasPhase3Test() {
    override val darkMode = true
}
