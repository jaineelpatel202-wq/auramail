package com.auramail.app.ui.settings

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.auramail.app.data.Api
import com.auramail.app.data.integrationConnectUrl
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.theme.Aura

/**
 * In-app browser for Google / Microsoft OAuth. The AuraMail session cookie is set for the server origin only, the flow
 * starts at /api/integrations/{provider}/connect, and the screen closes as soon as the server redirects to
 * /mail?integration=…&status=… . Cookies and web storage are wiped when it closes (nothing is kept on the phone).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun IntegrationConnectScreen(vm: MainViewModel, provider: String) {
    val name = if (provider == "google") "Google" else "Microsoft"
    var progress by remember { mutableStateOf(0) }
    var finished by remember { mutableStateOf(false) }
    val cookies = remember { CookieManager.getInstance() }
    val holder = remember { arrayOfNulls<WebView>(1) }

    fun finish(uri: Uri) {
        if (finished) return
        finished = true
        val ok = uri.getQueryParameter("status") == "connected"
        vm.toast(if (ok) "$name connected" else "Couldn’t connect $name" + (uri.getQueryParameter("message")?.let { ": $it" } ?: ""))
        vm.back()
    }

    DisposableEffect(Unit) {
        onDispose {
            holder[0]?.apply { stopLoading(); clearHistory(); clearCache(true); destroy() }
            cookies.removeAllCookies(null)
            cookies.flush()
            WebStorage.getInstance().deleteAllData()
        }
    }

    Column(Modifier.fillMaxSize()) {
        GlassTopBar("Connect $name", subtitle = vm.api.serverUrl.substringAfter("://"), nav = NavIcon.Close, onNav = { vm.back() })
        Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, bottom = 12.dp).navigationBarsPadding().glass(corner = 20.dp)) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    WebView(ctx).apply {
                        holder[0] = this
                        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                        settings.apply {
                            javaScriptEnabled = true // provider sign-in pages need it
                            domStorageEnabled = true
                            cacheMode = WebSettings.LOAD_NO_CACHE
                            allowFileAccess = false
                            allowContentAccess = false
                            userAgentString = "$userAgentString ${Api.USER_AGENT}"
                        }
                        cookies.setAcceptCookie(true)
                        cookies.setAcceptThirdPartyCookies(this, false)
                        val token = vm.api.sessionToken
                        val secure = vm.api.serverUrl.startsWith("https://")
                        if (token != null) cookies.setCookie(vm.api.serverUrl, "${if (secure) Api.SECURE_SESSION_COOKIE else Api.SESSION_COOKIE}=$token; Path=/; HttpOnly" + if (secure) "; Secure" else "")
                        webChromeClient = object : android.webkit.WebChromeClient() {
                            override fun onProgressChanged(view: WebView, newProgress: Int) {
                                progress = newProgress
                            }
                        }
                        webViewClient = object : WebViewClient() {
                            private fun isDone(uri: Uri) = uri.path == "/mail" && uri.getQueryParameter("integration") != null

                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                val uri = request.url
                                if (isDone(uri)) { finish(uri); return true }
                                // Only web pages load here; other schemes (intent:, market:, …) are ignored.
                                return uri.scheme != "https" && uri.scheme != "http"
                            }

                            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                                url?.let { Uri.parse(it) }?.takeIf(::isDone)?.let { view.stopLoading(); finish(it) }
                            }
                        }
                        loadUrl(vm.api.integrationConnectUrl(provider))
                    }
                },
            )
            if (progress in 1..99) LinearProgressIndicator(progress = { progress / 100f }, Modifier.fillMaxWidth().align(Alignment.TopCenter), color = Aura.colors.accent)
        }
    }
}
