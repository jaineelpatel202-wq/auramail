package com.auramail.app.push

import android.content.Context
import com.auramail.app.data.Api
import com.auramail.app.data.AppNotification
import com.auramail.app.data.notifications

/**
 * Handles one FCM data-only ping: `{type: 'mail'|'send_failed'|'test', notificationId, threadId, count}`.
 * No mail content travels through Google — the app fetches GET /api/notifications with its own session and posts the
 * notification itself (the server already applied the user's preview setting to the text).
 */
object PushHandler {
    /** Returns the notification that was posted (or null). */
    suspend fun handle(ctx: Context, api: Api, data: Map<String, String>): AppNotification? {
        val type = data["type"] ?: return null
        if (type == "test") {
            val n = AppNotification("test-${System.currentTimeMillis()}", "system", "AuraMail", "Push notifications are working. New mail will appear like this.")
            return n.takeIf { Notifier.show(ctx, it, viaPush = true) }
        }
        if (!api.hasSession) return null
        val id = data["notificationId"]
        val list = runCatching { api.notifications() }.getOrNull()
        val found = list?.firstOrNull { it.id == id }
            ?: list?.firstOrNull { it.threadId != null && it.threadId == data["threadId"] }
            // The notification list couldn't be read (offline, session ended): still tell the user something arrived.
            ?: AppNotification(
                id ?: "ping-${System.currentTimeMillis()}",
                if (type == "send_failed") "send_failed" else "new_mail",
                if (type == "send_failed") "An email couldn’t be sent" else "New email",
                if (type == "send_failed") "Open AuraMail to retry it from the Outbox." else "Open AuraMail to read it.",
                threadId = data["threadId"]?.ifBlank { null },
            )
        val extra = ((data["count"]?.toIntOrNull() ?: 1) - 1).coerceAtLeast(0)
        return found.takeIf { Notifier.show(ctx, it, viaPush = true, extraCount = extra) }
    }
}
