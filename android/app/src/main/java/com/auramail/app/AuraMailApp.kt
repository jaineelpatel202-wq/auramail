package com.auramail.app

import android.app.Application
import com.auramail.app.data.Api
import com.auramail.app.data.DevicePrefs
import com.auramail.app.data.Realtime

class AuraMailApp : Application() {
    lateinit var api: Api
        private set
    lateinit var realtime: Realtime
        private set
    lateinit var device: DevicePrefs
        private set

    override fun onCreate() {
        super.onCreate()
        device = DevicePrefs(this)
        api = Api(this)
        realtime = Realtime(api)
        wipeLocalCaches()
        runCatching { com.auramail.app.push.Notifier.ensureChannels(this) }
        // Before any push can be delivered, Firebase needs initialising (from the server's options cached on the phone).
        runCatching { com.auramail.app.push.PushRegistration.available(this) }
        runCatching { com.auramail.app.data.DeviceCalendarSync.ensureScheduled(this) }
    }

    /** Remove anything a previous session left behind (opened attachments, WebView cache). */
    fun wipeLocalCaches() {
        runCatching { cacheDir.listFiles()?.forEach { it.deleteRecursively() } }
        runCatching { codeCacheDir.listFiles()?.filter { it.name.contains("WebView", true) }?.forEach { it.deleteRecursively() } }
    }
}
