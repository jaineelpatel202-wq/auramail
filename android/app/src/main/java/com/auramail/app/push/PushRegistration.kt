package com.auramail.app.push

import android.content.Context
import android.os.Build
import com.auramail.app.BuildConfig
import com.auramail.app.data.Api
import com.auramail.app.data.fcmClient
import com.auramail.app.data.fcmRegister
import com.auramail.app.data.fcmUnregister
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Firebase Cloud Messaging registration. Firebase is set up from the options the AuraMail server hands out (an admin
 * uploads the app's google-services.json in web Settings → Notifications), cached on the phone so a push can wake the
 * app before it has a network round-trip. A build with its own google-services.json uses that instead.
 */
object PushRegistration {
    private const val PREFS = "firebase"

    /** True when Firebase is initialised (from the build's config, or from the server's config cached earlier). */
    fun available(ctx: Context): Boolean = runCatching {
        if (FirebaseApp.getApps(ctx).isNotEmpty()) return@runCatching true
        if (BuildConfig.HAS_FIREBASE_CONFIG && FirebaseApp.initializeApp(ctx) != null) return@runCatching true
        initFromCache(ctx)
    }.getOrDefault(false)

    /** Called at app start: initialise Firebase from the options cached last time, so incoming pushes are delivered. */
    fun initFromCache(ctx: Context): Boolean {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val appId = p.getString("appId", null) ?: return false
        val apiKey = p.getString("apiKey", null) ?: return false
        return init(ctx, appId, apiKey, p.getString("projectId", null), p.getString("senderId", null))
    }

    /** Makes Firebase available, fetching its options from the server when needed. Returns false when push isn't set up. */
    suspend fun ensure(ctx: Context, api: Api): Boolean {
        if (available(ctx)) return true
        if (!api.hasSession) return false
        val o = runCatching { api.fcmClient(ctx.packageName) }.getOrNull() ?: return false
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("appId", o.appId).putString("apiKey", o.apiKey).putString("projectId", o.projectId).putString("senderId", o.senderId).apply()
        return init(ctx, o.appId, o.apiKey, o.projectId, o.senderId)
    }

    private fun init(ctx: Context, appId: String, apiKey: String, projectId: String?, senderId: String?): Boolean = runCatching {
        if (FirebaseApp.getApps(ctx).isNotEmpty()) return@runCatching true
        val options = com.google.firebase.FirebaseOptions.Builder()
            .setApplicationId(appId).setApiKey(apiKey)
            .apply { projectId?.let { setProjectId(it) }; senderId?.let { setGcmSenderId(it) } }
            .build()
        FirebaseApp.initializeApp(ctx.applicationContext, options)
        true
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
        if (!ensure(ctx, api)) return false
        val t = token ?: token(ctx) ?: return false
        return runCatching { api.fcmRegister(t, deviceName).ok }.getOrDefault(false)
    }

    /** POST /push/fcm/unregister — before signing out (needs the session, so call it first). */
    suspend fun unregister(ctx: Context, api: Api) {
        val t = token(ctx) ?: return
        runCatching { api.fcmUnregister(t) }
    }
}
