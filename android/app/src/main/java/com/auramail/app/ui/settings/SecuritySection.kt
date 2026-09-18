package com.auramail.app.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.EnhancedEncryption
import androidx.compose.material.icons.outlined.FileOpen
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Storage
import androidx.compose.material.icons.outlined.Upload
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.PgpKey
import com.auramail.app.data.deleteKey
import com.auramail.app.data.generateKey
import com.auramail.app.data.importKey
import com.auramail.app.data.pgpKeys
import com.auramail.app.data.publicKey
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.fullDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

fun formatFingerprint(fp: String): String {
    val groups = fp.filter { it.isLetterOrDigit() }.uppercase().chunked(4)
    return if (groups.size > 5) groups.take(5).joinToString(" ") + "  " + groups.drop(5).joinToString(" ") else groups.joinToString(" ")
}

@Composable
fun SecuritySection(vm: MainViewModel) {
    val c = Aura.colors
    val ctx = LocalContext.current
    val keys = rememberLoaded { vm.api.pgpKeys() }
    var generate by remember { mutableStateOf(false) }
    var import by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<PgpKey?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun withPublicKey(k: PgpKey, use: (String) -> Unit) = vm.launch("Couldn’t export the public key") { use(vm.api.publicKey(k.id)) }

    SettingsPage(vm, SettingsId.Security) {
        Callout("Encrypted at rest", "Every message, attachment, contact and setting is stored encrypted with AES-256-GCM using a key unique to your user. Search uses a private blind index.", icon = Icons.Outlined.Storage, tone = Tone.Success)
        Callout("End-to-end with OpenPGP", "Encrypt mail so only recipients holding the private key can read it, sign outgoing messages, and automatically decrypt and verify mail sent to you.", icon = Icons.Outlined.EnhancedEncryption)
        LoadedContent(keys, "your encryption keys") { list ->
            val own = list.filter { it.kind == "own" }
            val contacts = list.filter { it.kind != "own" }
            SectionHeader("Your keys", description = "Your private key decrypts mail sent to you. Share the public key so people can encrypt to you.",
                action = { AuraButton("Generate", { generate = true }, kind = if (own.isEmpty()) ButtonKind.Primary else ButtonKind.Ghost, icon = Icons.Outlined.Add, small = true) })
            GlassCard {
                if (own.isEmpty()) EmptyState(Icons.Outlined.Key, "No key pair yet", message = "Generate one for each address you want to receive encrypted mail on.")
                own.forEachIndexed { i, k ->
                    if (i > 0) Hairline()
                    KeyRow(k, onCopy = { withPublicKey(k) { copy(ctx, it); vm.toast("Public key copied") } }, onShare = { withPublicKey(k) { share(ctx, k, it) } }, onDelete = { deleting = k })
                }
            }
            SectionHeader("Contacts’ public keys", description = "Mail to these people can be encrypted end-to-end.",
                action = { AuraButton("Import", { import = true }, kind = ButtonKind.Ghost, icon = Icons.Outlined.Upload, small = true) })
            GlassCard {
                if (contacts.isEmpty()) Text("No contact keys yet. Import a key someone shared with you — keys attached to incoming signed mail can also appear here.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
                contacts.forEachIndexed { i, k ->
                    if (i > 0) Hairline()
                    KeyRow(k, onCopy = { withPublicKey(k) { copy(ctx, it); vm.toast("Public key copied") } }, onShare = { withPublicKey(k) { share(ctx, k, it) } }, onDelete = { deleting = k })
                }
            }
        }
    }

    if (generate) GenerateSheet(vm, { generate = false }) { keys.reload() }
    if (import) ImportSheet(vm, { import = false }) { keys.reload() }
    deleting?.let { k ->
        ConfirmDialog(
            "Delete the key for ${k.email}?",
            if (k.kind == "own" && k.hasPrivate) "Without this private key you won’t be able to read mail that was encrypted to it — including messages you already received. Export a backup first if unsure."
            else "You won’t be able to encrypt mail to this contact until you import their key again.",
            "Delete key", danger = true, busy = busy,
            onDismiss = { deleting = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the key") {
                    try {
                        vm.api.deleteKey(k.id)
                        keys.data = keys.data?.filterNot { it.id == k.id }
                        vm.toast("Key deleted")
                        deleting = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}

private fun copy(ctx: Context, text: String) {
    (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("OpenPGP public key", text))
}

/** Shares the armored public key as text (no file is written on the phone). */
private fun share(ctx: Context, k: PgpKey, armored: String) {
    val intent = Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_SUBJECT, "OpenPGP public key for ${k.email}")
        .putExtra(Intent.EXTRA_TEXT, armored)
    ctx.startActivity(Intent.createChooser(intent, "Share public key").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

@Composable
private fun KeyRow(k: PgpKey, onCopy: () -> Unit, onShare: () -> Unit, onDelete: () -> Unit) {
    val c = Aura.colors
    val expired = k.expiresAt != null && k.expiresAt < System.currentTimeMillis()
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 12.dp, bottom = 8.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
                Icon(if (k.kind == "own") Icons.Outlined.Lock else Icons.Outlined.PersonOutline, null, Modifier.size(18.dp), tint = c.accentText)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(k.name.ifBlank { k.email }, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (k.name.isNotBlank()) Text(k.email, style = MaterialTheme.typography.bodySmall, color = c.text2)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (k.hasPrivate) AuraBadge("Private key", Tone.Accent)
                    if (expired) AuraBadge("Expired", Tone.Danger)
                }
                Text(formatFingerprint(k.fingerprint), style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = c.text)
                Text(
                    "${k.algorithm} · Created ${fullDate(k.createdAt)} · " + (k.expiresAt?.let { if (expired) "Expired ${timeAgo(it)}" else "Expires ${timeAgo(it)}" } ?: "Never expires"),
                    style = MaterialTheme.typography.labelSmall, color = c.text2,
                )
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            PlainIconButton(Icons.Outlined.ContentCopy, "Copy public key", onCopy)
            PlainIconButton(Icons.Outlined.Share, "Share public key", onShare)
            PlainIconButton(Icons.Outlined.Delete, "Delete key", onDelete, tint = c.danger)
        }
    }
}

@Composable
private fun GenerateSheet(vm: MainViewModel, onClose: () -> Unit, onDone: () -> Unit) {
    val user = vm.user
    val options = remember {
        val list = vm.accounts.map { Triple(it.email, it.id as String?, if (it.displayName.isNotBlank()) "${it.email} (${it.displayName})" else it.email) }.toMutableList()
        if (user != null && list.none { it.first.equals(user.email, true) }) list += Triple(user.email, null, "${user.email} (sign-in email)")
        list
    }
    var name by remember { mutableStateOf(user?.name ?: "") }
    var email by remember { mutableStateOf(options.firstOrNull()?.first ?: "") }
    var pass by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    GlassSheet({ if (!busy) onClose() }, "Generate a key pair") {
        Text("Creates a modern OpenPGP key (Curve25519) stored encrypted on this server.", style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2)
        AuraTextField(name, { name = it }, label = "Name on the key")
        SelectField(options.map { it.first to it.third }, email, { email = it }, label = "Email address", hint = "Pick one of your linked accounts.")
        AuraTextField(pass, { pass = it }, label = "Passphrase (optional)", password = true, hint = "Adds a second lock on the private key.")
        AuraTextField(confirm, { confirm = it }, label = "Confirm passphrase", password = true, enabled = pass.isNotEmpty(), error = if (confirm.isNotEmpty() && confirm != pass) "Doesn’t match" else null)
        Callout("Keep it safe", "If you set a passphrase, you’ll need it to decrypt mail. It can’t be recovered if you forget it.", tone = Tone.Warning)
        InlineError(error)
        AuraButton(if (busy) "Generating…" else "Generate", {
            if (name.isBlank() || email.isBlank()) { error = "Enter a name and choose an address"; return@AuraButton }
            if (pass != confirm) { error = "Passphrases don’t match"; return@AuraButton }
            busy = true; error = null
            vm.launch {
                try {
                    val key = vm.api.generateKey(buildJsonObject {
                        put("name", name.trim())
                        put("email", email)
                        options.firstOrNull { it.first == email }?.second?.let { put("accountId", it) }
                        if (pass.isNotEmpty()) put("passphrase", pass)
                    })
                    vm.toast("Key pair generated · ${key.email}")
                    onDone(); onClose()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Key, loading = busy)
    }
}

@Composable
private fun ImportSheet(vm: MainViewModel, onClose: () -> Unit, onDone: () -> Unit) {
    val ctx = LocalContext.current
    var armored by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // Reads the chosen .asc straight into memory; nothing is copied to the phone's storage.
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) runCatching { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes().take(200_000).toByteArray().toString(Charsets.UTF_8) } }
            .getOrNull()?.let { armored = it } ?: run { if (uri != null) error = "Couldn’t read that file" }
    }
    val looksValid = armored.contains("-----BEGIN PGP PUBLIC KEY BLOCK-----")
    GlassSheet({ if (!busy) onClose() }, "Import a public key") {
        Text("Paste the armored key or choose an .asc file someone shared with you.", style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2)
        AuraTextField(armored, { armored = it }, placeholder = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n…\n-----END PGP PUBLIC KEY BLOCK-----", singleLine = false, minLines = 6, maxLines = 12, mono = true,
            hint = if (armored.isEmpty()) "Nothing pasted yet." else if (looksValid) "Looks like a public key block." else "Doesn’t look like an armored public key.")
        AuraButton("Choose file…", { picker.launch(arrayOf("application/pgp-keys", "text/plain", "application/octet-stream", "*/*")) }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.FileOpen)
        InlineError(error)
        AuraButton("Import key", {
            when {
                armored.isBlank() -> error = "Paste a public key first"
                armored.contains("PRIVATE KEY BLOCK") -> error = "That’s a private key. Only import public keys from your contacts."
                else -> {
                    busy = true; error = null
                    vm.launch {
                        try {
                            val key = vm.api.importKey(armored.trim())
                            vm.toast("Public key imported · ${key.email}")
                            onDone(); onClose()
                        } catch (e: Exception) {
                            error = e.message
                        } finally {
                            busy = false
                        }
                    }
                }
            }
        }, Modifier.fillMaxWidth(), loading = busy, enabled = armored.isNotBlank())
    }
}
