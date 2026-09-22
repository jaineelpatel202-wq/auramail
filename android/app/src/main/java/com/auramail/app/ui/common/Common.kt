package com.auramail.app.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.data.Address
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.accent
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs

private val avatarPalette = listOf("blue", "violet", "emerald", "orange", "rose", "teal", "indigo", "amber", "cyan", "pink")

fun initials(a: Address): String {
    val source = a.name.ifBlank { a.address.substringBefore('@') }
    val parts = source.split(' ', '.', '_', '-').filter { it.isNotBlank() }
    return when {
        parts.size >= 2 -> "${parts[0][0]}${parts[1][0]}"
        parts.size == 1 -> parts[0].take(2)
        else -> "?"
    }.uppercase()
}

@Composable
fun Avatar(address: Address, size: Dp = 40.dp) {
    val color = accent(avatarPalette[abs(address.address.lowercase().hashCode()) % avatarPalette.size])
    Box(
        Modifier.size(size).clip(CircleShape).background(
            Brush.linearGradient(listOf(lerp(color, Color.White, 0.18f), lerp(color, Color.Black, 0.12f))),
        ),
        contentAlignment = Alignment.Center,
    ) {
        Text(initials(address), color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.38f).sp)
    }
}

/** Label chip coloured like the web (mid-tone swatch mixed into readable light/dark text). */
@Composable
fun LabelChip(name: String, color: String) {
    val c = accent(color)
    val dark = Aura.colors.dark
    Text(
        name,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(c.copy(alpha = if (dark) 0.28f else 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp),
        color = if (dark) lerp(c, Color.White, 0.6f) else lerp(c, Color.Black, 0.28f),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
    )
}

/** "just now", "5 min ago", "3 days ago"… */
fun timeAgo(millis: Long?): String {
    if (millis == null || millis <= 0) return "never"
    val d = System.currentTimeMillis() - millis
    val future = d < 0
    val a = abs(d) / 1000
    val text = when {
        a < 45 -> return "just now"
        a < 3600 -> "${(a / 60).coerceAtLeast(1)} min"
        a < 86_400 -> "${a / 3600} h"
        a < 86_400 * 30 -> "${a / 86_400} day${if (a / 86_400 == 1L) "" else "s"}"
        a < 86_400 * 365 -> "${a / (86_400 * 30)} mo"
        else -> "${a / (86_400 * 365)} yr"
    }
    return if (future) "in $text" else "$text ago"
}

fun fullDate(millis: Long): String = SimpleDateFormat("MMM d, yyyy", Locale.getDefault()).format(Date(millis))

fun shortDate(millis: Long): String {
    if (millis <= 0) return ""
    val now = Calendar.getInstance()
    val then = Calendar.getInstance().apply { timeInMillis = millis }
    val pattern = when {
        now.get(Calendar.YEAR) == then.get(Calendar.YEAR) && now.get(Calendar.DAY_OF_YEAR) == then.get(Calendar.DAY_OF_YEAR) -> "h:mm a"
        now.timeInMillis - millis < 6 * 86_400_000L && millis < now.timeInMillis -> "EEE"
        now.get(Calendar.YEAR) == then.get(Calendar.YEAR) -> "MMM d"
        else -> "MMM d, yyyy"
    }
    return SimpleDateFormat(pattern, Locale.getDefault()).format(Date(millis))
}

fun longDate(millis: Long): String = SimpleDateFormat("EEE, MMM d, yyyy 'at' h:mm a", Locale.getDefault()).format(Date(millis))

fun fileSize(bytes: Long): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024 * 1024 -> "${bytes / 1024} KB"
    else -> String.format(Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
}

fun escapeHtml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

private val EMAIL_TOKEN = Regex("^[^\\s@<>\",;]+@[^\\s@<>\",;]+\\.[^\\s@<>\",;]+$")
private val ANGLE_ADDRESS = Regex("^\"?([^\"<]*)\"?\\s*<([^>]+)>$")

/**
 * "Ana <ana@x.com>, bob@y.com" → addresses. Invalid tokens are returned separately so the UI can flag them.
 *
 * With [splitSpaces] a piece that isn't `Name <a@b.com>` is split on whitespace as well, so a whole pasted list —
 * commas, semicolons, new lines, tabs or plain spaces — becomes chips. This matches the server's own attendee parser
 * (server/src/services/calendar/meetings.ts) so the meeting screen chips exactly what the server would accept.
 */
fun parseAddresses(input: String, splitSpaces: Boolean = false): Pair<List<Address>, List<String>> {
    val ok = mutableListOf<Address>()
    val bad = mutableListOf<String>()
    fun add(raw: String, name: String, addr: String) {
        val clean = addr.trim().removePrefix("mailto:").removePrefix("MAILTO:").trim('<', '>', '"', '\'')
        if (EMAIL_TOKEN.matches(clean)) ok += Address(name.trim().trim('"', '\''), clean) else bad += raw
    }
    for (piece in input.split(',', ';', '\n', '\r', '\t').map { it.trim() }.filter { it.isNotEmpty() }) {
        val m = ANGLE_ADDRESS.find(piece)
        when {
            m != null -> add(piece, m.groupValues[1], m.groupValues[2])
            splitSpaces -> piece.split(' ').map { it.trim() }.filter { it.isNotEmpty() }.forEach { add(it, "", it) }
            else -> add(piece, "", piece)
        }
    }
    return ok to bad
}
