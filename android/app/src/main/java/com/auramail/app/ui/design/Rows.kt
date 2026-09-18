package com.auramail.app.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.auramail.app.ui.theme.Aura

/** Row padding follows the Density setting. */
@Composable
fun rowVertical(): Dp = if (Aura.compact) 10.dp else 14.dp

/** Gradient icon tile with a white glyph (the macOS-settings look the web uses). */
@Composable
fun IconTile(icon: ImageVector, tint: Pair<Color, Color>, size: Dp = 30.dp, modifier: Modifier = Modifier) {
    Box(
        modifier.size(size).clip(RoundedCornerShape(size * 0.28f)).background(Brush.linearGradient(listOf(tint.first, tint.second))),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, Modifier.size(size * 0.6f), tint = Color.White)
    }
}

/** Heading above a group of cards. */
@Composable
fun SectionHeader(title: String, modifier: Modifier = Modifier, description: String? = null, action: (@Composable () -> Unit)? = null) {
    val c = Aura.colors
    Row(modifier.fillMaxWidth().padding(start = 6.dp, end = 4.dp, top = 10.dp, bottom = 8.dp), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = c.text2, fontWeight = FontWeight.SemiBold)
            if (description != null) Text(description, style = MaterialTheme.typography.bodySmall, color = c.text3)
        }
        action?.invoke()
    }
}

/** Section header + glass card. Put rows (separated by [Hairline]) inside. */
@Composable
fun GlassGroup(
    title: String? = null,
    modifier: Modifier = Modifier,
    description: String? = null,
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth()) {
        if (title != null) SectionHeader(title, description = description, action = action)
        GlassCard(content = content)
    }
}

/** General settings row: optional icon, title, description and a trailing control. */
@Composable
fun SettingRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
    stacked: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
) {
    val base = modifier
        .fillMaxWidth()
        .then(if (onClick != null) Modifier.pressable(enabled = enabled, label = title, scaleDown = false, onClick = onClick) else Modifier)
        .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
        .padding(horizontal = 16.dp, vertical = rowVertical())
    if (stacked) {
        Column(base) {
            RowText(title, subtitle, icon)
            if (trailing != null) {
                Spacer(Modifier.padding(top = 10.dp))
                trailing()
            }
        }
    } else {
        Row(base, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { RowText(title, subtitle, icon) }
            if (trailing != null) {
                Spacer(Modifier.width(12.dp))
                trailing()
            }
        }
    }
}

@Composable
private fun RowText(title: String, subtitle: String?, icon: ImageVector?) {
    val c = Aura.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(21.dp), tint = c.text2)
            Spacer(Modifier.width(14.dp))
        }
        Column {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text)
            if (!subtitle.isNullOrBlank()) {
                Text(subtitle, Modifier.padding(top = 2.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
            }
        }
    }
}

@Composable
fun ToggleRow(
    title: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    enabled: Boolean = true,
) {
    SettingRow(title, modifier, subtitle, icon, enabled, onClick = { onChange(!checked) }) {
        AuraSwitch(checked, null, enabled)
    }
}

/** Navigation row with an icon tile and chevron. */
@Composable
fun NavRow(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    tile: Pair<ImageVector, Pair<Color, Color>>? = null,
    value: String? = null,
) {
    val c = Aura.colors
    Row(
        modifier.fillMaxWidth().pressable(label = title, scaleDown = false, onClick = onClick).padding(horizontal = 14.dp, vertical = if (Aura.compact) 9.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (tile != null) IconTile(tile.first, tile.second)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (value != null) Text(value, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 1)
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, Modifier.size(20.dp), tint = c.text3)
    }
}
