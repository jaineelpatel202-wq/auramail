package com.auramail.app.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.auramail.app.data.Appearance

/*
 * AuraMail design tokens — a native translation of client/src/styles/index.css ("liquid glass").
 * Contrast rules (both themes): text ≥ 15:1, text2 ≥ 9:1, text3 ≥ 5.5:1 against the glass. Never dim text with alpha.
 */

/** Accent palette shared with the web app (settings.appearance.accent and label colours). */
val Accents = mapOf(
    "blue" to Color(0xFF2563EB),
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
val AccentNames = Accents.keys.toList()

/** Label / avatar colour by name. */
fun accent(name: String?): Color = Accents[name] ?: Accents.getValue("blue")

fun parseHex(hex: String?, fallback: Color = Accents.getValue("blue")): Color = runCatching {
    val h = hex!!.removePrefix("#")
    val full = when (h.length) {
        3 -> h.map { "$it$it" }.joinToString("")
        6 -> h
        8 -> h.substring(0, 6)
        else -> error("bad")
    }
    Color(("FF$full").toLong(16))
}.getOrDefault(fallback)

fun Color.toHex(): String = String.format("#%06x", toArgb() and 0xFFFFFF)

private fun hex(v: Long) = Color(0xFF000000 or v)
private fun rgba(r: Int, g: Int, b: Int, a: Float) = Color(r, g, b, (a * 255).toInt())

/** (accent, accentText) per accent for light and dark, from index.css. */
private val accentLight = mapOf(
    "blue" to (hex(0x0a6cff) to hex(0x0858cc)), "indigo" to (hex(0x4f46e5) to hex(0x4338ca)),
    "violet" to (hex(0x7c3aed) to hex(0x6d28d9)), "pink" to (hex(0xdb2777) to hex(0xbe185d)),
    "rose" to (hex(0xe11d48) to hex(0xbe123c)), "orange" to (hex(0xea580c) to hex(0xc2410c)),
    "amber" to (hex(0xb45309) to hex(0x92400e)), "emerald" to (hex(0x047857) to hex(0x047857)),
    "teal" to (hex(0x0f766e) to hex(0x0f766e)), "cyan" to (hex(0x0e7490) to hex(0x0e7490)),
    "graphite" to (hex(0x374151) to hex(0x1f2937)),
)
private val accentDark = mapOf(
    "blue" to (hex(0x2f86ff) to hex(0x7fb5ff)), "indigo" to (hex(0x6366f1) to hex(0xa5b4fc)),
    "violet" to (hex(0x8b5cf6) to hex(0xc4b5fd)), "pink" to (hex(0xdb2777) to hex(0xf9a8d4)),
    "rose" to (hex(0xe11d48) to hex(0xfda4af)), "orange" to (hex(0xea580c) to hex(0xfdba74)),
    "amber" to (hex(0xb45309) to hex(0xfcd34d)), "emerald" to (hex(0x059669) to hex(0x6ee7b7)),
    "teal" to (hex(0x0d9488) to hex(0x5eead4)), "cyan" to (hex(0x0891b2) to hex(0x67e8f9)),
    "graphite" to (hex(0x4b5563) to hex(0xe5e7eb)),
)

/** Four orb colours per backdrop, light then dark. */
val BackdropPalettes: Map<String, Pair<List<Color>, List<Color>>> = mapOf(
    "aurora" to (listOf(hex(0x7cc4ff), hex(0xc7a4ff), hex(0xffc6a8), hex(0x9ff0d8)) to listOf(hex(0x1d4ed8), hex(0x7c3aed), hex(0xbe185d), hex(0x0f766e))),
    "ocean" to (listOf(hex(0x67e8f9), hex(0x93c5fd), hex(0xa5b4fc), hex(0x5eead4)) to listOf(hex(0x0e7490), hex(0x1d4ed8), hex(0x4338ca), hex(0x0f766e))),
    "sunset" to (listOf(hex(0xfdba74), hex(0xf9a8d4), hex(0xfcd34d), hex(0xc4b5fd)) to listOf(hex(0xc2410c), hex(0x9d174d), hex(0xa16207), hex(0x6d28d9))),
    "forest" to (listOf(hex(0x86efac), hex(0xbef264), hex(0x5eead4), hex(0xfde68a)) to listOf(hex(0x15803d), hex(0x4d7c0f), hex(0x0f766e), hex(0xa16207))),
    "mono" to (listOf(hex(0xcbd5e1), hex(0xe2e8f0), hex(0xd4d4d8), hex(0xe5e7eb)) to listOf(hex(0x334155), hex(0x1e293b), hex(0x3f3f46), hex(0x27272a))),
)

@Immutable
data class AuraColors(
    val dark: Boolean,
    val bg: Color,
    val text: Color,
    val text2: Color,
    val text3: Color,
    val onAccent: Color,
    val glass: Color,
    val glassStrong: Color,
    val glassBorder: Color,
    val glassEdge: Color,
    val shadow: Color,
    val fill: Color,
    val fillActive: Color,
    val separator: Color,
    val inputBg: Color,
    val inputBorder: Color,
    val success: Color,
    val warning: Color,
    val danger: Color,
    val info: Color,
    val accent: Color,
    val accentSoft: Color,
    val accentText: Color,
    val orbs: List<Color>,
    val orbOpacity: Float,
    val star: Color,
)

@Immutable
data class AuraLook(
    val colors: AuraColors,
    val compact: Boolean,
    val reduceMotion: Boolean,
    val fontScale: Float,
    val paperBodies: Boolean,
)

fun auraColors(a: Appearance, dark: Boolean): AuraColors {
    val (acc, accText) = (if (dark) accentDark else accentLight)[a.accent] ?: (if (dark) accentDark else accentLight).getValue("blue")
    val palette = BackdropPalettes[a.backdrop] ?: BackdropPalettes.getValue("aurora")
    // No real backdrop blur on Android, so glass is a touch more opaque than the web to keep text crisp.
    val glassAlpha = when (a.glass) {
        "subtle" -> if (dark) 0.88f else 0.9f
        "strong" -> if (dark) 0.62f else 0.64f
        else -> if (dark) 0.74f else 0.78f
    }
    val orbOpacity = when (a.glass) {
        "subtle" -> 0.5f
        "strong" -> 0.85f
        else -> if (dark) 0.5f else 0.7f
    }
    return if (dark) AuraColors(
        dark = true,
        bg = hex(0x07080c), text = hex(0xf6f7f9), text2 = hex(0xd2d6de), text3 = hex(0xa4abb8), onAccent = Color.White,
        glass = rgba(26, 28, 36, glassAlpha), glassStrong = rgba(32, 34, 44, 0.94f),
        glassBorder = rgba(255, 255, 255, 0.10f), glassEdge = rgba(0, 0, 0, 0.5f), shadow = rgba(0, 0, 0, 0.55f),
        fill = rgba(255, 255, 255, 0.06f), fillActive = rgba(255, 255, 255, 0.13f), separator = rgba(255, 255, 255, 0.1f),
        inputBg = rgba(10, 11, 16, 0.55f), inputBorder = rgba(255, 255, 255, 0.16f),
        success = hex(0x4ade80), warning = hex(0xfbbf24), danger = hex(0xff6b7d), info = hex(0x60a5fa),
        accent = acc, accentSoft = acc.copy(alpha = 0.22f), accentText = accText,
        orbs = palette.second, orbOpacity = orbOpacity, star = hex(0xfbbf24),
    ) else AuraColors(
        dark = false,
        bg = hex(0xe9edf4), text = hex(0x0a0c10), text2 = hex(0x2f3440), text3 = hex(0x535a68), onAccent = Color.White,
        glass = rgba(255, 255, 255, glassAlpha), glassStrong = rgba(255, 255, 255, 0.95f),
        glassBorder = rgba(255, 255, 255, 0.85f), glassEdge = rgba(15, 23, 42, 0.10f), shadow = rgba(15, 23, 42, 0.16f),
        fill = rgba(15, 23, 42, 0.045f), fillActive = rgba(15, 23, 42, 0.1f), separator = rgba(15, 23, 42, 0.1f),
        inputBg = rgba(255, 255, 255, 0.85f), inputBorder = rgba(15, 23, 42, 0.16f),
        success = hex(0x16813a), warning = hex(0x9a5b00), danger = hex(0xd0182f), info = hex(0x0a6bd6),
        accent = acc, accentSoft = acc.copy(alpha = 0.12f), accentText = accText,
        orbs = palette.first, orbOpacity = orbOpacity, star = hex(0xe8a100),
    )
}

val LocalAura = staticCompositionLocalOf { AuraLook(auraColors(Appearance(), false), false, false, 1f, true) }

/** Shorthand accessors: `Aura.colors.text`, `Aura.compact`… */
object Aura {
    val colors: AuraColors @Composable get() = LocalAura.current.colors
    val look: AuraLook @Composable get() = LocalAura.current
    val compact: Boolean @Composable get() = LocalAura.current.compact
    val reduceMotion: Boolean @Composable get() = LocalAura.current.reduceMotion
}

@Composable
fun isDarkMode(mode: String): Boolean = when (mode) {
    "dark" -> true
    "system" -> isSystemInDarkTheme()
    else -> false
}

/** Applies every appearance setting live: mode, accent, backdrop, glass, density, text size and motion. */
@Composable
fun AuraTheme(appearance: Appearance = Appearance(), content: @Composable () -> Unit) {
    val dark = isDarkMode(appearance.mode)
    val c = remember(appearance, dark) { auraColors(appearance, dark) }
    val fontScale = when (appearance.fontSize) {
        "small" -> 0.93f
        "large" -> 1.1f
        else -> 1f
    }
    val look = AuraLook(c, appearance.density == "compact", appearance.reduceMotion, fontScale, appearance.emailBodyTheme != "adaptive")
    val scheme = if (dark) darkColorScheme(
        primary = c.accent, onPrimary = c.onAccent, primaryContainer = c.accentSoft, onPrimaryContainer = c.text,
        secondary = c.accentText, onSecondary = c.bg,
        secondaryContainer = Color(0xFF262B36), onSecondaryContainer = c.text,
        background = c.bg, onBackground = c.text, surface = Color(0xFF16181F), onSurface = c.text,
        surfaceVariant = Color(0xFF1F222B), onSurfaceVariant = c.text2,
        surfaceContainerLowest = Color(0xFF0D0F14), surfaceContainerLow = Color(0xFF15171D), surfaceContainer = Color(0xFF1A1C24),
        surfaceContainerHigh = Color(0xFF20232C), surfaceContainerHighest = Color(0xFF272A34),
        outline = Color(0xFF5A6070), outlineVariant = Color(0xFF2E3440), error = c.danger, onError = Color.White,
        inverseSurface = Color(0xFFF1F3F7), inverseOnSurface = Color(0xFF0A0C10), inversePrimary = c.accentText,
    ) else lightColorScheme(
        primary = c.accent, onPrimary = c.onAccent, primaryContainer = c.accentSoft, onPrimaryContainer = c.text,
        secondary = c.accentText, onSecondary = Color.White,
        secondaryContainer = Color(0xFFE6E9F0), onSecondaryContainer = c.text,
        background = c.bg, onBackground = c.text, surface = Color(0xFFFBFCFE), onSurface = c.text,
        surfaceVariant = Color(0xFFEEF0F5), onSurfaceVariant = c.text2,
        surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF7F8FB), surfaceContainer = Color(0xFFF2F4F8),
        surfaceContainerHigh = Color(0xFFFFFFFF), surfaceContainerHighest = Color(0xFFE4E7EE),
        outline = Color(0xFF8A90A0), outlineVariant = Color(0xFFDADEE6), error = c.danger, onError = Color.White,
        inverseSurface = Color(0xFF1A1C24), inverseOnSurface = Color(0xFFF6F7F9), inversePrimary = accentDark[appearance.accent]?.second ?: c.accent,
    )
    val base = Typography()
    val type = base.copy(
        headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.6).sp),
        headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
        headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp),
        titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp),
        titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.1).sp),
        titleSmall = base.titleSmall.copy(fontWeight = FontWeight.SemiBold),
        bodyLarge = base.bodyLarge.copy(fontSize = 16.sp, lineHeight = 23.sp, letterSpacing = 0.sp),
        bodyMedium = base.bodyMedium.copy(fontSize = 14.5.sp, lineHeight = 20.sp, letterSpacing = 0.sp),
        bodySmall = base.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp, letterSpacing = 0.sp),
        labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp),
        labelMedium = base.labelMedium.copy(fontSize = 12.5.sp, letterSpacing = 0.sp),
        labelSmall = base.labelSmall.copy(fontSize = 11.5.sp, letterSpacing = 0.1.sp),
    )

    // Status/navigation bar icons follow the theme.
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }

    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalAura provides look,
        LocalDensity provides Density(density.density, density.fontScale * fontScale),
    ) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}

val TextStyle.medium get() = copy(fontWeight = FontWeight.Medium)
