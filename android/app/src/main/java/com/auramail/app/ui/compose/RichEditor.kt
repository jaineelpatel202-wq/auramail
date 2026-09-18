package com.auramail.app.ui.compose

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.auramail.app.ui.theme.Aura
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * Drives the rich-text editor. The editor is a sandboxed WebView with a single `contentEditable` element: no network,
 * no file access, never navigates; the only bridge is `Aura.change(...)`, which reports the HTML and plain text.
 */
@Stable
class EditorController(initialHtml: String) {
    internal var web: WebView? = null
    /** Current body HTML (what gets sent). */
    var html by mutableStateOf(initialHtml)
        internal set
    /** Plain text of the body (for AI and the writing check). */
    var text by mutableStateOf(htmlToText(initialHtml))
        internal set
    /** Selected text, if any (AI rewrite works on the selection). */
    var selection by mutableStateOf("")
        internal set
    var bold by mutableStateOf(false)
        internal set
    var italic by mutableStateOf(false)
        internal set
    var underline by mutableStateOf(false)
        internal set
    var bulleted by mutableStateOf(false)
        internal set
    var numbered by mutableStateOf(false)
        internal set
    /** Bumped on every user edit — typing, formatting, AI changes — but not when the editor loads its content (drives autosave). */
    var version by mutableIntStateOf(0)
        internal set

    private fun js(code: String) {
        web?.evaluateJavascript(code, null)
    }

    fun command(name: String) = js("cmd(${JSONObject.quote(name)})")
    fun quote() = js("quote()")
    fun clearFormatting() = js("clearFmt()")
    fun link(url: String, label: String) = js("link(${JSONObject.quote(url)}, ${JSONObject.quote(label)})")

    /** Replaces the whole body (AI draft/rewrite). Updates local state immediately so a send right after is correct. */
    fun setHtml(value: String) {
        html = value
        text = htmlToText(value)
        version++
        js("setHtml(${JSONObject.quote(value)})")
    }

    fun appendHtml(value: String) = setHtml(html + value)

    /** Replaces the current selection with plain text (rewrite of a selection). */
    fun replaceSelection(value: String) = js("replaceSel(${JSONObject.quote(value)})")

    /** Applies one writing-check suggestion: replaces the first occurrence of [original] in the body text. */
    fun applySuggestion(original: String, replacement: String) {
        js("apply(${JSONObject.quote(original)}, ${JSONObject.quote(replacement)})")
        if (web == null) setHtml(html.replaceFirst(original, replacement))
    }

    companion object {
        fun htmlToText(html: String): String = html
            .replace(Regex("(?i)<br\\s*/?>|</(p|div|li|blockquote|h\\d)>"), "\n")
            .replace(Regex("<[^>]+>"), "")
            .replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
            .replace(Regex("\n{3,}"), "\n\n").trim()
    }
}

private fun css(c: Color) = String.format("#%06X", c.toArgb() and 0xFFFFFF)

private fun page(text: Color, placeholder: Color, link: Color, quoteBorder: Color, hint: String) = """
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html,body{margin:0;padding:0;background:transparent;color:${css(text)};}
  #ed{min-height:200px;padding:14px 16px 18px;outline:none;font:16px/1.5 -apple-system,Roboto,"Segoe UI",sans-serif;overflow-wrap:anywhere;}
  #ed:empty:before{content:attr(data-ph);color:${css(placeholder)};pointer-events:none;}
  #ed blockquote{margin:6px 0;padding-left:12px;border-left:3px solid ${css(quoteBorder)};}
  #ed a{color:${css(link)};}
  #ed img{max-width:100%;height:auto;}
  #ed ul,#ed ol{padding-left:24px;margin:6px 0;}
  #ed p{margin:0 0 8px;}
</style></head><body>
<div id="ed" contenteditable="true" data-ph="${hint.replace("\"", "&quot;")}"></div>
<script>
var ed=document.getElementById('ed');
function st(c){try{return document.queryCommandState(c)}catch(e){return false}}
function emit(user){var s=window.getSelection();var sel=(s&&s.rangeCount&&ed.contains(s.anchorNode))?s.toString():'';
  Aura.change(ed.innerHTML, ed.innerText, document.documentElement.scrollHeight, JSON.stringify({b:st('bold'),i:st('italic'),u:st('underline'),ul:st('insertUnorderedList'),ol:st('insertOrderedList'),sel:sel}), user!==false);}
function quiet(){var s=window.getSelection();var sel=(s&&s.rangeCount&&ed.contains(s.anchorNode))?s.toString():'';
  Aura.state(JSON.stringify({b:st('bold'),i:st('italic'),u:st('underline'),ul:st('insertUnorderedList'),ol:st('insertOrderedList'),sel:sel}), document.documentElement.scrollHeight);}
ed.addEventListener('input', function(){emit(true)});
document.addEventListener('selectionchange', quiet);
function cmd(c){ed.focus();document.execCommand(c,false,null);emit();}
function quote(){ed.focus();document.execCommand('formatBlock',false,'blockquote');emit();}
function clearFmt(){ed.focus();document.execCommand('removeFormat');document.execCommand('unlink');document.execCommand('formatBlock',false,'div');emit();}
function link(u,t){ed.focus();var s=window.getSelection();
  if(s&&s.rangeCount&&!s.isCollapsed){document.execCommand('createLink',false,u);}
  else{var a=document.createElement('a');a.href=u;a.textContent=t||u;document.execCommand('insertHTML',false,a.outerHTML);}
  emit();}
function setHtml(h){ed.innerHTML=h;emit(false);}
function replaceSel(t){ed.focus();document.execCommand('insertText',false,t);emit();}
function apply(o,r){var w=document.createTreeWalker(ed,NodeFilter.SHOW_TEXT);var n;
  while((n=w.nextNode())){var i=n.data.indexOf(o);if(i>=0){n.data=n.data.slice(0,i)+r+n.data.slice(i+o.length);emit();return true;}}
  return false;}
</script></body></html>
""".trimIndent()

@SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
@Composable
fun RichEditor(controller: EditorController, placeholder: String, modifier: Modifier = Modifier) {
    val c = Aura.colors
    val density = LocalDensity.current
    var heightPx by remember { mutableIntStateOf(0) }
    val main = remember { Handler(Looper.getMainLooper()) }
    DisposableEffect(Unit) {
        onDispose {
            controller.web?.apply { stopLoading(); removeJavascriptInterface("Aura"); destroy() }
            controller.web = null
        }
    }
    AndroidView(
        modifier = modifier.heightIn(min = 220.dp).height(with(density) { maxOf(heightPx, 0).toDp() }.coerceAtLeast(220.dp)),
        factory = { ctx ->
            WebView(ctx).apply {
                controller.web = this
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                isVerticalScrollBarEnabled = false
                settings.apply {
                    javaScriptEnabled = true // execCommand-based formatting; the page is local and never navigates
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    allowFileAccess = false
                    allowContentAccess = false
                    domStorageEnabled = false
                    blockNetworkLoads = true
                    textZoom = 100
                }
                addJavascriptInterface(object {
                    @JavascriptInterface
                    fun change(html: String, text: String, height: Int, state: String, user: Boolean) = main.post {
                        controller.html = html
                        controller.text = text
                        if (user) controller.version++
                        applyState(controller, state)
                        heightPx = (height * resources.displayMetrics.density).toInt()
                    }

                    @JavascriptInterface
                    fun state(state: String, height: Int) = main.post {
                        applyState(controller, state)
                        heightPx = (height * resources.displayMetrics.density).toInt()
                    }
                }, "Aura")
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                        if (request.url.scheme == "data") null else WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))

                    override fun onPageFinished(view: WebView, url: String?) {
                        view.evaluateJavascript("setHtml(${JSONObject.quote(controller.html)})", null)
                    }
                }
                loadDataWithBaseURL(null, page(c.text, c.text3, c.accentText, c.inputBorder, placeholder), "text/html", "utf-8", null)
            }
        },
    )
}

private fun applyState(controller: EditorController, json: String) {
    runCatching {
        val o = JSONObject(json)
        controller.bold = o.optBoolean("b")
        controller.italic = o.optBoolean("i")
        controller.underline = o.optBoolean("u")
        controller.bulleted = o.optBoolean("ul")
        controller.numbered = o.optBoolean("ol")
        controller.selection = o.optString("sel")
    }
}
