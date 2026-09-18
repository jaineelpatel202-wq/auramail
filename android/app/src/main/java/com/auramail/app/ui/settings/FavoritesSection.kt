package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.FavoriteItem
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.shell.folderIcon
import com.auramail.app.ui.shell.mailboxIcon
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.accent

private data class FavView(val item: FavoriteItem, val title: String, val subtitle: String?, val icon: ImageVector, val tint: Color?)

/** Pinned entries at the top of the menu (settings.sidebar.favorites — the whole list is saved each time). */
@Composable
fun FavoritesSection(vm: MainViewModel) {
    val c = Aura.colors
    fun resolve(f: FavoriteItem): FavView? = when (f.kind) {
        "mailbox" -> f.mailbox?.let { box ->
            FavView(f, if (box == "inbox") "All inboxes" else MainViewModel.UNIFIED.firstOrNull { it.first == box }?.second ?: box, "Every account", mailboxIcon(box), null)
        }
        "folder" -> vm.folder(f.folderId)?.let { FavView(f, it.name, vm.account(it.accountId)?.email, folderIcon(it), null) }
        else -> vm.label(f.labelId)?.let { FavView(f, it.name, "Label", Icons.AutoMirrored.Outlined.Label, accent(it.color)) }
    }
    val current = vm.favorites
    val shown = current.mapNotNull { resolve(it) }

    fun move(i: Int, dir: Int) {
        val j = i + dir
        if (j !in current.indices) return
        vm.saveFavorites(current.toMutableList().also { it[i] = it[j].also { _ -> it[j] = it[i] } })
    }

    SettingsPage(vm, SettingsId.Favorites) {
        GlassGroup("Pinned", action = {
            AuraButton("Restore defaults", { vm.saveFavorites(FavoriteItem.DEFAULTS + current.filter { it.kind != "mailbox" }) }, kind = ButtonKind.Ghost, icon = Icons.Outlined.RestartAlt, small = true)
        }) {
            if (shown.isEmpty()) Text("Nothing pinned. Add mailboxes, folders or labels below.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
            shown.forEachIndexed { i, v ->
                if (i > 0) Hairline(start = 52.dp)
                val index = current.indexOfFirst { it.key == v.item.key }
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(v.icon, null, Modifier.size(21.dp), tint = v.tint ?: c.text2)
                    Spacer(Modifier.width(14.dp))
                    androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                        Text(v.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (v.subtitle != null) Text(v.subtitle, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    PlainIconButton(Icons.Outlined.KeyboardArrowUp, "Move ${v.title} up", { move(index, -1) }, size = 36.dp, enabled = index > 0)
                    PlainIconButton(Icons.Outlined.KeyboardArrowDown, "Move ${v.title} down", { move(index, 1) }, size = 36.dp, enabled = index < current.lastIndex)
                    PlainIconButton(Icons.Outlined.RemoveCircleOutline, "Remove ${v.title}", { vm.toggleFavorite(v.item) }, size = 36.dp, tint = c.danger)
                }
            }
        }

        val candidates = buildList {
            MainViewModel.UNIFIED.forEach { (box, _) -> add(FavoriteItem.mailbox(box)) }
            vm.labels.forEach { add(FavoriteItem.label(it.id)) }
            vm.folders.filter { it.selectable }.forEach { add(FavoriteItem.folder(it.id)) }
        }.filter { !vm.isFavorite(it) }.mapNotNull { resolve(it) }
        SectionHeader("Add to favorites")
        listOf("mailbox" to "Mailboxes", "label" to "Labels", "folder" to "Folders").forEach { (kind, title) ->
            val group = candidates.filter { it.item.kind == kind }
            if (group.isEmpty()) return@forEach
            Text(title, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.labelLarge, color = c.text2)
            GlassCard {
                group.forEachIndexed { i, v ->
                    if (i > 0) Hairline(start = 52.dp)
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(v.icon, null, Modifier.size(21.dp), tint = v.tint ?: c.text2)
                        Spacer(Modifier.width(14.dp))
                        androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                            Text(v.title, style = MaterialTheme.typography.bodyLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (v.subtitle != null) Text(v.subtitle, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        PlainIconButton(Icons.Outlined.AddCircleOutline, "Pin ${v.title}", { vm.toggleFavorite(v.item) }, tint = c.accentText)
                    }
                }
            }
        }
    }
}
