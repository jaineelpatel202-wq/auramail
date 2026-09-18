package com.auramail.app.ui.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AddComment
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Receipt
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.FormatQuote
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AskConversation
import com.auramail.app.data.AskMessage
import com.auramail.app.data.AskReference
import com.auramail.app.data.aiStatus
import com.auramail.app.data.ask
import com.auramail.app.data.askConversation
import com.auramail.app.data.askConversations
import com.auramail.app.data.deleteAskConversation
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex

private data class Starter(val icon: ImageVector, val text: String)

private val STARTERS = listOf(
    Starter(Icons.Outlined.Schedule, "When did I last receive an email from "),
    Starter(Icons.Outlined.Language, "How many emails did I get from acme-corp.com this month?"),
    Starter(Icons.Outlined.FormatQuote, "Summarise what Priya said about the budget"),
    Starter(Icons.Outlined.Receipt, "Which invoices are due this month?"),
)

/** Ask AI (web: features/ask): questions about your mail, answered on your server with the emails they came from. */
@Composable
fun AskScreen(vm: MainViewModel) {
    val c = Aura.colors
    var conversation by remember { mutableStateOf<AskConversation?>(null) }
    var pending by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var input by remember { mutableStateOf("") }
    var history by remember { mutableStateOf(false) }
    var scopeMenu by remember { mutableStateOf(false) }
    val status = rememberLoaded { vm.api.aiStatus() }
    val list = rememberLazyListState()

    LaunchedEffect(vm.askConversationId) {
        val id = vm.askConversationId
        conversation = if (id == null) null else runCatching { vm.api.askConversation(id) }.getOrElse { error = it.message; null }
    }
    val count = (conversation?.messages?.size ?: 0) + (if (pending != null) 2 else 0)
    LaunchedEffect(count) { if (count > 0) list.animateScrollToItem(count) }

    fun send(question: String = input) {
        val q = question.trim()
        if (q.isEmpty() || pending != null) return
        input = ""
        pending = q
        error = null
        vm.launch {
            try {
                val r = vm.api.ask(q, vm.askConversationId, vm.askAccountId)
                val prior = conversation?.messages.orEmpty()
                val now = System.currentTimeMillis()
                // Show the answer (with references) right away; the stored copy is reloaded next time.
                conversation = AskConversation(r.conversationId, conversation?.title ?: q, prior + AskMessage("user", q, createdAt = now) + AskMessage("assistant", r.answer, r.references, now), now)
                if (vm.askConversationId != r.conversationId) vm.askConversationId = r.conversationId
            } catch (e: Exception) {
                error = e.message ?: "Couldn’t get an answer"
                input = q
            } finally {
                pending = null
            }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar(
            conversation?.title?.takeIf { it.isNotBlank() } ?: "Ask AI",
            subtitle = status.data?.let { (if (it.available) "Private AI · " else "AI unavailable · ") + (it.model.ifBlank { it.provider }) },
            nav = NavIcon.Menu,
            onNav = LocalOpenDrawer.current,
        ) {
            GlassIconButton(Icons.Outlined.History, "Conversations", { history = true })
            GlassIconButton(Icons.Outlined.AddComment, "New conversation", { vm.askConversationId = null; conversation = null; error = null })
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val msgs = conversation?.messages.orEmpty()
            if (msgs.isEmpty() && pending == null) {
                item { Intro(vm) { starter -> if (starter.endsWith(" ")) input = starter else send(starter) } }
            }
            items(msgs.size) { i -> MessageBubble(vm, msgs[i]) }
            pending?.let { q ->
                item { MessageBubble(vm, AskMessage("user", q)) }
                item {
                    Row(Modifier.glass(corner = 20.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = c.accent)
                        Spacer(Modifier.width(10.dp))
                        Text("Searching your mail and thinking…", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                    }
                }
            }
            error?.let { item { InlineError(it) } }
        }
        // Composer: scope + question.
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(12.dp).glass(corner = 22.dp, strong = true).padding(8.dp)) {
            Box {
                val scoped = vm.account(vm.askAccountId)
                Row(
                    Modifier.clip(RoundedCornerShape(50)).pressable(label = "Search scope", scaleDown = false) { scopeMenu = true }.padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (scoped != null) Box(Modifier.size(8.dp).clip(CircleShape).background(parseHex(scoped.color)))
                    Text(if (scoped != null) "  ${scoped.email}" else "All accounts", style = MaterialTheme.typography.labelLarge, color = c.text2)
                    Icon(Icons.Outlined.ExpandMore, null, Modifier.size(16.dp), tint = c.text2)
                }
                DropdownMenu(scopeMenu, { scopeMenu = false }, shape = RoundedCornerShape(16.dp), containerColor = if (c.dark) Color(0xFF22252E) else Color.White) {
                    DropdownMenuItem(text = { Text("All accounts") }, onClick = { vm.askAccountId = null; scopeMenu = false })
                    vm.accounts.forEach { a -> DropdownMenuItem(text = { Text(a.email) }, onClick = { vm.askAccountId = a.id; scopeMenu = false }) }
                }
            }
            Row(verticalAlignment = Alignment.Bottom) {
                BasicTextField(
                    input, { input = it },
                    Modifier.weight(1f).padding(horizontal = 10.dp, vertical = 10.dp),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = c.text),
                    cursorBrush = SolidColor(c.accent),
                    maxLines = 5,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { send() }),
                    decorationBox = { inner -> Box { if (input.isEmpty()) Text("Ask about your email…", style = MaterialTheme.typography.bodyLarge, color = c.text3); inner() } },
                )
                Box(
                    Modifier.size(42.dp).clip(CircleShape).background(if (input.isNotBlank() && pending == null) c.accent else c.fillActive)
                        .pressable(enabled = input.isNotBlank() && pending == null, label = "Ask") { send() },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.AutoMirrored.Outlined.Send, "Ask", Modifier.size(20.dp), tint = if (input.isNotBlank()) c.onAccent else c.text3) }
            }
        }
    }

    if (history) ConversationsSheet(vm, { history = false }) { id -> vm.askConversationId = id; history = false }
}

@Composable
private fun Intro(vm: MainViewModel, onStarter: (String) -> Unit) {
    val c = Aura.colors
    Column(Modifier.fillMaxWidth().padding(top = 20.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(64.dp).clip(RoundedCornerShape(20.dp)).background(androidx.compose.ui.graphics.Brush.linearGradient(listOf(Color(0xFFB794FF), Color(0xFF7C3AED)))), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(32.dp), tint = Color.White)
        }
        Text("Ask anything about your email", style = MaterialTheme.typography.headlineSmall, color = c.text, textAlign = TextAlign.Center)
        Text("Answers come from your own mail, processed on your AuraMail server — with the emails they’re based on.", style = MaterialTheme.typography.bodyMedium, color = c.text2, textAlign = TextAlign.Center)
        Spacer(Modifier.height(4.dp))
        STARTERS.forEach { s ->
            Row(
                Modifier.fillMaxWidth().glass(corner = 16.dp).pressable(label = s.text) { onStarter(s.text) }.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(s.icon, null, Modifier.size(20.dp), tint = c.accentText)
                Spacer(Modifier.width(12.dp))
                Text(if (s.text.endsWith(" ")) s.text + "…?" else s.text, style = MaterialTheme.typography.bodyMedium, color = c.text)
            }
        }
    }
}

@Composable
private fun MessageBubble(vm: MainViewModel, m: AskMessage) {
    val c = Aura.colors
    if (m.role == "user") {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            Text(
                m.content,
                Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp)).background(c.accent).padding(horizontal = 14.dp, vertical = 10.dp),
                style = MaterialTheme.typography.bodyLarge, color = c.onAccent,
            )
        }
        return
    }
    Column(Modifier.fillMaxWidth().glass(corner = 20.dp).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(16.dp), tint = c.accentText)
            Text("  AuraMail AI", style = MaterialTheme.typography.labelLarge, color = c.accentText)
        }
        Markdown(m.content)
        if (m.references.isNotEmpty()) {
            Text("Based on ${m.references.size} email${if (m.references.size == 1) "" else "s"}", style = MaterialTheme.typography.labelLarge, color = c.text2)
            m.references.forEach { ReferenceCard(vm, it) }
        }
    }
}

@Composable
private fun ReferenceCard(vm: MainViewModel, r: AskReference) {
    val c = Aura.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.fill).border(0.8.dp, c.separator, RoundedCornerShape(14.dp))
            .pressable(label = r.subject, scaleDown = false) { vm.navigate(Route.Thread(r.threadId, r.subject)) }.padding(10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Avatar(r.from, 30.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Row {
                Text(r.from.display, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(shortDate(r.date), style = MaterialTheme.typography.labelSmall, color = c.text2)
            }
            Text(r.subject.ifBlank { "(no subject)" }, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (r.snippet.isNotBlank()) Text(r.snippet, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ConversationsSheet(vm: MainViewModel, onClose: () -> Unit, onOpen: (String) -> Unit) {
    val c = Aura.colors
    val list = rememberLoaded { vm.api.askConversations() }
    var deleting by remember { mutableStateOf<AskConversation?>(null) }
    GlassSheet(onClose, "Conversations") {
        val data = list.data
        when {
            data == null && list.error != null -> InlineError(list.error)
            data == null -> com.auramail.app.ui.design.LoadingState()
            data.isEmpty() -> EmptyState(Icons.Outlined.History, "No conversations yet", message = "Your questions and answers are kept on your server, encrypted.")
            else -> Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
                data.forEachIndexed { i, conv ->
                    if (i > 0) Hairline()
                    Row(Modifier.fillMaxWidth().pressable(label = conv.title, scaleDown = false) { onOpen(conv.id) }.padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(conv.title.ifBlank { "Untitled" }, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (conv.id == vm.askConversationId) { Spacer(Modifier.width(6.dp)); AuraBadge("Open", Tone.Accent) }
                            }
                            Text("${conv.messages.count { it.role == "user" }} question${if (conv.messages.count { it.role == "user" } == 1) "" else "s"} · ${timeAgo(conv.updatedAt)}", style = MaterialTheme.typography.bodySmall, color = c.text2)
                        }
                        PlainIconButton(Icons.Outlined.Delete, "Delete conversation", { deleting = conv }, tint = c.danger)
                    }
                }
            }
        }
    }
    deleting?.let { conv ->
        ConfirmDialog("Delete this conversation?", "“${conv.title}” is removed from your server.", "Delete", danger = true, onDismiss = { deleting = null }, onConfirm = {
            deleting = null
            vm.launch("Couldn’t delete the conversation") {
                vm.api.deleteAskConversation(conv.id)
                if (vm.askConversationId == conv.id) vm.askConversationId = null
                list.reload()
            }
        })
    }
}
