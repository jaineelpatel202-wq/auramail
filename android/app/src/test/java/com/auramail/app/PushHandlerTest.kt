package com.auramail.app

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.auramail.app.data.Api
import com.auramail.app.push.AlertSound
import com.auramail.app.push.Notifier
import com.auramail.app.push.PushHandler
import com.auramail.app.ui.MainViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** FCM data-only ping → GET /api/notifications → system notification (fake server, no Firebase). */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class PushHandlerTest {
    private lateinit var app: Application
    private lateinit var api: Api
    private val nm get() = app.getSystemService(NotificationManager::class.java)

    @Before
    fun setUp() {
        MainViewModel.autoBoot = false
        Api.io = Dispatchers.Unconfined
        Api.testResponder = FakeServer::respond
        app = ApplicationProvider.getApplicationContext()
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        api = (app as AuraMailApp).api
        api.setSessionForTest("test-session")
    }

    @After
    fun tearDown() {
        Api.testResponder = null
        api.setSessionForTest(null)
    }

    @Test
    fun mailPingFetchesAndPostsOnPushChannel() = runBlocking {
        val posted = PushHandler.handle(app, api, mapOf("type" to "mail", "notificationId" to "n1", "threadId" to "t1", "count" to "3"))
        assertNotNull(posted)
        assertEquals("Maya Chen", posted!!.title)
        val sbn = shadowOf(nm).allNotifications.last()
        val extras = sbn.extras
        assertEquals("Maya Chen", extras.getString("android.title"))
        assertTrue(extras.getCharSequence("android.text").toString().startsWith("Q3 roadmap review"))
        assertEquals("and 2 more new emails", extras.getCharSequence("android.subText").toString())
        assertEquals(Notifier.pushChannelId(app), sbn.channelId)
        // A push channel exists with the built-in chime.
        val ch = nm.getNotificationChannel(Notifier.pushChannelId(app))
        assertEquals(AlertSound.defaultUri(app), ch.sound)
        // The same notification id (e.g. also arriving over the live connection) never shows twice.
        assertNull(PushHandler.handle(app, api, mapOf("type" to "mail", "notificationId" to "n1", "threadId" to "t1", "count" to "1")))
        println("PUSH TEST: posted '${extras.getString("android.title")}' / '${extras.getCharSequence("android.text")}' on ${sbn.channelId}")
    }

    @Test
    fun sendFailedUsesItsOwnChannel() = runBlocking {
        PushHandler.handle(app, api, mapOf("type" to "send_failed", "notificationId" to "n2", "threadId" to "", "count" to "1"))
        assertEquals(Notifier.CH_SEND_FAILED, shadowOf(nm).allNotifications.last().channelId)
    }

    @Test
    fun testPingPostsWithoutFetching() = runBlocking {
        Api.testResponder = { error("must not call the server") }
        val n = PushHandler.handle(app, api, mapOf("type" to "test"))
        assertNotNull(n)
        assertEquals("AuraMail", shadowOf(nm).allNotifications.last().extras.getString("android.title"))
    }

    @Test
    fun unknownNotificationStillAlerts() = runBlocking {
        val n = PushHandler.handle(app, api, mapOf("type" to "mail", "notificationId" to "missing", "threadId" to "t9", "count" to "1"))
        assertEquals("New email", n?.title)
    }

    @Test
    fun changingTheSoundReplacesThePushChannel() {
        Notifier.ensureChannels(app)
        val before = Notifier.pushChannelId(app)
        Notifier.recreatePushChannel(app)
        val after = Notifier.pushChannelId(app)
        assertTrue(before != after)
        assertNull(nm.getNotificationChannel(before))
        assertNotNull(nm.getNotificationChannel(after))
        assertTrue(Build.VERSION.SDK_INT >= 26)
    }
}
