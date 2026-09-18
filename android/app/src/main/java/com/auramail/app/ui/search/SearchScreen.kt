package com.auramail.app.ui.search

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Category
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.MessageSummary
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.mail.folderOptions
import com.auramail.app.ui.settings.MAIL_CATEGORIES
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Web: search/searchUtils OPERATOR_HINTS. */
val OPERATOR_HINTS = listOf(
    Triple("from:", "from:", "Sender name or address"),
    Triple("to:", "to:", "Recipient"),
    Triple("subject:", "subject:", "Words in the subject"),
    Triple("has:attachment", "has:attachment ", "Only mail with files"),
    Triple("is:unread", "is:unread ", "Unread mail"),
    Triple("is:flagged", "is:flagged ", "Flagged mail"),
    Triple("after:", "after:", "Date, e.g. after:2026-01-31"),
    Triple("before:", "before:", "Date, e.g. before:2026-06-30"),
)

/** Structured filters sent to GET /api/search next to the free-text query (shared SearchQuery). */
data class SearchFilters(
    val scope: String = "all",
    val accountId: String? = null,
    val folderId: String? = null,
    val from: String = "",
    val hasAttachment: Boolean = false,
    val unread: Boolean = false,
    val after: String? = null,
    val before: String? = null,
    val category: String? = null,
) {
    val active: Int get() = listOf(scope != "all", from.isNotBlank(), after != null, before != null, category != null).count { it }
    val empty: Boolean get() = active == 0 && !hasAttachment && !unread

    fun toQuery(q: String, cursor: String?): Map<String, Any?> = mapOf(
        "q" to q,
        "scope" to scope,
        "accountId" to accountId.takeIf { scope != "all" },
        "folderId" to folderId.takeIf { scope == "folder" },
        "from" to from.trim().ifBlank { null },
        "hasAttachment" to if (hasAttachment) true else null,
        "unread" to if (unread) true else null,
        "after" to after,
        "before" to before,
        "category" to category,
        "limit" to 50,
        "cursor" to cursor,
    )
}

private val DAY = DateTimeFormatter.ISO_LOCAL_DATE
private fun prettyDay(d: String) = runCatching { LocalDate.parse(d, DAY).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.getDefault())) }.getOrDefault(d)

@Composable
fun SearchScreen(vm: MainViewModel, initialQuery: String = "") {
    val c = Aura.colors
    var field by remember { mutableStateOf(TextFieldValue(initialQuery, TextRange(initialQuery.length))) }
    val q = field.text
    var f by remember { mutableStateOf(SearchFilters()) }
    var results by remember { mutableStateOf<List<MessageSummary>>(emptyList()) }
    var total by remember { mutableStateOf<Int?>(null) }
    var tookMs by remember { mutableStateOf(0.0) }
    var cursor by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    var loadingMore by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var sheet by rememberSaveable { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val listState = rememberLazyListState()
    val idle = q.isBlank() && f.empty

    LaunchedEffect(Unit) { if (initialQuery.isEmpty()) runCatching { focus.requestFocus() } else vm.rememberSearch(initialQuery) }
    LaunchedEffect(q, f) {
        if (idle) {
            results = emptyList(); total = null; cursor = null; error = null; return@LaunchedEffect
        }
        delay(350)
        loading = true
        try {
            val r = vm.api.search(f.toQuery(q, null))
            results = r.items
            total = r.total
            tookMs = r.tookMs
            cursor = r.nextCursor
            error = null
            listState.scrollToItem(0)
        } catch (e: Exception) {
            error = e.message
        } finally {
            loading = false
        }
    }

    // Cursor pagination: fetch the next page when the list nears its end.
    val nearEnd by remember { derivedStateOf { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let { it >= results.size - 6 } ?: false } }
    LaunchedEffect(nearEnd, cursor) {
        val next = cursor ?: return@LaunchedEffect
        if (!nearEnd || loadingMore || loading) return@LaunchedEffect
        loadingMore = true
        try {
            val r = vm.api.search(f.toQuery(q, next))
            val seen = results.mapTo(HashSet()) { it.id }
            results = results + r.items.filter { it.id !in seen }
            cursor = r.nextCursor
        } catch (e: Exception) {
            error = e.message
            cursor = null
        } finally {
            loadingMore = false
        }
    }

    fun insert(token: String) {
        val base = if (q.isEmpty() || q.endsWith(" ")) q else "$q "
        val text = base + token
        field = TextFieldValue(text, TextRange(text.length))
        runCatching { focus.requestFocus() }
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
                    field, { field = it },
                    Modifier.weight(1f).focusRequester(focus),
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = c.text),
                    cursorBrush = SolidColor(c.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { vm.rememberSearch(q) }),
                    decorationBox = { inner ->
                        Box {
                            if (q.isEmpty()) Text("Search mail — from:, subject:…", style = MaterialTheme.typography.bodyLarge, color = c.text3, maxLines = 1)
                            inner()
                        }
                    },
                )
                if (q.isNotEmpty()) PlainIconButton(Icons.Outlined.Close, "Clear", { field = TextFieldValue("") }, size = 36.dp)
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            AuraChip(if (f.active > 0) "Filters · ${f.active}" else "Filters", f.active > 0, { sheet = true }, icon = Icons.Outlined.Tune)
            AuraChip("Unread", f.unread, { f = f.copy(unread = !f.unread) }, icon = Icons.Outlined.MarkEmailUnread)
            AuraChip("Has attachment", f.hasAttachment, { f = f.copy(hasAttachment = !f.hasAttachment) }, icon = Icons.Outlined.Attachment)
            if (f.scope != "all") AuraChip(scopeLabel(vm, f) + "  ✕", true, { f = f.copy(scope = "all", accountId = null, folderId = null) }, icon = Icons.Outlined.Inbox)
            if (f.from.isNotBlank()) AuraChip("From ${f.from}  ✕", true, { f = f.copy(from = "") }, icon = Icons.Outlined.Person)
            if (f.after != null || f.before != null) AuraChip(dateLabel(f) + "  ✕", true, { f = f.copy(after = null, before = null) }, icon = Icons.Outlined.DateRange)
            f.category?.let { cat -> AuraChip((MAIL_CATEGORIES.firstOrNull { it.first == cat }?.second ?: cat) + "  ✕", true, { f = f.copy(category = null) }, icon = Icons.Outlined.Category) }
        }
        if (!idle) Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            if (loading) {
                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = c.accent)
                Text("  Searching…", style = MaterialTheme.typography.labelMedium, color = c.text2)
            } else total?.let {
                Text(
                    "${"%,d".format(it)} result${if (it == 1) "" else "s"}" + if (tookMs > 0.0) " · ${if (tookMs < 1000) "${Math.round(tookMs).coerceAtLeast(1)} ms" else "%.1f s".format(tookMs / 1000.0)}" else "",
                    style = MaterialTheme.typography.labelMedium, color = c.text2,
                )
            }
        }
        InlineError(error, Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
        Box(Modifier.fillMaxSize().padding(horizontal = 12.dp).padding(top = 4.dp).glass(corner = 24.dp)) {
            if (idle) {
                SearchHelp(vm, onPick = { field = TextFieldValue(it, TextRange(it.length)) }, onHint = ::insert)
            } else if (results.isEmpty() && !loading) {
                EmptyState(
                    if (total == 0) Icons.Outlined.SearchOff else Icons.Outlined.Search,
                    if (total == 0) "No matching email" else "Search every account",
                    Modifier.padding(top = 30.dp),
                    message = if (total == 0) "Try fewer words or remove a filter." else null,
                )
            } else {
                LazyColumn(state = listState, contentPadding = PaddingValues(bottom = 24.dp)) {
                    items(results, key = { it.id }) { m ->
                        ResultRow(vm, m) { vm.rememberSearch(q); vm.navigate(Route.Thread(m.threadId, m.subject)) }
                        Hairline(start = 64.dp)
                    }
                    if (loadingMore) item {
                        Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = c.accent) }
                    }
                }
            }
        }
    }
    if (sheet) FiltersSheet(vm, f, { sheet = false }) { f = it; sheet = false }
}

private fun scopeLabel(vm: MainViewModel, f: SearchFilters): String = when (f.scope) {
    "folder" -> vm.folder(f.folderId ?: "")?.name ?: "Folder"
    "account" -> vm.account(f.accountId)?.email ?: "Account"
    else -> "All mail"
}

private fun dateLabel(f: SearchFilters): String = when {
    f.after != null && f.before != null -> "${prettyDay(f.after)} – ${prettyDay(f.before)}"
    f.after != null -> "After ${prettyDay(f.after)}"
    else -> "Before ${prettyDay(f.before!!)}"
}

/** Idle state: recent searches (memory only) and operator hints (web: SearchPage empty state). */
@Composable
private fun SearchHelp(vm: MainViewModel, onPick: (String) -> Unit, onHint: (String) -> Unit) {
    val c = Aura.colors
    LazyColumn(contentPadding = PaddingValues(vertical = 8.dp)) {
        if (vm.recentSearches.isNotEmpty()) {
            item {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Recent searches", style = MaterialTheme.typography.labelLarge, color = c.text2, modifier = Modifier.weight(1f))
                    AuraButton("Clear", { vm.recentSearches.clear() }, kind = ButtonKind.Ghost, small = true)
                }
            }
            items(vm.recentSearches.toList(), key = { "r:$it" }) { r ->
                Row(Modifier.fillMaxWidth().pressable(label = r, scaleDown = false) { onPick(r) }.padding(horizontal = 16.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.History, null, Modifier.size(18.dp), tint = c.text2)
                    Spacer(Modifier.width(12.dp))
                    Text(r, style = MaterialTheme.typography.bodyLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            item { Hairline(Modifier.padding(vertical = 6.dp), start = 16.dp) }
        }
        item {
            Text(
                "Search runs across every linked account by default. Narrow it with Filters, or use operators:",
                Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2,
            )
        }
        items(OPERATOR_HINTS, key = { "h:${it.first}" }) { (token, insert, description) ->
            Row(Modifier.fillMaxWidth().pressable(label = "Insert $token", scaleDown = false) { onHint(insert) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    token,
                    Modifier.background(c.fill, RoundedCornerShape(7.dp)).padding(horizontal = 8.dp, vertical = 3.dp),
                    style = MaterialTheme.typography.labelLarge.copy(fontFamily = FontFamily.Monospace), color = c.accentText,
                )
                Spacer(Modifier.width(12.dp))
                Text(description, style = MaterialTheme.typography.bodyMedium, color = c.text2)
            }
        }
    }
}

@Composable
private fun ResultRow(vm: MainViewModel, m: MessageSummary, onOpen: () -> Unit) {
    val c = Aura.colors
    Row(Modifier.fillMaxWidth().pressable(label = m.subject, scaleDown = false, onClick = onOpen).padding(horizontal = 14.dp, vertical = 12.dp)) {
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
                    "in ${f.name}" + (vm.account(m.accountId)?.takeIf { vm.accounts.size > 1 }?.let { " · ${it.email}" } ?: ""),
                    Modifier.padding(top = 4.dp).background(c.fill, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
                    style = MaterialTheme.typography.labelSmall, color = c.text2,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FiltersSheet(vm: MainViewModel, initial: SearchFilters, onClose: () -> Unit, onApply: (SearchFilters) -> Unit) {
    var d by remember { mutableStateOf(initial) }
    var picking by remember { mutableStateOf<String?>(null) }
    GlassSheet(onClose, "Search filters") {
        SegmentedControl(listOf("all" to "All mail", "account" to "Account", "folder" to "Folder"), d.scope, { s ->
            d = when (s) {
                "all" -> d.copy(scope = "all", accountId = null, folderId = null)
                "account" -> d.copy(scope = "account", accountId = d.accountId ?: vm.accounts.firstOrNull()?.id, folderId = null)
                else -> d.copy(scope = "folder", accountId = d.accountId ?: vm.accounts.firstOrNull()?.id)
            }
        })
        if (d.scope != "all") SelectField(vm.accounts.map { it.id to it.email }, d.accountId ?: "", { d = d.copy(accountId = it, folderId = null) }, label = "Account")
        if (d.scope == "folder") {
            val options = folderOptions(vm, setOfNotNull(d.accountId)).map { it.first to it.second.trim() }
            SelectField(options, d.folderId ?: "", { d = d.copy(folderId = it) }, label = "Folder", placeholder = "Choose a folder")
        }
        AuraTextField(d.from, { d = d.copy(from = it) }, label = "From", placeholder = "Name or address", keyboardType = KeyboardType.Email, leading = Icons.Outlined.Person)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            DateButton("After", d.after, Modifier.weight(1f), { picking = "after" }) { d = d.copy(after = null) }
            DateButton("Before", d.before, Modifier.weight(1f), { picking = "before" }) { d = d.copy(before = null) }
        }
        SelectField(listOf("" to "Any category") + MAIL_CATEGORIES, d.category ?: "", { d = d.copy(category = it.ifBlank { null }) }, label = "Category")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraChip("Unread", d.unread, { d = d.copy(unread = !d.unread) }, icon = Icons.Outlined.MarkEmailUnread)
            AuraChip("Has attachment", d.hasAttachment, { d = d.copy(hasAttachment = !d.hasAttachment) }, icon = Icons.Outlined.Attachment)
        }
        val invalid = d.scope == "folder" && d.folderId == null
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton("Reset", { d = SearchFilters() }, Modifier.weight(1f), kind = ButtonKind.Secondary)
            AuraButton("Apply", { onApply(d) }, Modifier.weight(1f), enabled = !invalid)
        }
    }
    picking?.let { which ->
        val current = if (which == "after") d.after else d.before
        val state = rememberDatePickerState(initialSelectedDateMillis = current?.let { runCatching { LocalDate.parse(it, DAY).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() }.getOrNull() })
        DatePickerDialog(
            onDismissRequest = { picking = null },
            confirmButton = {
                TextButton({
                    val day = state.selectedDateMillis?.let { Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate().format(DAY) }
                    d = if (which == "after") d.copy(after = day) else d.copy(before = day)
                    picking = null
                }) { Text("OK") }
            },
            dismissButton = { TextButton({ picking = null }) { Text("Cancel") } },
        ) { DatePicker(state) }
    }
}

@Composable
private fun DateButton(label: String, value: String?, modifier: Modifier, onPick: () -> Unit, onClear: () -> Unit) {
    val c = Aura.colors
    Row(
        modifier.height(48.dp).background(c.glassStrong, RoundedCornerShape(14.dp)).pressable(label = "$label date", onClick = onPick).padding(start = 12.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.DateRange, null, Modifier.size(18.dp), tint = c.text2)
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = c.text2)
            Text(value?.let(::prettyDay) ?: "Any date", style = MaterialTheme.typography.bodyMedium, color = if (value != null) c.text else c.text3, maxLines = 1)
        }
        if (value != null) PlainIconButton(Icons.Outlined.Close, "Clear $label date", onClear, size = 34.dp, iconSize = 18.dp)
    }
}
