package com.auramail.app.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.auramail.app.MainActivity
import com.auramail.app.R
import com.auramail.app.data.AppNotification

/**
 * System notifications. Three kinds of channel:
 *  - "Push alerts": FCM pings, with their own (recordable) sound — distinct from everything else.
 *  - "New mail": alerts raised from the live connection while the app is running in the background (default sound).
 *  - "Sending problems": failed sends (default sound).
 * The same AuraMail notification id always maps to the same Android notification, so a push and a live event for
 * one email never show twice.
 */
object Notifier {
    const val CH_MAIL = "mail"
    const val CH_SEND_FAILED = "send_failed"
    private const val PUSH_PREFIX = "push_alerts_"
    private const val KEY_PUSH_VERSION = "pushChannelVersion"
    const val EXTRA_THREAD = "com.auramail.app.THREAD_ID"
    const val EXTRA_NOTIFICATION = "com.auramail.app.NOTIFICATION_ID"

    /** Ids posted in this process (plus the tag/id scheme below) → no duplicates between push and live events. */
    private val shown = LinkedHashSet<String>()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("session", Context.MODE_PRIVATE)
    fun pushChannelId(ctx: Context) = PUSH_PREFIX + prefs(ctx).getInt(KEY_PUSH_VERSION, 1)

    fun ensureChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH_MAIL) == null) {
            nm.createNotificationChannel(NotificationChannel(CH_MAIL, "New mail", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "New email while AuraMail is running"
            })
        }
        if (nm.getNotificationChannel(CH_SEND_FAILED) == null) {
            nm.createNotificationChannel(NotificationChannel(CH_SEND_FAILED, "Sending problems", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "An email couldn’t be sent"
            })
        }
        val id = pushChannelId(ctx)
        if (nm.getNotificationChannel(id) == null) {
            nm.createNotificationChannel(NotificationChannel(id, "Push alerts", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "New-mail push notifications, with your own alert sound"
                setSound(AlertSound.channelUri(ctx), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                enableVibration(true)
            })
        } else {
            AlertSound.channelUri(ctx) // re-grant the system UI read access (grants don't survive a reboot)
        }
    }

    /** Channel sounds can't change after creation: replace the push channel with a new id. */
    fun recreatePushChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT >= 26) ctx.getSystemService(NotificationManager::class.java).deleteNotificationChannel(pushChannelId(ctx))
        prefs(ctx).edit().putInt(KEY_PUSH_VERSION, prefs(ctx).getInt(KEY_PUSH_VERSION, 1) + 1).apply()
        ensureChannels(ctx)
    }

    fun canPost(ctx: Context): Boolean =
        (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(ctx).areNotificationsEnabled()

    /** Builds (without posting) the system notification for an AuraMail notification. */
    fun build(ctx: Context, n: AppNotification, channel: String, extraCount: Int = 0): android.app.Notification {
        val open = Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_NOTIFICATION, n.id).apply { n.threadId?.let { putExtra(EXTRA_THREAD, it) } }
        val pi = PendingIntent.getActivity(ctx, n.id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val lines = n.body.split("\n")
        val more = if (extraCount > 0) "and $extraCount more new email${if (extraCount == 1) "" else "s"}" else null
        return NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(n.title.ifBlank { "AuraMail" })
            .setContentText(lines.first())
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOfNotNull(n.body.ifBlank { null }, more).joinToString("\n")))
            .setSubText(more)
            .setCategory(if (n.type == "send_failed") NotificationCompat.CATEGORY_ERROR else NotificationCompat.CATEGORY_EMAIL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setWhen(if (n.createdAt > 0) n.createdAt else System.currentTimeMillis())
            .setShowWhen(true)
            .setContentIntent(pi)
            .build()
    }

    /** Posts [n] unless it was already shown. Returns true when posted. */
    @Synchronized
    fun show(ctx: Context, n: AppNotification, viaPush: Boolean, extraCount: Int = 0): Boolean {
        if (n.id in shown || !canPost(ctx)) return false
        ensureChannels(ctx)
        val channel = when {
            n.type == "send_failed" -> CH_SEND_FAILED
            viaPush -> pushChannelId(ctx)
            else -> CH_MAIL
        }
        runCatching { NotificationManagerCompat.from(ctx).notify(TAG, n.id.hashCode(), build(ctx, n, channel, extraCount)) }.onFailure { return false }
        shown += n.id
        if (shown.size > 500) shown.remove(shown.first())
        return true
    }

    fun cancelAll(ctx: Context) = NotificationManagerCompat.from(ctx).cancelAll()

    const val TAG = "auramail"
}
