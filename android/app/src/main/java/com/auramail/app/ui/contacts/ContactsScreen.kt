package com.auramail.app.ui.contacts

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Contacts
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sort
import androidx.compose.material.icons.outlined.StarOutline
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Address
import com.auramail.app.data.Contact
import com.auramail.app.data.scanSignaturePhones
import androidx.compose.material.icons.outlined.PhoneInTalk
import com.auramail.app.data.ContactsResponse
import com.auramail.app.data.contacts
import com.auramail.app.data.createContact
import com.auramail.app.data.deleteContact
import com.auramail.app.data.patchContact
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.fullDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.delay
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val SORTS = listOf("recent" to "Recent", "frequency" to "Most emails", "name" to "Name")

/** Contact book (web: features/contacts): search, domain/TLD facets, favourites, detail with notes. */
@Composable
fun ContactsScreen(vm: MainViewModel) {
    val c = Aura.colors
    var q by rememberSaveable { mutableStateOf("") }
    var domain by rememberSaveable { mutableStateOf<String?>(null) }
    var tld by rememberSaveable { mutableStateOf<String?>(null) }
    var favorite by rememberSaveable { mutableStateOf(false) }
    var sort by rememberSaveable { mutableStateOf("recent") }
    var data by remember { mutableStateOf<ContactsResponse?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var sheet by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<Contact?>(null) }

    LaunchedEffect(q, domain, tld, favorite, sort, reload) {
        if (data != null) delay(250)
        runCatching { vm.api.contacts(q.trim().ifBlank { null }, domain, tld, favorite, sort) }
            .onSuccess { data = it; error = null }.onFailure { error = it.message }
    }

    Column(Modifier.fillMaxSize()) {
        GlassTopBar("Contacts", subtitle = data?.let { "${it.total} contact${if (it.total == 1) "" else "s"}" }, nav = NavIcon.Menu, onNav = LocalOpenDrawer.current) {
            GlassIconButton(androidx.compose.material.icons.Icons.Outlined.PhoneInTalk, "Find phone numbers in signatures", {
                vm.launch("Couldn’t look for phone numbers") {
                    vm.toast("Looking through your email for phone numbers…")
                    val r = vm.api.scanSignaturePhones()
                    val updated = (r["updated"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.toIntOrNull() ?: 0
                    vm.toast(if (updated > 0) "Found numbers for $updated contact${if (updated == 1) "" else "s"}" else "No new phone numbers found")
                    reload++
                }
            })
            GlassIconButton(Icons.Outlined.PersonAdd, "Add contact", { sheet = "add" })
        }
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraTextField(q, { q = it }, placeholder = "Search name, email or domain", leading = Icons.Outlined.Search)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AuraChip("Favourites", favorite, { favorite = !favorite }, icon = Icons.Outlined.StarOutline)
                AuraChip("Sort: ${SORTS.first { it.first == sort }.second}", false, { sheet = "sort" }, icon = Icons.Outlined.Sort)
                AuraChip(domain ?: "Domain", domain != null, { if (domain != null) domain = null else sheet = "domain" }, icon = Icons.Outlined.Language)
                AuraChip(tld ?: "Country / TLD", tld != null, { if (tld != null) tld = null else sheet = "tld" }, icon = Icons.Outlined.Public)
            }
        }
        Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 8.dp).glass(corner = 24.dp)) {
            val d = data
            when {
                d == null && error != null -> ErrorState(error!!) { reload++ }
                d == null -> LoadingState()
                d.contacts.isEmpty() -> EmptyState(
                    Icons.Outlined.Contacts, if (q.isNotBlank() || domain != null || tld != null || favorite) "No contacts match" else "No contacts yet",
                    message = "People you email with appear here automatically. You can also add someone yourself.",
                    actionLabel = "Add contact", onAction = { sheet = "add" },
                )
                else -> LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                    items(d.contacts, key = { it.id }) { ct ->
                        Row(
                            Modifier.fillMaxWidth().pressable(label = ct.email, scaleDown = false) { open = ct }.padding(start = 14.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Avatar(Address(ct.name, ct.email), 40.dp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(ct.name.ifBlank { ct.email.substringBefore('@') }, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(ct.email + (ct.phones.firstOrNull()?.let { " · ${it.number}" } ?: ""), style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("${ct.receivedCount} received · ${ct.sentCount} sent · ${timeAgo(ct.lastSeenAt)}", style = MaterialTheme.typography.labelSmall, color = c.text3)
                            }
                            PlainIconButton(if (ct.isFavorite) Icons.Filled.Star else Icons.Outlined.StarOutline, if (ct.isFavorite) "Remove from favourites" else "Add to favourites", {
                                data = d.copy(contacts = d.contacts.map { if (it.id == ct.id) it.copy(isFavorite = !ct.isFavorite) else it })
                                vm.launch("Couldn’t update the contact") { vm.api.patchContact(ct.id, buildJsonObject { put("isFavorite", !ct.isFavorite) }) }
                            }, tint = if (ct.isFavorite) c.star else c.text3)
                        }
                        Hairline(start = 66.dp)
                    }
                }
            }
        }
    }

    when (sheet) {
        "sort" -> FacetSheet("Sort by", SORTS.map { Triple(it.first, it.second, 0) }, sort, { sheet = null }) { sort = it ?: "recent"; sheet = null }
        "domain" -> FacetSheet("Domain", data?.domains.orEmpty().mapNotNull { f -> f.domain?.let { Triple(it, it, f.count) } }, domain, { sheet = null }) { domain = it; sheet = null }
        "tld" -> FacetSheet("Country / TLD", data?.tlds.orEmpty().mapNotNull { f -> f.tld?.let { Triple(it, it, f.count) } }, tld, { sheet = null }) { tld = it; sheet = null }
        "add" -> AddContactSheet(vm, { sheet = null }) { reload++ }
    }
    open?.let { ct -> ContactSheet(vm, ct, { open = null }) { reload++ } }
}

@Composable
private fun FacetSheet(title: String, options: List<Triple<String, String, Int>>, selected: String?, onClose: () -> Unit, onPick: (String?) -> Unit) {
    val c = Aura.colors
    GlassSheet(onClose, title) {
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            if (options.isEmpty()) Text("Nothing to filter by yet.", Modifier.padding(16.dp), color = c.text2)
            options.forEachIndexed { i, (value, label, count) ->
                if (i > 0) Hairline()
                Row(Modifier.fillMaxWidth().pressable(label = label, scaleDown = false) { onPick(value) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = if (value == selected) FontWeight.SemiBold else FontWeight.Normal, color = if (value == selected) c.accentText else c.text)
                    if (count > 0) Text("$count", style = MaterialTheme.typography.labelLarge, color = c.text2)
                }
            }
        }
    }
}

@Composable
private fun AddContactSheet(vm: MainViewModel, onClose: () -> Unit, onDone: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    GlassSheet(onClose, "Add contact") {
        AuraTextField(email, { email = it }, label = "Email", placeholder = "name@example.com", keyboardType = KeyboardType.Email)
        AuraTextField(name, { name = it }, label = "Name (optional)")
        AuraTextField(notes, { notes = it }, label = "Notes (optional)", singleLine = false, minLines = 2)
        InlineError(error)
        AuraButton("Add contact", {
            if (!Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(email.trim())) { error = "Enter a valid email address"; return@AuraButton }
            busy = true; error = null
            vm.launch {
                try {
                    vm.api.createContact(email.trim(), name.trim(), notes.trim())
                    vm.toast("Contact added")
                    onDone(); onClose()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), loading = busy, icon = Icons.Outlined.PersonAdd)
    }
}

@Composable
private fun ContactSheet(vm: MainViewModel, ct: Contact, onClose: () -> Unit, onChanged: () -> Unit) {
    val c = Aura.colors
    var name by remember { mutableStateOf(ct.name) }
    var notes by remember { mutableStateOf(ct.notes) }
    var favorite by remember { mutableStateOf(ct.isFavorite) }
    var busy by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val dirty = name != ct.name || notes != ct.notes || favorite != ct.isFavorite
    GlassSheet(onClose) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Avatar(Address(ct.name, ct.email), 72.dp)
            Text(ct.name.ifBlank { ct.email.substringBefore('@') }, style = MaterialTheme.typography.titleLarge, color = c.text, textAlign = TextAlign.Center)
            Text(ct.email, style = MaterialTheme.typography.bodyMedium, color = c.text2)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (ct.source == "manual") AuraBadge("Added by you")
                ct.accountIds.mapNotNull { vm.account(it) }.forEach { a ->
                    Row(Modifier.clip(RoundedCornerShape(50)).background(c.fill).padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(parseHex(a.color)))
                        Text(" ${a.displayName.ifBlank { a.email }}", style = MaterialTheme.typography.labelMedium, color = c.text2)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton("Email", { onClose(); vm.navigate(Route.Compose(ComposeDraft(to = listOf(Address(ct.name, ct.email))))) }, Modifier.weight(1f), icon = Icons.Outlined.Email, small = true)
            AuraButton("View emails", { onClose(); vm.navigate(Route.Search("from:${ct.email}")) }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Search, small = true)
        }
        Row(Modifier.fillMaxWidth().glass(corner = 16.dp, shadow = false).padding(12.dp)) {
            Stat("Received", "${ct.receivedCount}", Modifier.weight(1f))
            Stat("Sent", "${ct.sentCount}", Modifier.weight(1f))
            Stat("First seen", if (ct.firstSeenAt > 0) fullDate(ct.firstSeenAt) else "—", Modifier.weight(1.3f))
            Stat("Last seen", if (ct.lastSeenAt > 0) timeAgo(ct.lastSeenAt) else "—", Modifier.weight(1.2f))
        }
        PhonesEditor(vm, ct.id, ct.phones, onChanged)
        AuraTextField(name, { name = it }, label = "Name")
        AuraTextField(notes, { notes = it }, label = "Notes", placeholder = "Anything to remember about this person", singleLine = false, minLines = 3)
        AuraChip(if (favorite) "Favourite" else "Add to favourites", favorite, { favorite = !favorite }, icon = Icons.Outlined.StarOutline)
        if (dirty) AuraButton("Save changes", {
            busy = true
            vm.launch("Couldn’t save the contact") {
                try {
                    vm.api.patchContact(ct.id, buildJsonObject { put("name", name.trim()); put("notes", notes); put("isFavorite", favorite) })
                    vm.toast("Contact saved")
                    onChanged(); onClose()
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), loading = busy)
        AuraButton("Delete contact", { confirmDelete = true }, Modifier.fillMaxWidth(), kind = ButtonKind.DangerGhost, icon = Icons.Outlined.Delete, small = true)
    }
    if (confirmDelete) ConfirmDialog("Delete ${ct.email}?", "The contact, notes and favourite are removed. It may reappear when you exchange mail again.", "Delete", danger = true,
        onDismiss = { confirmDelete = false },
        onConfirm = {
            confirmDelete = false
            vm.launch("Couldn’t delete the contact") { vm.api.deleteContact(ct.id); onChanged(); onClose() }
        })
}

@Composable
private fun Stat(label: String, value: String, modifier: Modifier) {
    val c = Aura.colors
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.titleSmall, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(label, style = MaterialTheme.typography.labelSmall, color = c.text2)
    }
}
