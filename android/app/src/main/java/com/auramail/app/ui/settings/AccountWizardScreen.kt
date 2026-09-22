package com.auramail.app.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Account
import com.auramail.app.data.AccountInput
import com.auramail.app.data.AccountStatus
import com.auramail.app.data.ConnectionTestResult
import com.auramail.app.data.EndpointInput
import com.auramail.app.data.ProviderPreset
import com.auramail.app.data.createAccount
import com.auramail.app.data.presets
import com.auramail.app.data.statuses
import com.auramail.app.data.testConnection
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraSwitch
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.delay
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private data class WizardForm(
    val email: String = "",
    val displayName: String = "",
    val password: String = "",
    val color: String = ACCOUNT_COLORS[0],
    val syncDays: Int = 90,
    val imap: EndpointDraft = EndpointDraft("", 993, true, ""),
    val smtp: EndpointDraft = EndpointDraft("", 465, true, ""),
    val separateSmtpPassword: Boolean = false,
    val hostsTouched: Boolean = false,
    val imapUserTouched: Boolean = false,
    val smtpUserTouched: Boolean = false,
)

private val EMAIL = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")
private fun WizardForm.valid() = EMAIL.matches(email.trim()) && password.isNotEmpty() && imap.host.isNotBlank() && smtp.host.isNotBlank() && imap.port > 0 && smtp.port > 0

private val STEPS = listOf("provider" to "Provider", "details" to "Sign in", "test" to "Verify")

/** Add-account wizard (web: AccountWizard.tsx): provider → sign in → verify → done. */
@Composable
fun AccountWizardScreen(vm: MainViewModel) {
    val c = Aura.colors
    var step by remember { mutableStateOf("provider") }
    var preset by remember { mutableStateOf<ProviderPreset?>(null) }
    var form by remember { mutableStateOf(WizardForm(color = ACCOUNT_COLORS[vm.accounts.size % ACCOUNT_COLORS.size], syncDays = vm.settings.sync.initialDays)) }
    var advanced by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ConnectionTestResult?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf<String?>(null) }
    var created by remember { mutableStateOf<Account?>(null) }
    val presets = rememberLoaded { vm.api.presets() }
    // A mailbox linked with Google/Microsoft skips the password steps entirely and lands on the final screen.
    val signIn = rememberMailboxSignIn(vm) { account ->
        preset = null
        created = account
        step = "done"
        vm.reloadFolders()
    }

    fun payload(): AccountInput {
        val user = form.email.trim()
        return AccountInput(
            email = user,
            displayName = form.displayName.trim().ifBlank { user },
            color = form.color,
            provider = preset?.id ?: "custom",
            syncDays = form.syncDays,
            imap = EndpointInput(form.imap.host.trim(), form.imap.port, form.imap.secure, form.imap.user.trim().ifBlank { user }, form.password),
            smtp = EndpointInput(
                form.smtp.host.trim(), form.smtp.port, form.smtp.secure, form.smtp.user.trim().ifBlank { user },
                if (form.separateSmtpPassword && form.smtp.password.isNotEmpty()) form.smtp.password else form.password,
            ),
        )
    }

    fun runTest() {
        step = "test"; testing = true; result = null; testError = null; saveError = null
        val p = payload()
        vm.launch {
            try {
                result = vm.api.testConnection(buildJsonObject {
                    put("imap", buildJsonObject { put("host", p.imap.host); put("port", p.imap.port); put("secure", p.imap.secure); put("user", p.imap.user); put("password", p.imap.password ?: "") })
                    put("smtp", buildJsonObject { put("host", p.smtp.host); put("port", p.smtp.port); put("secure", p.smtp.secure); put("user", p.smtp.user); put("password", p.smtp.password ?: "") })
                })
            } catch (e: Exception) {
                testError = e.message ?: "Test failed"
            } finally {
                testing = false
            }
        }
    }

    fun save() {
        saving = true; saveError = null
        vm.launch {
            try {
                created = vm.api.createAccount(payload())
                step = "done"
                vm.reloadAccounts(); vm.reloadFolders()
            } catch (e: Exception) {
                saveError = e.message ?: "Couldn’t add the account"
            } finally {
                saving = false
            }
        }
    }

    fun back() {
        when (step) {
            "details" -> step = "provider"
            "test" -> if (!testing) step = "details"
            else -> vm.back()
        }
    }
    BackHandler(enabled = step == "details" || step == "test") { back() }

    val bothOk = result?.imap?.ok == true && result?.smtp?.ok == true
    val index = STEPS.indexOfFirst { it.first == step }
    SettingsPage(
        vm, SettingsId.Accounts,
        title = if (step == "done") "Account added" else "Add an email account",
        description = when (step) {
            "provider" -> "Choose your email provider."
            "details" -> preset?.let { "Sign in to ${it.name}." } ?: "Sign in."
            "test" -> "Checking that AuraMail can receive and send mail."
            else -> "Your mail is on its way."
        },
    ) {
        if (step != "done") StepDots(index)
        when (step) {
            "provider" -> LoadedContent(presets, "email providers") { list ->
                // No password: Gmail / Microsoft 365 / NHSmail are linked by signing in (web: ProviderStep).
                MailboxSignInButtons(signIn)
                Text(MAILBOX_SIGN_IN_BLURB, Modifier.padding(horizontal = 6.dp, vertical = 8.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
                OrPasswordDivider(Modifier.padding(bottom = 12.dp))
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    list.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            pair.forEach { p ->
                                Column(
                                    Modifier.weight(1f).glass(corner = 18.dp).pressable(label = p.name) {
                                        preset = p
                                        form = form.copy(
                                            imap = form.imap.copy(host = p.imap.host, port = p.imap.port, secure = p.imap.secure),
                                            smtp = form.smtp.copy(host = p.smtp.host, port = p.smtp.port, secure = p.smtp.secure),
                                            hostsTouched = false,
                                        )
                                        advanced = p.id == "custom" || p.imap.host.isBlank()
                                        step = "details"
                                    }.padding(14.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    ProviderLogo(p.id, 44.dp, p.name)
                                    Spacer(Modifier.height(10.dp))
                                    Text(p.name, style = MaterialTheme.typography.labelLarge, color = c.text, textAlign = TextAlign.Center, maxLines = 2)
                                }
                            }
                            if (pair.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
            "details" -> preset?.let { p ->
                DetailsStep(p, form, { form = it }, advanced, { advanced = it })
                AuraButton("Continue", ::runTest, Modifier.fillMaxWidth(), enabled = form.valid())
                AuraButton("Back to providers", { step = "provider" }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
            }
            "test" -> {
                ConnectionChecks(testing, result, testError, form.imap.host, form.smtp.host)
                if (!testing && (result != null || testError != null) && !bothOk) {
                    Callout(
                        "Things to check",
                        "• Many providers need an app password instead of your normal password.\n• Make sure IMAP access is enabled in your mailbox settings.\n• Double-check the server names, ports and security under Advanced settings.",
                        tone = Tone.Warning,
                    )
                }
                InlineError(saveError)
                if (!testing) {
                    if (bothOk) {
                        AuraButton("Add account", ::save, Modifier.fillMaxWidth(), loading = saving)
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            AuraButton("Test again", ::runTest, Modifier.weight(1f), kind = ButtonKind.Secondary)
                            AuraButton("Add anyway", ::save, Modifier.weight(1f), loading = saving)
                        }
                    }
                    AuraButton("Edit details", { step = "details" }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
                }
            }
            else -> created?.let { acct ->
                DoneStep(vm, acct)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AuraButton("Add another", {
                        step = "provider"; preset = null; created = null; result = null
                        form = WizardForm(color = ACCOUNT_COLORS[(vm.accounts.size) % ACCOUNT_COLORS.size], syncDays = vm.settings.sync.initialDays)
                    }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Add)
                    AuraButton("Done", { vm.back() }, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun StepDots(index: Int) {
    val c = Aura.colors
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 6.dp)) {
        STEPS.forEachIndexed { i, (_, label) ->
            Box(
                Modifier.size(24.dp).clip(CircleShape).background(if (i < index) c.accent else if (i == index) c.accentSoft else c.fillActive)
                    .border(if (i == index) 1.dp else 0.dp, if (i == index) c.accent else c.fillActive, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                if (i < index) Icon(Icons.Outlined.Check, null, Modifier.size(14.dp), tint = c.onAccent)
                else Text("${i + 1}", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = if (i == index) c.accentText else c.text2)
            }
            Spacer(Modifier.width(6.dp))
            Text(label, style = MaterialTheme.typography.labelMedium, color = if (i <= index) c.text else c.text2)
            if (i < STEPS.lastIndex) Box(Modifier.padding(horizontal = 8.dp).width(22.dp).height(1.5.dp).background(c.separator))
        }
    }
}

@Composable
private fun DetailsStep(preset: ProviderPreset, form: WizardForm, set: (WizardForm) -> Unit, advanced: Boolean, setAdvanced: (Boolean) -> Unit) {
    val c = Aura.colors
    val isCustom = preset.id == "custom" || preset.imap.host.isBlank()
    fun setEmail(email: String) {
        var next = form.copy(email = email)
        val domain = email.substringAfter('@', "").trim().lowercase()
        if (!form.imapUserTouched) next = next.copy(imap = next.imap.copy(user = email.trim()))
        if (!form.smtpUserTouched) next = next.copy(smtp = next.smtp.copy(user = email.trim()))
        if (isCustom && !form.hostsTouched && domain.contains('.')) next = next.copy(imap = next.imap.copy(host = "imap.$domain"), smtp = next.smtp.copy(host = "smtp.$domain"))
        set(next)
    }
    val emailInvalid = form.email.length > 3 && form.email.contains('@') && !EMAIL.matches(form.email.trim())
    if (preset.note != null) Callout(preset.name, preset.note, icon = Icons.Outlined.Info)
    GlassCard {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            AuraTextField(form.email, ::setEmail, label = "Email address", placeholder = "you@example.com", keyboardType = KeyboardType.Email, error = if (emailInvalid) "That doesn’t look like an email address" else null)
            AuraTextField(form.displayName, { set(form.copy(displayName = it)) }, label = "Display name", placeholder = "Alex Morgan", hint = "Shown to people you email.")
            AuraTextField(
                form.password, { set(form.copy(password = it)) },
                label = if (preset.note?.contains("app", ignoreCase = true) == true) "App password" else "Password",
                password = true, hint = "Stored encrypted on this server and never shown again.",
            )
        }
        Hairline()
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Color", style = MaterialTheme.typography.labelLarge, color = c.text2)
            AccountColorPicker(form.color) { set(form.copy(color = it)) }
            SelectField(SYNC_WINDOWS, form.syncDays, { set(form.copy(syncDays = it)) }, label = "Download mail from")
        }
    }
    GlassCard {
        Row(
            Modifier.fillMaxWidth().pressable(label = "Advanced settings", scaleDown = false) { setAdvanced(!advanced) }.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Advanced settings", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
                Text(
                    if (form.imap.host.isNotBlank()) "${form.imap.host}:${form.imap.port} · ${form.smtp.host.ifBlank { "—" }}:${form.smtp.port}" else "Server names, ports and security",
                    style = MaterialTheme.typography.bodySmall, color = c.text2,
                )
            }
            Icon(if (advanced) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = c.text2)
        }
        if (advanced) {
            Hairline()
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                EndpointFields("imap", form.imap, { imap ->
                    set(form.copy(imap = imap, imapUserTouched = form.imapUserTouched || imap.user != form.imap.user, hostsTouched = form.hostsTouched || imap.host != form.imap.host))
                }, hidePassword = true, usernamePlaceholder = form.email.ifBlank { "you@example.com" })
                Hairline(start = 0.dp)
                EndpointFields("smtp", form.smtp, { smtp ->
                    set(form.copy(smtp = smtp, smtpUserTouched = form.smtpUserTouched || smtp.user != form.smtp.user, hostsTouched = form.hostsTouched || smtp.host != form.smtp.host))
                }, hidePassword = true, usernamePlaceholder = form.email.ifBlank { "you@example.com" })
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Use a different password for sending", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = c.text)
                    AuraSwitch(form.separateSmtpPassword, { set(form.copy(separateSmtpPassword = it)) })
                }
                if (form.separateSmtpPassword) {
                    AuraTextField(form.smtp.password, { set(form.copy(smtp = form.smtp.copy(password = it))) }, label = "SMTP password", password = true)
                }
            }
        }
    }
}

@Composable
private fun DoneStep(vm: MainViewModel, account: Account) {
    val c = Aura.colors
    var status by remember { mutableStateOf<AccountStatus?>(null) }
    LaunchedEffect(account.id) {
        // Follow the first sync for a while (live, from the server).
        repeat(60) {
            status = runCatching { vm.api.statuses().firstOrNull { it.accountId == account.id } }.getOrNull() ?: status
            if (status?.let { !it.sync.inProgress && it.sync.lastSyncAt != null } == true) return@LaunchedEffect
            delay(2_000)
        }
    }
    val progress = status?.sync?.progress
    val finished = status != null && !status!!.sync.inProgress && status!!.sync.lastSyncAt != null
    val pct = if (progress != null && progress.total > 0) (progress.done.toFloat() / progress.total).coerceIn(0f, 1f) else null
    GlassCard {
        Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(
                Modifier.size(72.dp).clip(RoundedCornerShape(22.dp)).background(Brush.linearGradient(listOf(parseHex(account.color), c.accent))),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Check, null, Modifier.size(38.dp), tint = c.onAccent) }
            Text(account.title, style = MaterialTheme.typography.titleLarge, color = c.text)
            Text(account.email, style = MaterialTheme.typography.bodyMedium, color = c.text2)
            Spacer(Modifier.height(6.dp))
            Text(if (finished) "Your mail is ready" else "Syncing your mail…", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
            if (finished || pct != null) LinearProgressIndicator(progress = { if (finished) 1f else pct ?: 0f }, Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)), color = c.accent, trackColor = c.fillActive)
            else LinearProgressIndicator(Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)), color = c.accent, trackColor = c.fillActive)
            Text(
                if (finished) "You can close this screen." else progress?.folder?.takeIf { it.isNotBlank() }?.let { "${describeStatus(status, true).label} · $it" } ?: "This can take a few minutes for large mailboxes. You can close this screen.",
                style = MaterialTheme.typography.bodySmall, color = c.text2, textAlign = TextAlign.Center,
            )
        }
    }
}
