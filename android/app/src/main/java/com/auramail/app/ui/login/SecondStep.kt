package com.auramail.app.ui.login

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Pin
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.data.MfaChallenge
import com.auramail.app.data.TotpStart
import com.auramail.app.data.User
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.launch

/**
 * The second step of signing in (server: the /auth/2fa routes). Either enter a code from the authenticator app (or a recovery
 * code), or, when the account must use two-step verification but has nothing set up, add an authenticator app here.
 * Passkeys are web-only; an account with only a passkey can use a recovery code.
 */
@Composable
fun SecondStepScreen(vm: MainViewModel, challenge: MfaChallenge, onCancel: () -> Unit) {
    if (challenge.enrol) EnrolAuthenticator(vm, onCancel) else EnterCode(vm, challenge, onCancel)
}

@Composable
private fun EnterCode(vm: MainViewModel, challenge: MfaChallenge, onCancel: () -> Unit) {
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val hasApp = "totp" in challenge.methods || challenge.methods.isEmpty()

    fun submit() {
        if (busy) return
        if (code.isBlank()) { error = "Enter the code"; return }
        busy = true; error = null
        scope.launch {
            try {
                vm.verifySecondFactor(code.trim())
            } catch (e: Exception) {
                error = friendlyNetworkError(e, "That code didn’t work")
            } finally {
                busy = false
            }
        }
    }

    AuthFrame(
        "Two-step verification",
        if (hasApp) "Enter the 6-digit code from your authenticator app." else "This account uses a passkey. Enter one of your recovery codes, or sign in on the web.",
        if (challenge.recoveryCodes > 0) "Lost your phone? A recovery code works here too (${challenge.recoveryCodes} left)." else null,
    ) {
        AuraTextField(
            code, { code = it.take(32) }, label = if (hasApp) "Code" else "Recovery code", placeholder = if (hasApp) "123 456" else "xxxx-xxxx",
            leading = Icons.Outlined.Pin, keyboardType = if (hasApp) KeyboardType.Number else KeyboardType.Ascii, imeAction = ImeAction.Go,
            keyboardActions = KeyboardActions(onGo = { submit() }),
        )
        InlineError(error)
        AuraButton("Verify", ::submit, Modifier.fillMaxWidth(), loading = busy)
        AuraButton("Use a different account", onCancel, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
    }
}

@Composable
private fun EnrolAuthenticator(vm: MainViewModel, onCancel: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var start by remember { mutableStateOf<TotpStart?>(null) }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var codes by remember { mutableStateOf<List<String>>(emptyList()) }
    var signedIn by remember { mutableStateOf<User?>(null) }

    LaunchedEffect(Unit) {
        runCatching { vm.api.startTotpEnrolment() }
            .onSuccess { start = it }
            .onFailure { error = friendlyNetworkError(it, "Couldn’t start setting up the authenticator") }
    }

    val done = signedIn
    if (done != null) {
        AuthFrame("Save your recovery codes", "Each one signs you in once if you lose your phone. Keep them somewhere safe.", null) {
            SelectionContainer {
                Text(
                    codes.joinToString("\n"), Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge,
                    fontFamily = FontFamily.Monospace, color = Aura.colors.text, textAlign = TextAlign.Center,
                )
            }
            AuraButton("I’ve saved them", { vm.finishEnrolment(done) }, Modifier.fillMaxWidth())
        }
        return
    }

    fun submit() {
        val s = start ?: return
        if (busy) return
        if (code.isBlank()) { error = "Enter the code from the app"; return }
        busy = true; error = null
        scope.launch {
            try {
                val r = vm.enrolAuthenticator(s.secret, code.trim())
                val u = r.user ?: vm.api.authState().user
                if (u == null) { error = "Set up, but not signed in yet. Sign in again."; return@launch }
                if (r.recoveryCodes.isEmpty()) vm.finishEnrolment(u) else { codes = r.recoveryCodes; signedIn = u }
            } catch (e: Exception) {
                error = friendlyNetworkError(e, "That code didn’t work")
            } finally {
                busy = false
            }
        }
    }

    AuthFrame(
        "Set up two-step verification",
        "Your account needs an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Add AuraMail to it, then enter the code it shows.",
        null,
    ) {
        val s = start
        if (s == null) {
            if (error == null) Text("Preparing…", style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2)
        } else {
            val qr = remember(s.qr) { decodeDataUrl(s.qr) }
            if (qr != null) {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Image(qr, "QR code for your authenticator app", Modifier.size(190.dp).clip(RoundedCornerShape(14.dp)).background(Color.White).padding(8.dp))
                }
            }
            AuraButton("Open in authenticator app", {
                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(s.uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    .onFailure { error = "No authenticator app found. Type the key below into one." }
            }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.OpenInNew)
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Or type this key", style = MaterialTheme.typography.labelMedium, color = Aura.colors.text2)
                SelectionContainer {
                    Text(s.secret.chunked(4).joinToString(" "), style = MaterialTheme.typography.bodyLarge, fontFamily = FontFamily.Monospace, color = Aura.colors.text)
                }
            }
            AuraTextField(
                code, { code = it.take(8) }, label = "Code from the app", placeholder = "123 456", leading = Icons.Outlined.Key,
                keyboardType = KeyboardType.Number, imeAction = ImeAction.Go, keyboardActions = KeyboardActions(onGo = { submit() }),
            )
        }
        InlineError(error)
        AuraButton("Turn on and sign in", ::submit, Modifier.fillMaxWidth(), loading = busy, enabled = start != null)
        AuraButton("Use a different account", onCancel, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
    }
}

private fun decodeDataUrl(url: String?): ImageBitmap? {
    if (url == null || !url.startsWith("data:image")) return null
    return runCatching {
        val bytes = Base64.decode(url.substringAfter("base64,"), Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()
}
