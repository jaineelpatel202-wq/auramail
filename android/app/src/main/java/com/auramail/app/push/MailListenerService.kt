package com.auramail.app.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.auramail.app.AuraMailApp
import com.auramail.app.MainActivity
import com.auramail.app.R
import com.auramail.app.data.AppJson
import com.auramail.app.data.AppNotification
import com.auramail.app.data.Realtime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Keeps a live connection to the AuraMail server while the app is closed, so new-mail alerts arrive without
 * Firebase. Runs as a foreground service (Android requires a small ongoing notification for that, on its own quiet
 * channel the user can hide). Started after sign-in and after the phone restarts; stopped on sign-out or when
 * "Keep running in the background" is switched off in Settings → Notifications.
 */
class MailListenerService : Service() {
    private var scope: CoroutineScope? = null
    private var realtime: Realtime? = null
    private var notificationsOn = true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as AuraMailApp
        if (!app.device.backgroundListening || !app.api.hasSession) {
            stopSelf()
            return START_NOT_STICKY
        }
        ensureChannel(this)
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val ongoing = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle("AuraMail is watching for new mail")
            .setContentText("You can hide this notification in the app’s notification settings.")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(open)
            .build()
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0
        val started = runCatching { ServiceCompat.startForeground(this, ONGOING_ID, ongoing, type) }.isSuccess
        if (!started) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (scope == null) listen(app)
        return START_STICKY
    }

    private fun listen(app: AuraMailApp) {
        val s = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        scope = s
        val rt = Realtime(app.api)
        realtime = rt
        s.launch { runCatching { app.api.settings() }.onSuccess { notificationsOn = it.notifications.enabled } }
        s.launch {
            rt.events.collect { e ->
                when (e.type) {
                    "settings:updated" -> e.settings?.let { notificationsOn = it.notifications.enabled }
                    "notification:new" -> {
                        val raw = e.notification ?: return@collect
                        // While the app is on screen it shows its own in-app banner instead.
                        if (!notificationsOn || inForeground()) return@collect
                        val n = runCatching { AppJson.decodeFromJsonElement(AppNotification.serializer(), raw) }.getOrNull() ?: return@collect
                        Notifier.show(this@MailListenerService, n, viaPush = false)
                    }
                }
            }
        }
        rt.start(s)
    }

    private fun inForeground(): Boolean =
        runCatching { ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }.getOrDefault(false)

    override fun onDestroy() {
        realtime?.stop()
        scope?.cancel()
        scope = null
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "background"
        private const val ONGOING_ID = 0x4A11

        private fun ensureChannel(ctx: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(NotificationChannel(CHANNEL, "Background connection", NotificationManager.IMPORTANCE_MIN).apply {
                    description = "Shown while AuraMail keeps checking for new mail in the background. Safe to turn off."
                    setShowBadge(false)
                })
            }
        }

        /** Starts the listener when it is switched on and the user is signed in. Safe to call repeatedly. */
        fun start(ctx: Context) {
            val app = ctx.applicationContext as? AuraMailApp ?: return
            if (!app.device.backgroundListening || !app.api.hasSession) return
            runCatching { ContextCompat.startForegroundService(ctx, Intent(ctx, MailListenerService::class.java)) }
        }

        fun stop(ctx: Context) {
            runCatching { ctx.stopService(Intent(ctx, MailListenerService::class.java)) }
        }

        /** True when Android won't put AuraMail to sleep to save battery (needed for alerts to stay on time). */
        fun unrestricted(ctx: Context): Boolean =
            Build.VERSION.SDK_INT < 23 || ctx.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(ctx.packageName)

        /** Asks Android to let AuraMail run without battery restrictions (shows the system prompt). */
        fun askUnrestricted(ctx: Context) {
            if (unrestricted(ctx)) return
            runCatching {
                ctx.startActivity(
                    Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }
    }
}

/** Restarts the listener after the phone restarts or the app is updated. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> MailListenerService.start(context)
        }
    }
}
