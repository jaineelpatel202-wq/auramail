package com.auramail.app.ui.design

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import com.auramail.app.ui.theme.Aura
import kotlin.math.max

/**
 * The softly moving colour field behind every screen: four large, feathered orbs (web: `.backdrop-orbs`).
 * Orbs are drawn as radial gradients (so no blur API is needed); they drift slowly unless Reduce motion is on.
 */
@Composable
fun AuraBackdrop(modifier: Modifier = Modifier) {
    val c = Aura.colors
    val still = Aura.reduceMotion
    val a = drift(26_000, still)
    val b = drift(32_000, still)
    val d = drift(36_000, still)
    val e = drift(40_000, still)
    Canvas(modifier.fillMaxSize()) {
        drawRect(c.bg)
        val w = size.width
        val h = size.height
        val unit = max(w, h)
        // Wide washes in two corners keep the colour present even between orbs.
        wash(c.orbs[0].copy(alpha = if (c.dark) 0.18f else 0.28f), Offset(w * 0.08f, -h * 0.08f), unit * 0.95f)
        wash(c.orbs[1].copy(alpha = if (c.dark) 0.16f else 0.24f), Offset(w * 1.05f, h * 1.05f), unit * 0.85f)
        val o = c.orbOpacity
        orb(c.orbs[0], o, Offset(w * (0.12f + 0.16f * a.value), h * (0.02f + 0.07f * a.value)), unit * 0.46f * (1f + 0.12f * a.value))
        orb(c.orbs[1], o, Offset(w * (0.98f - 0.2f * b.value), h * (0.24f + 0.1f * b.value)), unit * 0.4f * (1f - 0.08f * b.value))
        orb(c.orbs[2], o, Offset(w * (0.38f + 0.12f * d.value), h * (0.98f - 0.1f * d.value)), unit * 0.4f * (1.05f - 0.1f * d.value))
        orb(c.orbs[3], o, Offset(w * (0.78f - 0.1f * e.value), h * (0.7f - 0.05f * e.value)), unit * 0.28f)
        // Two floating glass lenses give the colour field depth: they catch light on top and cast a soft shadow.
        lens(Offset(w * (0.84f - 0.05f * b.value), h * (0.13f + 0.035f * a.value)), unit * 0.13f, c.dark)
        lens(Offset(w * (0.1f + 0.05f * e.value), h * (0.58f - 0.04f * d.value)), unit * 0.085f, c.dark)
    }
}

@Composable
private fun drift(millis: Int, still: Boolean): State<Float> {
    if (still) return remember { mutableFloatStateOf(0.35f) }
    val t = rememberInfiniteTransition(label = "orb")
    return t.animateFloat(0f, 1f, infiniteRepeatable(tween(millis, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "orb")
}

private fun DrawScope.orb(color: Color, opacity: Float, center: Offset, radius: Float) {
    drawCircle(
        brush = Brush.radialGradient(
            0f to color.copy(alpha = opacity),
            0.45f to color.copy(alpha = opacity * 0.7f),
            1f to color.copy(alpha = 0f),
            center = center,
            radius = radius,
        ),
        radius = radius,
        center = center,
    )
}

private fun DrawScope.wash(color: Color, center: Offset, radius: Float) {
    drawCircle(Brush.radialGradient(listOf(color, Color.Transparent), center, radius), radius, center)
}

/** A floating glass disc: shadow beneath, frosted body lit from the top left, a bevel rim and a specular glint. */
private fun DrawScope.lens(center: Offset, radius: Float, dark: Boolean) {
    val shadowCenter = Offset(center.x + radius * 0.18f, center.y + radius * 0.45f)
    drawCircle(Brush.radialGradient(listOf(Color.Black.copy(alpha = if (dark) 0.35f else 0.10f), Color.Transparent), shadowCenter, radius * 1.25f), radius * 1.25f, shadowCenter)
    drawCircle(
        Brush.linearGradient(
            listOf(Color.White.copy(alpha = if (dark) 0.16f else 0.55f), Color.White.copy(alpha = if (dark) 0.03f else 0.12f)),
            start = Offset(center.x - radius, center.y - radius), end = Offset(center.x + radius, center.y + radius),
        ),
        radius, center,
    )
    drawCircle(
        Brush.linearGradient(
            listOf(Color.White.copy(alpha = if (dark) 0.45f else 0.95f), Color.White.copy(alpha = 0.04f)),
            start = Offset(center.x - radius, center.y - radius), end = Offset(center.x + radius, center.y + radius),
        ),
        radius, center, style = androidx.compose.ui.graphics.drawscope.Stroke(width = radius * 0.035f),
    )
    val glint = Offset(center.x - radius * 0.38f, center.y - radius * 0.42f)
    drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = if (dark) 0.4f else 0.85f), Color.Transparent), glint, radius * 0.32f), radius * 0.32f, glint)
}
