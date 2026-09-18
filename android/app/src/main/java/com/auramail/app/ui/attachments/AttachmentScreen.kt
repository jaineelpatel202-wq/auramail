package com.auramail.app.ui.attachments

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudUpload
import com.auramail.app.data.integrations
import com.auramail.app.data.saveToCloud
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.auramail.app.data.AttachmentPreview
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.CenteredLoading
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.theme.Aura
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.foundation.layout.navigationBarsPadding
import com.auramail.app.ui.common.fileSize
import com.auramail.app.ui.mail.EmailWebView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Attachment preview, rendered from the server each time. PDFs/"Open with" use a temp file that is wiped on exit. */
@Composable
fun AttachmentScreen(vm: MainViewModel, route: Route.Attachment) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var preview by remember { mutableStateOf<AttachmentPreview?>(null) }
    var image by remember { mutableStateOf<Bitmap?>(null) }
    var pages by remember { mutableStateOf<List<Bitmap>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    val tempDir = remember { File(ctx.cacheDir, "open").apply { mkdirs() } }
    val safeName = remember { route.meta.filename.replace(Regex("[^A-Za-z0-9._ -]"), "_").ifBlank { "attachment" } }

    DisposableEffect(Unit) { onDispose { File(tempDir, safeName).delete() } }

    suspend fun download(): File {
        val (bytes, _) = vm.api.bytes(vm.api.attachmentUrl(route.messageId, route.meta.id, "attachment"))
        return withContext(Dispatchers.IO) { File(tempDir, safeName).apply { writeBytes(bytes) } }
    }

    LaunchedEffect(reload) {
        error = null
        try {
            val p = vm.api.attachmentPreview(route.messageId, route.meta.id)
            preview = p
            when (p.kind) {
                "image" -> {
                    val (bytes, _) = vm.api.bytes(vm.api.attachmentUrl(route.messageId, route.meta.id))
                    image = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }
                }
                "pdf" -> {
                    val file = download()
                    pages = withContext(Dispatchers.IO) { renderPdf(file, ctx.resources.displayMetrics.widthPixels) }
                    file.delete()
                }
            }
        } catch (e: Exception) {
            error = e.message ?: "Couldn't open this file"
        }
    }

    fun openWith() = scope.launch {
        try {
            val file = download()
            val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, route.meta.contentType.substringBefore(';'))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            ctx.startActivity(Intent.createChooser(intent, "Open ${route.meta.filename}"))
        } catch (e: Exception) {
            vm.toast(if (e is android.content.ActivityNotFoundException) "No app can open this file" else e.message ?: "Couldn't open")
        }
    }

    val c = Aura.colors
    val p = preview
    var cloudSheet by remember { mutableStateOf(false) }
    if (cloudSheet) SaveToCloudSheet(vm, route) { cloudSheet = false }
    Column(Modifier.fillMaxSize()) {
        GlassTopBar(route.meta.filename, subtitle = fileSize(route.meta.size), onNav = { vm.back() }) {
            GlassIconButton(Icons.Outlined.CloudUpload, "Save to cloud", { cloudSheet = true })
            GlassIconButton(Icons.AutoMirrored.Outlined.OpenInNew, "Open with another app", { openWith() })
        }
        Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 12.dp).navigationBarsPadding().glass(corner = 22.dp)) {
            when {
                error != null -> ErrorState(error!!) { reload++ }
                p == null -> CenteredLoading()
                p.kind == "image" -> image?.let {
                    Image(it.asImageBitmap(), route.meta.filename, Modifier.fillMaxSize().background(Color.Black), contentScale = ContentScale.Fit)
                } ?: CenteredLoading()
                p.kind == "pdf" -> if (pages.isEmpty()) CenteredLoading() else LazyColumn(
                    Modifier.fillMaxSize().background(c.fill),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(pages) { Image(it.asImageBitmap(), null, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth) }
                }
                p.kind == "html" -> EmailWebView(vm.api, p.html ?: "", allowRemote = false, onMailto = {}, modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()))
                p.kind == "text" -> Text(
                    p.text ?: "",
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()).padding(16.dp),
                    fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium, color = c.text,
                )
                p.kind == "table" -> SheetView(p)
                else -> EmptyState(
                    Icons.AutoMirrored.Outlined.InsertDriveFile, "No preview for this file type",
                    message = "Open it with another app on this phone.",
                    actionLabel = "Open with another app", onAction = { openWith() },
                )
            }
        }
    }
}

/** POST /cloud/save-attachment to one of the connected providers (the file goes server → cloud, not via the phone). */
@Composable
private fun SaveToCloudSheet(vm: MainViewModel, route: Route.Attachment, onClose: () -> Unit) {
    val state = com.auramail.app.ui.design.rememberLoaded { vm.api.integrations() }
    var busy by remember { mutableStateOf<String?>(null) }
    val ctx = LocalContext.current
    com.auramail.app.ui.design.GlassSheet(onClose, "Save to cloud") {
        val s = state.data
        if (s == null) {
            com.auramail.app.ui.design.LoadingState()
            return@GlassSheet
        }
        val providers = listOfNotNull(
            if (s.google.connected) "google_drive" to "Google Drive" else null,
            if (s.microsoft.connected) "onedrive" to "OneDrive" else null,
            if (s.dropbox.connected) "dropbox" to "Dropbox" else null,
        )
        if (providers.isEmpty()) Text("Connect Google, Microsoft or Dropbox in Settings → Calendar & cloud to save attachments there.", style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2)
        providers.forEach { (id, label) ->
            com.auramail.app.ui.design.AuraButton("Save “${route.meta.filename}” to $label", {
                busy = id
                vm.launch("Couldn’t save to $label") {
                    try {
                        val r = vm.api.saveToCloud(id, route.messageId, route.meta.id)
                        val url = r.url
                        if (url != null) vm.toastAction("Saved to $label", "Open") {
                            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                        } else vm.toast("Saved to $label")
                        onClose()
                    } finally {
                        busy = null
                    }
                }
            }, Modifier.fillMaxWidth(), kind = com.auramail.app.ui.design.ButtonKind.Secondary, loading = busy == id)
        }
    }
}

@Composable
private fun SheetView(p: AttachmentPreview) {
    val c = Aura.colors
    val sheet = p.sheets?.firstOrNull() ?: return
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()).padding(8.dp)) {
        sheet.rows.forEachIndexed { i, row ->
            Row {
                row.forEach { cell ->
                    Text(
                        cell, Modifier.width(140.dp).padding(6.dp), maxLines = 3, overflow = TextOverflow.Ellipsis,
                        fontWeight = if (i == 0) FontWeight.SemiBold else FontWeight.Normal, style = MaterialTheme.typography.bodyMedium, color = c.text,
                    )
                }
            }
            Hairline(start = 0.dp)
        }
        if (p.truncated) Text("Preview truncated", Modifier.padding(8.dp), color = c.text2)
    }
}

private fun renderPdf(file: File, width: Int): List<Bitmap> {
    val out = mutableListOf<Bitmap>()
    ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { r ->
            for (i in 0 until minOf(r.pageCount, 30)) {
                r.openPage(i).use { page ->
                    val w = width
                    val h = (w.toFloat() / page.width * page.height).toInt()
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    bmp.eraseColor(android.graphics.Color.WHITE)
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    out += bmp
                }
            }
        }
    }
    return out
}
