package com.auramail.app.ui.settings

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.lifecycle.compose.currentStateAsState
import androidx.compose.material.icons.outlined.BatteryChargingFull
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FileOpen
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Web
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.auramail.app.data.fcmDeleteConfig
import com.auramail.app.data.fcmSaveConfig
import com.auramail.app.data.fcmStatus
import com.auramail.app.data.fcmTest
import com.auramail.app.push.AlertSound
import com.auramail.app.push.Notifier
import com.auramail.app.push.PushRegistration
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay
import kotlinx.serialization.json.put
import java.util.Locale

/**
 * Notification preferences (server-side, apply everywhere) plus this phone: system permission, push via Firebase,
 * the recordable push-alert sound and — for admins — the server's Firebase setup.
 */
@Composable
fun NotificationsSection(vm: MainViewModel) {
    val c = Aura.colors
    val ctx = LocalContext.current
    val n = vm.settings.notifications
    val off = !n.enabled
    fun set(key: String, v: Boolean) = vm.patch("notifications") { put(key, v) }
    var pushAvailable by remember { mutableStateOf(PushRegistration.available(ctx)) }
    LaunchedEffect(Unit) { if (!pushAvailable) pushAvailable = PushRegistration.ensure(ctx, vm.api) }
    val status = rememberLoaded { vm.api.fcmStatus() }
    var permissionTick by remember { mutableIntStateOf(0) }
    val canPost = remember(permissionTick) { Notifier.canPost(ctx) }
    val device = remember { (ctx.applicationContext as com.auramail.app.AuraMailApp).device }
    var background by remember { mutableStateOf(device.backgroundListening) }
    // Re-checked when the screen comes back from the system battery prompt.
    val resumed = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val unrestricted = remember(permissionTick, resumed.value) { com.auramail.app.push.MailListenerService.unrestricted(ctx) }
    val askPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { permissionTick++ }
    var testing by remember { mutableStateOf(false) }
    var recording by remember { mutableStateOf(false) }
    var soundTick by remember { mutableIntStateOf(0) }
    val recorded = remember(soundTick) { AlertSound.recording(ctx) }
    var confirmReset by remember { mutableStateOf(false) }

    SettingsPage(vm, SettingsId.Notifications) {
        GlassGroup {
            ToggleRow("Allow notifications", n.enabled, { set("enabled", it) }, subtitle = "Show alerts for new mail inside AuraMail and on your devices.", icon = Icons.Outlined.NotificationsActive)
        }

        GlassGroup("This phone") {
            SettingRow(
                "System notifications",
                subtitle = if (canPost) "Allowed — AuraMail can show alerts on this phone." else "Blocked — allow notifications for AuraMail to get new-mail alerts.",
                icon = Icons.Outlined.PhoneAndroid,
            ) {
                if (canPost) AuraBadge("Allowed", Tone.Success)
                else AuraButton("Allow", {
                    val granted = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                    if (!granted && !vm.askedNotificationPermission) { vm.askedNotificationPermission = true; askPermission.launch(Manifest.permission.POST_NOTIFICATIONS) }
                    else runCatching { ctx.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }, small = true)
            }
            Hairline()
            ToggleRow(
                "Keep running in the background", background, { on ->
                    background = on
                    device.backgroundListening = on
                    if (on) { com.auramail.app.push.MailListenerService.start(ctx); com.auramail.app.push.MailListenerService.askUnrestricted(ctx) }
                    else com.auramail.app.push.MailListenerService.stop(ctx)
                },
                subtitle = "Stays connected to your server after you close AuraMail, so new mail alerts you straight away. Android shows a small, silent “watching for new mail” notification while it runs.",
                icon = Icons.Outlined.Sync,
            )
            if (background) {
                Hairline()
                SettingRow(
                    "Battery",
                    subtitle = if (unrestricted) "Unrestricted — Android won’t pause AuraMail in the background." else "Android may pause AuraMail to save battery, which can delay alerts.",
                    icon = Icons.Outlined.BatteryChargingFull,
                ) {
                    if (unrestricted) AuraBadge("Unrestricted", Tone.Success)
                    else AuraButton("Allow", { com.auramail.app.push.MailListenerService.askUnrestricted(ctx); permissionTick++ }, small = true)
                }
            }
            Hairline()
            if (!pushAvailable) {
                SettingRow("Push notifications", subtitle = "Not set up yet: an administrator uploads the Android app’s google-services.json and Firebase key in AuraMail on the web (Settings → Notifications). Until then, “Keep running in the background” above delivers alerts.", icon = Icons.Outlined.Cloud) {
                    AuraBadge("Unavailable")
                }
            } else {
                val st = status.data
                SettingRow(
                    "Push notifications",
                    subtitle = when {
                        st == null -> status.error ?: "Checking…"
                        !st.configured -> "Your server isn’t set up for push yet" + if (vm.isAdmin) " — add the Firebase service account below." else " — ask your administrator."
                        else -> "${st.devices} device${if (st.devices == 1) "" else "s"} registered for your account."
                    },
                    icon = Icons.Outlined.Cloud,
                ) {
                    when {
                        st == null -> Unit
                        st.configured -> AuraBadge("On", Tone.Success)
                        else -> AuraBadge("Needs setup", Tone.Warning)
                    }
                }
                if (status.data?.configured == true) {
                    Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp)) {
                        AuraButton("Send test push", {
                            testing = true
                            vm.launch("Couldn’t send a test push") {
                                try {
                                    PushRegistration.register(ctx, vm.api)
                                    val r = vm.api.fcmTest()
                                    vm.toast(if (r.sent > 0) "Test sent to ${r.sent} device${if (r.sent == 1) "" else "s"}" else "No devices are registered yet")
                                    status.reload()
                                } finally {
                                    testing = false
                                }
                            }
                        }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Send, loading = testing, small = true, enabled = !off)
                    }
                }
            }
            Hairline()
            ToggleRow("Use push notifications", n.push, { set("push", it) }, subtitle = "Your account-wide preference. Each browser or device keeps its own subscription.", enabled = !off)
        }

        GlassGroup("Push alert sound", description = "Push alerts use their own sound, different from other AuraMail notifications.") {
            SettingRow(
                if (recorded != null) "Your recording" else "Built-in chime",
                subtitle = if (recorded != null) "Recorded on this phone (${com.auramail.app.ui.common.fileSize(recorded.length())}). It stays on this phone." else "A short, soft two-note chime.",
                icon = Icons.Outlined.MusicNote,
            ) {
                AuraButton("Play", { AlertSound.play(ctx, AlertSound.recording(ctx)?.let { Uri.fromFile(it) } ?: AlertSound.defaultUri(ctx)) }, kind = ButtonKind.Secondary, icon = Icons.Outlined.PlayArrow, small = true)
            }
            Hairline()
            Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AuraButton(if (recorded != null) "Record again" else "Record alert sound", { recording = true }, Modifier.weight(1f), icon = Icons.Outlined.Mic, small = true)
                if (recorded != null) AuraButton("Reset", { confirmReset = true }, kind = ButtonKind.Secondary, icon = Icons.Outlined.RestartAlt, small = true)
            }
        }

        GlassGroup("What to notify about") {
            ToggleRow("Inbox only", n.inboxOnly, { set("inboxOnly", it) }, subtitle = "Skip mail sorted into other folders by your filters.", icon = Icons.Outlined.Inbox, enabled = !off)
            Hairline()
            ToggleRow("Show message preview", n.showPreview, { set("showPreview", it) }, subtitle = "Include the subject and a snippet in the alert. Turn off on shared screens.", icon = Icons.Outlined.Visibility, enabled = !off)
            Hairline()
            ToggleRow("Show alerts while AuraMail is open", n.showWhileOpen, { set("showWhileOpen", it) }, subtitle = "Also show the system notification when you’re already looking at AuraMail.", icon = Icons.Outlined.Web, enabled = !off)
            Hairline()
            ToggleRow("Play a sound", n.sound, { set("sound", it) }, subtitle = "A soft chime when new mail arrives while AuraMail is open.", icon = Icons.Outlined.VolumeUp, enabled = !off)
            Hairline()
            ToggleRow("Calendar suggestions", n.calendarSuggestions, { set("calendarSuggestions", it) }, subtitle = "When an email mentions a meeting or booking, offer to add it to your calendar.", icon = Icons.Outlined.CalendarMonth, enabled = !off)
        }

        if (vm.isAdmin) FirebaseSetup(vm, status.data?.projectId, status.data?.source, status.data?.configured == true) { status.reload() }
    }

    if (recording) RecordSoundSheet(vm, { recording = false }) { soundTick++ }
    if (confirmReset) ConfirmDialog("Use the built-in chime?", "Your recording is deleted from this phone.", "Reset", onDismiss = { confirmReset = false }, onConfirm = {
        AlertSound.reset(ctx); soundTick++; confirmReset = false; vm.toast("Push alerts use the built-in chime again")
    })
}

/** Record ≤ 5 s with a live level meter; preview, re-record, then use it. */
@Composable
private fun RecordSoundSheet(vm: MainViewModel, onClose: () -> Unit, onSaved: () -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var granted by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }
    var recorder by remember { mutableStateOf<AlertSound.Recorder?>(null) }
    var level by remember { mutableFloatStateOf(0f) }
    var elapsed by remember { mutableIntStateOf(0) }
    var lengthMs by remember { mutableStateOf(0L) }
    var error by remember { mutableStateOf<String?>(null) }
    val temp = remember { AlertSound.tempFile(ctx) }

    fun stop() {
        val r = recorder ?: return
        recorder = null
        lengthMs = r.stop()
        if (lengthMs < 300) error = "That was too short — try again."
    }
    fun start() {
        error = null; lengthMs = 0
        runCatching { AlertSound.Recorder(ctx, temp) { stop() }.also { it.start(); recorder = it } }
            .onFailure { error = "The microphone isn’t available: ${it.message}" }
    }
    LaunchedEffect(recorder) {
        val r = recorder ?: return@LaunchedEffect
        while (recorder === r) {
            level = level * 0.5f + r.level() * 0.5f
            elapsed = (System.currentTimeMillis() - r.startedAt).toInt().coerceAtMost(AlertSound.MAX_MS)
            if (elapsed >= AlertSound.MAX_MS) { stop(); break }
            delay(60)
        }
        level = 0f
    }
    DisposableEffect(Unit) { onDispose { recorder?.stop(); temp.delete() } }

    GlassSheet({ stop(); onClose() }, "Record alert sound") {
        Text("Up to 5 seconds. This becomes the sound for push alerts on this phone.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
        if (!granted) {
            Callout("Microphone access needed", "AuraMail only uses the microphone while you record here.", icon = Icons.Outlined.Mic)
            AuraButton("Allow microphone", { ask.launch(Manifest.permission.RECORD_AUDIO) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Mic)
            return@GlassSheet
        }
        GlassCard {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(Modifier.fillMaxWidth().height(56.dp), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    // Live level meter: bars fill with the current input level.
                    for (i in 0 until 24) {
                        val on = recorder != null && i / 24f < level * 1.6f
                        val h = if (recorder != null) (0.25f + 0.75f * (level * (1f - kotlin.math.abs(i - 12) / 14f)).coerceIn(0f, 1f)) else 0.2f
                        Box(Modifier.weight(1f).fillMaxHeight(h).clip(RoundedCornerShape(3.dp)).background(if (on) c.accent else c.fillActive))
                    }
                }
                Text(
                    when {
                        recorder != null -> "Recording… ${String.format(Locale.US, "%.1f", elapsed / 1000f)} s of 5.0 s"
                        lengthMs > 0 -> "Recorded ${String.format(Locale.US, "%.1f", lengthMs / 1000f)} s"
                        else -> "Ready"
                    },
                    style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = if (recorder != null) c.danger else c.text,
                )
            }
        }
        InlineError(error)
        if (recorder != null) AuraButton("Stop", ::stop, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, icon = Icons.Outlined.Stop)
        else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton(if (lengthMs > 0) "Re-record" else "Start recording", ::start, Modifier.weight(1f), kind = if (lengthMs > 0) ButtonKind.Secondary else ButtonKind.Primary, icon = Icons.Outlined.Mic)
            if (lengthMs > 0 && error == null) AuraButton("Preview", { AlertSound.play(ctx, Uri.fromFile(temp)) }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.PlayArrow)
        }
        if (lengthMs > 0 && error == null && recorder == null) {
            AuraButton("Use this sound", {
                runCatching { AlertSound.use(ctx, temp) }.onSuccess { onSaved(); vm.toast("Push alerts now use your recording"); onClose() }.onFailure { error = it.message }
            }, Modifier.fillMaxWidth())
        }
    }
}

/** Admin: the server's Firebase service account (PUT/DELETE /push/fcm/config). */
@Composable
private fun FirebaseSetup(vm: MainViewModel, projectId: String?, source: String?, configured: Boolean, reload: () -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var json by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmRemove by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        // Read straight into memory; the file isn't copied to the phone.
        if (uri != null) runCatching { ctx.contentResolver.openInputStream(uri)?.use { String(it.readBytes().take(20_000).toByteArray()) } }.getOrNull()?.let { json = it }
    }
    GlassGroup("Firebase (administrator)", description = "Push notifications to the Android app are sent through Firebase Cloud Messaging. Only a data-only ping goes through Google — never mail content.") {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                if (configured) "Configured" + (projectId?.let { " · project $it" } ?: "") + (if (source == "env") " · set by the server environment" else "")
                else "Not configured. In the Firebase console open Project settings → Service accounts → Generate new private key, then paste or import the JSON file here.",
                style = MaterialTheme.typography.bodyMedium, color = c.text2,
            )
            if (source != "env") {
                AuraTextField(json, { json = it }, label = "Service account JSON", placeholder = "{ \"type\": \"service_account\", … }", singleLine = false, minLines = 3, maxLines = 8, mono = true, password = false)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AuraButton("Import file…", { pick.launch(arrayOf("application/json", "text/plain", "*/*")) }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.FileOpen, small = true)
                    AuraButton(if (configured) "Replace" else "Save", {
                        busy = true; error = null
                        vm.launch {
                            try {
                                vm.api.fcmSaveConfig(json.trim())
                                json = ""
                                vm.toast("Firebase is set up — phones can now receive push")
                                reload()
                            } catch (e: Exception) {
                                error = e.message
                            } finally {
                                busy = false
                            }
                        }
                    }, Modifier.weight(1f), loading = busy, enabled = json.trim().length >= 50, small = true)
                }
                if (configured) AuraButton("Remove Firebase setup", { confirmRemove = true }, kind = ButtonKind.DangerGhost, icon = Icons.Outlined.Delete, small = true)
            }
            InlineError(error)
        }
    }
    if (confirmRemove) ConfirmDialog("Remove the Firebase setup?", "Phones stop receiving push notifications until it’s configured again.", "Remove", danger = true,
        onDismiss = { confirmRemove = false },
        onConfirm = { confirmRemove = false; vm.launch("Couldn’t remove the setup") { vm.api.fcmDeleteConfig(); reload() } })
}
