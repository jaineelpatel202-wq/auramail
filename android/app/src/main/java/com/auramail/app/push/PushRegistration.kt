package com.auramail.app.push

import android.content.Context
import android.os.Build
import com.auramail.app.BuildConfig
import com.auramail.app.data.Api
import com.auramail.app.data.fcmRegister
import com.auramail.app.data.fcmUnregister
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** Firebase Cloud Messaging registration. Everything here is a no-op when the build has no google-services.json. */
object PushRegistration {
    /** True when this build includes a Firebase config and Firebase initialised. */
    fun available(ctx: Context): Boolean = BuildConfig.HAS_FIREBASE_CONFIG && runCatching {
        FirebaseApp.getApps(ctx).isNotEmpty() || FirebaseApp.initializeApp(ctx) != null
    }.getOrDefault(false)

    val deviceName: String get() = listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).distinct().joinToString(" ").take(100)

    suspend fun token(ctx: Context): String? {
        if (!available(ctx)) return null
        return suspendCancellableCoroutine { cont ->
            runCatching {
                FirebaseMessaging.getInstance().token.addOnCompleteListener { t -> if (cont.isActive) cont.resume(if (t.isSuccessful) t.result else null) }
            }.onFailure { if (cont.isActive) cont.resume(null) }
        }
    }

    /** POST /push/fcm/register — after sign-in and whenever Firebase rotates the token. */
    suspend fun register(ctx: Context, api: Api, token: String? = null): Boolean {
        if (!api.hasSession) return false
        val t = token ?: token(ctx) ?: return false
        return runCatching { api.fcmRegister(t, deviceName).ok }.getOrDefault(false)
    }

    /** POST /push/fcm/unregister — before signing out (needs the session, so call it first). */
    suspend fun unregister(ctx: Context, api: Api) {
        val t = token(ctx) ?: return
        runCatching { api.fcmUnregister(t) }
    }
}
