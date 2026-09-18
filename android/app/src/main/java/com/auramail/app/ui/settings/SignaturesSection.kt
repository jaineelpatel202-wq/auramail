package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Public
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Signature
import com.auramail.app.data.deleteSignature
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex

/** Plain-text summary of signature HTML for the list. */
fun htmlToPlainText(html: String): String =
    html.replace(Regex("(?is)<(style|script)[^>]*>.*?</\\1>"), " ").replace(Regex("<br\\s*/?>|</p>|</div>|</tr>", RegexOption.IGNORE_CASE), " ")
        .replace(Regex("<[^>]+>"), "").replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
        .replace(Regex("\\s+"), " ").trim()

@Composable
fun SignaturesSection(vm: MainViewModel) {
    val c = Aura.colors
    val loaded = rememberLoaded { vm.api.signatures() }
    var deleting by remember { mutableStateOf<Signature?>(null) }
    var busy by remember { mutableStateOf(false) }

    SettingsPage(vm, SettingsId.Signatures, actions = { GlassIconButton(Icons.Outlined.Add, "New signature", { vm.navigate(Route.SignatureEditor(null, null)) }) }) {
        LoadedContent(loaded, "signatures") { list ->
            if (list.isEmpty()) {
                GlassCard {
                    EmptyState(Icons.Outlined.Draw, "No signatures yet", message = "Create one for all accounts, or a different signature for each account. You can paste HTML from any signature generator.",
                        actionLabel = "Create signature", actionIcon = Icons.Outlined.Add, onAction = { vm.navigate(Route.SignatureEditor(null, null)) })
                }
                return@LoadedContent
            }
            val groups = listOf<Pair<com.auramail.app.data.Account?, List<Signature>>>(null to list.filter { s -> s.accountId == null || vm.account(s.accountId) == null }) +
                vm.accounts.map { a -> a to list.filter { it.accountId == a.id } }
            groups.forEach { (account, items) ->
                SectionHeader(
                    account?.title ?: "All accounts",
                    description = account?.takeIf { it.displayName.isNotBlank() }?.email,
                    action = { AuraButton("Add", { vm.navigate(Route.SignatureEditor(null, account?.id)) }, kind = ButtonKind.Ghost, icon = Icons.Outlined.Add, small = true) },
                )
                GlassCard {
                    if (items.isEmpty()) {
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (account != null) Box(Modifier.size(9.dp).clip(CircleShape).background(parseHex(account.color))) else Icon(Icons.Outlined.Public, null, Modifier.size(16.dp), tint = c.text2)
                            Spacer(Modifier.width(10.dp))
                            Text(if (account != null) "Uses the “All accounts” signatures." else "No shared signatures — each account uses its own.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                        }
                    }
                    items.forEachIndexed { i, s ->
                        if (i > 0) Hairline()
                        Row(
                            Modifier.fillMaxWidth().pressable(label = s.name, scaleDown = false) { vm.navigate(Route.SignatureEditor(s, s.accountId)) }.padding(start = 16.dp, end = 6.dp, top = 12.dp, bottom = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(s.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    if (s.isDefaultNew) AuraBadge("Default · new", Tone.Accent)
                                    if (s.isDefaultReply) AuraBadge("Default · replies", Tone.Accent)
                                }
                                Text(htmlToPlainText(s.html).ifBlank { "Image or empty signature" }, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            PlainIconButton(Icons.Outlined.Edit, "Edit ${s.name}", { vm.navigate(Route.SignatureEditor(s, s.accountId)) })
                            PlainIconButton(Icons.Outlined.Delete, "Delete ${s.name}", { deleting = s }, tint = c.danger)
                        }
                    }
                }
            }
        }
    }
    deleting?.let { s ->
        ConfirmDialog("Delete “${s.name}”?", "Messages you already sent keep their signature.", "Delete", danger = true, busy = busy,
            onDismiss = { deleting = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the signature") {
                    try {
                        vm.api.deleteSignature(s.id)
                        loaded.data = loaded.data?.filterNot { it.id == s.id }
                        vm.reloadSignatures()
                        vm.toast("Signature deleted")
                        deleting = null
                    } finally {
                        busy = false
                    }
                }
            })
    }
}
