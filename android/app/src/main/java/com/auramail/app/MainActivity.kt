package com.auramail.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import com.auramail.app.data.Appearance
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Phase
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraBackdrop
import com.auramail.app.ui.design.CenteredLoading
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.login.LoginScreen
import com.auramail.app.ui.login.SetupScreen
import com.auramail.app.ui.mail.mailtoDraft
import com.auramail.app.ui.shell.AppShell
import com.auramail.app.ui.theme.Aura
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
            // Before sign-in the server settings aren't known yet: use the default (light, aurora) look.
            val appearance = if (vm.phase == Phase.SignedIn) vm.settings.appearance else Appearance()
            AuraTheme(appearance) { AppRoot(vm) }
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
fun AppRoot(vm: MainViewModel) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) {
        vm.messages.collect { msg ->
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar(
                msg.text,
                actionLabel = msg.actionLabel,
                withDismissAction = false,
                duration = if (msg.actionLabel != null) SnackbarDuration.Long else SnackbarDuration.Short,
            )
            if (result == SnackbarResult.ActionPerformed) msg.action?.invoke()
        }
    }

    Box(Modifier.fillMaxSize()) {
        AuraBackdrop()
        when (vm.phase) {
            Phase.Loading -> if (vm.bootError != null) {
                Box(Modifier.fillMaxSize().statusBarsPadding(), contentAlignment = Alignment.Center) {
                    ErrorState("Can't reach your AuraMail server.\n${vm.bootError}") { vm.boot() }
                }
            } else {
                CenteredLoading()
            }
            Phase.Setup -> SetupScreen(vm)
            Phase.SignedOut -> LoginScreen(vm)
            Phase.SignedIn -> AppShell(vm)
        }
        AuraSnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(start = 12.dp, end = 12.dp, bottom = 84.dp))
    }
}

/** Toasts: a dark glass pill in light mode, a light one in dark mode — always high contrast. */
@Composable
fun AuraSnackbarHost(state: SnackbarHostState, modifier: Modifier = Modifier) {
    val c = Aura.colors
    SnackbarHost(state, modifier) { data ->
        Snackbar(
            shape = RoundedCornerShape(16.dp),
            containerColor = if (c.dark) Color(0xFFF1F3F7) else Color(0xF01A1C24),
            contentColor = if (c.dark) Color(0xFF0A0C10) else Color(0xFFF6F7F9),
            actionContentColor = if (c.dark) c.accent else Color(0xFF8CC0FF),
            action = data.visuals.actionLabel?.let { label ->
                { androidx.compose.material3.TextButton(onClick = { data.performAction() }) { Text(label) } }
            },
        ) { Text(data.visuals.message) }
    }
}
