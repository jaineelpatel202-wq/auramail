package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Address
import com.auramail.app.data.changePassword
import com.auramail.app.data.updateProfile
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.fullDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.login.StrengthMeter
import com.auramail.app.ui.login.passwordStrength
import com.auramail.app.ui.theme.Aura

@Composable
fun ProfileSection(vm: MainViewModel) {
    val c = Aura.colors
    val u = vm.user ?: return
    var name by remember(u.name) { mutableStateOf(u.name) }
    var savingName by remember { mutableStateOf(false) }

    SettingsPage(vm, SettingsId.Profile) {
        GlassCard(padding = androidx.compose.foundation.layout.PaddingValues(18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(Address(u.name, u.email), 68.dp)
                Spacer(Modifier.width(16.dp))
                Column(Modifier.weight(1f)) {
                    Text(u.name, style = MaterialTheme.typography.titleLarge, color = c.text)
                    Text(u.email, style = MaterialTheme.typography.bodyMedium, color = c.text2)
                    Spacer(Modifier.height(6.dp))
                    AuraBadge(if (u.isAdmin) "Administrator" else "User", if (u.isAdmin) Tone.Accent else Tone.Neutral)
                }
            }
            if (u.createdAt > 0) {
                Spacer(Modifier.height(12.dp))
                Text(
                    "Member since ${fullDate(u.createdAt)}" + (u.lastLoginAt?.let { " · Last sign-in ${timeAgo(it)}" } ?: ""),
                    style = MaterialTheme.typography.bodySmall, color = c.text2,
                )
            }
        }

        GlassGroup("Personal information") {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AuraTextField(name, { name = it }, label = "Name", hint = "Shown in the app and to other users on this server.", error = if (name.isBlank()) "Name can’t be empty" else null)
                if (name.trim() != u.name && name.isNotBlank()) {
                    AuraButton("Save name", {
                        savingName = true
                        vm.launch("Couldn’t update your name") {
                            try {
                                vm.replaceUser(vm.api.updateProfile(name.trim()))
                                vm.toast("Name updated")
                            } finally {
                                savingName = false
                            }
                        }
                    }, loading = savingName, small = true)
                }
            }
            Hairline()
            SettingRow("Sign-in email", subtitle = if (u.isAdmin) "To change it, edit your user under Users." else "Ask an administrator if this needs to change.") {
                Text(u.email, style = MaterialTheme.typography.bodyMedium, color = c.text)
            }
            Hairline()
            SettingRow("Role", subtitle = if (u.isAdmin) "You can create users and configure server-wide integrations." else "Standard access to your own mail and settings.") {
                AuraBadge(if (u.isAdmin) "Administrator" else "User", if (u.isAdmin) Tone.Accent else Tone.Neutral)
            }
        }

        ChangePasswordCard(vm)
    }
}

@Composable
private fun ChangePasswordCard(vm: MainViewModel) {
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val strength = passwordStrength(next)
    val mismatch = confirm.isNotEmpty() && confirm != next
    val canSubmit = current.isNotEmpty() && next.isNotEmpty() && strength.problem == null && confirm == next && !busy

    GlassGroup("Password", description = "Choose a unique password you don’t use anywhere else.") {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            AuraTextField(current, { current = it }, label = "Current password", password = true)
            AuraTextField(next, { next = it }, label = "New password", password = true)
            StrengthMeter(next)
            AuraTextField(confirm, { confirm = it }, label = "Confirm new password", password = true, error = if (mismatch) "Passwords don’t match" else null)
            InlineError(error)
            AuraButton("Change password", {
                busy = true
                error = null
                vm.launch {
                    try {
                        vm.api.changePassword(current, next)
                        current = ""; next = ""; confirm = ""
                        vm.toast("Password changed — use it the next time you sign in.")
                    } catch (e: Exception) {
                        error = e.message ?: "Couldn’t change the password"
                    } finally {
                        busy = false
                    }
                }
            }, icon = Icons.Outlined.Key, loading = busy, enabled = canSubmit)
        }
    }
}
