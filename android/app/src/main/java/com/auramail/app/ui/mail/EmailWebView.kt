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
import androidx.compose.runtime.remember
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

private fun linkify(s: String) = Regex("(https?://[^\\s<]+)").replace(s) { "<a href=\"${it.value}\">${it.value}</a>" }

private fun wrap(body: String) = """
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
) {
    val holder = remember { arrayOfNulls<WebView>(1) }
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
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                holder[0] = this
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                isVerticalScrollBarEnabled = false
                setBackgroundColor(android.graphics.Color.WHITE)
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
                    val parsed = url.toHttpUrlOrNull() ?: return null
                    if (url.startsWith("data:")) return null
                    if (api.isOurHost(parsed)) {
                        return runCatching {
                            api.http.newCall(Request.Builder().url(parsed).build()).execute().use { res ->
                                val type = res.header("Content-Type")?.substringBefore(';') ?: "application/octet-stream"
                                WebResourceResponse(type, null, ByteArrayInputStream(res.body?.bytes() ?: ByteArray(0)))
                            }
                        }.getOrNull()
                    }
                    if (!allowRemote) return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                    return null
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.scheme.equals("mailto", true)) onMailto(uri)
                    else runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    return true
                }
            }
            val doc = wrap(html)
            val key = "${doc.hashCode()}-$allowRemote"
            if (web.tag != key) {
                web.tag = key
                web.loadDataWithBaseURL("${api.serverUrl}/", doc, "text/html", "utf-8", null)
            }
        },
    )
}
