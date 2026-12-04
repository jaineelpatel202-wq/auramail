package com.auramail.app.ui.mail

import android.app.DatePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Assignment
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.WarningAmber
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.auramail.app.data.BriefingResponse
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.briefing
import com.auramail.app.data.briefingOffer
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.theme.Aura
import java.util.Calendar
import java.util.Locale

private val VISITS = listOf("Morning visit", "Lunch visit", "Tea visit", "Bedtime visit")
private val NOT_A_REQUEST = Regex("^\\s*(re|fw|fwd)\\s*:|awarded|cancel|withdrawn|no longer required|filled|closed", RegexOption.IGNORE_CASE)

/** Same test as shared/brokerage.ts looksLikeBriefingEmail, so the phone only asks the server about likely briefings. */
fun looksLikeBriefing(m: MessageDetail): Boolean {
    val addr = m.from.address.trim()
    if (!Regex("@leicester\\.gov\\.uk$", RegexOption.IGNORE_CASE).containsMatchIn(addr)) return false
    if (!addr.contains("brokerage", true) && !m.from.name.contains("brokerage", true)) return false
    if (NOT_A_REQUEST.containsMatchIn(m.subject)) return false
    val body = "${m.text ?: ""} ${m.snippet}"
    return body.contains("package briefing", true) || Regex("\\bLE\\d{1,2}\\s*\\d[A-Z]{2}\\b", RegexOption.IGNORE_CASE).containsMatchIn(m.subject)
}

private fun minutesText(min: Int?): String = when {
    min == null -> "?"
    min < 60 -> "$min mins"
    min % 60 == 0 -> "${min / 60} hour${if (min == 60) "" else "s"}"
    else -> "${min / 60}h ${min % 60}m"
}

private fun daysText(days: List<String>): String = when {
    days.isEmpty() -> "days not given"
    days.size == 7 -> "7 days a week"
    else -> days.joinToString(", ") { it.take(3) }
}

private fun iso(c: Calendar) = String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

/**
 * A council brokerage briefing, read, with its offer one tap away (web: features/mail/BriefingCard.tsx).
 * The person picks the start date and first visit; the offer opens as a reply to check and send. Nothing is sent here.
 */
@Composable
fun BriefingCard(vm: MainViewModel, m: MessageDetail) {
    val c = Aura.colors
    val ctx = LocalContext.current
    if (!remember(m.id) { looksLikeBriefing(m) }) return
    var data by remember(m.id) { mutableStateOf<BriefingResponse?>(null) }
    LaunchedEffect(m.id) { data = runCatching { vm.api.briefing(m.id) }.getOrNull() }
    val b = data?.briefing ?: return
    if (data?.isBriefing != true) return
    var start by remember(m.id) { mutableStateOf(Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 1) }) }
    var visit by remember(m.id) { mutableStateOf(b.calls.firstOrNull()?.visit ?: "Morning visit") }
    var afterAssessment by remember(m.id) { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxWidth().glass(corner = 20.dp).padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.AutoMirrored.Outlined.Assignment, null, Modifier.size(18.dp), tint = c.text2)
            Spacer(Modifier.width(8.dp))
            Text("Brokerage briefing", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, color = c.text)
            b.urgency?.let { AuraBadge(it, if (Regex("urgent|discharge", RegexOption.IGNORE_CASE).containsMatchIn(it)) Tone.Danger else Tone.Neutral) }
        }
        b.deadline?.let { Text("Reply by $it", style = MaterialTheme.typography.labelMedium, color = c.text2) }
        Text(
            "Care First ID ${b.reference ?: "?"} · ${b.postcode ?: "?"} · ${data?.company ?: "company?"}" + (b.carerGender?.let { " · $it" } ?: ""),
            style = MaterialTheme.typography.bodySmall, color = c.text2,
        )
        b.calls.forEach { call ->
            Text(
                "Call ${call.n}: ${call.window ?: call.band} · ${minutesText(call.minutes)} · ${call.carers ?: "?"} carer${if (call.carers == 1) "" else "s"} · ${daysText(call.days)}",
                style = MaterialTheme.typography.bodySmall, color = c.text,
            )
        }
        b.warnings.forEach { w ->
            Row(verticalAlignment = Alignment.Top) {
                Icon(Icons.Outlined.WarningAmber, null, Modifier.padding(top = 1.dp).size(15.dp), tint = c.warning)
                Spacer(Modifier.width(4.dp))
                Text(w, style = MaterialTheme.typography.bodySmall, color = c.warning)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            AuraChip("Start " + String.format(Locale.UK, "%1\$ta %1\$te %1\$tb", start), true, {
                DatePickerDialog(ctx, { _, y, mo, d -> start = Calendar.getInstance().apply { set(y, mo, d) } },
                    start.get(Calendar.YEAR), start.get(Calendar.MONTH), start.get(Calendar.DAY_OF_MONTH)).show()
            }, icon = Icons.Outlined.Event)
        }
        if (!afterAssessment) SelectField(VISITS.map { it to it }, visit, { visit = it }, label = "First visit")
        ToggleRow("After initial assessment", afterAssessment, { afterAssessment = it })
        AuraButton("Draft offer", {
            busy = true
            vm.launch("Couldn’t draft the offer") {
                try {
                    val html = vm.api.briefingOffer(m.id, iso(start), if (afterAssessment) null else visit, afterAssessment).html
                    vm.navigate(Route.Compose(replyDraft(vm, m, "reply").copy(initialHtml = html)))
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), icon = Icons.Outlined.EditNote, loading = busy, small = true)
        Text("The offer opens as a reply for you to check and send. Brokerage tell the family exactly what it says.", style = MaterialTheme.typography.labelSmall, color = c.text3)
    }
}
