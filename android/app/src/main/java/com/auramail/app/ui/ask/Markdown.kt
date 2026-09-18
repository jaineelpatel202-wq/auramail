package com.auramail.app.ui.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.auramail.app.ui.theme.Aura

/* A small Markdown renderer for AI answers (web: ask/Markdown.tsx): headings, lists, quotes, code, bold/italic, links. */

sealed interface MdBlock {
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Paragraph(val text: String) : MdBlock
    data class Bullets(val items: List<String>) : MdBlock
    data class Numbered(val items: List<String>, val start: Int) : MdBlock
    data class Quote(val text: String) : MdBlock
    data class Code(val text: String) : MdBlock
    data object Rule : MdBlock
}

private val BULLET = Regex("^\\s*[-*+]\\s+(.*)")
private val NUMBER = Regex("^\\s*(\\d+)[.)]\\s+(.*)")
private val HEADING = Regex("^(#{1,6})\\s+(.*)")

fun parseMarkdown(src: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val lines = src.replace("\r\n", "\n").split("\n")
    var i = 0
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out += MdBlock.Paragraph(para.toString().trim())
        para.clear()
    }
    while (i < lines.size) {
        val line = lines[i]
        when {
            line.trimStart().startsWith("```") -> {
                flush()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith("```")) { code.appendLine(lines[i]); i++ }
                out += MdBlock.Code(code.toString().trimEnd())
            }
            line.isBlank() -> flush()
            HEADING.matches(line) -> { flush(); val m = HEADING.find(line)!!; out += MdBlock.Heading(m.groupValues[1].length, m.groupValues[2].trim()) }
            Regex("^\\s*([-*_])\\s*\\1\\s*\\1[\\s\\-*_]*$").matches(line) -> { flush(); out += MdBlock.Rule }
            BULLET.matches(line) -> {
                flush()
                val items = mutableListOf<String>()
                while (i < lines.size && BULLET.matches(lines[i])) { items += BULLET.find(lines[i])!!.groupValues[1]; i++ }
                out += MdBlock.Bullets(items); continue
            }
            NUMBER.matches(line) -> {
                flush()
                val items = mutableListOf<String>()
                val start = NUMBER.find(line)!!.groupValues[1].toIntOrNull() ?: 1
                while (i < lines.size && NUMBER.matches(lines[i])) { items += NUMBER.find(lines[i])!!.groupValues[2]; i++ }
                out += MdBlock.Numbered(items, start); continue
            }
            line.trimStart().startsWith(">") -> {
                flush()
                val q = StringBuilder()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) { q.appendLine(lines[i].trimStart().removePrefix(">").trim()); i++ }
                out += MdBlock.Quote(q.toString().trim()); continue
            }
            else -> para.append(if (para.isEmpty()) line.trim() else " " + line.trim())
        }
        i++
    }
    flush()
    return out
}

private val INLINE = Regex("""\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)]\((https?://[^)\s]+|mailto:[^)\s]+)\)|(?<![*\w])\*(?!\s)(.+?)(?<!\s)\*(?!\*)|(?<![_\w])_(?!\s)(.+?)(?<!\s)_(?!\w)|(?<![\w/(])(https?://[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"])""")

/** Inline Markdown → AnnotatedString (links open in the browser; only http(s) and mailto are linked). */
fun inlineMarkdown(text: String, code: Color, codeBg: Color, link: Color): AnnotatedString = buildAnnotatedString {
    var last = 0
    for (m in INLINE.findAll(text)) {
        append(text.substring(last, m.range.first))
        val g = m.groupValues
        when {
            g[1].isNotEmpty() || g[2].isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(g[1].ifEmpty { g[2] }) }
            g[3].isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, color = code, background = codeBg)) { append(" ${g[3]} ") }
            g[4].isNotEmpty() -> withLink(LinkAnnotation.Url(g[5], TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline)))) { append(g[4]) }
            g[8].isNotEmpty() -> withLink(LinkAnnotation.Url(g[8], TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline)))) { append(g[8]) }
            g[6].isNotEmpty() || g[7].isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(g[6].ifEmpty { g[7] }) }
        }
        last = m.range.last + 1
    }
    append(text.substring(last))
}

@Composable
fun Markdown(source: String, modifier: Modifier = Modifier) {
    val c = Aura.colors
    val blocks = remember(source) { parseMarkdown(source) }
    val body = MaterialTheme.typography.bodyLarge
    @Composable
    fun inline(t: String) = inlineMarkdown(t, c.text, c.fillActive, c.accentText)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { b ->
            when (b) {
                is MdBlock.Heading -> Text(inline(b.text), style = when (b.level) { 1 -> MaterialTheme.typography.titleLarge; 2 -> MaterialTheme.typography.titleMedium; else -> MaterialTheme.typography.titleSmall }, color = c.text)
                is MdBlock.Paragraph -> Text(inline(b.text), style = body, color = c.text)
                is MdBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    b.items.forEach { item -> Row { Text("•", Modifier.width(18.dp), style = body, color = c.accentText); Text(inline(item), style = body, color = c.text) } }
                }
                is MdBlock.Numbered -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    b.items.forEachIndexed { i, item -> Row { Text("${b.start + i}.", Modifier.width(24.dp), style = body, fontWeight = FontWeight.SemiBold, color = c.accentText); Text(inline(item), style = body, color = c.text) } }
                }
                is MdBlock.Quote -> Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    androidx.compose.foundation.layout.Box(Modifier.width(3.dp).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(c.accent.copy(alpha = 0.5f)))
                    Text(inline(b.text), Modifier.padding(start = 10.dp), style = body, color = c.text2)
                }
                is MdBlock.Code -> Text(
                    b.text,
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.fill).horizontalScroll(rememberScrollState()).padding(10.dp),
                    fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = c.text,
                )
                MdBlock.Rule -> androidx.compose.foundation.layout.Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(c.separator))
            }
        }
    }
}
