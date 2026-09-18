package com.auramail.app.ui.search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.MessageSummary
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay

@Composable
fun SearchScreen(vm: MainViewModel, initialQuery: String = "") {
    val c = Aura.colors
    var q by rememberSaveable { mutableStateOf(initialQuery) }
    var unread by rememberSaveable { mutableStateOf(false) }
    var attachments by rememberSaveable { mutableStateOf(false) }
    var results by remember { mutableStateOf<List<MessageSummary>>(emptyList()) }
    var total by remember { mutableStateOf<Int?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }

    LaunchedEffect(Unit) { if (initialQuery.isEmpty()) runCatching { focus.requestFocus() } }
    LaunchedEffect(q, unread, attachments) {
        if (q.isBlank() && !unread && !attachments) {
            results = emptyList(); total = null; return@LaunchedEffect
        }
        delay(350)
        loading = true
        try {
            val r = vm.api.search(mapOf("q" to q, "scope" to "all", "unread" to if (unread) true else null, "hasAttachment" to if (attachments) true else null, "limit" to 60))
            results = r.items
            total = r.total
            error = null
        } catch (e: Exception) {
            error = e.message
        } finally {
            loading = false
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            GlassIconButton(Icons.AutoMirrored.Outlined.ArrowBack, "Back", { vm.back() })
            Spacer(Modifier.width(10.dp))
            Row(
                Modifier.weight(1f).height(46.dp).glass(corner = 23.dp, strong = true).padding(start = 14.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Search, null, Modifier.size(20.dp), tint = c.text2)
                Spacer(Modifier.width(8.dp))
                BasicTextField(
                    q, { q = it },
                    Modifier.weight(1f).focusRequester(focus),
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = c.text),
                    cursorBrush = SolidColor(c.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = {}),
                    decorationBox = { inner ->
                        Box {
                            if (q.isEmpty()) Text("Search mail — from:, subject:…", style = MaterialTheme.typography.bodyLarge, color = c.text3, maxLines = 1)
                            inner()
                        }
                    },
                )
                if (q.isNotEmpty()) PlainIconButton(Icons.Outlined.Close, "Clear", { q = "" }, size = 36.dp)
            }
        }
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            AuraChip("Unread", unread, { unread = !unread }, icon = Icons.Outlined.MarkEmailUnread)
            AuraChip("Has attachment", attachments, { attachments = !attachments }, icon = Icons.Outlined.Attachment)
            Spacer(Modifier.weight(1f))
            if (loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = c.accent)
            else total?.let { Text("$it results", style = MaterialTheme.typography.labelMedium, color = c.text2) }
        }
        InlineError(error, Modifier.padding(16.dp))
        Box(Modifier.fillMaxSize().padding(horizontal = 12.dp).padding(top = 4.dp).glass(corner = 24.dp)) {
            if (results.isEmpty()) {
                EmptyState(
                    if (total == 0) Icons.Outlined.SearchOff else Icons.Outlined.Search,
                    if (total == 0) "No matching email" else "Search every account",
                    Modifier.padding(top = 30.dp),
                    message = if (total == 0) "Try fewer words or remove a filter." else "Search by words, sender or subject. Operators like from:ana or has:attachment work too.",
                )
            }
            LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                items(results, key = { it.id }) { m ->
                    Row(
                        Modifier.fillMaxWidth().pressable(label = m.subject, scaleDown = false) { vm.navigate(Route.Thread(m.threadId, m.subject)) }.padding(horizontal = 14.dp, vertical = 12.dp),
                    ) {
                        Avatar(m.from, 38.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row {
                                Text(m.from.display, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (m.seen) FontWeight.Medium else FontWeight.Bold, color = c.text)
                                Text(shortDate(m.date), style = MaterialTheme.typography.labelMedium, color = c.text2)
                            }
                            Text(m.subject.ifBlank { "(no subject)" }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                            Text(m.snippet, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = c.text2)
                            vm.folder(m.folderId)?.let { f ->
                                Text(
                                    "in ${f.name}" + (vm.account(m.accountId)?.let { " · ${it.email}" } ?: ""),
                                    Modifier.padding(top = 4.dp).background(c.fill, RoundedCornerShape(6.dp)).border(0.dp, c.fill, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
                                    style = MaterialTheme.typography.labelSmall, color = c.text2,
                                )
                            }
                        }
                    }
                    Hairline(start = 64.dp)
                }
            }
        }
    }
}
