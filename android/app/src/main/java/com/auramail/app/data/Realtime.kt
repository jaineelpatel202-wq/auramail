package com.auramail.app.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Request
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources

/** Live updates over GET /api/events (server-sent events). Reconnects with back-off while [start]ed. */
class Realtime(private val api: Api) {
    private val _events = MutableSharedFlow<RealtimeEvent>(extraBufferCapacity = 64)
    val events = _events.asSharedFlow()

    private var job: Job? = null

    fun start(scope: CoroutineScope) {
        if (job?.isActive == true) return
        job = scope.launch {
            var backoff = 2_000L
            while (true) {
                if (!api.hasSession) {
                    delay(3_000)
                    continue
                }
                val opened = connectOnce()
                backoff = if (opened) 2_000L else (backoff * 2).coerceAtMost(60_000L)
                delay(backoff)
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
    }

    /** Suspends until the stream closes. Returns true when the connection was established at least once. */
    private suspend fun connectOnce(): Boolean = suspendCancellableCoroutine { cont ->
        var opened = false
        val request = Request.Builder().url(api.url("/events")).header("Accept", "text/event-stream").build()
        val source = EventSources.createFactory(api.streaming).newEventSource(request, object : EventSourceListener() {
            override fun onOpen(eventSource: EventSource, response: Response) {
                opened = true
            }

            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                runCatching { AppJson.decodeFromString(RealtimeEvent.serializer(), data) }.getOrNull()?.let { _events.tryEmit(it) }
            }

            override fun onClosed(eventSource: EventSource) {
                if (cont.isActive) cont.resumeWith(Result.success(opened))
            }

            override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                if (cont.isActive) cont.resumeWith(Result.success(opened))
            }
        })
        cont.invokeOnCancellation { source.cancel() }
    }
}
