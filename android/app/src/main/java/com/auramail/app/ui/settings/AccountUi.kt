package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Colorize
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.data.AccountStatus
import com.auramail.app.data.ConnectionTestResult
import com.auramail.app.data.ServerEndpoint
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.StatusPill
import com.auramail.app.ui.design.Swatch
import com.auramail.app.ui.design.TextPromptDialog
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex

/* Mirrors client/src/features/settings/components/accountUi.tsx */

val ACCOUNT_COLORS = listOf("#0a84ff", "#5e5ce6", "#bf5af2", "#ff375f", "#ff9f0a", "#30d158", "#14b8c4", "#8e8e93")

val PROVIDER_NAMES = mapOf("gmail" to "Gmail", "outlook" to "Outlook", "yahoo" to "Yahoo", "icloud" to "iCloud", "zoho" to "Zoho", "fastmail" to "Fastmail", "gmx" to "GMX", "custom" to "IMAP")

val SAVE_TO_SENT = listOf(
    Triple("auto", "Automatic", "Skips the copy for providers that already file sent mail themselves (like Gmail and Outlook) so nothing is duplicated."),
    Triple("always", "Always", "Uploads a copy of every message you send to this account’s Sent folder."),
    Triple("never", "Never", "Doesn’t upload a copy — choose this if your server already saves sent mail."),
)

fun lastSyncText(at: Long?) = if (at != null && at > 0) "Synced ${timeAgo(at)}" else "Not synced yet"

data class StatusView(val tone: Tone, val label: String, val detail: String?)

fun describeStatus(status: AccountStatus?, syncEnabled: Boolean): StatusView {
    if (!syncEnabled) return StatusView(Tone.Neutral, "Paused", "Sync is turned off for this account.")
    if (status == null) return StatusView(Tone.Neutral, "Waiting", null)
    val imap = status.imap
    val sync = status.sync
    if (sync.inProgress || imap.state == "syncing") {
        val p = sync.progress
        val pct = if (p != null && p.total > 0) (p.done * 100 / p.total) else null
        return StatusView(Tone.Info, if (pct != null) "Syncing $pct%" else "Syncing", p?.folder?.takeIf { it.isNotBlank() }?.let { "Syncing $it" })
    }
    return when (imap.state) {
        "error" -> StatusView(Tone.Danger, "Connection error", imap.lastError)
        "connecting" -> StatusView(Tone.Warning, "Connecting", null)
        "disconnected" -> StatusView(Tone.Neutral, "Offline", imap.lastError)
        "disabled" -> StatusView(Tone.Neutral, "Paused", null)
        else -> if (status.smtp.state == "error") StatusView(Tone.Warning, "Sending issue", status.smtp.lastError?.let { "SMTP: $it" } ?: "SMTP check failed")
        else StatusView(Tone.Success, if (imap.state == "idle") "Live" else "Connected", if (imap.idleSupported) "Receiving new mail instantly (IDLE)" else null)
    }
}

@Composable
fun AccountStatusPill(status: AccountStatus?, syncEnabled: Boolean) {
    val s = describeStatus(status, syncEnabled)
    StatusPill(s.label, s.tone)
}

/** Rounded gradient tile with the account's initial. */
@Composable
fun AccountAvatar(name: String, color: String, size: Dp = 44.dp) {
    val c = parseHex(color)
    Box(
        Modifier.size(size).clip(RoundedCornerShape(size * 0.3f)).background(Brush.linearGradient(listOf(c, lerp(c, Color.Black, 0.3f)))),
        contentAlignment = Alignment.Center,
    ) {
        Text(name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold, fontSize = (size.value * 0.42f).sp)
    }
}

private val PROVIDER_STYLE = mapOf(
    "gmail" to (listOf(Color(0xFFEA4335), Color(0xFFC5221F)) to "G"),
    "outlook" to (listOf(Color(0xFF1A8CFF), Color(0xFF0063B1)) to "O"),
    "yahoo" to (listOf(Color(0xFF7B2CF0), Color(0xFF5A00C7)) to "Y!"),
    "icloud" to (listOf(Color(0xFF5AC8FA), Color(0xFF1E7CF2)) to ""),
    "zoho" to (listOf(Color(0xFFF0B429), Color(0xFFD9480F)) to "Z"),
    "fastmail" to (listOf(Color(0xFF3B82F6), Color(0xFF1D4ED8)) to "F"),
    "gmx" to (listOf(Color(0xFF2F5BD3), Color(0xFF1C3D8F)) to "GMX"),
    "custom" to (listOf(Color(0xFF9CA3AF), Color(0xFF4B5563)) to ""),
)

@Composable
fun ProviderLogo(provider: String, size: Dp = 40.dp, name: String? = null) {
    val (colors, label) = PROVIDER_STYLE[provider] ?: (listOf(Color(0xFF9CA3AF), Color(0xFF4B5563)) to (name ?: provider).take(1).uppercase())
    Box(
        Modifier.size(size).clip(RoundedCornerShape(size * 0.28f)).background(Brush.linearGradient(colors)),
        contentAlignment = Alignment.Center,
    ) {
        when {
            provider == "icloud" -> Icon(Icons.Outlined.Cloud, null, Modifier.size(size * 0.5f), tint = Color.White)
            provider == "custom" -> Icon(Icons.Outlined.Dns, null, Modifier.size(size * 0.5f), tint = Color.White)
            else -> Text(label, color = Color.White, fontWeight = FontWeight.Bold, fontSize = (size.value * if (label.length > 2) 0.28f else 0.42f).sp)
        }
    }
}

/** Preset swatches plus a "custom hex" option (web: ColorPicker). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AccountColorPicker(value: String, onChange: (String) -> Unit) {
    val c = Aura.colors
    var custom by remember { mutableStateOf(false) }
    val isCustom = value.lowercase() !in ACCOUNT_COLORS
    FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        ACCOUNT_COLORS.forEach { hex -> Swatch(parseHex(hex), value.equals(hex, true), hex, { onChange(hex) }, size = 30.dp) }
        Box(
            Modifier.size(38.dp).clip(CircleShape)
                .border(2.dp, if (isCustom) parseHex(value) else Color.Transparent, CircleShape).padding(4.dp).clip(CircleShape)
                .background(Brush.sweepGradient(listOf(Color(0xFFFF375F), Color(0xFFFF9F0A), Color(0xFFFFD60A), Color(0xFF30D158), Color(0xFF0A84FF), Color(0xFF5E5CE6), Color(0xFFBF5AF2), Color(0xFFFF375F))))
                .pressable(label = "Custom color") { custom = true },
            contentAlignment = Alignment.Center,
        ) {
            if (isCustom) Box(Modifier.size(14.dp).clip(CircleShape).background(parseHex(value)).border(1.5.dp, Color.White, CircleShape))
            else Icon(Icons.Outlined.Colorize, null, Modifier.size(15.dp), tint = Color.White)
        }
    }
    if (custom) {
        TextPromptDialog(
            title = "Custom color",
            label = "Hex color",
            initial = value,
            confirmLabel = "Use color",
            placeholder = "#0a84ff",
            validate = { if (Regex("^#?[0-9a-fA-F]{6}$").matches(it.trim())) null else "Use a 6-digit hex value like #0a84ff" },
            onConfirm = { onChange(if (it.startsWith("#")) it.lowercase() else "#${it.lowercase()}"); custom = false },
            onDismiss = { custom = false },
        )
    }

}

/* ───────── Server endpoint editor ───────── */

data class EndpointDraft(val host: String, val port: Int, val secure: Boolean, val user: String, val password: String = "") {
    companion object {
        fun of(e: ServerEndpoint) = EndpointDraft(e.host, e.port, e.secure, e.user, "")
    }
}

private val DEFAULT_PORTS = mapOf("imap" to (993 to 143), "smtp" to (465 to 587))

@Composable
fun EndpointFields(
    kind: String,
    value: EndpointDraft,
    onChange: (EndpointDraft) -> Unit,
    passwordPlaceholder: String? = null,
    hidePassword: Boolean = false,
    usernamePlaceholder: String? = null,
) {
    val c = Aura.colors
    val (securePort, starttlsPort) = DEFAULT_PORTS.getValue(kind)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (kind == "imap") "IN" else "OUT",
                Modifier.clip(RoundedCornerShape(6.dp)).background(c.accentSoft).padding(horizontal = 6.dp, vertical = 2.dp),
                style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = c.accentText,
            )
            Spacer(Modifier.width(8.dp))
            Text(if (kind == "imap") "Incoming mail (IMAP)" else "Outgoing mail (SMTP)", style = MaterialTheme.typography.titleSmall, color = c.text)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraTextField(value.host, { onChange(value.copy(host = it.trim())) }, Modifier.weight(1f), label = "Server", placeholder = if (kind == "imap") "imap.example.com" else "smtp.example.com", keyboardType = KeyboardType.Uri)
            AuraTextField(if (value.port > 0) "${value.port}" else "", { onChange(value.copy(port = it.filter(Char::isDigit).take(5).toIntOrNull() ?: 0)) }, Modifier.width(96.dp), label = "Port", keyboardType = KeyboardType.Number)
        }
        SelectField(
            listOf(true to "SSL/TLS (port $securePort)", false to "STARTTLS (port $starttlsPort)"),
            value.secure,
            { secure ->
                val port = when {
                    secure && value.port == starttlsPort -> securePort
                    !secure && value.port == securePort -> starttlsPort
                    else -> value.port
                }
                onChange(value.copy(secure = secure, port = port))
            },
            label = "Security",
            hint = if (value.secure) "Encrypted from the first byte (implicit TLS)." else "Connects, then upgrades to encryption (STARTTLS).",
        )
        AuraTextField(value.user, { onChange(value.copy(user = it)) }, label = "Username", placeholder = usernamePlaceholder ?: "Usually your email address", keyboardType = KeyboardType.Email)
        if (!hidePassword) {
            AuraTextField(value.password, { onChange(value.copy(password = it)) }, label = "Password", placeholder = passwordPlaceholder ?: "Password or app password", password = true)
        }
    }
}

/** IMAP + SMTP check results (web: ConnectionChecks). */
@Composable
fun ConnectionChecks(running: Boolean, result: ConnectionTestResult?, error: String?, imapHost: String?, smtpHost: String?) {
    val c = Aura.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("imap" to imapHost, "smtp" to smtpHost).forEach { (key, host) ->
            val part = if (key == "imap") result?.imap else result?.smtp
            val title = if (key == "imap") "Incoming mail (IMAP)" else "Outgoing mail (SMTP)"
            val (state, detail) = when {
                running -> "running" to (host?.takeIf { it.isNotBlank() }?.let { "Connecting to $it…" } ?: "Connecting…")
                error != null -> "fail" to error
                part == null -> "idle" to "Not tested yet"
                part.ok -> "ok" to listOfNotNull("Connected", part.latencyMs?.let { "$it ms" }, part.folderCount?.takeIf { key == "imap" }?.let { "$it folders found" }).joinToString(" · ")
                else -> "fail" to (part.error ?: "Connection failed")
            }
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.fill).padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
                    when (state) {
                        "running" -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = c.accent)
                        "ok" -> Box(Modifier.size(24.dp).clip(CircleShape).background(c.success), contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Check, null, Modifier.size(16.dp), tint = Color.White) }
                        "fail" -> Box(Modifier.size(24.dp).clip(CircleShape).background(c.danger), contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Close, null, Modifier.size(16.dp), tint = Color.White) }
                        else -> Box(Modifier.size(22.dp).clip(CircleShape).border(2.dp, c.inputBorder, CircleShape))
                    }
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
                    Text(detail, style = MaterialTheme.typography.bodySmall, color = if (state == "fail") c.danger else c.text2)
                }
            }
        }
    }
}
