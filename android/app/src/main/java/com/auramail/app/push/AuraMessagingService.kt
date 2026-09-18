package com.auramail.app.push

import com.auramail.app.AuraMailApp
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking

/** Receives the server's data-only pings. Runs even when no screen is open. */
class AuraMessagingService : FirebaseMessagingService() {
    private val app get() = application as AuraMailApp

    override fun onMessageReceived(message: RemoteMessage) {
        // onMessageReceived already runs off the main thread with a ~20 s budget.
        runBlocking(Dispatchers.IO) { PushHandler.handle(this@AuraMessagingService, app.api, message.data) }
    }

    override fun onNewToken(token: String) {
        runBlocking(Dispatchers.IO) { PushRegistration.register(this@AuraMessagingService, app.api, token) }
    }
}
