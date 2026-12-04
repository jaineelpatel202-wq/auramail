package com.auramail.app.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.CancellationException

@Composable
fun LoadingState(modifier: Modifier = Modifier, label: String? = null) {
    val c = Aura.colors
    Column(modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        CircularProgressIndicator(Modifier.size(30.dp), color = c.accent, strokeWidth = 2.5.dp, trackColor = c.fillActive)
        if (label != null) {
            Spacer(Modifier.height(12.dp))
            Text(label, style = MaterialTheme.typography.bodyMedium, color = c.text2)
        }
    }
}

@Composable
fun CenteredLoading() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingState() }
}

/** Friendly empty state: tinted icon disc, title, message, optional action. */
@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    modifier: Modifier = Modifier,
    message: String? = null,
    actionLabel: String? = null,
    actionIcon: ImageVector? = null,
    onAction: (() -> Unit)? = null,
) {
    val c = Aura.colors
    Column(
        modifier.fillMaxWidth().padding(horizontal = 28.dp, vertical = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(68.dp).clip(CircleShape).background(c.accentSoft),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, Modifier.size(32.dp), tint = c.accentText)
        }
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, color = c.text, textAlign = TextAlign.Center)
        if (message != null) {
            Spacer(Modifier.height(6.dp))
            Text(message, style = MaterialTheme.typography.bodyMedium, color = c.text2, textAlign = TextAlign.Center)
        }
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(18.dp))
            AuraButton(actionLabel, onAction, icon = actionIcon)
        }
    }
}

@Composable
fun ErrorState(message: String, modifier: Modifier = Modifier, onRetry: () -> Unit) {
    EmptyState(Icons.Outlined.CloudOff, "Something went wrong", modifier, message = message, actionLabel = "Try again", onAction = onRetry)
}

/** Inline explainer box (web: <Callout>). */
@Composable
fun Callout(title: String, text: String, modifier: Modifier = Modifier, icon: ImageVector = Icons.Outlined.Info, tone: Tone = Tone.Accent) {
    val c = Aura.colors
    val fg = toneColor(tone)
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(fg.copy(alpha = if (c.dark) 0.14f else 0.09f))
            .border(0.8.dp, fg.copy(alpha = 0.25f), RoundedCornerShape(16.dp))
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = fg)
        Column {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
            Spacer(Modifier.height(2.dp))
            Text(text, style = MaterialTheme.typography.bodyMedium, color = c.text2)
        }
    }
}

@Composable
fun InlineError(text: String?, modifier: Modifier = Modifier) {
    if (text == null) return
    Text(text, modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium, color = Aura.colors.danger)
}

/** Glass-styled confirm dialog. */
@Composable
fun ConfirmDialog(
    title: String,
    message: String?,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    danger: Boolean = false,
    busy: Boolean = false,
    dismissLabel: String = "Cancel",
    content: (@Composable ColumnScope.() -> Unit)? = null,
    confirmEnabled: Boolean = true,
) {
    val c = Aura.colors
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        shape = RoundedCornerShape(26.dp),
        containerColor = if (c.dark) Color(0xFF1C1F27) else Color(0xFFFBFCFE),
        titleContentColor = c.text,
        textContentColor = c.text2,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = if (message == null && content == null) null else ({
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (message != null) Text(message, style = MaterialTheme.typography.bodyMedium, color = c.text2)
                content?.invoke(this)
            }
        }),
        confirmButton = {
            AuraButton(confirmLabel, onConfirm, kind = if (danger) ButtonKind.Danger else ButtonKind.Primary, loading = busy, enabled = confirmEnabled, small = true)
        },
        dismissButton = { AuraButton(dismissLabel, onDismiss, kind = ButtonKind.Ghost, enabled = !busy, small = true) },
    )
}

/** One-field prompt (rename, new folder, …). */
@Composable
fun TextPromptDialog(
    title: String,
    label: String,
    initial: String,
    confirmLabel: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit,
    busy: Boolean = false,
    placeholder: String? = null,
    validate: (String) -> String? = { if (it.isBlank()) "Enter a name" else null },
    error: String? = null,
) {
    var value by remember { mutableStateOf(initial) }
    var touched by remember { mutableStateOf(false) }
    val problem = if (touched) validate(value) else null
    ConfirmDialog(
        title = title,
        message = null,
        confirmLabel = confirmLabel,
        onConfirm = {
            touched = true
            if (validate(value) == null) onConfirm(value.trim())
        },
        onDismiss = onDismiss,
        busy = busy,
        content = {
            AuraTextField(value, { value = it; touched = true }, label = label, placeholder = placeholder, error = problem ?: error)
        },
    )
}

/** Asks for the account password (server replied 403 with details.passwordRequired). */
@Composable
fun PasswordPromptDialog(
    title: String,
    message: String,
    confirmLabel: String,
    busy: Boolean,
    error: String?,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var pw by remember { mutableStateOf("") }
    ConfirmDialog(
        title = title,
        message = message,
        confirmLabel = confirmLabel,
        busy = busy,
        confirmEnabled = pw.isNotEmpty(),
        onConfirm = { onConfirm(pw) },
        onDismiss = onDismiss,
        content = { AuraTextField(pw, { pw = it }, label = "Your AuraMail password", password = true, error = error) },
    )
}

/** Modal bottom sheet with the glass look. */
/** True only in screenshot tests: sheets draw inline instead of in a separate window. */
val LocalInlineSheets = androidx.compose.runtime.staticCompositionLocalOf { false }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GlassSheet(onDismiss: () -> Unit, title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aura.colors
    if (LocalInlineSheets.current) {
        // Screenshot tests: Robolectric doesn't draw the sheet's own window, so render the same content in place.
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.32f)), contentAlignment = Alignment.BottomCenter) {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).background(if (c.dark) Color(0xFF1A1C24) else Color(0xFFF7F8FB))
                    .padding(horizontal = 18.dp).padding(top = 28.dp, bottom = 18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (title != null) Text(title, style = MaterialTheme.typography.titleLarge, color = c.text)
                content()
            }
        }
        return
    }
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        containerColor = if (c.dark) Color(0xFF1A1C24) else Color(0xFFF7F8FB),
        contentColor = c.text,
        dragHandle = { BottomSheetDefaults.DragHandle(color = c.text3) },
    ) {
        Column(
            Modifier.fillMaxWidth().background(glassSheen(c)).verticalScroll(rememberScrollState()).padding(horizontal = 18.dp).padding(bottom = 18.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (title != null) Text(title, style = MaterialTheme.typography.titleLarge, color = c.text)
            content()
        }
    }
}

/** Selectable card with a radio mark (web: <OptionCard>). */
@Composable
fun OptionCard(
    title: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    description: String? = null,
    badge: (@Composable () -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    enabled: Boolean = true,
    extra: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aura.colors
    val ring by animateColorAsState(if (selected) c.accent else c.glassEdge, label = "ring")
    val shape = RoundedCornerShape(18.dp)
    Column(
        modifier
            .fillMaxWidth()
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .softShadow(18.dp, c.shadow.copy(alpha = c.shadow.alpha * 0.8f), spread = 10.dp, offsetY = 4.dp)
            .clip(shape)
            .background(if (selected) c.glassStrong else c.glass)
            .border(if (selected) 2.dp else 0.8.dp, ring, shape),
    ) {
        Row(
            Modifier.fillMaxWidth().pressable(enabled = enabled, role = Role.RadioButton, label = title, scaleDown = false, onClick = onClick).padding(14.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            leading?.invoke()
            Column(Modifier.weight(1f)) {
                // Wraps so a badge next to a long title drops to its own line instead of being squeezed.
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
                    badge?.invoke()
                }
                if (description != null) Text(description, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
            }
            RadioMark(selected)
        }
        if (extra != null) Column(Modifier.padding(start = 14.dp, end = 14.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = extra)
    }
}

@Composable
fun RadioMark(selected: Boolean) {
    val c = Aura.colors
    Box(
        Modifier.size(22.dp).clip(CircleShape).border(if (selected) 6.5.dp else 1.6.dp, if (selected) c.accent else c.inputBorder, CircleShape)
            .background(if (selected) Color.White else Color.Transparent),
    )
}

/** Small coloured status dot + label (sync status, user status…). */
@Composable
fun StatusPill(label: String, tone: Tone, modifier: Modifier = Modifier) {
    val c = Aura.colors
    val dot = if (tone == Tone.Neutral) c.text3 else toneColor(tone)
    Row(
        modifier.clip(RoundedCornerShape(50)).background(c.fill).padding(horizontal = 9.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
        Spacer(Modifier.width(6.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = if (tone == Tone.Danger) c.danger else c.text)
    }
}

/* ───────────── Loading data from the server ───────────── */

/** Server data for one screen: always fetched fresh when the screen appears (nothing is cached on the phone). */
class Loaded<T> {
    var data by mutableStateOf<T?>(null)
    var error by mutableStateOf<String?>(null)
    var loading by mutableStateOf(true)
    internal var trigger by mutableIntStateOf(0)
    fun reload() {
        trigger++
    }
}

@Composable
fun <T> rememberLoaded(vararg keys: Any?, fetch: suspend () -> T): Loaded<T> {
    val state = remember(*keys) { Loaded<T>() }
    LaunchedEffect(state, state.trigger) {
        state.loading = true
        try {
            state.data = fetch()
            state.error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            state.error = e.message ?: "Something went wrong"
        } finally {
            state.loading = false
        }
    }
    return state
}

@Composable
fun <T> LoadedContent(state: Loaded<T>, what: String, content: @Composable (T) -> Unit) {
    val d = state.data
    when {
        d != null -> content(d)
        state.error != null -> ErrorState("Couldn’t load $what. ${state.error}") { state.reload() }
        else -> LoadingState()
    }
}
