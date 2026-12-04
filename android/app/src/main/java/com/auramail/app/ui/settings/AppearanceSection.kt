package com.auramail.app.ui.settings

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Animation
import androidx.compose.material.icons.outlined.DensityMedium
import androidx.compose.material.icons.outlined.DensitySmall
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Appearance
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.Swatch
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.AccentNames
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.BackdropPalettes
import com.auramail.app.ui.theme.auraColors
import kotlinx.serialization.json.put

private val MODES = listOf(Triple("light", "Light", "Default"), Triple("dark", "Dark", "Easy on the eyes"), Triple("system", "Automatic", "Follows your device"))
private val GLASS = listOf(Triple("subtle", "Subtle", "More solid, calmer"), Triple("standard", "Standard", "Balanced frost"), Triple("strong", "Strong", "Most translucent"))
private val BACKDROPS = listOf("aurora" to "Aurora", "ocean" to "Ocean", "sunset" to "Sunset", "forest" to "Forest", "mono" to "Mono")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AppearanceSection(vm: MainViewModel) {
    val c = Aura.colors
    val a = vm.settings.appearance
    fun save(key: String, value: String) = vm.patch("appearance") { put(key, value) }

    SettingsPage(vm, SettingsId.Appearance) {
        SectionHeader("Brand", description = "The app’s whole look: colors, type and mark. Switch any time; the web app follows too.")
        com.auramail.app.ui.theme.Brands.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { (value, label, hint) ->
                    PreviewTile(label, hint, a.brand == value, { save("brand", value) }, Modifier.weight(1f)) {
                        val p = auraColors(a.copy(brand = value), c.dark)
                        Row(
                            Modifier.fillMaxSize().background(p.bg).padding(12.dp),
                            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            com.auramail.app.ui.design.BrandMark(44.dp, brand = value)
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Box(Modifier.size(width = 46.dp, height = 7.dp).clip(RoundedCornerShape(4.dp)).background(p.text.copy(alpha = 0.8f)))
                                Box(Modifier.size(width = 34.dp, height = 6.dp).clip(RoundedCornerShape(4.dp)).background(p.text.copy(alpha = 0.3f)))
                                Box(Modifier.size(width = 28.dp, height = 10.dp).clip(RoundedCornerShape(5.dp)).background(p.accent))
                            }
                        }
                    }
                }
            }
        }

        SectionHeader("Appearance")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            MODES.forEach { (value, label, hint) ->
                PreviewTile(label, hint, a.mode == value, { save("mode", value) }, Modifier.weight(1f)) {
                    if (value == "system") {
                        MiniWindow(a.copy(mode = "light"), false)
                        Box(Modifier.fillMaxSize().clip(DiagonalHalf)) { MiniWindow(a.copy(mode = "dark"), true) }
                    } else {
                        MiniWindow(a.copy(mode = value), value == "dark")
                    }
                }
            }
        }

        GlassGroup {
            SettingRow("Accent color", subtitle = "${a.accent.replaceFirstChar { it.uppercase() }} — used for buttons, selection and highlights.", stacked = true) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    AccentNames.forEach { name ->
                        Swatch(auraColors(a.copy(accent = name), c.dark).accent, a.accent == name, name, { save("accent", name) })
                    }
                }
            }
            Hairline()
            SettingRow("Backdrop", subtitle = "The softly moving colors behind the glass.", stacked = true) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BACKDROPS.forEach { (value, label) ->
                        Column(Modifier.weight(1f).pressable(label = label) { save("backdrop", value) }) {
                            val orbs = BackdropPalettes.getValue(value).let { if (c.dark) it.second else it.first }
                            Box(
                                Modifier.fillMaxWidth().height(54.dp).clip(RoundedCornerShape(12.dp))
                                    .border(if (a.backdrop == value) 2.5.dp else 0.8.dp, if (a.backdrop == value) c.accent else c.separator, RoundedCornerShape(12.dp)),
                            ) {
                                Canvas(Modifier.fillMaxSize()) { orbPreview(orbs, c.bg) }
                            }
                            Text(label, Modifier.fillMaxWidth().padding(top = 6.dp), style = MaterialTheme.typography.labelMedium, color = if (a.backdrop == value) c.accentText else c.text, textAlign = TextAlign.Center, fontWeight = if (a.backdrop == value) FontWeight.SemiBold else FontWeight.Normal)
                        }
                    }
                }
            }
        }

        SectionHeader("Glass")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GLASS.forEach { (value, label, hint) ->
                PreviewTile(label, hint, a.glass == value, { save("glass", value) }, Modifier.weight(1f)) {
                    val preview = auraColors(a.copy(glass = value), c.dark)
                    Canvas(Modifier.fillMaxSize()) {
                        orbPreview(preview.orbs.map { it.copy(alpha = preview.orbOpacity) }, preview.bg)
                        drawRoundRect(preview.glass, Offset(size.width * 0.14f, size.height * 0.2f), Size(size.width * 0.72f, size.height * 0.6f), CornerRadius(14f))
                        drawRoundRect(preview.text.copy(alpha = 0.75f), Offset(size.width * 0.24f, size.height * 0.36f), Size(size.width * 0.4f, 7f), CornerRadius(4f))
                        drawRoundRect(preview.text.copy(alpha = 0.3f), Offset(size.width * 0.24f, size.height * 0.52f), Size(size.width * 0.5f, 6f), CornerRadius(4f))
                    }
                }
            }
        }

        GlassGroup("Layout & text") {
            SettingRow("Density", subtitle = if (a.density == "compact") "Tighter rows — more messages on screen." else "Airy rows with generous spacing.", stacked = true) {
                SegmentedControl(listOf("comfortable" to "Comfortable", "compact" to "Compact"), a.density, { save("density", it) }, icons = listOf(Icons.Outlined.DensityMedium, Icons.Outlined.DensitySmall))
            }
            Hairline()
            SettingRow("Text size", subtitle = "Scales text across the whole app.", stacked = true) {
                SegmentedControl(listOf("small" to "Small", "medium" to "Medium", "large" to "Large"), a.fontSize, { save("fontSize", it) })
            }
            Hairline()
            ToggleRow("Reduce motion", a.reduceMotion, { v -> vm.patch("appearance") { put("reduceMotion", v) } }, subtitle = "Stop the moving backdrop and replace sliding animations with simple fades.", icon = Icons.Outlined.Animation)
        }

        GlassGroup("Message body", description = "How the content of an email is displayed, especially in dark mode.") {
            SettingRow("Email body theme", subtitle = if (a.emailBodyTheme == "paper") "Paper — always a white sheet with dark text; every email stays readable." else "Adaptive — re-colors emails to match dark mode. Some designs may look off.", stacked = true) {
                SegmentedControl(listOf("paper" to "Paper", "adaptive" to "Adaptive"), a.emailBodyTheme, { save("emailBodyTheme", it) })
            }
        }
    }
}

/** Clips to the right-hand diagonal half (the "Automatic" theme preview). */
private val DiagonalHalf = androidx.compose.foundation.shape.GenericShape { size, _ ->
    moveTo(size.width * 0.58f, 0f)
    lineTo(size.width, 0f)
    lineTo(size.width, size.height)
    lineTo(size.width * 0.42f, size.height)
    close()
}

@Composable
private fun PreviewTile(title: String, hint: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier, preview: @Composable () -> Unit) {
    val c = Aura.colors
    Column(modifier.pressable(label = title, onClick = onClick)) {
        Box(
            Modifier.fillMaxWidth().height(84.dp).clip(RoundedCornerShape(14.dp))
                .border(if (selected) 2.5.dp else 0.8.dp, if (selected) c.accent else c.separator, RoundedCornerShape(14.dp)),
        ) { preview() }
        Text(title, Modifier.padding(top = 7.dp), style = MaterialTheme.typography.labelLarge, color = if (selected) c.accentText else c.text)
        Text(hint, style = MaterialTheme.typography.labelSmall, color = c.text2)
    }
}

/** Miniature AuraMail window in fixed light/dark palettes (previews the mode, not the current theme). */
@Composable
private fun MiniWindow(a: Appearance, dark: Boolean) {
    val p = auraColors(a, dark)
    Canvas(Modifier.fillMaxSize().background(p.bg)) {
        orbPreview(p.orbs.map { it.copy(alpha = if (dark) 0.6f else 0.75f) }, p.bg)
        val win = Offset(size.width * 0.1f, size.height * 0.16f)
        val ws = Size(size.width * 0.8f, size.height * 0.7f)
        drawRoundRect(if (dark) Color(0xD620222C) else Color(0xD1FFFFFF), win, ws, CornerRadius(12f))
        clipRect(win.x, win.y, win.x + ws.width, win.y + ws.height) {
            drawRect(if (dark) Color(0x0AFFFFFF) else Color(0x090F172A), win, Size(ws.width * 0.3f, ws.height))
            drawRoundRect(p.accent, Offset(win.x + 6f, win.y + 10f), Size(ws.width * 0.3f - 12f, 7f), CornerRadius(4f))
            for (i in 0..2) {
                val y = win.y + 12f + i * ws.height / 3.2f
                drawCircle(if (i == 0) p.accent else p.text.copy(alpha = 0.2f), 5f, Offset(win.x + ws.width * 0.38f, y + 4f))
                drawRoundRect(p.text.copy(alpha = 0.75f), Offset(win.x + ws.width * 0.45f, y), Size(ws.width * 0.3f, 5f), CornerRadius(3f))
                drawRoundRect(p.text.copy(alpha = 0.2f), Offset(win.x + ws.width * 0.45f, y + 8f), Size(ws.width * 0.45f, 4f), CornerRadius(3f))
            }
        }
    }
}

private fun DrawScope.orbPreview(orbs: List<Color>, bg: Color) {
    drawRect(bg)
    val spots = listOf(Offset(0.18f, 0.22f), Offset(0.85f, 0.18f), Offset(0.45f, 1.05f), Offset(0.92f, 0.92f))
    val radii = listOf(0.62f, 0.55f, 0.6f, 0.5f)
    orbs.forEachIndexed { i, color ->
        val center = Offset(size.width * spots[i].x, size.height * spots[i].y)
        val r = size.width * radii[i]
        drawCircle(Brush.radialGradient(listOf(color, color.copy(alpha = 0f)), center, r), r, center)
    }
}
