package com.auramail.app.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.CloudQueue
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.data.IntegrationsState
import com.auramail.app.data.OAuthIntegration
import com.auramail.app.data.connectDropbox
import com.auramail.app.data.deleteOauthConfig
import com.auramail.app.data.disconnectIntegration
import com.auramail.app.data.integrations
import com.auramail.app.data.oauthConfig
import com.auramail.app.data.saveOauthConfig
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private data class OAuthMeta(val name: String, val tagline: String, val console: String, val steps: List<String>)

private val OAUTH_META = mapOf(
    "google" to OAuthMeta("Google", "Google Calendar events and Google Drive files", "Google Cloud Console", listOf(
        "Create a project in Google Cloud Console and enable the Google Calendar API and Google Drive API.",
        "Configure the OAuth consent screen (External or Internal).",
        "Create an OAuth client ID of type “Web application”.",
        "Add the redirect URI below as an authorized redirect URI, then paste the client ID and secret here.",
    )),
    "microsoft" to OAuthMeta("Microsoft", "Outlook calendar events and OneDrive files", "Microsoft Entra admin center", listOf(
        "In Microsoft Entra, open App registrations → New registration.",
        "Choose “Web” as the platform and add the redirect URI below.",
        "Under API permissions add Calendars.ReadWrite, Files.ReadWrite and offline_access (Microsoft Graph, delegated).",
        "Create a client secret under Certificates & secrets, then paste the Application (client) ID and secret here.",
    )),
)

private fun friendlyScope(scope: String) = when {
    scope.contains("calendar") -> "Calendar"
    scope.contains("drive") -> "Drive files"
    scope.contains("email") || scope == "openid" -> "Email address"
    else -> scope.replace(Regex("^https?://[^/]+/(auth/)?"), "")
}

@Composable
fun IntegrationsSection(vm: MainViewModel) {
    val state = rememberLoaded { vm.api.integrations() }
    SettingsPage(vm, SettingsId.Integrations) {
        PhoneCalendarCard(vm)
        Callout("Works without connecting", "“Add to Google Calendar” and .ics links on emails always work. Connect an account to create events directly and attach or save files to your cloud storage.", icon = Icons.Outlined.EventAvailable)
        LoadedContent(state, "integrations") { s: IntegrationsState ->
            OAuthCard(vm, "google", s.google) { state.reload() }
            OAuthCard(vm, "microsoft", s.microsoft) { state.reload() }
            DropboxCard(vm, s) { state.reload() }
        }
    }
}

@Composable
private fun Logo(provider: String) {
    val bg = when (provider) {
        "google" -> Brush.linearGradient(listOf(Color.White, Color(0xFFF1F3F4)))
        "microsoft" -> Brush.linearGradient(listOf(Color(0xFFF3F3F3), Color(0xFFE6E6E6)))
        else -> Brush.linearGradient(listOf(Color(0xFF0061FF), Color(0xFF0048C2)))
    }
    Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(bg), contentAlignment = Alignment.Center) {
        when (provider) {
            "google" -> Text("G", fontWeight = FontWeight.Bold, fontSize = 22.sp, color = Color(0xFF4285F4))
            "microsoft" -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) { Box(Modifier.size(9.dp).background(Color(0xFFF25022))); Box(Modifier.size(9.dp).background(Color(0xFF7FBA00))) }
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) { Box(Modifier.size(9.dp).background(Color(0xFF00A4EF))); Box(Modifier.size(9.dp).background(Color(0xFFFFB900))) }
            }
            else -> Icon(Icons.Outlined.CloudQueue, null, Modifier.size(24.dp), tint = Color.White)
        }
    }
}

@Composable
private fun CardHeader(provider: String, title: String, tagline: String, badge: @Composable () -> Unit) {
    val c = Aura.colors
    Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Logo(provider)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = c.text)
            Text(tagline, style = MaterialTheme.typography.bodySmall, color = c.text2)
        }
        badge()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OAuthCard(vm: MainViewModel, provider: String, s: OAuthIntegration, reload: () -> Unit) {
    val c = Aura.colors
    val meta = OAUTH_META.getValue(provider)
    var confirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var showConfig by remember { mutableStateOf(false) }
    GlassCard {
        CardHeader(provider, meta.name, meta.tagline) {
            when {
                s.connected -> AuraBadge("Connected", Tone.Success)
                !s.configured -> AuraBadge("Needs setup", Tone.Warning)
                else -> AuraBadge("Not connected")
            }
        }
        Hairline()
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when {
                s.connected -> {
                    Text("Connected as ${s.email ?: "your account"}", style = MaterialTheme.typography.bodyMedium, color = c.text)
                    if (s.scopes.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        s.scopes.map(::friendlyScope).distinct().forEach { AuraBadge(it) }
                    }
                    AuraButton("Disconnect", { confirm = true }, kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.Logout, small = true)
                }
                s.configured -> {
                    Text("You’ll sign in to ${meta.name} inside AuraMail to approve access, then come straight back here.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                    AuraButton("Connect ${meta.name}", { vm.navigate(Route.IntegrationConnect(provider)) }, icon = Icons.AutoMirrored.Outlined.OpenInNew)
                }
                vm.isAdmin -> OAuthConfigForm(vm, provider, existing = false) { reload() }
                else -> Text("${meta.name} sign-in hasn’t been set up on this server yet. Ask your administrator to add an OAuth app under Calendar & cloud.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
            }
        }
        if (vm.isAdmin && s.configured) {
            Hairline()
            Row(Modifier.fillMaxWidth().pressable(label = "OAuth app settings", scaleDown = false) { showConfig = !showConfig }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("OAuth app settings (administrator)", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = c.text2)
                Icon(if (showConfig) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = c.text2)
            }
            if (showConfig) Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) { OAuthConfigForm(vm, provider, existing = true) { showConfig = false; reload() } }
        }
    }
    if (confirm) {
        ConfirmDialog("Disconnect ${meta.name}?", "AuraMail forgets the access tokens. Events and files you already created stay in your account.", "Disconnect", danger = true, busy = busy,
            onDismiss = { confirm = false },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t disconnect ${meta.name}") {
                    try {
                        vm.api.disconnectIntegration(provider)
                        vm.toast("${meta.name} disconnected")
                        confirm = false
                        reload()
                    } finally {
                        busy = false
                    }
                }
            })
    }
}

@Composable
private fun OAuthConfigForm(vm: MainViewModel, provider: String, existing: Boolean, onSaved: () -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    val meta = OAUTH_META.getValue(provider)
    val config = rememberLoaded(provider) { vm.api.oauthConfig(provider) }
    var clientId by remember { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    var tenant by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmRemove by remember { mutableStateOf(false) }
    val redirect = config.data?.redirectUri ?: "${vm.api.serverUrl}/api/integrations/$provider/callback"
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (!existing) {
            Text("Set up ${meta.name} sign-in for this server", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
            meta.steps.forEachIndexed { i, step -> Text("${i + 1}. $step", style = MaterialTheme.typography.bodySmall, color = c.text2) }
            Text("Open ${meta.console} in a browser to do this.", style = MaterialTheme.typography.bodySmall, color = c.text2)
        }
        Text("Authorized redirect URI", style = MaterialTheme.typography.labelLarge, color = c.text2)
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.fill).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(redirect, Modifier.weight(1f).padding(vertical = 10.dp), style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = c.text)
            PlainIconButton(Icons.Outlined.ContentCopy, "Copy redirect URI", {
                (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Redirect URI", redirect))
                vm.toast("Redirect URI copied")
            })
        }
        Text("Register this exact address with your OAuth app.", style = MaterialTheme.typography.bodySmall, color = c.text3)
        AuraTextField(clientId, { clientId = it }, label = if (provider == "microsoft") "Application (client) ID" else "Client ID",
            placeholder = config.data?.clientId ?: if (provider == "google") "1234-abc.apps.googleusercontent.com" else "00000000-0000-0000-0000-000000000000", mono = true)
        AuraTextField(secret, { secret = it }, label = "Client secret", password = true, hint = if (existing) "Stored encrypted. Enter it again to update." else "Stored encrypted — never shown again.")
        if (provider == "microsoft") AuraTextField(tenant, { tenant = it }, label = "Tenant", placeholder = config.data?.tenant ?: "common", hint = "Optional — “common” allows any Microsoft account.", mono = true)
        InlineError(error)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (existing) AuraButton("Remove app", { confirmRemove = true }, Modifier.weight(1f), kind = ButtonKind.DangerGhost, icon = Icons.Outlined.LinkOff, small = true)
            AuraButton(if (existing) "Update credentials" else "Save credentials", {
                val id = clientId.trim().ifBlank { if (existing) config.data?.clientId.orEmpty() else "" }
                if (id.isBlank() || secret.isBlank()) { error = "Enter both the client ID and the client secret"; return@AuraButton }
                saving = true; error = null
                vm.launch {
                    try {
                        vm.api.saveOauthConfig(provider, buildJsonObject {
                            put("clientId", id)
                            put("clientSecret", secret.trim())
                            if (provider == "microsoft" && tenant.isNotBlank()) put("tenant", tenant.trim())
                        })
                        secret = ""
                        vm.toast("${meta.name} sign-in is ready — everyone on this server can now connect their account.")
                        onSaved()
                    } catch (e: Exception) {
                        error = e.message
                    } finally {
                        saving = false
                    }
                }
            }, Modifier.weight(1f), loading = saving, small = true)
        }
    }
    if (confirmRemove) {
        ConfirmDialog("Remove the ${meta.name} OAuth app?", "Users won’t be able to connect new accounts until it’s configured again.", "Remove", danger = true,
            onDismiss = { confirmRemove = false },
            onConfirm = {
                vm.launch("Couldn’t remove the configuration") {
                    vm.api.deleteOauthConfig(provider)
                    vm.toast("${meta.name} OAuth app removed")
                    confirmRemove = false
                    onSaved()
                }
            })
    }
}

@Composable
private fun DropboxCard(vm: MainViewModel, s: IntegrationsState, reload: () -> Unit) {
    val c = Aura.colors
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf(false) }
    GlassCard {
        CardHeader("dropbox", "Dropbox", "Attach files from Dropbox and save attachments to it") {
            if (s.dropbox.connected) AuraBadge("Connected", Tone.Success) else AuraBadge("Not connected")
        }
        Hairline()
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (s.dropbox.connected) {
                Text("Connected" + (s.dropbox.email?.let { " as $it" } ?: ""), style = MaterialTheme.typography.bodyMedium, color = c.text)
                AuraButton("Disconnect", { confirm = true }, kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.Logout, small = true)
            } else {
                Text("Create an app at dropbox.com/developers with files.content.read and files.content.write permissions, then generate an access token and paste it below.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                AuraTextField(token, { token = it }, label = "Access token", placeholder = "sl.B…", password = true, error = error)
                AuraButton("Connect", {
                    if (token.isBlank()) { error = "Paste your Dropbox access token"; return@AuraButton }
                    busy = true; error = null
                    vm.launch {
                        try {
                            vm.api.connectDropbox(token.trim())
                            token = ""
                            vm.toast("Dropbox connected")
                            reload()
                        } catch (e: Exception) {
                            error = e.message
                        } finally {
                            busy = false
                        }
                    }
                }, loading = busy, small = true)
            }
        }
    }
    if (confirm) {
        ConfirmDialog("Disconnect Dropbox?", "AuraMail forgets the access token.", "Disconnect", danger = true, busy = busy,
            onDismiss = { confirm = false },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t disconnect Dropbox") {
                    try {
                        vm.api.disconnectIntegration("dropbox")
                        vm.toast("Dropbox disconnected")
                        confirm = false
                        reload()
                    } finally {
                        busy = false
                    }
                }
            })
    }
}
