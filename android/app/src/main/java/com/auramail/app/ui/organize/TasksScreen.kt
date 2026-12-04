package com.auramail.app.ui.organize

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.MailTask
import com.auramail.app.data.createTask
import com.auramail.app.data.deleteTask
import com.auramail.app.data.tasks
import com.auramail.app.data.updateTask
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** To Do (web: features/organize/TasksPage.tsx): tasks made from emails or typed in, with due dates and stars. */
@Composable
fun TasksScreen(vm: MainViewModel) {
    val c = Aura.colors
    var list by remember { mutableStateOf<List<MailTask>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var title by remember { mutableStateOf("") }
    var due by remember { mutableStateOf<Long?>(null) }
    var dueSheet by remember { mutableStateOf<MailTask?>(null) }
    var newDueSheet by remember { mutableStateOf(false) }
    var showDone by remember { mutableStateOf(false) }

    LaunchedEffect(reload) {
        runCatching { vm.api.tasks() }.onSuccess { list = it; error = null }.onFailure { error = it.message }
    }

    fun replace(t: MailTask) {
        list = list?.map { if (it.id == t.id) t else it }
    }

    fun patch(t: MailTask, local: MailTask, body: kotlinx.serialization.json.JsonObject) {
        val before = list
        replace(local)
        vm.launch("Couldn’t update the task") {
            try {
                replace(vm.api.updateTask(t.id, body))
            } catch (e: Exception) {
                list = before
                throw e
            }
        }
    }

    fun add() {
        val text = title.trim()
        if (text.isEmpty()) return
        val dueAt = due
        title = ""; due = null
        vm.launch("Couldn’t add the task") {
            val t = vm.api.createTask(text, dueAt = dueAt)
            list = listOf(t) + list.orEmpty()
        }
    }

    Column(Modifier.fillMaxSize()) {
        val open = list.orEmpty().filter { !it.done }
        GlassTopBar("To Do", subtitle = list?.let { "${open.size} to do" }, nav = NavIcon.Menu, onNav = LocalOpenDrawer.current) {
            GlassIconButton(Icons.Outlined.Check, if (showDone) "Hide completed" else "Show completed", { showDone = !showDone }, active = showDone)
        }
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraTextField(
                title, { title = it }, placeholder = "Add a task",
                leading = Icons.Outlined.Add,
                imeAction = androidx.compose.ui.text.input.ImeAction.Done,
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { add() }),
                trailing = { if (title.isNotBlank()) PlainIconButton(Icons.Outlined.Check, "Add task", { add() }, tint = c.accentText) },
            )
            if (title.isNotBlank()) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AuraChip(due?.let { "Due ${formatWhen(it)}" } ?: "Add due date", due != null, { if (due != null) due = null else newDueSheet = true })
                }
            }
        }
        Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 8.dp).glass(corner = 24.dp)) {
            val all = list
            when {
                all == null && error != null -> ErrorState(error!!) { reload++ }
                all == null -> LoadingState()
                all.isEmpty() -> EmptyState(Icons.Outlined.TaskAlt, "Nothing to do", message = "Add a task above, or use Organize → Add to To Do on an email.")
                else -> {
                    val now = System.currentTimeMillis()
                    val sorted = open.sortedWith(compareByDescending<MailTask> { it.important }.thenBy { it.dueAt ?: Long.MAX_VALUE }.thenByDescending { it.createdAt })
                    val done = all.filter { it.done }.sortedByDescending { it.doneAt ?: 0 }
                    LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                        if (sorted.isEmpty()) item { Text("All done.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyLarge, color = c.text2) }
                        items(sorted, key = { it.id }) { t -> TaskRow(vm, t, now, onToggle = {
                            patch(t, t.copy(done = true, doneAt = now), buildJsonObject { put("done", true) })
                        }, onStar = {
                            patch(t, t.copy(important = !t.important), buildJsonObject { put("important", !t.important) })
                        }, onDue = { dueSheet = t }, onDelete = {
                            list = list?.filterNot { it.id == t.id }
                            vm.launch("Couldn’t delete the task") { vm.api.deleteTask(t.id) }
                        }) }
                        if (showDone && done.isNotEmpty()) {
                            item { SectionHeader("Completed", Modifier.padding(horizontal = 10.dp)) }
                            items(done, key = { "done-${it.id}" }) { t -> TaskRow(vm, t, now, onToggle = {
                                patch(t, t.copy(done = false, doneAt = null), buildJsonObject { put("done", false) })
                            }, onStar = {
                                patch(t, t.copy(important = !t.important), buildJsonObject { put("important", !t.important) })
                            }, onDue = { dueSheet = t }, onDelete = {
                                list = list?.filterNot { it.id == t.id }
                                vm.launch("Couldn’t delete the task") { vm.api.deleteTask(t.id) }
                            }) }
                        }
                    }
                }
            }
        }
    }

    if (newDueSheet) TimeSheet("Due", duePresets(), onDismiss = { newDueSheet = false }) { due = it }
    dueSheet?.let { t ->
        TimeSheet("Due", duePresets(), onDismiss = { dueSheet = null }, clearLabel = "Remove due date", onClear = if (t.dueAt != null) ({
            patch(t, t.copy(dueAt = null), buildJsonObject { put("dueAt", JsonNull) })
        }) else null) { at ->
            patch(t, t.copy(dueAt = at), buildJsonObject { put("dueAt", at) })
        }
    }
}

@Composable
private fun TaskRow(vm: MainViewModel, t: MailTask, now: Long, onToggle: () -> Unit, onStar: () -> Unit, onDue: () -> Unit, onDelete: () -> Unit) {
    val c = Aura.colors
    Column {
        Row(
            Modifier.fillMaxWidth().padding(start = 8.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(40.dp).pressable(label = if (t.done) "Mark as not done" else "Mark as done", onClick = onToggle),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.size(22.dp).clip(CircleShape)
                        .background(if (t.done) c.accent else Color.Transparent)
                        .border(1.6.dp, if (t.done) c.accent else c.text3, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    if (t.done) Icon(Icons.Outlined.Check, null, Modifier.size(15.dp), tint = c.onAccent)
                }
            }
            Spacer(Modifier.width(6.dp))
            Column(
                Modifier.weight(1f).pressable(label = t.title, scaleDown = false, enabled = t.threadId != null) {
                    t.threadId?.let { vm.navigate(Route.Thread(it, t.title)) }
                },
            ) {
                Text(
                    t.title, style = MaterialTheme.typography.bodyLarge, color = if (t.done) c.text2 else c.text,
                    fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    textDecoration = if (t.done) TextDecoration.LineThrough else null,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val d = t.dueAt
                    Text(
                        if (d != null) "Due ${formatWhen(d)}" else "Add due date",
                        Modifier.pressable(label = "Due date", scaleDown = false, onClick = onDue),
                        style = MaterialTheme.typography.labelMedium,
                        color = when {
                            d == null -> c.text3
                            d < now && !t.done -> c.danger
                            else -> c.text2
                        },
                    )
                    if (t.threadId != null) Icon(Icons.Outlined.Email, "From an email", Modifier.size(14.dp), tint = c.text3)
                }
                if (t.notes.isNotBlank()) Text(t.notes, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            PlainIconButton(if (t.important) Icons.Filled.Star else Icons.Outlined.StarOutline, if (t.important) "Not important" else "Important", onStar, tint = if (t.important) c.star else c.text3)
            PlainIconButton(Icons.Outlined.Close, "Delete task", onDelete, tint = c.text3)
        }
        Hairline(start = 54.dp)
    }
}
