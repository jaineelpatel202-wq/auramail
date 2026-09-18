package com.auramail.app

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.auramail.app.data.Api
import com.auramail.app.data.Appearance
import com.auramail.app.data.UserSettings
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Phase
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraBackdrop
import com.auramail.app.ui.theme.AuraTheme
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Renders key screens with fake data (FakeServer) in light and dark and writes PNGs to
 * app/build/outputs/roborazzi/. Run: ./gradlew :app:testDebugUnitTest --tests '*ScreenshotTest*'
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h880dp-xhdpi")
abstract class ScreenshotBase {
    @get:Rule
    val compose = createComposeRule()

    protected lateinit var vm: MainViewModel

    @Before
    fun setUp() {
        MainViewModel.autoBoot = false
        Api.io = Dispatchers.Unconfined
        Api.testResponder = FakeServer::respond
        vm = MainViewModel(ApplicationProvider.getApplicationContext<Application>())
    }

    @After
    fun tearDown() {
        Api.testResponder = null
    }

    protected fun seed(route: Route = Route.Mail, settings: UserSettings = UserSettings(), phase: Phase = Phase.SignedIn, stack: List<Route> = emptyList()) {
        vm.seedForTest(
            user = FakeServer.me,
            settings = settings,
            accounts = FakeServer.accounts,
            folders = FakeServer.folders,
            labels = FakeServer.labels,
            signatures = FakeServer.signatures,
            threads = FakeServer.threads,
            route = route,
            phase = phase,
        )
        stack.forEach { vm.navigate(it) }
    }

    /** Renders [content] in both themes; [tall] extends the viewport to capture long pages. */
    protected fun shot(name: String, appearance: Appearance = Appearance(), tall: Int? = null, dark: Boolean? = null, content: @Composable () -> Unit) {
        if (tall != null) RuntimeEnvironment.setQualifiers("w400dp-h${tall}dp-xhdpi")
        val modes = if (dark == null) listOf(false, true) else listOf(dark)
        var mode by androidx.compose.runtime.mutableStateOf(modes.first())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            AuraTheme(appearance.copy(mode = if (mode) "dark" else "light", reduceMotion = true)) {
                Box(Modifier.fillMaxSize()) {
                    AuraBackdrop()
                    content()
                }
            }
        }
        for (m in modes) {
            mode = m
            compose.mainClock.advanceTimeBy(2_000)
            compose.waitForIdle()
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name-${if (m) "dark" else "light"}.png")
        }
    }
}
