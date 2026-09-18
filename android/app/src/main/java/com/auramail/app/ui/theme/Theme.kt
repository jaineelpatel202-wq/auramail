package com.auramail.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** Accent palette shared with the web app (settings.appearance.accent and label colors). */
val Accents = mapOf(
    "blue" to Color(0xFF2F6BEA),
    "indigo" to Color(0xFF4F46E5),
    "violet" to Color(0xFF7C3AED),
    "pink" to Color(0xFFDB2777),
    "rose" to Color(0xFFE11D48),
    "orange" to Color(0xFFEA580C),
    "amber" to Color(0xFFD97706),
    "emerald" to Color(0xFF059669),
    "teal" to Color(0xFF0D9488),
    "cyan" to Color(0xFF0891B2),
    "graphite" to Color(0xFF4B5563),
)

fun accent(name: String?): Color = Accents[name] ?: Accents.getValue("blue")

fun parseHex(hex: String?, fallback: Color = Accents.getValue("blue")): Color = runCatching {
    val h = hex!!.removePrefix("#")
    val full = if (h.length == 3) h.map { "$it$it" }.joinToString("") else h
    Color(("FF$full").toLong(16))
}.getOrDefault(fallback)

private fun lighten(c: Color, f: Float) = Color(c.red + (1 - c.red) * f, c.green + (1 - c.green) * f, c.blue + (1 - c.blue) * f)

// Text colours are deliberately high-contrast in both themes — no faint greys for body copy.
@Composable
fun AuraTheme(mode: String = "light", accentName: String = "blue", content: @Composable () -> Unit) {
    val dark = when (mode) {
        "dark" -> true
        "system" -> isSystemInDarkTheme()
        else -> false
    }
    val a = accent(accentName)
    val scheme = if (dark) darkColorScheme(
        primary = lighten(a, 0.25f),
        onPrimary = Color(0xFF0B0D12),
        primaryContainer = a.copy(alpha = 0.32f),
        onPrimaryContainer = Color(0xFFF2F5FF),
        secondaryContainer = Color(0xFF262B36),
        onSecondaryContainer = Color(0xFFF1F3F8),
        background = Color(0xFF0D0F14),
        onBackground = Color(0xFFF3F5F9),
        surface = Color(0xFF12151B),
        onSurface = Color(0xFFF3F5F9),
        surfaceVariant = Color(0xFF1C2029),
        onSurfaceVariant = Color(0xFFD0D5DF),
        surfaceContainerLowest = Color(0xFF0D0F14),
        surfaceContainerLow = Color(0xFF151820),
        surfaceContainer = Color(0xFF191D25),
        surfaceContainerHigh = Color(0xFF1F232C),
        surfaceContainerHighest = Color(0xFF262B35),
        outline = Color(0xFF5A6070),
        outlineVariant = Color(0xFF2E3440),
        error = Color(0xFFFF8A80),
    ) else lightColorScheme(
        primary = a,
        onPrimary = Color.White,
        primaryContainer = lighten(a, 0.84f),
        onPrimaryContainer = Color(0xFF0B1330),
        secondaryContainer = Color(0xFFE6E9F0),
        onSecondaryContainer = Color(0xFF12151C),
        background = Color(0xFFF4F6FA),
        onBackground = Color(0xFF0F1115),
        surface = Color(0xFFFFFFFF),
        onSurface = Color(0xFF0F1115),
        surfaceVariant = Color(0xFFEEF0F5),
        onSurfaceVariant = Color(0xFF363B47),
        surfaceContainerLowest = Color.White,
        surfaceContainerLow = Color(0xFFF7F8FB),
        surfaceContainer = Color(0xFFF1F3F7),
        surfaceContainerHigh = Color(0xFFEBEEF3),
        surfaceContainerHighest = Color(0xFFE4E7EE),
        outline = Color(0xFF8A90A0),
        outlineVariant = Color(0xFFDADEE6),
        error = Color(0xFFC62828),
    )
    val base = Typography()
    val type = base.copy(
        titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.2).sp),
        titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
        bodyLarge = base.bodyLarge.copy(fontSize = 16.sp, lineHeight = 23.sp),
        bodyMedium = base.bodyMedium.copy(fontSize = 14.5.sp, lineHeight = 20.sp),
    )
    MaterialTheme(colorScheme = scheme, typography = type, content = content)
}

val TextStyle.medium get() = copy(fontWeight = FontWeight.Medium)
