package com.auramail.app.ui.login

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.R
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.softShadow
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.launch

fun friendlyNetworkError(e: Exception, fallback: String): String = when (e) {
    is java.net.UnknownHostException -> "Can't find the server. Check the address and your connection."
    is java.net.ConnectException, is java.net.SocketTimeoutException -> "The server isn't responding."
    else -> e.message ?: fallback
}

@Composable
fun AppLogo(size: androidx.compose.ui.unit.Dp = 76.dp) {
    Box(
        Modifier.size(size)
            .softShadow(size * 0.29f, Color(0xFF4B4FE0).copy(alpha = 0.35f), spread = 18.dp, offsetY = 8.dp)
            .clip(RoundedCornerShape(size * 0.29f))
            .background(Brush.linearGradient(listOf(Color(0xFF7C6CFA), Color(0xFF2F7BEA))))
            .border(1.dp, Color.White.copy(alpha = 0.35f), RoundedCornerShape(size * 0.29f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.size(size * 1.42f), tint = Color.Unspecified)
    }
}

/** Shared frame for sign-in and first-run setup: logo, title, glass card. */
@Composable
fun AuthFrame(title: String, subtitle: String, footer: String?, card: @Composable ColumnScope.() -> Unit) {
    val c = Aura.colors
    Column(
        Modifier.fillMaxSize().systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Spacer(Modifier.height(24.dp))
        AppLogo()
        Spacer(Modifier.height(20.dp))
        Text(title, style = MaterialTheme.typography.headlineMedium, color = c.text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(subtitle, style = MaterialTheme.typography.bodyLarge, color = c.text2, textAlign = TextAlign.Center)
        Spacer(Modifier.height(26.dp))
        Column(
            Modifier.widthIn(max = 460.dp).fillMaxWidth().glass(corner = 26.dp).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = card,
        )
        if (footer != null) {
            Spacer(Modifier.height(18.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, null, Modifier.size(15.dp), tint = c.text2)
                Spacer(Modifier.size(6.dp))
                Text(footer, style = MaterialTheme.typography.bodySmall, color = c.text2, textAlign = TextAlign.Center)
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
fun LoginScreen(vm: MainViewModel) {
    val scope = rememberCoroutineScope()
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var server by rememberSaveable { mutableStateOf(vm.api.serverUrl) }
    var showServer by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun submit() {
        if (busy) return
        error = null
        val serverChanged = server.trim().trimEnd('/') != vm.api.serverUrl
        vm.api.setServer(server)?.let { error = it; return }
        server = vm.api.serverUrl
        busy = true
        scope.launch {
            try {
                // A brand-new server has no users yet: offer to create the first administrator instead.
                if ((serverChanged || email.isBlank()) && vm.checkSetupRequired()) return@launch
                if (email.isBlank() || password.isEmpty()) {
                    error = "Enter your email and password"
                    return@launch
                }
                vm.login(email.trim(), password)
            } catch (e: Exception) {
                error = friendlyNetworkError(e, "Sign-in failed")
            } finally {
                busy = false
            }
        }
    }

    AuthFrame("Welcome back", "Sign in to your AuraMail server", "Your mail stays on your server. Nothing is stored on this phone.") {
        AuraTextField(
            email, { email = it }, label = "Email", placeholder = "you@example.com", leading = Icons.Outlined.Person,
            keyboardType = KeyboardType.Email, imeAction = ImeAction.Next,
        )
        AuraTextField(
            password, { password = it }, label = "Password", password = true, leading = Icons.Outlined.Lock,
            imeAction = ImeAction.Go, keyboardActions = KeyboardActions(onGo = { submit() }),
        )
        if (showServer) {
            AuraTextField(
                server, { server = it }, label = "Server address", leading = Icons.Outlined.Dns,
                keyboardType = KeyboardType.Uri, hint = "The address you open AuraMail at in a browser.",
            )
        }
        InlineError(error)
        AuraButton("Sign in", ::submit, Modifier.fillMaxWidth(), loading = busy)
        AuraButton(
            if (showServer) "Hide server settings" else "Server: ${server.removePrefix("https://").removePrefix("http://")}",
            { showServer = !showServer },
            Modifier.fillMaxWidth(),
            kind = ButtonKind.Ghost,
            small = true,
        )
    }
}

/* ───────────── First-run setup (POST /auth/setup) ───────────── */

/** Mirrors the web strength meter (ProfileSection.passwordStrength). */
data class Strength(val score: Int, val label: String, val problem: String?)

fun passwordStrength(pw: String): Strength {
    if (pw.isEmpty()) return Strength(0, "", null)
    val problem = when {
        pw.length < 8 -> "Use at least 8 characters"
        !pw.any { it.isLetter() } || !pw.any { it.isDigit() } -> "Mix letters and numbers"
        else -> null
    }
    var score = 0
    if (pw.length >= 8) score++
    if (pw.any { it.isLetter() } && pw.any { it.isDigit() }) score++
    if (pw.any { it.isLowerCase() } && pw.any { it.isUpperCase() }) score++
    if (pw.length >= 12 || pw.any { !it.isLetterOrDigit() }) score++
    if (problem != null) score = minOf(score, 1)
    return Strength(score, listOf("Too weak", "Weak", "Fair", "Good", "Strong")[score], problem)
}

@Composable
fun StrengthMeter(password: String) {
    val c = Aura.colors
    val s = passwordStrength(password)
    if (password.isEmpty()) {
        Text("At least 8 characters with letters and numbers.", style = MaterialTheme.typography.bodySmall, color = c.text3)
        return
    }
    val color = when {
        s.score <= 1 -> c.danger
        s.score == 2 -> c.warning
        else -> c.success
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (i in 1..4) {
                Box(Modifier.weight(1f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(if (i <= s.score) color else c.fillActive))
            }
        }
        Spacer(Modifier.size(10.dp))
        Text(s.problem ?: s.label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = if (s.problem != null) c.danger else c.text2)
    }
}

@Composable
fun SetupScreen(vm: MainViewModel) {
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val strength = passwordStrength(password)
    val mismatch = confirm.isNotEmpty() && confirm != password
    val emailOk = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(email.trim())

    fun submit() {
        if (busy) return
        error = when {
            name.isBlank() -> "Enter your name"
            !emailOk -> "Enter a valid email address"
            strength.problem != null -> strength.problem
            password != confirm -> "Passwords don’t match"
            else -> null
        }
        if (error != null) return
        busy = true
        scope.launch {
            try {
                vm.completeSetup(name.trim(), email.trim(), password)
            } catch (e: Exception) {
                error = friendlyNetworkError(e, "Setup failed")
            } finally {
                busy = false
            }
        }
    }

    AuthFrame(
        "Set up AuraMail",
        "This server is new. Create the administrator account — you can add more users later.",
        "Everything is encrypted on your server with a key unique to you.",
    ) {
        Text("Server: ${vm.api.serverUrl.substringAfter("://")}", style = MaterialTheme.typography.labelMedium, color = Aura.colors.text2)
        AuraTextField(name, { name = it }, label = "Your name", capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Next)
        AuraTextField(email, { email = it }, label = "Email", placeholder = "you@example.com", keyboardType = KeyboardType.Email, imeAction = ImeAction.Next,
            error = if (email.length > 3 && email.contains('@') && !emailOk) "That doesn’t look like an email address" else null)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraTextField(password, { password = it }, label = "Password", password = true, imeAction = ImeAction.Next)
            StrengthMeter(password)
        }
        AuraTextField(
            confirm, { confirm = it }, label = "Confirm password", password = true, imeAction = ImeAction.Go,
            keyboardActions = KeyboardActions(onGo = { submit() }), error = if (mismatch) "Passwords don’t match" else null,
        )
        InlineError(error)
        AuraButton("Create administrator", ::submit, Modifier.fillMaxWidth(), loading = busy)
        AuraButton("I already have an account", { vm.showSignIn() }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
    }
}

/* ───────────── App lock ───────────── */

/** Implemented by MainActivity with BiometricPrompt; absent (null) in previews/tests. */
interface AppLockAuth {
    fun available(): Boolean
    fun authenticate(title: String, onResult: (Boolean, String?) -> Unit)
}

val LocalAppLock = androidx.compose.runtime.staticCompositionLocalOf<AppLockAuth?> { null }

@Composable
fun LockScreen(vm: MainViewModel) {
    val auth = LocalAppLock.current
    var error by remember { mutableStateOf<String?>(null) }
    fun unlock() {
        if (auth == null || !auth.available()) {
            // The screen lock was removed from the phone: nothing to verify against, so let the user in.
            vm.unlock(); return
        }
        auth.authenticate("Unlock AuraMail") { ok, message -> if (ok) vm.unlock() else error = message }
    }
    androidx.compose.runtime.LaunchedEffect(Unit) { unlock() }
    AuthFrame("AuraMail is locked", "Unlock with your fingerprint, face or screen lock.", "App lock is on. Change it in Settings → Privacy & devices.") {
        vm.user?.let { u ->
            Text(u.email, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge, color = Aura.colors.text, textAlign = TextAlign.Center)
        }
        InlineError(error)
        AuraButton("Unlock", ::unlock, Modifier.fillMaxWidth(), icon = Icons.Outlined.Lock)
        AuraButton("Sign out", { vm.logout() }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
    }
}
