package com.auramail.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Phase
import com.auramail.app.ui.Route
import com.auramail.app.ui.attachments.AttachmentScreen
import com.auramail.app.ui.common.CenteredLoading
import com.auramail.app.ui.common.ErrorState
import com.auramail.app.ui.compose.ComposeScreen
import com.auramail.app.ui.login.LoginScreen
import com.auramail.app.ui.mail.MailboxScreen
import com.auramail.app.ui.mail.ThreadScreen
import com.auramail.app.ui.mail.mailtoDraft
import com.auramail.app.ui.search.SearchScreen
import com.auramail.app.ui.settings.SettingsScreen
import com.auramail.app.ui.theme.AuraTheme

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()

    private val foreground = object : DefaultLifecycleObserver {
        private var first = true
        override fun onStart(owner: LifecycleOwner) {
            if (first) first = false else vm.onForeground()
        }
        override fun onStop(owner: LifecycleOwner) = vm.onBackground()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        ProcessLifecycleOwner.get().lifecycle.addObserver(foreground)
        handleIntent(intent)
        setContent {
            AuraTheme(mode = vm.settings.appearance.mode, accentName = vm.settings.appearance.accent) {
                AppRoot(vm)
            }
        }
    }

    override fun onDestroy() {
        ProcessLifecycleOwner.get().lifecycle.removeObserver(foreground)
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme.equals("mailto", true) && vm.phase != Phase.SignedOut) vm.navigate(Route.Compose(mailtoDraft(data)))
    }
}

@Composable
private fun AppRoot(vm: MainViewModel) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) {
        vm.messages.collect { msg ->
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar(
                msg.text,
                actionLabel = msg.actionLabel,
                withDismissAction = msg.actionLabel == null,
                duration = if (msg.actionLabel != null) SnackbarDuration.Long else SnackbarDuration.Short,
            )
            if (result == SnackbarResult.ActionPerformed) msg.action?.invoke()
        }
    }

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        when (vm.phase) {
            Phase.Loading -> if (vm.bootError != null) ErrorState("Can't reach your AuraMail server.\n${vm.bootError}") { vm.boot() } else CenteredLoading()
            Phase.SignedOut -> LoginScreen(vm)
            Phase.SignedIn -> {
                BackHandler(enabled = vm.backStack.size > 1) { vm.back() }
                val depth = vm.backStack.size
                AnimatedContent(
                    targetState = vm.current to depth,
                    transitionSpec = {
                        val forward = targetState.second >= initialState.second
                        if (forward) (slideInHorizontally { it / 4 } + fadeIn()) togetherWith fadeOut()
                        else fadeIn() togetherWith (slideOutHorizontally { it / 4 } + fadeOut())
                    },
                    label = "nav",
                ) { (route, _) ->
                    when (route) {
                        Route.Mail -> MailboxScreen(vm, snackbar)
                        is Route.Thread -> ThreadScreen(vm, route, snackbar)
                        is Route.Compose -> ComposeScreen(vm, route.draft, snackbar)
                        Route.Search -> SearchScreen(vm)
                        Route.Settings -> SettingsScreen(vm)
                        is Route.Attachment -> AttachmentScreen(vm, route)
                    }
                }
            }
        }
    }
}
