package com.auramail.app.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FormatBold
import androidx.compose.material.icons.outlined.FormatItalic
import androidx.compose.material.icons.outlined.FormatUnderlined
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.automirrored.outlined.WrapText
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Signature
import com.auramail.app.data.createSignature
import com.auramail.app.data.deleteSignature
import com.auramail.app.data.jsonNullable
import com.auramail.app.data.patchSignature
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.AuraTextFieldValue
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.TextPromptDialog
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.mail.EmailWebView
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private const val STARTER = """<table cellpadding="0" cellspacing="0" style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#111318">
  <tr>
    <td style="padding-right:14px;border-right:2px solid #0a6cff">
      <strong style="font-size:15px">Your Name</strong><br>
      <span style="color:#4b5160">Role · Company</span>
    </td>
    <td style="padding-left:14px;color:#4b5160">
      <a href="mailto:you@example.com" style="color:#0a6cff;text-decoration:none">you@example.com</a><br>
      +1 555 010 0000
    </td>
  </tr>
</table>"""

private val TEXT_COLORS = listOf("#111318", "#4b5160", "#0a6cff", "#5e5ce6", "#16813a", "#d0182f", "#c2410c", "#9a5b00")

/** Signature editor: raw HTML with a small formatting toolbar and a live preview rendered exactly as recipients see it. */
@Composable
fun SignatureEditorScreen(vm: MainViewModel, existing: Signature?, seedAccountId: String?) {
    val c = Aura.colors
    var name by remember { mutableStateOf(existing?.name ?: "") }
    var accountId by remember { mutableStateOf(existing?.accountId ?: seedAccountId) }
    var html by remember { mutableStateOf(TextFieldValue(existing?.html ?: "")) }
    var defaultNew by remember { mutableStateOf(existing?.isDefaultNew ?: false) }
    var defaultReply by remember { mutableStateOf(existing?.isDefaultReply ?: false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var prompt by remember { mutableStateOf<String?>(null) } // "link" | "image" | "color"
    var confirmDiscard by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val initial = remember { listOf(existing?.name ?: "", existing?.accountId ?: seedAccountId, existing?.html ?: "", existing?.isDefaultNew ?: false, existing?.isDefaultReply ?: false) }
    val dirty = listOf(name, accountId, html.text, defaultNew, defaultReply) != initial
    fun close() = if (dirty && !saving) confirmDiscard = true else { vm.back(); Unit }
    BackHandler { close() }
    val scope = accountId?.let { vm.account(it)?.email ?: "this account" } ?: "all accounts"

    /** Wraps the selection in open/close tags (or inserts them at the cursor). */
    fun wrap(open: String, close: String) {
        val s = html.selection
        val t = html.text
        val start = minOf(s.start, s.end).coerceIn(0, t.length)
        val end = maxOf(s.start, s.end).coerceIn(0, t.length)
        val next = t.substring(0, start) + open + t.substring(start, end) + close + t.substring(end)
        html = TextFieldValue(next, TextRange(end + open.length + close.length))
    }

    SettingsPage(vm, SettingsId.Signatures, title = if (existing != null) "Edit signature" else "New signature",
        description = "Paste or write HTML — the preview shows exactly what recipients will see.") {
        GlassCard {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                AuraTextField(name, { name = it }, label = "Name", placeholder = "e.g. Work — full")
                SelectField(
                    listOf<Pair<String?, String>>(null to "All accounts") + vm.accounts.map { it.id to if (it.displayName.isNotBlank()) "${it.displayName} — ${it.email}" else it.email },
                    accountId, { accountId = it }, label = "Use with",
                )
            }
        }
        GlassGroup {
            ToggleRow("Default for new messages", defaultNew, { defaultNew = it }, subtitle = "For $scope")
            Hairline()
            ToggleRow("Default for replies & forwards", defaultReply, { defaultReply = it }, subtitle = "For $scope")
        }
        GlassCard {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    PlainIconButton(Icons.Outlined.FormatBold, "Bold", { wrap("<b>", "</b>") })
                    PlainIconButton(Icons.Outlined.FormatItalic, "Italic", { wrap("<i>", "</i>") })
                    PlainIconButton(Icons.Outlined.FormatUnderlined, "Underline", { wrap("<u>", "</u>") })
                    PlainIconButton(Icons.Outlined.Link, "Insert link", { prompt = "link" })
                    PlainIconButton(Icons.Outlined.Image, "Insert image from URL", { prompt = "image" })
                    PlainIconButton(Icons.Outlined.Palette, "Text color", { prompt = "color" })
                    PlainIconButton(Icons.AutoMirrored.Outlined.WrapText, "Line break", { wrap("<br>", "") })
                    if (html.text.isBlank()) AuraButton("Start from a template", { html = TextFieldValue(STARTER) }, kind = ButtonKind.Ghost, small = true)
                }
                AuraTextFieldValue(html, { html = it }, placeholder = "<table>…</table>\n\nPaste the HTML code of your signature here.", minLines = 8, maxLines = 20)
                Text("Inline styles, tables and hosted images are supported. Scripts and forms are removed for safety.", style = MaterialTheme.typography.bodySmall, color = c.text2)
            }
        }
        GlassCard {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Visibility, null, tint = c.text2)
                    Text("  Preview", style = MaterialTheme.typography.labelLarge, color = c.text2)
                }
                // Rendered on a white "paper" sheet with scripts off — the same sandbox used for email bodies.
                EmailWebView(
                    vm.api,
                    "<p style=\"color:#4b5160\"><strong style=\"color:#111318\">Hi Sam,</strong> thanks for the update — talk soon.</p>" +
                        (if (html.text.isBlank()) "<p style=\"color:#8a90a0;font-style:italic\">Your signature will appear here.</p>" else html.text),
                    allowRemote = true,
                    onMailto = {},
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)),
                )
            }
        }
        InlineError(error)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton("Cancel", ::close, Modifier.weight(1f), kind = ButtonKind.Secondary)
            AuraButton(if (existing != null) "Save signature" else "Create signature", {
                when {
                    name.isBlank() -> error = "Give this signature a name"
                    html.text.isBlank() -> error = "The signature is empty"
                    else -> {
                        saving = true; error = null
                        val body = buildJsonObject {
                            put("name", name.trim())
                            put("accountId", jsonNullable(accountId))
                            put("html", html.text)
                            put("isDefaultNew", defaultNew)
                            put("isDefaultReply", defaultReply)
                        }
                        vm.launch {
                            try {
                                if (existing != null) vm.api.patchSignature(existing.id, body) else vm.api.createSignature(body)
                                vm.reloadSignatures()
                                vm.toast(if (existing != null) "Signature saved" else "Signature created")
                                vm.back()
                            } catch (e: Exception) {
                                error = e.message ?: "Couldn’t save the signature"
                            } finally {
                                saving = false
                            }
                        }
                    }
                }
            }, Modifier.weight(1f), loading = saving)
        }
        if (existing != null) AuraButton("Delete signature", { confirmDelete = true }, Modifier.fillMaxWidth(), kind = ButtonKind.DangerGhost, icon = Icons.Outlined.Delete)
    }

    when (prompt) {
        "link" -> TextPromptDialog("Insert link", "Address", "", "Link", onDismiss = { prompt = null }, placeholder = "https://example.com or name@example.com",
            validate = { if (it.isBlank()) "Enter an address" else null },
            onConfirm = { v ->
                val href = if (Regex("^(https?:|mailto:|tel:)", RegexOption.IGNORE_CASE).containsMatchIn(v)) v else if (v.contains('@')) "mailto:$v" else "https://$v"
                wrap("<a href=\"${href.replace("\"", "%22")}\">", "</a>"); prompt = null
            })
        "image" -> TextPromptDialog("Insert image", "Image address", "", "Insert", onDismiss = { prompt = null }, placeholder = "https://example.com/logo.png",
            validate = { if (!it.startsWith("https://") && !it.startsWith("http://")) "Use a web address (https://…)" else null },
            onConfirm = { v -> wrap("<img src=\"${v.replace("\"", "%22")}\" alt=\"\" style=\"max-width:180px\">", ""); prompt = null })
        "color" -> TextPromptDialog("Text color", "Hex color", TEXT_COLORS[2], "Apply", onDismiss = { prompt = null }, placeholder = TEXT_COLORS.joinToString(" "),
            validate = { if (Regex("^#?[0-9a-fA-F]{6}$").matches(it.trim())) null else "Use a 6-digit hex value like #0a6cff" },
            onConfirm = { v -> wrap("<span style=\"color:${if (v.startsWith("#")) v else "#$v"}\">", "</span>"); prompt = null })
    }
    if (confirmDiscard) ConfirmDialog("Discard changes?", "Your edits to this signature haven’t been saved.", "Discard", onConfirm = { confirmDiscard = false; vm.back() }, onDismiss = { confirmDiscard = false }, danger = true)
    if (confirmDelete && existing != null) {
        ConfirmDialog("Delete “${existing.name}”?", null, "Delete signature", danger = true, busy = saving,
            onDismiss = { confirmDelete = false },
            onConfirm = {
                saving = true
                vm.launch("Couldn’t delete the signature") {
                    try {
                        vm.api.deleteSignature(existing.id)
                        vm.reloadSignatures()
                        vm.toast("Signature deleted")
                        confirmDelete = false
                        vm.back()
                    } finally {
                        saving = false
                    }
                }
            })
    }
}
