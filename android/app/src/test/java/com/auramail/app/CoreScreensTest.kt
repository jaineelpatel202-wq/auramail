package com.auramail.app

import com.auramail.app.data.Appearance
import com.auramail.app.data.UserSettings
import com.auramail.app.ui.AppArea
import com.auramail.app.ui.Phase
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.dashboard.DashboardScreen
import com.auramail.app.ui.login.LoginScreen
import com.auramail.app.ui.login.SetupScreen
import com.auramail.app.ui.mail.MailboxScreen
import com.auramail.app.ui.settings.SettingsScreen
import com.auramail.app.ui.settings.SettingsSectionScreen
import com.auramail.app.ui.shell.AppDrawer
import com.auramail.app.ui.shell.PlaceholderScreen
import org.junit.Test

class CoreScreensTest : ScreenshotBase() {
    @Test fun login() { seed(phase = Phase.SignedOut); shot("01-login") { LoginScreen(vm) } }
    @Test fun setup() { seed(phase = Phase.Setup); shot("02-setup") { SetupScreen(vm) } }
    @Test fun mailbox() { seed(); shot("03-mailbox") { MailboxScreen(vm) } }
    @Test fun drawer() { seed(); shot("04-drawer", tall = 1100) { AppDrawer(vm) {} } }
    @Test fun settingsHub() { seed(Route.Settings); shot("05-settings", tall = 1500) { SettingsScreen(vm) } }
    @Test fun appearance() { seed(); shot("06-appearance", tall = 1500) { SettingsSectionScreen(vm, SettingsId.Appearance) } }
    @Test fun appearanceSunsetCompact() {
        val a = Appearance(accent = "violet", backdrop = "sunset", glass = "strong", density = "compact", fontSize = "large")
        seed(settings = UserSettings(appearance = a)); shot("07-mailbox-sunset-violet-compact-large", appearance = a) { MailboxScreen(vm) }
    }
    @Test fun dashboard() { seed(Route.Dashboard); shot("08-dashboard", tall = 2600) { DashboardScreen(vm) } }
    @Test fun placeholder() { seed(Route.Area(AppArea.Ask)); shot("09-placeholder", dark = false) { PlaceholderScreen(vm, AppArea.Ask) } }
}
