package com.auramail.app.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.VerifiedUser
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Address
import com.auramail.app.data.User
import com.auramail.app.data.createUser
import com.auramail.app.data.deleteUser
import com.auramail.app.data.patchUser
import com.auramail.app.data.users
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraSwitch
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.StatusPill
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.login.StrengthMeter
import com.auramail.app.ui.login.passwordStrength
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.SecureRandom

private val EMAIL_RE = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

/** Random temporary password with every character class (web: generatePassword). */
fun generatePassword(length: Int = 14): String {
    val lower = "abcdefghjkmnpqrstuvwxyz"
    val upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
    val digits = "23456789"
    val symbols = "-_.!@#"
    val all = lower + upper + digits + symbols
    val rnd = SecureRandom()
    val chars = MutableList(length) { all[rnd.nextInt(all.length)] }
    chars[0] = lower[rnd.nextInt(lower.length)]
    chars[1] = upper[rnd.nextInt(upper.length)]
    chars[2] = digits[rnd.nextInt(digits.length)]
    chars[3] = symbols[rnd.nextInt(symbols.length)]
    chars.shuffle(rnd)
    return chars.joinToString("")
}

private fun copy(ctx: Context, label: String, text: String) =
    (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText(label, text))

@Composable
fun UsersSection(vm: MainViewModel) {
    val c = Aura.colors
    if (!vm.isAdmin) {
        SettingsPage(vm, SettingsId.Users) {
            GlassCard { EmptyState(Icons.Outlined.AdminPanelSettings, "Administrators only", message = "Ask an administrator if you need an account for someone else.") }
        }
        return
    }
    val users = rememberLoaded { vm.api.users() }
    var creating by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<User?>(null) }
    var deleting by remember { mutableStateOf<User?>(null) }
    var busy by remember { mutableStateOf(false) }
    val me = vm.user?.id

    SettingsPage(vm, SettingsId.Users, actions = { GlassIconButton(Icons.Outlined.PersonAdd, "Create user", { creating = true }) }) {
        Callout("Every user is fully separate", "Each person gets their own linked accounts, mail, contacts, filters, AI data and settings — encrypted with a key unique to them. Administrators can’t read other users’ mail.", icon = Icons.Outlined.VerifiedUser, tone = Tone.Success)
        LoadedContent(users, "users") { list ->
            val sorted = list.sortedWith(compareBy<User> { it.id != me }.thenBy { it.name.lowercase() })
            GlassCard {
                sorted.forEachIndexed { i, u ->
                    if (i > 0) Hairline(start = 66.dp)
                    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(Address(u.name, u.email), 40.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(u.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (u.id == me) AuraBadge("You", Tone.Accent)
                            }
                            Text(u.email, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                AuraBadge(if (u.isAdmin) "Admin" else "User", if (u.isAdmin) Tone.Accent else Tone.Neutral)
                                StatusPill(if (u.disabled) "Disabled" else "Active", if (u.disabled) Tone.Danger else Tone.Success)
                                Text(u.lastLoginAt?.let { "Signed in ${timeAgo(it)}" } ?: "Never signed in", style = MaterialTheme.typography.labelSmall, color = c.text2)
                            }
                        }
                        PlainIconButton(Icons.Outlined.Edit, "Edit ${u.name}", { editing = u })
                        PlainIconButton(Icons.Outlined.Delete, if (u.id == me) "You can’t delete yourself" else "Delete ${u.name}", { deleting = u }, enabled = u.id != me, tint = c.danger)
                    }
                }
            }
            AuraButton("Create user", { creating = true }, Modifier.fillMaxWidth(), icon = Icons.Outlined.PersonAdd)
        }
    }

    if (creating) CreateUserSheet(vm, { creating = false }) { users.reload() }
    editing?.let { u -> EditUserSheet(vm, u, isMe = u.id == me, onClose = { editing = null }) { users.reload() } }
    deleting?.let { u ->
        ConfirmDialog(
            "Delete ${u.name}?",
            "This permanently deletes ${u.email}’s sign-in and all of their data on this server — linked accounts, downloaded mail, contacts and settings. Mail on their providers isn’t touched.",
            "Delete user", danger = true, busy = busy,
            onDismiss = { deleting = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the user") {
                    try {
                        vm.api.deleteUser(u.id)
                        users.data = users.data?.filterNot { it.id == u.id }
                        vm.toast("User deleted · ${u.email}")
                        deleting = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}

@Composable
private fun PasswordField(value: String, onChange: (String) -> Unit, label: String) {
    val ctx = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AuraTextField(value, onChange, label = label, password = true, trailing = null)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraButton("Generate", { onChange(generatePassword()) }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Refresh, small = true)
            AuraButton("Copy", { copy(ctx, "Password", value) }, kind = ButtonKind.Secondary, icon = Icons.Outlined.ContentCopy, small = true, enabled = value.isNotEmpty())
        }
        StrengthMeter(value)
    }
}

@Composable
private fun CreateUserSheet(vm: MainViewModel, onClose: () -> Unit, onCreated: () -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf(generatePassword()) }
    var role by remember { mutableStateOf("user") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var created by remember { mutableStateOf<User?>(null) }
    GlassSheet({ if (!busy) onClose() }, if (created != null) "User created" else "Create a user") {
        val done = created
        if (done != null) {
            Text("Share these sign-in details privately. Ask them to change the password after signing in.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(Address(done.name, done.email), 40.dp)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(done.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
                    Text(done.email, style = MaterialTheme.typography.bodySmall, color = c.text2)
                }
            }
            Text("Temporary password", style = MaterialTheme.typography.labelLarge, color = c.text2)
            Text(password, Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.fill).padding(12.dp), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyLarge, color = c.text)
            AuraButton("Copy sign-in details", {
                copy(ctx, "AuraMail sign-in", "AuraMail sign-in\nURL: ${vm.api.serverUrl}\nEmail: ${done.email}\nTemporary password: $password")
                vm.toast("Sign-in details copied")
            }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.ContentCopy)
            AuraButton("Done", onClose, Modifier.fillMaxWidth())
            return@GlassSheet
        }
        Text("They’ll sign in with this email and temporary password.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
        AuraTextField(name, { name = it }, label = "Full name")
        AuraTextField(email, { email = it }, label = "Sign-in email", keyboardType = KeyboardType.Email, error = if (email.isNotEmpty() && !EMAIL_RE.matches(email.trim())) "Not a valid email address" else null)
        PasswordField(password, { password = it }, "Temporary password")
        Text("Role", style = MaterialTheme.typography.labelLarge, color = c.text2)
        SegmentedControl(listOf("user" to "User", "admin" to "Administrator"), role, { role = it })
        Text(if (role == "admin") "Can manage users and server-wide integrations." else "Manages only their own mail and settings.", style = MaterialTheme.typography.bodySmall, color = c.text2)
        InlineError(error)
        AuraButton("Create user", {
            val problem = when {
                name.isBlank() -> "Enter a name"
                !EMAIL_RE.matches(email.trim()) -> "Enter a valid email address"
                else -> passwordStrength(password).problem
            }
            if (problem != null) { error = problem; return@AuraButton }
            busy = true; error = null
            vm.launch {
                try {
                    created = vm.api.createUser(buildJsonObject {
                        put("name", name.trim()); put("email", email.trim()); put("password", password); put("role", role)
                    })
                    onCreated()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), icon = Icons.Outlined.PersonAdd, loading = busy)
    }
}

@Composable
private fun EditUserSheet(vm: MainViewModel, user: User, isMe: Boolean, onClose: () -> Unit, onSaved: () -> Unit) {
    val c = Aura.colors
    var name by remember { mutableStateOf(user.name) }
    var email by remember { mutableStateOf(user.email) }
    var role by remember { mutableStateOf(user.role) }
    var disabled by remember { mutableStateOf(user.disabled) }
    var resetting by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    GlassSheet({ if (!busy) onClose() }, "Edit ${user.name}") {
        AuraTextField(name, { name = it }, label = "Full name")
        AuraTextField(email, { email = it }, label = "Sign-in email", keyboardType = KeyboardType.Email)
        Text("Role", style = MaterialTheme.typography.labelLarge, color = c.text2)
        SegmentedControl(listOf("user" to "User", "admin" to "Administrator"), role, { role = it }, enabled = !isMe)
        if (isMe) Text("You can’t change your own role.", style = MaterialTheme.typography.bodySmall, color = c.text2)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Disable sign-in", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text)
                Text(if (isMe) "You can’t disable yourself." else "Blocks sign-in and pauses their mail sync. Their data is kept.", style = MaterialTheme.typography.bodySmall, color = c.text2)
            }
            AuraSwitch(disabled, { disabled = it }, enabled = !isMe)
        }
        if (!resetting) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Password", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text)
                    Text("Set a new temporary password if they’re locked out.", style = MaterialTheme.typography.bodySmall, color = c.text2)
                }
                AuraButton("Reset", { resetting = true; password = generatePassword() }, kind = ButtonKind.Secondary, small = true)
            }
        } else {
            PasswordField(password, { password = it }, "New temporary password")
        }
        InlineError(error)
        AuraButton("Save changes", {
            val body = buildJsonObject {
                if (name.trim() != user.name) put("name", name.trim())
                if (email.trim() != user.email) put("email", email.trim())
                if (role != user.role) put("role", role)
                if (disabled != user.disabled) put("disabled", disabled)
                if (resetting && password.isNotEmpty()) put("password", password)
            }
            val problem = when {
                name.isBlank() -> "Name can’t be empty"
                !EMAIL_RE.matches(email.trim()) -> "Enter a valid email address"
                resetting && password.isNotEmpty() -> passwordStrength(password).problem
                else -> null
            }
            if (problem != null) { error = problem; return@AuraButton }
            if (body.isEmpty()) { onClose(); return@AuraButton }
            busy = true; error = null
            vm.launch {
                try {
                    val next = vm.api.patchUser(user.id, body)
                    if (isMe) vm.replaceUser(next)
                    vm.toast(if (body.containsKey("password")) "User updated — the new password is active immediately." else "User updated · ${next.email}")
                    onSaved(); onClose()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), loading = busy)
    }
}
