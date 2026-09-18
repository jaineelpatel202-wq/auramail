package com.auramail.app

import androidx.compose.ui.test.onNodeWithText
import com.auramail.app.data.AiPrefs
import com.auramail.app.data.UserSettings
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.compose.ComposeScreen
import com.auramail.app.ui.mail.ThreadScreen
import com.auramail.app.ui.search.SearchScreen
import com.auramail.app.ui.settings.AccountDetailScreen
import com.auramail.app.ui.settings.AccountWizardScreen
import com.auramail.app.ui.settings.FilterEditorScreen
import com.auramail.app.ui.settings.SettingsSectionScreen
import com.auramail.app.ui.settings.SignatureEditorScreen
import org.junit.Test

open class SettingsScreensTest : ScreenshotBase() {
    private fun section(id: SettingsId, name: String, tall: Int = 1700) {
        seed(Route.Section(id)); shot(name, tall = tall) { SettingsSectionScreen(vm, id) }
    }

    @Test fun profile() = section(SettingsId.Profile, "10-profile")
    @Test fun accounts() = section(SettingsId.Accounts, "11-accounts")
    @Test fun accountDetail() { seed(Route.AccountDetail("a1")); shot("12-account-detail", tall = 1700) { AccountDetailScreen(vm, "a1") } }
    @Test fun wizard() { seed(Route.AccountWizard); shot("13-account-wizard", tall = 1200) { AccountWizardScreen(vm) } }
    @Test fun filters() = section(SettingsId.Filters, "14-filters")
    @Test fun filterEditor() { seed(); shot("15-filter-editor", tall = 2200) { FilterEditorScreen(vm, FakeServer.filters[0], null) } }
    @Test fun signatures() = section(SettingsId.Signatures, "16-signatures", 1300)
    @Test fun signatureEditor() { seed(); shot("17-signature-editor", tall = 1700) { SignatureEditorScreen(vm, FakeServer.signatures[1], "a2") } }
    @Test fun labels() = section(SettingsId.Labels, "18-labels", 1000)
    @Test fun favorites() = section(SettingsId.Favorites, "19-favorites", 1900)
    @Test fun reading() = section(SettingsId.Reading, "20-reading", 1800)
    @Test fun sending() = section(SettingsId.Sending, "21-sending", 1200)
    @Test fun notifications() = section(SettingsId.Notifications, "22-notifications", 1500)
    @Test fun ai() = section(SettingsId.Ai, "23-ai", 2000)
    @Test fun aiGemma() {
        seed(Route.Section(SettingsId.Ai), settings = UserSettings(ai = AiPrefs(provider = "gemma")))
        shot("23b-ai-gemma", tall = 3400) { SettingsSectionScreen(vm, SettingsId.Ai) }
        compose.onNodeWithText("Gemma — private, on this server").assertExists()
        compose.onNodeWithText("EmbeddingGemma 300M").assertExists()
        compose.onNodeWithText("42%").assertExists()
        compose.onNodeWithText("AuraAI").assertExists()
        compose.onNodeWithText("Match past emails by meaning").assertExists()
        compose.onNodeWithText("My office is at 12 Rosa-Luxemburg-Str., Berlin").assertExists()
        compose.onNodeWithText("Lessons learned").assertExists()
    }
    @Test fun spam() = section(SettingsId.Spam, "24-spam", 1300)
    @Test fun integrations() = section(SettingsId.Integrations, "25-integrations", 2200)
    @Test fun privacy() = section(SettingsId.Privacy, "26-privacy", 1300)
    @Test fun security() = section(SettingsId.Security, "27-security", 1500)
    @Test fun users() = section(SettingsId.Users, "28-users", 1100)
    @Test fun data() = section(SettingsId.Data, "29-data", 1500)
    @Test fun sync() = section(SettingsId.Sync, "30-sync", 900)
    @Test fun thread() { seed(); shot("31-thread") { ThreadScreen(vm, Route.Thread("t1", "Q3 roadmap review")) } }
    @Test fun compose() { seed(); shot("32-compose") { ComposeScreen(vm, ComposeDraft()) } }
    @Test fun search() { seed(); shot("33-search", dark = false) { SearchScreen(vm) } }
}

class SettingsScreensDarkTest : SettingsScreensTest() {
    override val darkMode = true
}
