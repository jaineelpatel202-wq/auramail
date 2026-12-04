package com.auramail.app.ui.compose

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Address
import com.auramail.app.data.Contact
import com.auramail.app.data.autocomplete
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.parseAddresses
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay

/** One recipient line (To / Cc / Bcc): committed chips plus the text being typed. */
@Stable
class RecipientState(initial: List<Address>, private val splitSpaces: Boolean = false) {
    val list = mutableStateListOf<Address>().apply { addAll(initial) }
    var input by mutableStateOf("")
    var invalid by mutableStateOf<String?>(null)

    /** Turns typed text into chips. Returns false (and keeps the text) when something isn't an address. */
    fun commit(): Boolean {
        if (input.isBlank()) return true
        val (ok, bad) = parseAddresses(input, splitSpaces)
        ok.forEach { a -> if (list.none { it.address.equals(a.address, true) }) list.add(a) }
        input = bad.joinToString(", ")
        invalid = bad.firstOrNull()
        return bad.isEmpty()
    }

    fun add(a: Address) {
        if (list.none { it.address.equals(a.address, true) }) list.add(a)
        input = ""
        invalid = null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RecipientField(vm: MainViewModel, label: String, state: RecipientState, trailing: @Composable (() -> Unit)? = null) {
    val c = Aura.colors
    var suggestions by remember { mutableStateOf<List<Contact>>(emptyList()) }
    var focused by remember { mutableStateOf(false) }
    // Contact suggestions (GET /contacts/autocomplete), debounced while typing.
    LaunchedEffect(state.input, focused) {
        val q = state.input.substringAfterLast(',').trim()
        if (!focused || q.isEmpty()) {
            suggestions = emptyList(); return@LaunchedEffect
        }
        delay(200)
        suggestions = runCatching { vm.api.autocomplete(q) }.getOrDefault(emptyList())
            .filter { s -> state.list.none { it.address.equals(s.email, true) } }.take(5)
    }
    Column {
        Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.Top) {
            Text(label, Modifier.padding(start = 16.dp, top = 16.dp).width(48.dp), color = c.text2, style = MaterialTheme.typography.bodyMedium)
            FlowRow(
                Modifier.weight(1f).padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                state.list.forEach { a ->
                    Row(
                        Modifier.clip(RoundedCornerShape(50)).background(c.accentSoft).border(0.8.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(50))
                            .padding(start = 4.dp, end = 2.dp, top = 3.dp, bottom = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Avatar(a, 22.dp)
                        Spacer(Modifier.width(6.dp))
                        Text(a.name.ifBlank { a.address }, Modifier.widthIn(max = 200.dp), style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Outlined.Close, "Remove ${a.address}", Modifier.padding(start = 2.dp).size(22.dp).clip(RoundedCornerShape(50)).pressable(label = "Remove") { state.list.remove(a) }.padding(4.dp), tint = c.text2)
                    }
                }
                BasicTextField(
                    state.input,
                    { v ->
                        state.invalid = null
                        state.input = v
                        if (v.endsWith(",") || v.endsWith(";") || (v.endsWith(" ") && v.trim().contains('@') && !v.trim().contains(' '))) state.commit()
                    },
                    Modifier.widthIn(min = 120.dp).padding(vertical = 6.dp).onFocusChanged {
                        focused = it.isFocused
                        if (!it.isFocused) state.commit()
                    },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = if (state.invalid != null) c.danger else c.text),
                    cursorBrush = SolidColor(c.accent),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onNext = { state.commit() }),
                )
            }
            trailing?.invoke()
        }
        state.invalid?.let { Text("“$it” isn’t a valid address", Modifier.padding(start = 64.dp, bottom = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.danger) }
        // Contact groups first (typing "care" offers the "Care team" group), then people.
        val needle = state.input.substringAfterLast(',').trim().lowercase()
        if (focused && needle.isNotEmpty()) {
            vm.settings.contactGroups.filter { it.name.lowercase().contains(needle) && it.members.isNotEmpty() }.take(3).forEach { g ->
                Row(
                    Modifier.fillMaxWidth().pressable(label = g.name, scaleDown = false) { g.members.forEach { state.add(it) }; suggestions = emptyList() }
                        .padding(start = 64.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Groups, null, Modifier.size(30.dp).padding(4.dp), tint = c.accentText)
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(g.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                        Text("Group · ${g.members.size} ${if (g.members.size == 1) "person" else "people"}", style = MaterialTheme.typography.bodySmall, color = c.text2)
                    }
                }
            }
        }
        suggestions.forEach { s ->
            Row(
                Modifier.fillMaxWidth().pressable(label = s.email, scaleDown = false) { state.add(Address(s.name, s.email)); suggestions = emptyList() }
                    .padding(start = 64.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar(Address(s.name, s.email), 30.dp)
                Spacer(Modifier.width(10.dp))
                Column {
                    Text(s.name.ifBlank { s.email.substringBefore('@') }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                    Text(s.email, style = MaterialTheme.typography.bodySmall, color = c.text2)
                }
            }
        }
    }
}
