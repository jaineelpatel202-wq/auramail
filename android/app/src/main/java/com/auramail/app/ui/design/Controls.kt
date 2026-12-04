package com.auramail.app.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.ui.theme.Aura

/** Click with ripple plus a gentle spring press-scale (off when Reduce motion is on). */
@Composable
fun Modifier.pressable(
    enabled: Boolean = true,
    role: Role? = Role.Button,
    label: String? = null,
    scaleDown: Boolean = true,
    onClick: () -> Unit,
): Modifier {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val reduce = Aura.reduceMotion
    val scale by animateFloatAsState(if (pressed && scaleDown && !reduce) 0.96f else 1f, spring(stiffness = Spring.StiffnessMediumLow), label = "press")
    // Pressing tips the surface back slightly, as if pushed into the glass.
    val tilt by animateFloatAsState(if (pressed && scaleDown && !reduce) 7f else 0f, spring(stiffness = Spring.StiffnessMediumLow), label = "tilt")
    return this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
            rotationX = tilt
            cameraDistance = 14f * density
        }
        .clickable(source, ripple(), enabled, label, role, onClick)
}

enum class ButtonKind { Primary, Secondary, Ghost, Danger, DangerGhost }

@Composable
fun AuraButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Primary,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    loading: Boolean = false,
    small: Boolean = false,
) {
    val c = Aura.colors
    val shape = RoundedCornerShape(if (small) 11.dp else 14.dp)
    val active = enabled && !loading
    val (bg, fg) = when (kind) {
        ButtonKind.Primary -> Brush.verticalGradient(listOf(c.accent.copy(alpha = 0.92f).compositeOver(Color.White, 0.08f), c.accent)) to c.onAccent
        ButtonKind.Danger -> SolidColor(c.danger) to Color.White
        ButtonKind.Secondary -> SolidColor(c.glassStrong) to c.text
        ButtonKind.Ghost -> SolidColor(Color.Transparent) to c.accentText
        ButtonKind.DangerGhost -> SolidColor(Color.Transparent) to c.danger
    }
    val border = when (kind) {
        ButtonKind.Secondary -> BorderStroke(0.8.dp, c.inputBorder)
        ButtonKind.Primary -> BorderStroke(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = if (c.dark) 0.3f else 0.45f), Color.Black.copy(alpha = 0.12f))))
        else -> null
    }
    Row(
        modifier
            .then(if (kind == ButtonKind.Primary || kind == ButtonKind.Danger) Modifier.softShadow(if (small) 11.dp else 14.dp, (if (kind == ButtonKind.Danger) c.danger else c.accent).copy(alpha = if (active) 0.28f else 0f), spread = 10.dp, offsetY = 4.dp) else Modifier)
            .defaultMinSize(minHeight = if (small) 38.dp else 48.dp)
            .graphicsLayer { alpha = if (enabled) 1f else 0.45f }
            .clip(shape)
            .background(bg)
            // Glossy top half on solid buttons and a soft sheen on glass ones, so buttons look raised.
            .then(
                when (kind) {
                    ButtonKind.Primary, ButtonKind.Danger -> Modifier.background(Brush.verticalGradient(0f to Color.White.copy(alpha = 0.26f), 0.5f to Color.White.copy(alpha = 0.04f), 0.51f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.10f)))
                    ButtonKind.Secondary -> Modifier.background(glassSheen(c))
                    else -> Modifier
                },
            )
            .then(if (border != null) Modifier.border(border, shape) else Modifier)
            .pressable(enabled = active, label = text, onClick = onClick)
            .padding(horizontal = if (small) 14.dp else 18.dp, vertical = if (small) 8.dp else 12.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) {
            CircularProgressIndicator(Modifier.size(if (small) 16.dp else 18.dp), color = fg, strokeWidth = 2.dp)
            Spacer(Modifier.width(8.dp))
        } else if (icon != null) {
            Icon(icon, null, Modifier.size(if (small) 17.dp else 19.dp), tint = fg)
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text,
            style = if (small) MaterialTheme.typography.labelLarge else MaterialTheme.typography.titleSmall,
            color = fg,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private fun Color.compositeOver(other: Color, amount: Float) =
    Color(red + (other.red - red) * amount, green + (other.green - green) * amount, blue + (other.blue - blue) * amount, alpha)

@Composable
fun AuraSwitch(checked: Boolean, onChange: ((Boolean) -> Unit)?, enabled: Boolean = true) {
    val c = Aura.colors
    Switch(
        checked = checked,
        onCheckedChange = onChange,
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Color.White,
            checkedTrackColor = c.accent,
            checkedBorderColor = c.accent,
            uncheckedThumbColor = Color.White,
            uncheckedTrackColor = if (c.dark) Color(0xFF3A3F4B) else Color(0xFFD5D9E2),
            uncheckedBorderColor = Color.Transparent,
            disabledCheckedTrackColor = c.accent.copy(alpha = 0.4f),
            disabledUncheckedTrackColor = c.fillActive,
            disabledUncheckedBorderColor = Color.Transparent,
            disabledCheckedThumbColor = Color.White.copy(alpha = 0.9f),
            disabledUncheckedThumbColor = Color.White.copy(alpha = 0.8f),
        ),
    )
}

/** iOS-style segmented control with a sliding glass thumb. */
@Composable
fun <T> SegmentedControl(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    icons: List<ImageVector?>? = null,
    enabled: Boolean = true,
    small: Boolean = false,
) {
    val c = Aura.colors
    val index = options.indexOfFirst { it.first == selected }.coerceAtLeast(0)
    val height = if (small) 34.dp else 40.dp
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(height)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .clip(RoundedCornerShape(12.dp))
            .background(c.fillActive.copy(alpha = c.fillActive.alpha * 0.8f))
            .padding(3.dp),
    ) {
        val segment = maxWidth / options.size
        val x by animateDpAsState(segment * index, if (Aura.reduceMotion) spring(stiffness = Spring.StiffnessHigh) else spring(dampingRatio = 0.82f, stiffness = 520f), label = "seg")
        Box(
            Modifier
                .offset(x = x)
                .width(segment)
                .fillMaxHeight()
                .softShadow(9.dp, c.shadow.copy(alpha = c.shadow.alpha * 0.8f), spread = 5.dp, offsetY = 2.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(if (c.dark) Color(0xFF3B3F4C) else Color.White),
        )
        Row(Modifier.fillMaxWidth().fillMaxHeight()) {
            options.forEachIndexed { i, (value, label) ->
                val on = i == index
                val fg by animateColorAsState(if (on) c.text else c.text2, label = "segfg")
                Row(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(9.dp))
                        .clickable(enabled = enabled, role = Role.Tab, onClickLabel = label) { onSelect(value) },
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    icons?.getOrNull(i)?.let {
                        Icon(it, null, Modifier.size(16.dp), tint = fg)
                        Spacer(Modifier.width(5.dp))
                    }
                    Text(
                        label,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                        color = fg,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

enum class Tone { Accent, Neutral, Success, Warning, Danger, Info }

@Composable
fun toneColor(tone: Tone): Color {
    val c = Aura.colors
    return when (tone) {
        Tone.Accent -> c.accentText
        Tone.Neutral -> c.text2
        Tone.Success -> c.success
        Tone.Warning -> c.warning
        Tone.Danger -> c.danger
        Tone.Info -> c.info
    }
}

@Composable
fun AuraBadge(text: String, tone: Tone = Tone.Neutral, modifier: Modifier = Modifier) {
    val c = Aura.colors
    val fg = toneColor(tone)
    Text(
        text,
        modifier
            .clip(RoundedCornerShape(7.dp))
            .background(if (tone == Tone.Neutral) c.fillActive else fg.copy(alpha = if (c.dark) 0.2f else 0.12f))
            .padding(horizontal = 7.dp, vertical = 2.dp),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = if (tone == Tone.Neutral) c.text2 else fg,
        maxLines = 1,
    )
}

/** Selectable pill chip. */
@Composable
fun AuraChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    dot: Color? = null,
) {
    val c = Aura.colors
    val shape = RoundedCornerShape(50)
    Row(
        modifier
            .height(36.dp)
            .clip(shape)
            .background(if (selected) c.accent else c.glassStrong)
            .border(0.8.dp, if (selected) Color.Transparent else c.inputBorder, shape)
            .pressable(label = text, onClick = onClick)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot != null) {
            Box(Modifier.size(9.dp).clip(CircleShape).background(dot))
            Spacer(Modifier.width(7.dp))
        }
        if (icon != null) {
            Icon(if (selected) Icons.Outlined.Check else icon, null, Modifier.size(16.dp), tint = if (selected) c.onAccent else c.text2)
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge, color = if (selected) c.onAccent else c.text, maxLines = 1)
    }
}

/* ───────────── Text fields ───────────── */

@Composable
private fun FieldFrame(
    label: String?,
    hint: String?,
    error: String?,
    focused: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    trailing: @Composable (() -> Unit)?,
    leading: ImageVector?,
    field: @Composable (Modifier) -> Unit,
) {
    val c = Aura.colors
    val shape = RoundedCornerShape(13.dp)
    val borderColor by animateColorAsState(
        when {
            error != null -> c.danger
            focused -> c.accent
            else -> c.inputBorder
        },
        label = "fieldBorder",
    )
    Column(modifier.fillMaxWidth()) {
        if (label != null) {
            Text(label, Modifier.padding(start = 2.dp, bottom = 6.dp), style = MaterialTheme.typography.labelLarge, color = c.text2)
        }
        Row(
            Modifier
                .fillMaxWidth()
                .then(if (focused) Modifier.border(3.dp, c.accentSoft, RoundedCornerShape(15.dp)).padding(2.dp) else Modifier.padding(2.dp))
                .clip(shape)
                .background(if (enabled) c.inputBg else c.fill)
                // An inset well: a little shade under the top edge, so fields look pressed into the glass.
                .background(Brush.verticalGradient(0f to Color.Black.copy(alpha = if (c.dark) 0.22f else 0.06f), 0.3f to Color.Transparent))
                .border(if (focused) 1.4.dp else 0.8.dp, borderColor, shape)
                .heightIn(min = 48.dp)
                .padding(start = if (leading != null) 12.dp else 14.dp, end = if (trailing != null) 4.dp else 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (leading != null) {
                Icon(leading, null, Modifier.size(19.dp), tint = c.text3)
                Spacer(Modifier.width(10.dp))
            }
            field(Modifier.weight(1f).padding(vertical = 12.dp))
            trailing?.invoke()
        }
        when {
            error != null -> Text(error, Modifier.padding(start = 2.dp, top = 5.dp), style = MaterialTheme.typography.bodySmall, color = c.danger)
            hint != null -> Text(hint, Modifier.padding(start = 2.dp, top = 5.dp), style = MaterialTheme.typography.bodySmall, color = c.text3)
        }
    }
}

@Composable
fun AuraTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    placeholder: String? = null,
    hint: String? = null,
    error: String? = null,
    password: Boolean = false,
    singleLine: Boolean = true,
    minLines: Int = 1,
    maxLines: Int = if (singleLine) 1 else 12,
    keyboardType: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.None,
    imeAction: ImeAction = ImeAction.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    enabled: Boolean = true,
    leading: ImageVector? = null,
    mono: Boolean = false,
    trailing: @Composable (() -> Unit)? = null,
) {
    val c = Aura.colors
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    var reveal by remember { mutableStateOf(false) }
    val trail: (@Composable () -> Unit)? = if (password) {
        {
            PlainIconButton(
                if (reveal) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                if (reveal) "Hide" else "Show",
                { reveal = !reveal },
                size = 40.dp,
                iconSize = 19.dp,
                tint = c.text3,
            )
        }
    } else trailing
    FieldFrame(label, hint, error, focused, enabled, modifier, trail, leading) { m ->
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = m,
            enabled = enabled,
            singleLine = singleLine,
            minLines = minLines,
            maxLines = maxLines,
            textStyle = fieldStyle(mono, enabled),
            cursorBrush = SolidColor(c.accent),
            visualTransformation = if (password && !reveal) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(
                capitalization = capitalization,
                autoCorrectEnabled = !password && keyboardType == KeyboardType.Text && !mono,
                keyboardType = if (password) KeyboardType.Password else keyboardType,
                imeAction = imeAction,
            ),
            keyboardActions = keyboardActions,
            interactionSource = source,
            decorationBox = { inner ->
                Box {
                    if (value.isEmpty() && placeholder != null) Text(placeholder, style = fieldStyle(mono, enabled).copy(color = c.text3))
                    inner()
                }
            },
        )
    }
}

/** Selection-aware variant (used by editors that insert tags at the cursor). */
@Composable
fun AuraTextFieldValue(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    placeholder: String? = null,
    hint: String? = null,
    minLines: Int = 6,
    maxLines: Int = 18,
    mono: Boolean = true,
) {
    val c = Aura.colors
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    FieldFrame(label, hint, null, focused, true, modifier, null, null) { m ->
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = m,
            minLines = minLines,
            maxLines = maxLines,
            textStyle = fieldStyle(mono, true).copy(fontSize = 13.5.sp, lineHeight = 19.sp),
            cursorBrush = SolidColor(c.accent),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
            interactionSource = source,
            decorationBox = { inner ->
                Box {
                    if (value.text.isEmpty() && placeholder != null) Text(placeholder, style = fieldStyle(mono, true).copy(color = c.text3, fontSize = 13.5.sp))
                    inner()
                }
            },
        )
    }
}

@Composable
private fun fieldStyle(mono: Boolean, enabled: Boolean): TextStyle {
    val c = Aura.colors
    return MaterialTheme.typography.bodyLarge.copy(
        color = if (enabled) c.text else c.text2,
        fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
        fontSize = if (mono) 14.sp else 16.sp,
    )
}

/** A field-looking dropdown. */
@Composable
fun <T> SelectField(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    hint: String? = null,
    enabled: Boolean = true,
    placeholder: String = "Choose…",
    disabledOptions: Set<T> = emptySet(),
) {
    val c = Aura.colors
    var open by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.first == selected }?.second
    Box(modifier.fillMaxWidth()) {
        FieldFrame(label, hint, null, open, enabled, Modifier.clickable(enabled = enabled, role = Role.DropdownList) { open = true }, {
            Icon(Icons.Outlined.ExpandMore, null, Modifier.padding(end = 10.dp).size(20.dp), tint = c.text2)
        }, null) { m ->
            Text(
                current ?: placeholder,
                m,
                style = MaterialTheme.typography.bodyLarge,
                color = if (current == null) c.text3 else if (enabled) c.text else c.text2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(16.dp),
            containerColor = if (c.dark) Color(0xFF22252E) else Color.White,
            border = BorderStroke(0.8.dp, c.inputBorder),
            modifier = Modifier.heightIn(max = 420.dp),
        ) {
            options.forEach { (value, text) ->
                val disabled = value in disabledOptions
                DropdownMenuItem(
                    text = {
                        Text(
                            text,
                            style = MaterialTheme.typography.bodyLarge,
                            color = if (disabled) c.text3 else c.text,
                            fontWeight = if (value == selected) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    },
                    trailingIcon = if (value == selected) ({ Icon(Icons.Outlined.Check, null, tint = c.accentText) }) else null,
                    enabled = !disabled,
                    onClick = {
                        open = false
                        onSelect(value)
                    },
                )
            }
        }
    }
}

/** Numeric stepper: − value + */
@Composable
fun Stepper(value: Int, onChange: (Int) -> Unit, range: IntRange, step: Int = 1, format: (Int) -> String = { "$it" }, enabled: Boolean = true) {
    val c = Aura.colors
    Row(
        Modifier.clip(RoundedCornerShape(12.dp)).background(c.fillActive.copy(alpha = c.fillActive.alpha * 0.8f)).graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "−",
            Modifier.clickable(enabled && value > range.first) { onChange((value - step).coerceIn(range)) }.padding(horizontal = 14.dp, vertical = 6.dp),
            style = MaterialTheme.typography.titleMedium,
            color = if (value > range.first) c.text else c.text3,
        )
        Text(format(value), Modifier.width(64.dp), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge, color = c.text)
        Text(
            "+",
            Modifier.clickable(enabled && value < range.last) { onChange((value + step).coerceIn(range)) }.padding(horizontal = 14.dp, vertical = 6.dp),
            style = MaterialTheme.typography.titleMedium,
            color = if (value < range.last) c.text else c.text3,
        )
    }
}

/** Colour swatch radio. */
@Composable
fun Swatch(color: Color, selected: Boolean, label: String, onClick: () -> Unit, size: Dp = 32.dp) {
    Box(
        Modifier
            .size(size + 8.dp)
            .clip(CircleShape)
            .border(2.dp, if (selected) color else Color.Transparent, CircleShape)
            .padding(4.dp)
            .clip(CircleShape)
            .background(color)
            .pressable(label = label, role = Role.RadioButton, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) Icon(Icons.Outlined.Check, null, Modifier.size(size * 0.55f), tint = Color.White)
    }
}
