package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.StarOutline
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.FavoriteItem
import com.auramail.app.data.Label
import com.auramail.app.data.createLabel
import com.auramail.app.data.deleteLabel
import com.auramail.app.data.patchLabel
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.LabelChip
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.Swatch
import com.auramail.app.ui.theme.AccentNames
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.accent
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Labels work across every account (AuraMail-only); applying them happens from a message. */
@Composable
fun LabelsSection(vm: MainViewModel) {
    val c = Aura.colors
    var editing by remember { mutableStateOf<Label?>(null) }
    var creating by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<Label?>(null) }
    var busy by remember { mutableStateOf(false) }
    val labels = vm.labels

    fun move(i: Int, dir: Int) {
        val j = i + dir
        if (j !in labels.indices) return
        val order = labels.toMutableList().also { it[i] = it[j].also { _ -> it[j] = it[i] } }.mapIndexed { idx, l -> l.copy(sortOrder = idx) }
        vm.setLabelsLocal(order)
        vm.launch("Couldn’t reorder labels") {
            order.filter { o -> labels.firstOrNull { it.id == o.id }?.sortOrder != o.sortOrder }.forEach { o ->
                vm.api.patchLabel(o.id, buildJsonObject { put("sortOrder", o.sortOrder) })
            }
            vm.reloadLabels()
        }
    }

    SettingsPage(vm, SettingsId.Labels, actions = { GlassIconButton(Icons.Outlined.Add, "New label", { creating = true }) }) {
        if (labels.isEmpty()) {
            GlassCard {
                EmptyState(Icons.AutoMirrored.Outlined.Label, "No labels yet", message = "Tag emails across all your accounts — like Invoices, Travel or Important.",
                    actionLabel = "Create a label", actionIcon = Icons.Outlined.Add, onAction = { creating = true })
            }
        } else {
            GlassCard {
                labels.forEachIndexed { i, l ->
                    if (i > 0) Hairline(start = 52.dp)
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Outlined.Label, null, Modifier.size(22.dp), tint = accent(l.color))
                        Spacer(Modifier.width(14.dp))
                        androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                            Text(l.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(if (l.unreadCount > 0) "${l.unreadCount} unread" else "No unread mail", style = MaterialTheme.typography.bodySmall, color = c.text2)
                        }
                        val fav = FavoriteItem.label(l.id)
                        val pinned = vm.isFavorite(fav)
                        PlainIconButton(if (pinned) Icons.Filled.Star else Icons.Outlined.StarOutline, if (pinned) "Remove from favorites" else "Add to favorites", { vm.toggleFavorite(fav) }, size = 36.dp, tint = if (pinned) c.star else c.text2)
                        PlainIconButton(Icons.Outlined.KeyboardArrowUp, "Move up", { move(i, -1) }, size = 36.dp, enabled = i > 0)
                        PlainIconButton(Icons.Outlined.KeyboardArrowDown, "Move down", { move(i, 1) }, size = 36.dp, enabled = i < labels.lastIndex)
                        PlainIconButton(Icons.Outlined.Edit, "Edit ${l.name}", { editing = l }, size = 36.dp)
                        PlainIconButton(Icons.Outlined.Delete, "Delete ${l.name}", { deleting = l }, size = 36.dp, tint = c.danger)
                    }
                }
            }
            AuraButton("New label", { creating = true }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Add)
        }
    }

    if (creating || editing != null) {
        LabelEditorSheet(vm, editing, nextColor = AccentNames[labels.size % AccentNames.size]) { creating = false; editing = null }
    }
    deleting?.let { l ->
        ConfirmDialog(
            "Delete the label “${l.name}”?", "The label is removed from every email. The emails themselves are not deleted.", "Delete label", danger = true, busy = busy,
            onDismiss = { deleting = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the label") {
                    try {
                        vm.api.deleteLabel(l.id)
                        if (vm.isFavorite(FavoriteItem.label(l.id))) vm.toggleFavorite(FavoriteItem.label(l.id))
                        vm.reloadLabels()
                        vm.refresh(silent = true)
                        deleting = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LabelEditorSheet(vm: MainViewModel, label: Label?, nextColor: String, onClose: () -> Unit) {
    var name by remember { mutableStateOf(label?.name ?: "") }
    var color by remember { mutableStateOf(label?.color ?: nextColor) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    GlassSheet(onClose, if (label == null) "New label" else "Edit label") {
        AuraTextField(name, { name = it.take(60) }, label = "Name", placeholder = "e.g. Invoices")
        Text("Color", style = MaterialTheme.typography.labelLarge, color = Aura.colors.text2)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            AccentNames.forEach { n -> Swatch(accent(n), color == n, n, { color = n }, size = 30.dp) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Preview", style = MaterialTheme.typography.labelLarge, color = Aura.colors.text2)
            Spacer(Modifier.width(10.dp))
            LabelChip(name.ifBlank { "Label" }, color)
        }
        InlineError(error)
        AuraButton(if (label == null) "Create label" else "Save changes", {
            if (name.isBlank()) { error = "Enter a name"; return@AuraButton }
            busy = true
            vm.launch {
                try {
                    if (label == null) vm.api.createLabel(name.trim(), color)
                    else vm.api.patchLabel(label.id, buildJsonObject { put("name", name.trim()); put("color", color) })
                    vm.reloadLabels()
                    onClose()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), loading = busy)
    }
}
