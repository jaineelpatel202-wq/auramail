package com.auramail.app.ui.mail

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.auramail.app.data.Api
import com.auramail.app.data.MessageDetail
import com.auramail.app.ui.common.escapeHtml
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.ByteArrayInputStream

/** Rewrites cid: references to the server's attachment endpoint (fetched with the session, never cached on disk). */
fun prepareBody(api: Api, m: MessageDetail): Pair<String, Boolean> {
    var html = m.html?.takeIf { it.isNotBlank() }
        ?: m.text?.let { "<div style=\"white-space:pre-wrap\">${linkify(escapeHtml(it))}</div>" }
        ?: "<p style=\"color:#555;font-style:italic\">This message has no content.</p>"
    val byCid = m.attachments.filter { !it.contentId.isNullOrBlank() }
        .associateBy { it.contentId!!.trim('<', '>').lowercase() }
    if (byCid.isNotEmpty()) {
        html = Regex("(?i)cid:([^\"'\\s)>]+)").replace(html) { match ->
            val att = byCid[match.groupValues[1].lowercase()]
            if (att != null) api.attachmentUrl(m.id, att.id) else match.value
        }
    }
    val server = api.serverUrl
    val remote = Regex("(?i)(src|background)\\s*=\\s*[\"']?https?://|url\\(\\s*[\"']?https?://").findAll(html)
        .any { r -> !html.substring(r.range.first).substringAfter("://").startsWith(server.substringAfter("://")) }
    return html to remote
}

private fun empty() = WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))

private fun linkify(s: String) = Regex("(https?://[^\\s<]+)").replace(s) { "<a href=\"${it.value}\">${it.value}</a>" }

/** Dark re-colouring used when Settings → Reading → Message body is "Adaptive" and the app is in dark mode. */
private const val ADAPTIVE_DARK = """
  html,body{background:#16181f!important;color:#e8eaef!important;}
  body *:not(img):not(svg):not(video){background-color:transparent!important;color:#e8eaef!important;border-color:#3a3f4b!important;}
  a, a *{color:#8cc0ff!important;}
  blockquote{border-left-color:#4b5160!important;color:#c4c8d2!important;}
"""

private fun wrap(body: String, dark: Boolean = false) = """
<!doctype html><html><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html,body{margin:0;padding:0;background:#ffffff;color:#111418;}
  body{padding:4px 16px 18px;font:15px/1.5 -apple-system,Roboto,"Segoe UI",sans-serif;word-wrap:break-word;overflow-wrap:anywhere;}
  img{max-width:100%!important;height:auto!important;}
  table{max-width:100%!important;}
  pre{white-space:pre-wrap;}
  a{color:#1f5ad6;}
  blockquote{margin:8px 0 8px 4px;padding-left:12px;border-left:3px solid #cfd5df;color:#363b47;}
  ${if (dark) ADAPTIVE_DARK else ""}
</style></head><body>$body</body></html>
""".trimIndent()

/**
 * Renders one email body. JavaScript is off, nothing is cached: server images are streamed through the app's session,
 * remote images load only when allowed, and links open in the browser (mailto: opens the composer).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun EmailWebView(
    api: Api,
    html: String,
    allowRemote: Boolean,
    onMailto: (Uri) -> Unit,
    modifier: Modifier = Modifier,
    dark: Boolean = false,
) {
    val holder = remember { arrayOfNulls<WebView>(1) }
    // WebView can't wrap its content inside a Compose scroll container, so measure it once loaded and size explicitly.
    var contentHeight by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    DisposableEffect(Unit) {
        onDispose {
            holder[0]?.apply {
                stopLoading()
                clearCache(true)
                destroy()
            }
        }
    }
    AndroidView(
        modifier = modifier.height(with(density) { maxOf(contentHeight, 48).toDp() }),
        factory = { ctx ->
            WebView(ctx).apply {
                holder[0] = this
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                isVerticalScrollBarEnabled = false
                setBackgroundColor(if (dark) android.graphics.Color.rgb(22, 24, 31) else android.graphics.Color.WHITE)
                settings.apply {
                    javaScriptEnabled = false
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    allowFileAccess = false
                    allowContentAccess = false
                    domStorageEnabled = false
                    databaseEnabled = false
                    loadWithOverviewMode = true
                    useWideViewPort = false
                    textZoom = 100
                    setSupportZoom(false)
                    mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                }
            }
        },
        update = { web ->
            web.settings.blockNetworkImage = false
            web.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val url = request.url.toString()
                    // data: URIs are inline content; anything else that isn't http(s) is refused.
                    val parsed = url.toHttpUrlOrNull() ?: return if (url.startsWith("data:")) null else empty()
                    if (api.isOurHost(parsed)) {
                        // Only inline attachments are fetched with the session; any other same-server URL in an email
                        // (e.g. <img src="/api/...">) must never trigger an authenticated request.
                        if (!parsed.encodedPath.startsWith("/api/attachments/")) return empty()
                        return runCatching {
                            api.http.newCall(Request.Builder().url(parsed).build()).execute().use { res ->
                                if (!res.isSuccessful) return@use empty()
                                val type = res.header("Content-Type")?.substringBefore(';') ?: "application/octet-stream"
                                WebResourceResponse(type, null, ByteArrayInputStream(res.body?.bytes() ?: ByteArray(0)))
                            }
                        }.getOrElse { empty() }
                    }
                    if (!allowRemote) return empty()
                    return null
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    val measure = Runnable {
                        val px = (view.contentHeight * view.resources.displayMetrics.density).toInt()
                        if (px > 0 && px != contentHeight) contentHeight = px
                    }
                    // Re-measure as images arrive.
                    for (delay in longArrayOf(0, 300, 1000, 2500)) view.postDelayed(measure, delay)
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    // Allow-list: web, mail and phone links only. intent:, file:, javascript: and custom schemes are ignored.
                    when (uri.scheme?.lowercase()) {
                        "mailto" -> onMailto(uri)
                        "http", "https", "tel" -> runCatching {
                            view.context.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                        else -> Unit
                    }
                    return true
                }
            }
            val doc = wrap(html, dark)
            val key = "${doc.hashCode()}-$allowRemote"
            if (web.tag != key) {
                web.tag = key
                web.loadDataWithBaseURL("${api.serverUrl}/", doc, "text/html", "utf-8", null)
            }
        },
    )
}
