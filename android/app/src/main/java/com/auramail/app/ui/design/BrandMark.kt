package com.auramail.app.ui.design

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import com.auramail.app.R
import com.auramail.app.ui.theme.Aura

/**
 * The AuraMail mark for the current brand, drawn from the web app’s brand SVGs in client/public/brand (64×64 artboards).
 * Classic keeps the original gradient tile with the launcher glyph.
 */
@Composable
fun BrandMark(size: Dp, modifier: Modifier = Modifier, brand: String = Aura.brand) {
    val radius = size * when (brand) {
        "obsidian" -> 12f / 64f
        "fold" -> 14f / 64f
        "halo" -> 15f / 64f
        else -> 0.29f
    }
    if (brand !in setOf("halo", "obsidian", "fold")) {
        Box(
            modifier.size(size).clip(RoundedCornerShape(radius))
                .background(Brush.linearGradient(listOf(Color(0xFF7C6CFA), Color(0xFF2F7BEA)))),
            contentAlignment = Alignment.Center,
        ) {
            Icon(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.size(size * 1.42f), tint = Color.Unspecified)
        }
        return
    }
    Canvas(modifier.size(size).clip(RoundedCornerShape(radius))) {
        val k = this.size.width / 64f
        when (brand) {
            "halo" -> halo(k)
            "obsidian" -> obsidian(k)
            else -> fold(k)
        }
    }
}

private fun DrawScope.halo(k: Float) {
    drawRect(Color(0xFF0B0B0F))
    val c = Offset(32 * k, 32 * k)
    rotate(-24f, c) {
        drawOval(Color(0xFF6A4FFF), Offset(9 * k, 23 * k), Size(46 * k, 18 * k), style = Stroke(4.5f * k))
    }
    drawCircle(
        Brush.radialGradient(
            0f to Color.White, 0.35f to Color(0xFFC9C1FF), 0.75f to Color(0xFF5B3DF5), 1f to Color(0xFF2A1A8F),
            center = Offset((32 - 10.5f + 0.36f * 21) * k, (32 - 10.5f + 0.3f * 21) * k), radius = 0.75f * 21 * k,
        ),
        radius = 10.5f * k, center = c,
    )
}

private fun envelope(k: Float): Path = Path().apply {
    fillType = PathFillType.EvenOdd
    moveTo(14 * k, 19.5f * k)
    quadraticTo(14 * k, 16 * k, 17.5f * k, 16 * k)
    lineTo(46.5f * k, 16 * k)
    quadraticTo(50 * k, 16 * k, 50 * k, 19.5f * k)
    lineTo(50 * k, 44.5f * k)
    quadraticTo(50 * k, 48 * k, 46.5f * k, 48 * k)
    lineTo(17.5f * k, 48 * k)
    quadraticTo(14 * k, 48 * k, 14 * k, 44.5f * k)
    close()
    moveTo(20 * k, 22 * k)
    lineTo(32 * k, 32.5f * k)
    lineTo(44 * k, 22 * k)
    lineTo(44 * k, 42 * k)
    lineTo(20 * k, 42 * k)
    close()
}

private fun DrawScope.obsidian(k: Float) {
    drawRect(Color(0xFF0A0A0C))
    val p = envelope(k)
    translate(2 * k, 2 * k) { drawPath(p, Color(0xFF2A2B33)) }
    drawPath(p, Color(0xFFC8FF3D))
}

private fun DrawScope.fold(k: Float) {
    drawRect(Color(0xFF1C1A17))
    drawRoundRect(Color(0xFFF3EFE7), Offset(11 * k, 18 * k), Size(42 * k, 29 * k), CornerRadius(4 * k))
    val flap = Path().apply {
        moveTo(11 * k, 22 * k)
        quadraticTo(11 * k, 18 * k, 15 * k, 18 * k)
        lineTo(49 * k, 18 * k)
        quadraticTo(53 * k, 18 * k, 53 * k, 22 * k)
        lineTo(32 * k, 36 * k)
        close()
    }
    drawPath(flap, Color(0xFFE8471C))
    drawCircle(Color(0xFFC93A12), 4.2f * k, Offset(32 * k, 35 * k))
}
