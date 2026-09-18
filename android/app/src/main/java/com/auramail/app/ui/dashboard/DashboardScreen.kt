package com.auramail.app.ui.dashboard

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.TableChart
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auramail.app.data.Address
import com.auramail.app.data.DashboardFilters
import com.auramail.app.data.DashboardOverview
import com.auramail.app.data.dashboard
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/* ───────────── Weeks (Monday start, local calendar dates — web: dashboard/weeks.ts) ───────────── */

fun currentWeekStart(): String = LocalDate.now().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).toString()
fun shiftWeek(week: String, delta: Long): String = LocalDate.parse(week).plusWeeks(delta).toString()

/** Minutes, with the sign of JS `Date#getTimezoneOffset()` (UTC+2 → -120), at the start of the week (DST-safe). */
fun weekTzOffset(week: String): Int {
    val zone = ZoneId.systemDefault()
    val instant = LocalDate.parse(week).atStartOfDay(zone).toInstant()
    return -zone.rules.getOffset(instant).totalSeconds / 60
}

fun weekLabel(week: String): String {
    val s = LocalDate.parse(week)
    val e = s.plusDays(6)
    fun f(d: LocalDate, p: String) = d.format(DateTimeFormatter.ofPattern(p, Locale.getDefault()))
    return when {
        s.year != e.year -> "${f(s, "MMM d, yyyy")} – ${f(e, "MMM d, yyyy")}"
        s.month != e.month -> "${f(s, "MMM d")} – ${f(e, "MMM d, yyyy")}"
        else -> "${f(s, "MMM d")} – ${f(e, "d, yyyy")}"
    }
}

val CATEGORY_LABELS = linkedMapOf(
    "primary" to ("Primary" to "blue"), "work" to ("Work" to "indigo"), "finance" to ("Finance" to "emerald"),
    "social" to ("Social" to "pink"), "promotions" to ("Promotions" to "orange"), "updates" to ("Updates" to "cyan"),
    "travel" to ("Travel" to "teal"), "personal" to ("Personal" to "violet"), "forums" to ("Forums" to "amber"),
)

/** Chart series colours validated for both themes on the web (viz.css). */
private data class Viz(val received: Color, val sent: Color, val grid: Color, val heat: List<Pair<Color, Color>>)

@Composable
private fun viz(): Viz {
    val dark = Aura.colors.dark
    return if (dark) Viz(
        Color(0xFF3987E5), Color(0xFFD95926), Color(0x14FFFFFF),
        listOf(Color(0xFF15315A) to Color(0xFFF6F7F9), Color(0xFF184F95) to Color(0xFFF6F7F9), Color(0xFF256ABF) to Color.White, Color(0xFF3987E5) to Color(0xFF07080C), Color(0xFF86B6EF) to Color(0xFF07080C)),
    ) else Viz(
        Color(0xFF2A78D6), Color(0xFFD95926), Color(0x140F172A),
        listOf(Color(0xFFCDE2FB) to Color(0xFF0A0C10), Color(0xFF9EC5F4) to Color(0xFF0A0C10), Color(0xFF6DA7EC) to Color(0xFF0A0C10), Color(0xFF2A78D6) to Color.White, Color(0xFF1C5CAB) to Color.White),
    )
}

/* ───────────── Screen ───────────── */

@Composable
fun DashboardScreen(vm: MainViewModel) {
    val c = Aura.colors
    val initial = remember { DashboardFilters(currentWeekStart()) }
    val filters = vm.dashboardFilters ?: initial
    var data by remember { mutableStateOf<DashboardOverview?>(null) }
    var options by remember { mutableStateOf<DashboardOverview?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var reload by remember { mutableStateOf(0) }
    var picker by remember { mutableStateOf<String?>(null) }
    fun update(f: DashboardFilters) {
        vm.dashboardFilters = f
    }

    LaunchedEffect(filters, reload) {
        if (vm.accounts.isEmpty()) {
            loading = false
            return@LaunchedEffect
        }
        loading = true
        try {
            val d = vm.api.dashboard(filters, weekTzOffset(filters.week))
            data = d
            error = null
            // Sender/domain pickers must not collapse to the active selection: read the same week without those two filters.
            options = if (filters.sender != null || filters.domain != null) {
                runCatching { vm.api.dashboard(filters.copy(sender = null, domain = null), weekTzOffset(filters.week)) }.getOrNull() ?: d
            } else d
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Couldn't load the overview"
        } finally {
            loading = false
        }
    }

    val d = data
    val accountCount = d?.totals?.accounts?.takeIf { it > 0 } ?: vm.accounts.size
    Column(Modifier.fillMaxSize()) {
        GlassTopBar(
            "Weekly overview",
            subtitle = (if (filters.accountId != null) "One account" else "All $accountCount linked account${if (accountCount == 1) "" else "s"}") + " · " + (d?.range?.label?.takeIf { it.isNotBlank() } ?: weekLabel(filters.week)),
            nav = NavIcon.Menu,
            onNav = LocalOpenDrawer.current,
        )
        if (vm.accounts.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(14.dp)) {
                Column(Modifier.fillMaxWidth().glass(corner = 24.dp)) {
                    EmptyState(
                        Icons.Outlined.Dashboard, "Your weekly overview lives here",
                        message = "Link an email account and AuraMail will chart who writes to you, when, and how your inboxes are doing — across every account at once.",
                        actionLabel = "Link an email account",
                        onAction = { vm.openArea(Route.Settings); vm.navigate(Route.Section(SettingsId.Accounts)); vm.navigate(Route.AccountWizard) },
                    )
                }
            }
            return@Column
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            WeekNavigator(filters.week) { update(filters.copy(week = it)) }
            FilterBar(vm, filters, { picker = it }, ::update)
            when {
                d == null && error != null -> Box(Modifier.glass(corner = 22.dp)) { ErrorState(error!!) { reload++ } }
                d == null -> LoadingState(label = "Crunching your week…")
                else -> Column(Modifier.graphicsLayer { alpha = if (loading) 0.55f else 1f }, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    KpiTiles(d)
                    ActivityCard(d)
                    AccountCard(vm, d, filters.accountId) { update(filters.copy(accountId = it)) }
                    SenderRankingCard(d, filters.sender) { update(filters.copy(sender = it)) }
                    HeatmapCard(d, filters.week, filters.sender) { update(filters.copy(sender = it)) }
                    CategoryCard(d, filters.category) { update(filters.copy(category = it)) }
                    DomainCard(d, filters.domain) { update(filters.copy(domain = it)) }
                    SendersCard(vm, d) { update(filters.copy(sender = it)) }
                }
            }
        }
    }

    when (picker) {
        "account" -> PickerSheet("Account", listOf<Pair<String?, String>>(null to "All accounts") + vm.accounts.map { it.id to it.title }, filters.accountId, onDismiss = { picker = null }) {
            update(filters.copy(accountId = it)); picker = null
        }
        "category" -> PickerSheet("Category", listOf<Pair<String?, String>>(null to "All categories") + CATEGORY_LABELS.map { (k, v) -> k to v.first }, filters.category, onDismiss = { picker = null }) {
            update(filters.copy(category = it)); picker = null
        }
        "sender" -> PickerSheet(
            "Sender", listOf<Pair<String?, String>>(null to "Any sender") + (options ?: d)?.bySender.orEmpty().map { it.address to (if (it.name.isNotBlank()) "${it.name} · ${it.address}" else it.address) + "  (${it.count})" },
            filters.sender, searchable = true, customPlaceholder = "Name or email address", onDismiss = { picker = null },
        ) { update(filters.copy(sender = it)); picker = null }
        "domain" -> PickerSheet(
            "Domain", listOf<Pair<String?, String>>(null to "Any domain") + (options ?: d)?.byDomain.orEmpty().map { it.domain to "${it.domain}  (${it.count})" },
            filters.domain, searchable = true, customPlaceholder = "e.g. acme-corp.com", onDismiss = { picker = null },
        ) { update(filters.copy(domain = it)); picker = null }
    }
}

@Composable
private fun WeekNavigator(week: String, onChange: (String) -> Unit) {
    val c = Aura.colors
    val isCurrent = week == currentWeekStart()
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.weight(1f).glass(corner = 16.dp).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            PlainIconButton(Icons.Outlined.ChevronLeft, "Previous week", { onChange(shiftWeek(week, -1)) }, size = 38.dp, tint = c.text)
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.CalendarMonth, null, Modifier.size(17.dp), tint = c.accentText)
                Spacer(Modifier.width(7.dp))
                Text(weekLabel(week), style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1)
            }
            PlainIconButton(Icons.Outlined.ChevronRight, "Next week", { onChange(shiftWeek(week, 1)) }, size = 38.dp, tint = c.text, enabled = !isCurrent)
        }
        AuraButton("This week", { onChange(currentWeekStart()) }, kind = if (isCurrent) ButtonKind.Ghost else ButtonKind.Secondary, enabled = !isCurrent, small = true)
    }
}

@Composable
private fun FilterBar(vm: MainViewModel, f: DashboardFilters, open: (String) -> Unit, update: (DashboardFilters) -> Unit) {
    val c = Aura.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val acct = vm.account(f.accountId)
            FilterButton(Icons.Outlined.Email, acct?.title ?: "All accounts", f.accountId != null, acct?.color?.let { parseHex(it) }) { open("account") }
            FilterButton(Icons.Outlined.Sell, f.category?.let { CATEGORY_LABELS[it]?.first } ?: "All categories", f.category != null) { open("category") }
            FilterButton(Icons.Outlined.AlternateEmail, f.sender ?: "Any sender", f.sender != null) { open("sender") }
            FilterButton(Icons.Outlined.Language, f.domain ?: "Any domain", f.domain != null) { open("domain") }
        }
        if (f.active) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Filtered view", Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = c.text2)
                AuraButton("Clear all", { update(f.copy(accountId = null, category = null, sender = null, domain = null)) }, kind = ButtonKind.Ghost, small = true, icon = Icons.Outlined.Close)
            }
        }
    }
}

@Composable
private fun FilterButton(icon: ImageVector, label: String, active: Boolean, dot: Color? = null, onClick: () -> Unit) {
    val c = Aura.colors
    Row(
        Modifier.clip(RoundedCornerShape(50)).background(if (active) c.accentSoft else c.glassStrong)
            .border(if (active) 1.2.dp else 0.8.dp, if (active) c.accent else c.inputBorder, RoundedCornerShape(50))
            .pressable(label = label, onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot != null) Box(Modifier.size(9.dp).clip(CircleShape).background(dot)) else Icon(icon, null, Modifier.size(16.dp), tint = if (active) c.accentText else c.text2)
        Spacer(Modifier.width(6.dp))
        Text(label, Modifier.widthIn(max = 180.dp), style = MaterialTheme.typography.labelLarge, color = if (active) c.accentText else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Icon(Icons.Outlined.ExpandMore, null, Modifier.size(16.dp), tint = c.text2)
    }
}

/** Searchable single-choice sheet; optional free-text entry for sender/domain. */
@Composable
private fun PickerSheet(
    title: String,
    options: List<Pair<String?, String>>,
    selected: String?,
    searchable: Boolean = false,
    customPlaceholder: String? = null,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
) {
    val c = Aura.colors
    var q by remember { mutableStateOf("") }
    GlassSheet(onDismiss, title) {
        if (searchable) AuraTextField(q, { q = it }, placeholder = customPlaceholder, leading = Icons.Outlined.Search)
        val shown = options.filter { q.isBlank() || it.second.contains(q.trim(), true) }
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            if (searchable && q.isNotBlank() && options.none { it.first.equals(q.trim(), true) }) {
                Row(Modifier.fillMaxWidth().pressable(label = "Use", scaleDown = false) { onPick(q.trim().lowercase()) }.padding(16.dp)) {
                    Text("Use “${q.trim()}”", color = c.accentText, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                }
                Hairline()
            }
            shown.forEachIndexed { i, (value, label) ->
                if (i > 0) Hairline()
                Row(Modifier.fillMaxWidth().pressable(label = label, scaleDown = false) { onPick(value) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = c.text, fontWeight = if (value == selected) FontWeight.SemiBold else FontWeight.Normal, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (value == selected) Icon(Icons.Outlined.Check, null, tint = c.accentText)
                }
            }
        }
    }
}

/* ───────────── Cards ───────────── */

@Composable
private fun ChartCard(title: String, description: String?, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aura.colors
    Column(Modifier.fillMaxWidth().glass(corner = 22.dp).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium, color = c.text)
                if (description != null) Text(description, style = MaterialTheme.typography.bodySmall, color = c.text2)
            }
            action?.invoke()
        }
        content()
    }
}

@Composable
private fun CardEmpty(text: String) {
    Text(text, Modifier.fillMaxWidth().padding(vertical = 18.dp), style = MaterialTheme.typography.bodyMedium, color = c2(), textAlign = TextAlign.Center)
}

@Composable
private fun c2() = Aura.colors.text2

private fun compact(n: Int): String = when {
    n < 10_000 -> String.format(Locale.getDefault(), "%,d", n)
    n < 1_000_000 -> String.format(Locale.getDefault(), "%.1fK", n / 1000.0)
    else -> String.format(Locale.getDefault(), "%.1fM", n / 1_000_000.0)
}

@Composable
private fun KpiTiles(d: DashboardOverview) {
    val t = d.totals
    val v = viz()
    fun pct(n: Int) = if (t.received > 0) (n * 100.0 / t.received).roundToInt() else 0
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KpiTile(Icons.Outlined.Inbox, "Received", t.received, Modifier.weight(1f), highlight = true, spark = d.byDay.map { it.received } to v.received) { Delta(t.received, d.previousTotals.received) }
            KpiTile(Icons.AutoMirrored.Outlined.Send, "Sent", t.sent, Modifier.weight(1f), spark = d.byDay.map { it.sent } to v.sent) { Delta(t.sent, d.previousTotals.sent) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KpiTile(Icons.Outlined.MarkEmailUnread, "Unread", t.unread, Modifier.weight(1f)) { Foot(if (t.received > 0) "${pct(t.unread)}% of received" else "Nothing waiting") }
            KpiTile(Icons.AutoMirrored.Outlined.Reply, "Follow-ups", t.followUps, Modifier.weight(1f)) { Foot("Replies in ongoing threads") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KpiTile(Icons.Outlined.Attachment, "With attachments", t.withAttachments, Modifier.weight(1f)) { Foot(if (t.received > 0) "${pct(t.withAttachments)}% of received" else "No files this week") }
            KpiTile(Icons.Outlined.Shield, "Spam blocked", t.spam, Modifier.weight(1f)) { Foot("Kept out of your inbox") }
        }
    }
}

@Composable
private fun Foot(text: String) = Text(text, style = MaterialTheme.typography.labelMedium, color = Aura.colors.text2, maxLines = 2)

@Composable
private fun Delta(current: Int, previous: Int) {
    val c = Aura.colors
    when {
        previous == 0 && current == 0 -> Foot("No mail last week either")
        previous == 0 -> Foot("New activity vs last week")
        else -> {
            val pct = ((current - previous) * 100.0 / previous).roundToInt()
            val color = if (pct > 0) c.success else if (pct < 0) c.danger else c.text2
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (pct > 0) Icons.Outlined.ArrowUpward else if (pct < 0) Icons.Outlined.ArrowDownward else Icons.Outlined.Remove, null, Modifier.size(14.dp), tint = color)
                Text("${abs(pct)}%", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = color)
                Spacer(Modifier.width(4.dp))
                Foot("vs last week")
            }
        }
    }
}

@Composable
private fun KpiTile(icon: ImageVector, label: String, value: Int, modifier: Modifier, highlight: Boolean = false, spark: Pair<List<Int>, Color>? = null, footer: @Composable () -> Unit) {
    val c = Aura.colors
    Column(
        modifier.glass(corner = 20.dp, strong = highlight)
            .then(if (highlight) Modifier.background(Brush.linearGradient(listOf(c.accent.copy(alpha = 0.10f), Color.Transparent))) else Modifier)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(24.dp).clip(RoundedCornerShape(7.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
                Icon(icon, null, Modifier.size(15.dp), tint = c.accentText)
            }
            Spacer(Modifier.width(8.dp))
            Text(label, style = MaterialTheme.typography.labelLarge, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Row(verticalAlignment = Alignment.Bottom) {
            Text(compact(value), Modifier.weight(1f), style = MaterialTheme.typography.headlineMedium, color = c.text)
            if (spark != null) Sparkline(spark.first, spark.second)
        }
        footer()
    }
}

@Composable
private fun Sparkline(values: List<Int>, color: Color) {
    if (values.size < 2) return
    val ring = if (Aura.colors.dark) Color(0xFF20222C) else Color.White
    Canvas(Modifier.size(64.dp, 28.dp)) {
        val mx = max(1, values.max()).toFloat()
        val pts = values.mapIndexed { i, v -> Offset(i / (values.size - 1f) * size.width, size.height - 3f - v / mx * (size.height - 6f)) }
        val line = Path().apply { pts.forEachIndexed { i, p -> if (i == 0) moveTo(p.x, p.y) else lineTo(p.x, p.y) } }
        val area = Path().apply { addPath(line); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
        drawPath(area, color.copy(alpha = 0.12f))
        drawPath(line, color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(ring, 4.dp.toPx(), pts.last())
        drawCircle(color, 2.8.dp.toPx(), pts.last())
    }
}

@Composable
private fun ActivityCard(d: DashboardOverview) {
    val c = Aura.colors
    val v = viz()
    var view by remember { mutableStateOf("chart") }
    val rows = d.byDay.map { runCatching { LocalDate.parse(it.date) }.getOrNull() to it }
    val empty = rows.all { it.second.received == 0 && it.second.sent == 0 }
    ChartCard("Daily activity", "Emails received and sent each day", action = {
        Box(Modifier.width(150.dp)) {
            SegmentedControl(listOf("chart" to "Chart", "table" to "Table"), view, { view = it }, icons = listOf(Icons.Outlined.BarChart, Icons.Outlined.TableChart), small = true)
        }
    }) {
        if (view == "table") {
            Column {
                Row(Modifier.padding(vertical = 6.dp)) {
                    Text("Day", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = c.text2)
                    Text("Received", Modifier.width(80.dp), style = MaterialTheme.typography.labelLarge, color = c.text2, textAlign = TextAlign.End)
                    Text("Sent", Modifier.width(64.dp), style = MaterialTheme.typography.labelLarge, color = c.text2, textAlign = TextAlign.End)
                }
                rows.forEach { (date, r) ->
                    Hairline(start = 0.dp)
                    Row(Modifier.padding(vertical = 8.dp)) {
                        Text(date?.format(DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.getDefault())) ?: r.date, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = c.text)
                        Text("${r.received}", Modifier.width(80.dp), style = MaterialTheme.typography.bodyMedium, color = c.text, textAlign = TextAlign.End)
                        Text("${r.sent}", Modifier.width(64.dp), style = MaterialTheme.typography.bodyMedium, color = c.text, textAlign = TextAlign.End)
                    }
                }
                Hairline(start = 0.dp)
                Row(Modifier.padding(vertical = 8.dp)) {
                    Text("Total", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
                    Text("${d.totals.received}", Modifier.width(80.dp), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text, textAlign = TextAlign.End)
                    Text("${d.totals.sent}", Modifier.width(64.dp), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text, textAlign = TextAlign.End)
                }
            }
            return@ChartCard
        }
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Legend(v.received, "Received", d.totals.received)
            Legend(v.sent, "Sent", d.totals.sent)
        }
        if (empty) {
            CardEmpty("No emails this week for the current filters.")
            return@ChartCard
        }
        val measurer = rememberTextMeasurer()
        val labelStyle = TextStyle(color = c.text2, fontSize = 11.sp)
        val still = Aura.reduceMotion
        val progress = remember(d) { Animatable(if (still) 1f else 0f) }
        LaunchedEffect(d) { progress.animateTo(1f, tween(700)) }
        val dayLabels = rows.map { (date, r) -> date?.format(DateTimeFormatter.ofPattern("EEE", Locale.getDefault())) ?: r.date.takeLast(2) }
        Canvas(Modifier.fillMaxWidth().height(200.dp)) {
            val left = 34.dp.toPx()
            val bottom = 22.dp.toPx()
            val w = size.width - left - 6.dp.toPx()
            val h = size.height - bottom - 6.dp.toPx()
            val maxV = max(1, rows.maxOf { max(it.second.received, it.second.sent) })
            val step = niceStep(maxV)
            val top = (ceil(maxV / step.toDouble()) * step).toInt().coerceAtLeast(step)
            var gv = 0
            while (gv <= top) {
                val y = 6.dp.toPx() + h - gv / top.toFloat() * h
                drawLine(v.grid, Offset(left, y), Offset(left + w, y), 1f)
                drawAxisLabel(measurer, "$gv", labelStyle, Offset(0f, y), right = left - 6.dp.toPx())
                gv += step
            }
            fun series(values: List<Int>, color: Color) {
                val pts = values.mapIndexed { i, value ->
                    Offset(left + (if (values.size == 1) 0.5f else i / (values.size - 1f)) * w, 6.dp.toPx() + h - value / top.toFloat() * h * progress.value)
                }
                val line = smooth(pts)
                val area = Path().apply { addPath(line); lineTo(pts.last().x, 6.dp.toPx() + h); lineTo(pts.first().x, 6.dp.toPx() + h); close() }
                drawPath(area, Brush.verticalGradient(listOf(color.copy(alpha = 0.18f), color.copy(alpha = 0.02f)), startY = 6.dp.toPx(), endY = 6.dp.toPx() + h))
                drawPath(line, color, style = Stroke(2.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                pts.forEach { drawCircle(color, 2.6.dp.toPx(), it) }
            }
            series(rows.map { it.second.received }, v.received)
            series(rows.map { it.second.sent }, v.sent)
            dayLabels.forEachIndexed { i, label ->
                val x = left + (if (dayLabels.size == 1) 0.5f else i / (dayLabels.size - 1f)) * w
                val m = measurer.measure(label, labelStyle)
                drawText(m, topLeft = Offset((x - m.size.width / 2f).coerceIn(0f, size.width - m.size.width), size.height - m.size.height))
            }
        }
    }
}

private fun niceStep(max: Int): Int {
    val raw = max / 4.0
    val steps = listOf(1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000)
    return steps.firstOrNull { it >= raw } ?: ceil(raw).toInt()
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawAxisLabel(measurer: TextMeasurer, text: String, style: TextStyle, at: Offset, right: Float) {
    val m = measurer.measure(text, style)
    drawText(m, topLeft = Offset(right - m.size.width, at.y - m.size.height / 2f))
}

/** Monotone-ish smoothing: horizontal cubic control points between neighbours. */
private fun smooth(pts: List<Offset>): Path = Path().apply {
    if (pts.isEmpty()) return@apply
    moveTo(pts[0].x, pts[0].y)
    for (i in 1 until pts.size) {
        val a = pts[i - 1]
        val b = pts[i]
        val mx = (a.x + b.x) / 2f
        cubicTo(mx, a.y, mx, b.y, b.x, b.y)
    }
}

@Composable
private fun Legend(color: Color, label: String, total: Int) {
    val c = Aura.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(color))
        Spacer(Modifier.width(6.dp))
        Text(label, style = MaterialTheme.typography.labelLarge, color = c.text2)
        Spacer(Modifier.width(6.dp))
        Text("$total", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = c.text)
    }
}

@Composable
private fun Bar(fraction: Float, color: Color, modifier: Modifier = Modifier, faded: Boolean = false) {
    val c = Aura.colors
    val anim = remember(fraction) { Animatable(0f) }
    val reduce = Aura.reduceMotion
    LaunchedEffect(fraction) { if (reduce) anim.snapTo(fraction) else anim.animateTo(fraction, tween(600)) }
    Box(modifier.height(10.dp).clip(RoundedCornerShape(5.dp)).background(c.fill)) {
        Box(Modifier.fillMaxWidth(anim.value.coerceIn(0.02f, 1f)).height(10.dp).clip(RoundedCornerShape(5.dp)).background(color.copy(alpha = if (faded) 0.35f else 1f)))
    }
}

@Composable
private fun AccountCard(vm: MainViewModel, d: DashboardOverview, selected: String?, onSelect: (String?) -> Unit) {
    val c = Aura.colors
    val v = viz()
    val accounts = d.byAccount.sortedByDescending { it.received }
    val total = accounts.sumOf { it.received }
    val maxBoth = max(1, accounts.maxOfOrNull { max(it.received, it.sent) } ?: 1)
    ChartCard("By account", "Share of received mail per linked account") {
        if (accounts.isEmpty()) {
            CardEmpty("No accounts in this view."); return@ChartCard
        }
        if (total > 0 && accounts.size > 1) {
            Row(Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                accounts.filter { it.received > 0 }.forEach { a ->
                    Box(Modifier.weight(a.received.toFloat()).height(12.dp).background(parseHex(a.color).copy(alpha = if (selected != null && selected != a.accountId) 0.35f else 1f)))
                }
            }
        }
        accounts.forEachIndexed { i, a ->
            if (i > 0) Hairline(start = 0.dp)
            val isSel = selected == a.accountId
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (isSel) c.accentSoft else Color.Transparent)
                    .pressable(label = a.email, scaleDown = false) { onSelect(if (isSel) null else a.accountId) }.padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).clip(CircleShape).background(parseHex(a.color)))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(a.displayName.ifBlank { a.email }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (a.displayName.isNotBlank()) Text(a.email, style = MaterialTheme.typography.labelMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text("${if (total > 0) (a.received * 100.0 / total).roundToInt() else 0}%", style = MaterialTheme.typography.titleSmall, color = c.text)
                }
                MiniStat("Received", a.received, a.received / maxBoth.toFloat(), v.received)
                MiniStat("Sent", a.sent, a.sent / maxBoth.toFloat(), v.sent)
                Text("Unread ${a.unread}", style = MaterialTheme.typography.labelMedium, color = c.text2)
            }
        }
    }
}

@Composable
private fun MiniStat(label: String, value: Int, fraction: Float, color: Color) {
    val c = Aura.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(70.dp), style = MaterialTheme.typography.labelMedium, color = c.text2)
        Bar(fraction, color, Modifier.weight(1f))
        Text("$value", Modifier.width(44.dp), style = MaterialTheme.typography.labelLarge, color = c.text, textAlign = TextAlign.End)
    }
}

@Composable
private fun SenderRankingCard(d: DashboardOverview, selected: String?, onSelect: (String?) -> Unit) {
    val c = Aura.colors
    val v = viz()
    val senders = d.bySender.take(10)
    val mx = max(1, senders.maxOfOrNull { it.count } ?: 1)
    ChartCard("Emails received by sender", if (selected != null) "Tap the highlighted sender again to clear the filter" else "Top senders this week · tap one to filter the dashboard") {
        if (senders.isEmpty()) {
            CardEmpty("No received emails match these filters."); return@ChartCard
        }
        senders.forEachIndexed { i, s ->
            val isSel = selected.equals(s.address, true)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (isSel) c.accentSoft else Color.Transparent)
                    .pressable(label = s.address, scaleDown = false) { onSelect(if (isSel) null else s.address) }.padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("${i + 1}", Modifier.width(18.dp), style = MaterialTheme.typography.labelMedium, color = c.text3)
                Avatar(Address(s.name, s.address), 26.dp)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.width(110.dp)) {
                    Text(s.name.ifBlank { s.address.substringBefore('@') }, style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(s.address, style = MaterialTheme.typography.labelSmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Spacer(Modifier.width(8.dp))
                Bar(s.count / mx.toFloat(), v.received, Modifier.weight(1f), faded = selected != null && !isSel)
                Text("${s.count}", Modifier.width(36.dp), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = c.text, textAlign = TextAlign.End)
            }
        }
    }
}

private fun heatBin(count: Int, max: Int): Int = when {
    count <= 0 -> 0
    max <= 5 -> minOf(5, count)
    else -> maxOf(1, minOf(5, ceil(count.toDouble() / max * 5).toInt()))
}

@Composable
private fun HeatmapCard(d: DashboardOverview, week: String, selected: String?, onSelect: (String?) -> Unit) {
    val c = Aura.colors
    val v = viz()
    val days = (if (d.byDay.size == 7) d.byDay.mapNotNull { runCatching { LocalDate.parse(it.date) }.getOrNull() } else null)
        ?: (0L..6L).map { LocalDate.parse(week).plusDays(it) }
    val rows = d.senderByDay
    val mx = rows.flatMap { it.counts }.maxOrNull() ?: 0
    ChartCard("Sender activity by day", "When your top senders reached you this week") {
        if (rows.isEmpty()) {
            CardEmpty("No sender activity to map yet."); return@ChartCard
        }
        Row {
            Spacer(Modifier.width(92.dp))
            days.forEach { day ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(day.format(DateTimeFormatter.ofPattern("EEEEE", Locale.getDefault())), style = MaterialTheme.typography.labelSmall, color = c.text2)
                    Text("${day.dayOfMonth}", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.text)
                }
            }
        }
        rows.forEach { r ->
            val who = r.name.ifBlank { r.address }
            val isSel = selected.equals(r.address, true)
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.graphicsLayer { alpha = if (selected != null && !isSel) 0.5f else 1f }) {
                Text(
                    who,
                    Modifier.width(92.dp).clip(RoundedCornerShape(8.dp)).pressable(label = who, scaleDown = false) { onSelect(if (isSel) null else r.address) }.padding(end = 6.dp, top = 4.dp, bottom = 4.dp),
                    style = MaterialTheme.typography.labelMedium, fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium,
                    color = if (isSel) c.accentText else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                r.counts.take(7).forEach { count ->
                    val level = heatBin(count, mx)
                    val (bg, ink) = if (level == 0) c.fill to c.text3 else v.heat[level - 1]
                    Box(Modifier.weight(1f).padding(2.dp).height(30.dp).clip(RoundedCornerShape(7.dp)).background(bg), contentAlignment = Alignment.Center) {
                        if (count > 0) Text("$count", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = ink)
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            Text("Fewer", style = MaterialTheme.typography.labelSmall, color = c.text2)
            v.heat.forEach { (bg, _) -> Box(Modifier.padding(horizontal = 2.dp).size(12.dp).clip(RoundedCornerShape(3.dp)).background(bg)) }
            Text("More", style = MaterialTheme.typography.labelSmall, color = c.text2)
        }
    }
}

@Composable
private fun RankList(items: List<Triple<String, String, Int>>, selected: String?, onSelect: (String?) -> Unit, badge: (String) -> String? = { null }) {
    val c = Aura.colors
    val v = viz()
    val mx = max(1, items.maxOfOrNull { it.third } ?: 1)
    val total = items.sumOf { it.third }
    items.forEach { (key, label, count) ->
        val isSel = selected == key
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (isSel) c.accentSoft else Color.Transparent)
                .pressable(label = label, scaleDown = false) { onSelect(if (isSel) null else key) }.padding(horizontal = 6.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(120.dp)) {
                val tone = badge(key)
                if (tone != null) AuraBadge(label, com.auramail.app.ui.design.Tone.Accent)
                else Text(label, style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Bar(count / mx.toFloat(), v.received, Modifier.weight(1f), faded = selected != null && !isSel)
            Column(Modifier.width(52.dp), horizontalAlignment = Alignment.End) {
                Text("$count", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = c.text)
                Text("${if (total > 0) (count * 100.0 / total).roundToInt() else 0}%", style = MaterialTheme.typography.labelSmall, color = c.text2)
            }
        }
    }
}

@Composable
private fun CategoryCard(d: DashboardOverview, selected: String?, onSelect: (String?) -> Unit) {
    val items = d.byCategory.filter { it.count > 0 }.sortedByDescending { it.count }.map { Triple(it.category, CATEGORY_LABELS[it.category]?.first ?: it.category, it.count) }
    ChartCard("By category", "How this week's mail was sorted") {
        if (items.isEmpty()) CardEmpty("No categorised mail this week.") else RankList(items, selected, onSelect, badge = { "category" })
    }
}

@Composable
private fun DomainCard(d: DashboardOverview, selected: String?, onSelect: (String?) -> Unit) {
    val items = d.byDomain.take(8).map { Triple(it.domain, it.domain, it.count) }
    ChartCard("Top domains", "Organisations writing to you most") {
        if (items.isEmpty()) CardEmpty("No domains yet this week.") else RankList(items, selected, onSelect)
    }
}

@Composable
private fun SendersCard(vm: MainViewModel, d: DashboardOverview, onFilterSender: (String) -> Unit) {
    val c = Aura.colors
    var q by remember { mutableStateOf("") }
    var sort by remember { mutableStateOf("count") }
    var limit by remember { mutableStateOf(25) }
    val needle = q.trim().lowercase()
    val rows = d.bySender.filter { needle.isEmpty() || it.address.lowercase().contains(needle) || it.name.lowercase().contains(needle) || it.domain.lowercase().contains(needle) }
        .let { list ->
            when (sort) {
                "name" -> list.sortedBy { it.name.ifBlank { it.address }.lowercase() }
                "recent" -> list.sortedByDescending { it.lastDate }
                else -> list.sortedWith(compareByDescending<com.auramail.app.data.DashSender> { it.count }.thenByDescending { it.lastDate })
            }
        }
    val mx = max(1, rows.maxOfOrNull { it.count } ?: 1)
    ChartCard("All senders this week", "${d.bySender.size} sender${if (d.bySender.size == 1) "" else "s"} · tap a row to see their emails") {
        AuraTextField(q, { q = it; limit = 25 }, placeholder = "Search senders", leading = Icons.Outlined.Search)
        SegmentedControl(listOf("count" to "Most emails", "recent" to "Recent", "name" to "Name"), sort, { sort = it }, small = true)
        if (rows.isEmpty()) {
            CardEmpty(if (q.isNotBlank()) "No senders match “$q”." else "No senders this week."); return@ChartCard
        }
        rows.take(limit).forEachIndexed { i, s ->
            if (i > 0) Hairline(start = 44.dp)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).pressable(label = s.address, scaleDown = false) { vm.navigate(Route.Search("from:${s.address}")) }.padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar(Address(s.name, s.address), 34.dp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(s.name.ifBlank { s.address.substringBefore('@') }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${s.address} · ${shortDate(s.lastDate)}", style = MaterialTheme.typography.labelSmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Bar(s.count / mx.toFloat(), viz().received, Modifier.weight(1f).padding(top = 4.dp))
                        Spacer(Modifier.width(8.dp))
                        s.accountIds.mapNotNull { vm.account(it) }.forEach { a -> Box(Modifier.padding(start = 2.dp).size(8.dp).clip(CircleShape).background(parseHex(a.color))) }
                    }
                }
                Text("${s.count}", Modifier.width(36.dp), style = MaterialTheme.typography.titleSmall, color = c.text, textAlign = TextAlign.End)
                PlainIconButton(Icons.Outlined.FilterAlt, "Filter dashboard by this sender", { onFilterSender(s.address) }, size = 36.dp, iconSize = 18.dp)
            }
        }
        if (rows.size > limit) {
            AuraButton("Show more (${rows.size - limit} remaining)", { limit += 50 }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, small = true)
        }
    }
}
