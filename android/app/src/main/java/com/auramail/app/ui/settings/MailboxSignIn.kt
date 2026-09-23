package com.auramail.app.ui.settings

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.auramail.app.data.Account
import com.auramail.app.data.startMailboxReconnect
import com.auramail.app.data.startMailboxSignIn
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura

/*
 * "Continue with Google / Microsoft" — links a mailbox without a password (Gmail, Microsoft 365, NHSmail).
 * Mirrors client/src/lib/mailboxSignIn.ts and client/src/features/settings/components/MailboxSignIn.tsx.
 *
 * The web client opens a popup and reads the result from the redirect. Android can't: the server sends the browser to
 * <PUBLIC_URL>/mail?mailbox=… , an ordinary web page this app has no claim on. So the consent page opens in a Custom
 * Tab (providers reject embedded WebViews) and, when the user comes back, the app simply re-reads GET /api/accounts
 * and reports what actually changed — offering Retry when nothing did.
 */

const val MAILBOX_SIGN_IN_BLURB =
    "Gmail, Microsoft 365 and NHSmail no longer accept passwords for mail apps — sign in and AuraMail is granted access without ever seeing your password."

fun mailboxProviderLabel(provider: String) = if (provider == "google") "Google" else "Microsoft"

private fun providerLogoId(provider: String) = if (provider == "google") "gmail" else "outlook"

/** Drives one mailbox sign-in at a time and reconciles the result when the browser hands control back. */
@Stable
class MailboxSignIn internal constructor(private val vm: MainViewModel, private val onLinked: (Account) -> Unit = {}) {
    private data class Pending(val provider: String, val accountId: String?, val before: List<Account>)

    /** A sign-in the user asked for; the explainer is showing and nothing has opened yet. */
    internal data class Prompt(val provider: String, val accountId: String?)

    /** "google" / "microsoft" while that button is working; null when idle. */
    var busy by mutableStateOf<String?>(null)
        private set

    private var pending by mutableStateOf<Pending?>(null)

    internal var prompt by mutableStateOf<Prompt?>(null)
        private set

    val running: Boolean get() = busy != null

    /** The server this app talks to, without the scheme — the browser must be signed in to *this* AuraMail. */
    internal val serverHost: String get() = vm.api.serverUrl.substringAfter("://")

    /** Tapping a sign-in button explains what is about to happen instead of jumping straight to the browser. */
    fun request(provider: String, accountId: String? = null) {
        if (busy != null) return
        prompt = Prompt(provider, accountId)
    }

    internal fun dismissPrompt() {
        prompt = null
    }

    internal fun confirmPrompt(context: Context) {
        val p = prompt ?: return
        prompt = null
        start(context, p.provider, p.accountId)
    }

    /**
     * Opens the AuraMail web app in the same browser so the user can sign in there first. The provider's redirect
     * comes back to this server's callback, which needs that session — without it the browser is answered
     * "Authentication required" and no mailbox is linked.
     */
    internal fun openAuraMailWeb(context: Context) {
        if (!openInBrowser(context, "${vm.api.serverUrl}/mail")) vm.toast("No browser on this phone can open $serverHost.")
    }

    /** [accountId] set = sign in again for an existing OAuth mailbox (`POST /accounts/{id}/reconnect`). */
    fun start(context: Context, provider: String, accountId: String? = null) {
        if (busy != null) return
        busy = provider
        vm.launch("Couldn’t sign in to ${mailboxProviderLabel(provider)}") {
            try {
                val before = runCatching { vm.api.accounts() }.getOrDefault(vm.accounts)
                val start = if (accountId != null) vm.api.startMailboxReconnect(accountId) else vm.api.startMailboxSignIn(provider)
                pending = Pending(provider, accountId, before)
                if (!openInBrowser(context, start.url)) {
                    pending = null
                    busy = null
                    vm.toast("No browser on this phone can open the sign-in page.")
                }
            } catch (e: Exception) {
                pending = null
                busy = null
                throw e
            }
        }
    }

    /** Called when the app is resumed after the Custom Tab closes. */
    internal fun onResumed(context: Context) {
        val p = pending ?: return
        pending = null
        vm.launch("Couldn’t check your accounts") {
            try {
                val after = vm.api.accounts()
                vm.setAccountsLocal(after)
                when (val outcome = mailboxSignInOutcome(p.before, after, p.accountId)) {
                    is SignInOutcome.Linked -> {
                        vm.toast("${outcome.account.email} added")
                        onLinked(outcome.account)
                    }
                    is SignInOutcome.Reconnected -> vm.toast("${outcome.account.email} reconnected")
                    // The most common cause by far: the browser had no AuraMail session, so the provider's redirect
                    // was refused by the callback before any mailbox could be linked.
                    SignInOutcome.Unchanged -> vm.toastAction(
                        "Nothing changed — the sign-in didn’t finish. If the browser showed “Authentication required”, sign in to AuraMail there first, then try again.",
                        "Retry",
                    ) { start(context, p.provider, p.accountId) }
                }
            } finally {
                busy = null
            }
        }
    }
}

/** What re-reading the account list after the browser closed actually proved. */
internal sealed interface SignInOutcome {
    data class Linked(val account: Account) : SignInOutcome
    data class Reconnected(val account: Account) : SignInOutcome

    /** The account list is exactly as it was: the user backed out, or the provider refused. */
    data object Unchanged : SignInOutcome
}

/**
 * Decides what happened, from the account list before the browser opened and the one read after it closed.
 *
 * A mailbox that was already healthy still reports a fresh sign-in, because the server bumps `oauthConnectedAt` on
 * every link and relink. Servers that don't send it fall back to "the mailbox stopped needing a reconnect"; when
 * neither is true nothing is claimed and the caller offers Retry.
 */
internal fun mailboxSignInOutcome(before: List<Account>, after: List<Account>, accountId: String?): SignInOutcome {
    after.firstOrNull { a -> before.none { it.id == a.id } }?.let { return SignInOutcome.Linked(it) }
    val target = accountId?.let { id -> after.firstOrNull { it.id == id } } ?: return SignInOutcome.Unchanged
    val was = before.firstOrNull { it.id == target.id }
    val signedInAgain = target.oauthConnectedAt != null && (was?.oauthConnectedAt == null || target.oauthConnectedAt > was.oauthConnectedAt)
    val stoppedNeedingReconnect = was?.needsReconnect == true && !target.needsReconnect
    return if (signedInAgain || stoppedNeedingReconnect) SignInOutcome.Reconnected(target) else SignInOutcome.Unchanged
}

/** Opens [url] in a Custom Tab, falling back to any browser. Returns false when the phone has none. */
private fun openInBrowser(context: Context, url: String): Boolean {
    val uri = Uri.parse(url)
    val tab = CustomTabsIntent.Builder().setShowTitle(true).build()
    tab.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
        tab.launchUrl(context, uri)
        true
    } catch (_: ActivityNotFoundException) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }
}

/**
 * One sign-in controller per screen. It watches the lifecycle so that returning from the Custom Tab re-reads the
 * account list.
 */
@Composable
fun rememberMailboxSignIn(vm: MainViewModel, onLinked: (Account) -> Unit = {}): MailboxSignIn {
    val latest by rememberUpdatedState(onLinked)
    val controller = remember(vm) { MailboxSignIn(vm) { latest(it) } }
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, controller) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) controller.onResumed(context)
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    // Every screen that offers a sign-in gets the "this happens in your browser" step for free.
    MailboxSignInPrompt(controller)
    return controller
}

/**
 * What the user is about to walk into. The last leg of the flow is the provider redirecting the *browser* to this
 * server's callback, and that callback needs an AuraMail session of its own — linking a mailbox to whoever merely
 * holds the link would let someone else's mailbox be attached to an attacker's account. So say it plainly, name the
 * server, and offer to open AuraMail there first.
 */
@Composable
private fun MailboxSignInPrompt(signIn: MailboxSignIn) {
    val c = Aura.colors
    val p = signIn.prompt ?: return
    val context = LocalContext.current
    val label = mailboxProviderLabel(p.provider)
    GlassSheet(onDismiss = { signIn.dismissPrompt() }, title = "Sign in to $label") {
        Text(
            "This happens in your browser, not in the app. $label sends you back to your AuraMail server to finish, " +
                "so that browser has to be signed in to AuraMail as well — otherwise it answers “Authentication required” and no mailbox is linked.",
            style = MaterialTheme.typography.bodyMedium, color = c.text,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Server", Modifier.padding(end = 10.dp), style = MaterialTheme.typography.labelLarge, color = c.text2)
            Text(signIn.serverHost, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
        }
        AuraButton("Continue to $label", { signIn.confirmPrompt(context) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.OpenInBrowser)
        AuraButton(
            "Open AuraMail in the browser first", { signIn.openAuraMailWeb(context) }, Modifier.fillMaxWidth(),
            kind = ButtonKind.Secondary, icon = Icons.Outlined.Language,
        )
        Text(
            "Opens ${signIn.serverHost} in the same browser. Sign in there, come back, and tap “Continue to $label”.",
            style = MaterialTheme.typography.bodySmall, color = c.text2,
        )
        AuraButton("Cancel", { signIn.dismissPrompt() }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
    }
}

/** "Continue with Google" / "Continue with Microsoft", stacked (web: MailboxSignInButtons). */
@Composable
fun MailboxSignInButtons(signIn: MailboxSignIn, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        listOf("google", "microsoft").forEach { provider ->
            ProviderSignInButton(
                provider = provider,
                loading = signIn.busy == provider,
                enabled = !signIn.running,
                onClick = { signIn.request(provider) },
            )
        }
    }
}

@Composable
private fun ProviderSignInButton(provider: String, loading: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val c = Aura.colors
    val label = "Continue with ${mailboxProviderLabel(provider)}"
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 52.dp).clip(shape).background(c.glassStrong)
            .border(0.8.dp, c.inputBorder, shape)
            .pressable(enabled = enabled && !loading, label = label, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (loading) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = c.accent)
        else ProviderLogo(providerLogoId(provider), 24.dp, mailboxProviderLabel(provider))
        Spacer(Modifier.width(10.dp))
        Text(label, style = MaterialTheme.typography.titleSmall, color = if (enabled) c.text else c.text2)
    }
}

/** "or set up with a password" (web: the divider under the sign-in buttons in ProviderStep). */
@Composable
fun OrPasswordDivider(modifier: Modifier = Modifier) {
    val c = Aura.colors
    Row(modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(0.8.dp).background(c.separator))
        Text(
            "or set up with a password",
            Modifier.padding(horizontal = 12.dp),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Medium,
            color = c.text2,
        )
        Box(Modifier.weight(1f).height(0.8.dp).background(c.separator))
    }
}

/** Shown on a linked mailbox whose Google/Microsoft access was revoked or expired (web: ReconnectButton). */
@Composable
fun ReconnectButton(signIn: MailboxSignIn, account: Account, modifier: Modifier = Modifier, small: Boolean = false) {
    val provider = account.oauthProvider ?: return
    AuraButton(
        if (account.needsReconnect) "Reconnect" else "Sign in again",
        { signIn.request(provider, account.id) },
        modifier,
        kind = if (account.needsReconnect) ButtonKind.Primary else ButtonKind.Secondary,
        icon = Icons.Outlined.Refresh,
        loading = signIn.busy == provider,
        enabled = !signIn.running,
        small = small,
    )
}

/** "Needs reconnect" warning, for the account row and the detail header. */
@Composable
fun NeedsReconnectBadge() {
    com.auramail.app.ui.design.AuraBadge("Needs reconnect", com.auramail.app.ui.design.Tone.Warning)
}

/**
 * The panel that replaces the password fields for an OAuth mailbox: there is no password to edit, so it shows how the
 * mailbox is signed in, the servers read-only, and a Reconnect button (web: AccountCard's OAuth panel).
 */
@Composable
fun OAuthAccountPanel(signIn: MailboxSignIn, account: Account, modifier: Modifier = Modifier) {
    val c = Aura.colors
    val label = account.oauthLabel ?: return
    GlassCard(modifier) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ProviderLogo(providerLogoId(account.oauthProvider!!), 30.dp, label)
                Spacer(Modifier.width(10.dp))
                Text("Signed in with $label", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
            }
            Text(
                if (account.needsReconnect) "$label ended this session. Sign in again to resume syncing and sending."
                else "AuraMail holds an access token for ${account.email} — there is no password to manage.",
                style = MaterialTheme.typography.bodyMedium,
                color = c.text2,
            )
            Text(
                "IMAP ${account.imap.host}:${account.imap.port} · SMTP ${account.smtp.host}:${account.smtp.port}",
                style = MaterialTheme.typography.bodySmall,
                color = c.text3,
            )
            Spacer(Modifier.height(2.dp))
            ReconnectButton(signIn, account, Modifier.fillMaxWidth())
        }
    }
}
