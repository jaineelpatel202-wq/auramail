package com.auramail.app.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.AuraColors

/**
 * A soft, layered drop shadow drawn only *outside* the shape, so it never tints translucent glass from underneath
 * (platform elevation shadows show through semi-transparent surfaces).
 */
fun Modifier.softShadow(corner: Dp, color: Color, spread: Dp = 16.dp, offsetY: Dp = 6.dp, layers: Int = 7): Modifier = drawBehind {
    if (color.alpha == 0f) return@drawBehind
    val r = corner.toPx()
    val outline = Path().apply { addRoundRect(RoundRect(0f, 0f, size.width, size.height, CornerRadius(r))) }
    clipPath(outline, ClipOp.Difference) {
        val spreadPx = spread.toPx()
        val dy = offsetY.toPx()
        for (i in 1..layers) {
            val f = i / layers.toFloat()
            val grow = spreadPx * f
            drawRoundRect(
                color = color.copy(alpha = color.alpha * (1f - f) * 2.4f / layers),
                topLeft = Offset(-grow, -grow + dy * f),
                size = Size(size.width + grow * 2, size.height + grow * 2),
                cornerRadius = CornerRadius(r + grow),
            )
        }
    }
}

/**
 * 3D frosted glass: translucent fill, a curved sheen (light from above, a touch of shade below), a bright specular
 * rim along the top edge, a light-to-dark bevel border and a deep, soft shadow so the panel floats over the backdrop.
 */
fun Modifier.glass(c: AuraColors, corner: Dp = 20.dp, strong: Boolean = false, shadow: Boolean = true): Modifier {
    val shape = RoundedCornerShape(corner)
    return this
        .then(if (shadow) Modifier.softShadow(corner, c.shadow, spread = 20.dp, offsetY = 10.dp, layers = 9) else Modifier)
        .clip(shape)
        .background(if (strong) c.glassStrong else c.glass)
        .background(glassSheen(c))
        .drawBehind { specularRim(corner.toPx(), if (c.dark) 0.34f else 0.95f) }
        .border(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = if (c.dark) 0.22f else 0.95f), c.glassBorder, c.glassEdge)), shape)
}

/** Light falling from above across a curved pane, with a little shade at the bottom: what makes glass read as 3D. */
fun glassSheen(c: AuraColors): Brush = Brush.verticalGradient(
    0f to Color.White.copy(alpha = if (c.dark) 0.07f else 0.32f),
    0.32f to Color.White.copy(alpha = if (c.dark) 0.015f else 0.06f),
    0.7f to Color.Transparent,
    1f to Color.Black.copy(alpha = if (c.dark) 0.14f else 0.035f),
)

/** A thin highlight just inside the top edge, brightest in the middle, like light catching a glass bevel. */
fun androidx.compose.ui.graphics.drawscope.DrawScope.specularRim(cornerPx: Float, alpha: Float) {
    val inset = cornerPx * 0.7f
    if (size.width <= inset * 2) return
    val y = 1.4f
    drawLine(
        Brush.horizontalGradient(
            0f to Color.Transparent, 0.3f to Color.White.copy(alpha = alpha), 0.7f to Color.White.copy(alpha = alpha), 1f to Color.Transparent,
            startX = inset, endX = size.width - inset,
        ),
        Offset(inset, y), Offset(size.width - inset, y), strokeWidth = 1.6f,
    )
}

@Composable
fun Modifier.glass(corner: Dp = 20.dp, strong: Boolean = false, shadow: Boolean = true): Modifier = glass(Aura.colors, corner, strong, shadow)

/** The standard container for grouped content. */
@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    corner: Dp = 20.dp,
    strong: Boolean = false,
    padding: PaddingValues = PaddingValues(0.dp),
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth().glass(corner, strong).padding(padding), content = content)
}

enum class NavIcon { Back, Menu, Close, None }

/** Round glass button used in top bars. */
@Composable
fun GlassIconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Aura.colors.text,
    size: Dp = 42.dp,
    enabled: Boolean = true,
    active: Boolean = false,
) {
    val c = Aura.colors
    Box(
        modifier
            .size(size)
            .softShadow(size / 2, c.shadow.copy(alpha = c.shadow.alpha * 0.7f), spread = 8.dp, offsetY = 3.dp)
            .clip(CircleShape)
            .background(if (active) c.accentSoft else c.glassStrong)
            // A glass bead: highlight up and to the left, shade down and to the right.
            .background(
                Brush.radialGradient(
                    0f to Color.White.copy(alpha = if (c.dark) 0.16f else 0.7f),
                    0.55f to Color.Transparent,
                    1f to Color.Black.copy(alpha = if (c.dark) 0.18f else 0.05f),
                    center = Offset.Unspecified, radius = Float.POSITIVE_INFINITY,
                ),
            )
            .drawBehind {
                // `this.size` is the drawing area (the button's own `size` parameter shadows it).
                val area = this.size
                val glint = Offset(area.width * 0.32f, area.height * 0.22f)
                val r = area.minDimension * 0.42f
                drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = if (c.dark) 0.22f else 0.8f), Color.Transparent), glint, r), radius = r, center = glint)
            }
            .border(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = if (c.dark) 0.24f else 0.95f), if (active) c.accent.copy(alpha = 0.45f) else c.glassEdge)), CircleShape)
            .pressable(enabled = enabled, role = Role.Button, label = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, Modifier.size(21.dp), tint = if (!enabled) c.text3 else if (active) c.accentText else tint)
    }
}

/** Plain (no background) icon button for use inside glass surfaces. */
@Composable
fun PlainIconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Aura.colors.text2,
    size: Dp = 40.dp,
    iconSize: Dp = 21.dp,
    enabled: Boolean = true,
) {
    Box(
        modifier.size(size).clip(CircleShape).pressable(enabled = enabled, role = Role.Button, label = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, Modifier.size(iconSize), tint = if (enabled) tint else Aura.colors.text3)
    }
}

/**
 * Floating glass header: navigation button, title (+ subtitle) and actions. Sits below the status bar.
 */
@Composable
fun GlassTopBar(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    nav: NavIcon = NavIcon.Back,
    onNav: () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
) {
    val c = Aura.colors
    Row(
        modifier.fillMaxWidth().statusBarsPadding().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (nav) {
            NavIcon.Back -> GlassIconButton(Icons.AutoMirrored.Outlined.ArrowBack, "Back", onNav)
            NavIcon.Menu -> GlassIconButton(Icons.Outlined.Menu, "Open navigation", onNav)
            NavIcon.Close -> GlassIconButton(Icons.Outlined.Close, "Close", onNav)
            NavIcon.None -> Unit
        }
        if (nav != NavIcon.None) Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                title,
                style = MaterialTheme.typography.titleLarge,
                color = c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(subtitle, style = MaterialTheme.typography.labelMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically, content = actions)
    }
}

/** Big page title used at the top of scrolling pages (settings sections, placeholders). */
@Composable
fun PageIntro(title: String?, description: String?, modifier: Modifier = Modifier) {
    val c = Aura.colors
    Column(modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp)) {
        if (title != null) Text(title, style = MaterialTheme.typography.headlineMedium, color = c.text)
        if (description != null) {
            if (title != null) Spacer(Modifier.height(4.dp))
            Text(description, style = MaterialTheme.typography.bodyMedium, color = c.text2)
        }
    }
}

@Composable
fun Hairline(modifier: Modifier = Modifier, start: Dp = 16.dp) {
    Box(modifier.fillMaxWidth().padding(start = start).height(0.8.dp).background(Aura.colors.separator))
}

/** A strong title/label inside glass. */
@Composable
fun StrongText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = Aura.colors.text)
}
