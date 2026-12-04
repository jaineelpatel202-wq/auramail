package com.auramail.app.ui.contacts

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Phone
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.auramail.app.data.ContactPhone
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.SignaturePhones
import com.auramail.app.data.addContactPhone
import com.auramail.app.data.setContactPhones
import com.auramail.app.data.signaturePhones
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura

private val PHONE_TYPES = listOf("mobile" to "Mobile", "work" to "Work", "other" to "Other")

fun phoneTypeLabel(type: String) = PHONE_TYPES.firstOrNull { it.first == type }?.second ?: "Phone"

/** Opens the phone's dialler with the number filled in (nothing is called until the user taps Call). */
fun dial(ctx: android.content.Context, number: String) {
    val digits = number.substringBefore(" ext").replace(Regex("[^+\\d]"), "")
    runCatching { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$digits")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/**
 * Reading pane: phone numbers found in the sender's signature, as chips. Tap to call; "+" saves a number to the
 * sender's contact (web: features/contacts/SenderPhones.tsx).
 */
@Composable
fun SenderPhones(vm: MainViewModel, m: MessageDetail) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var data by remember(m.id) { mutableStateOf<SignaturePhones?>(null) }
    LaunchedEffect(m.id) { data = runCatching { vm.api.signaturePhones(m.id) }.getOrNull() }
    val d = data ?: return
    if (d.phones.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Phone, null, Modifier.size(16.dp), tint = c.text2)
        d.phones.forEach { p ->
            Row(
                Modifier.clip(RoundedCornerShape(50)).background(c.glassStrong).border(0.8.dp, c.inputBorder, RoundedCornerShape(50))
                    .padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${phoneTypeLabel(p.type)} ${p.number}",
                    Modifier.pressable(label = "Call ${p.number}", scaleDown = false) { dial(ctx, p.number) }.padding(vertical = 7.dp),
                    style = MaterialTheme.typography.labelLarge, color = c.text,
                )
                if (p.saved) {
                    Icon(Icons.Outlined.Check, "Saved to contact", Modifier.padding(horizontal = 8.dp).size(16.dp), tint = c.success)
                } else {
                    PlainIconButton(Icons.Outlined.Add, "Save to contact", {
                        vm.launch("Couldn’t save the number") {
                            vm.api.addContactPhone(d.email, d.name, p.number, p.type)
                            data = d.copy(phones = d.phones.map { if (it.number == p.number) it.copy(saved = true) else it })
                            vm.toast("Saved to ${d.name.ifBlank { d.email }}")
                        }
                    }, size = 30.dp, iconSize = 17.dp, tint = c.accentText)
                }
            }
        }
    }
}

/** Contact detail: the contact's numbers (tap to call, × to remove) and a field to add one. Saves straight away. */
@Composable
fun PhonesEditor(vm: MainViewModel, contactId: String, initial: List<ContactPhone>, onChanged: () -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var phones by remember(contactId) { mutableStateOf(initial) }
    var number by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("mobile") }
    var busy by remember { mutableStateOf(false) }
    fun save(next: List<ContactPhone>) {
        val before = phones
        phones = next
        busy = true
        vm.launch("Couldn’t save the phone numbers") {
            try {
                phones = vm.api.setContactPhones(contactId, next).phones
                onChanged()
            } catch (e: Exception) {
                phones = before
                throw e
            } finally {
                busy = false
            }
        }
    }
    Column(Modifier.fillMaxWidth().glass(corner = 16.dp, shadow = false)) {
        Text("Phone", Modifier.padding(start = 14.dp, top = 12.dp, bottom = 4.dp), style = MaterialTheme.typography.labelLarge, color = c.text2)
        if (phones.isEmpty()) Text("No numbers yet. Numbers in this person’s email signature are added automatically.", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
        phones.forEachIndexed { i, p ->
            if (i > 0) Hairline()
            Row(
                Modifier.fillMaxWidth().pressable(label = "Call ${p.number}", scaleDown = false) { dial(ctx, p.number) }.padding(start = 14.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Call, null, Modifier.size(18.dp), tint = c.accentText)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(p.number, style = MaterialTheme.typography.bodyLarge, color = c.text)
                    Text(phoneTypeLabel(p.type) + if (p.source == "signature") " · from their signature" else "", style = MaterialTheme.typography.labelSmall, color = c.text2)
                }
                PlainIconButton(Icons.Outlined.Close, "Remove ${p.number}", { save(phones.filterIndexed { j, _ -> j != i }) }, size = 34.dp, iconSize = 18.dp, tint = c.text2)
            }
        }
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraTextField(number, { number = it }, placeholder = "Add a number", keyboardType = KeyboardType.Phone, leading = Icons.Outlined.Phone)
            if (number.isNotBlank()) {
                SegmentedControl(PHONE_TYPES, type, { type = it })
                AuraButton("Add number", {
                    val n = number.trim()
                    if (n.length < 3) return@AuraButton
                    save(phones + ContactPhone(number = n, type = type, source = "manual"))
                    number = ""
                }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.Add, small = true, loading = busy)
            }
        }
    }
}
