package com.auramail.app.data

import kotlinx.serialization.Serializable

/** GET /api/dashboard/overview — mirrors DashboardOverview in shared/types.ts. */
@Serializable
data class DashboardOverview(
    val range: DashRange = DashRange(),
    val totals: DashTotals = DashTotals(),
    val previousTotals: DashPrevious = DashPrevious(),
    val byDay: List<DashDay> = emptyList(),
    val bySender: List<DashSender> = emptyList(),
    val byDomain: List<DashDomain> = emptyList(),
    val byAccount: List<DashAccount> = emptyList(),
    val byCategory: List<DashCategory> = emptyList(),
    val senderByDay: List<DashSenderDays> = emptyList(),
)

@Serializable
data class DashRange(val start: Long = 0, val end: Long = 0, val label: String = "")

@Serializable
data class DashTotals(
    val received: Int = 0,
    val sent: Int = 0,
    val unread: Int = 0,
    val spam: Int = 0,
    val withAttachments: Int = 0,
    val followUps: Int = 0,
    val accounts: Int = 0,
)

@Serializable
data class DashPrevious(val received: Int = 0, val sent: Int = 0)

@Serializable
data class DashDay(val date: String, val received: Int = 0, val sent: Int = 0)

@Serializable
data class DashSender(
    val address: String,
    val name: String = "",
    val domain: String = "",
    val count: Int = 0,
    val lastDate: Long = 0,
    val accountIds: List<String> = emptyList(),
)

@Serializable
data class DashDomain(val domain: String, val count: Int = 0)

@Serializable
data class DashAccount(
    val accountId: String,
    val email: String = "",
    val displayName: String = "",
    val color: String = "#0a84ff",
    val received: Int = 0,
    val sent: Int = 0,
    val unread: Int = 0,
)

@Serializable
data class DashCategory(val category: String, val count: Int = 0)

@Serializable
data class DashSenderDays(val address: String, val name: String = "", val counts: List<Int> = emptyList())

/** Dashboard filters (web: ?week=&account=&category=&sender=&domain=). `week` is the Monday, YYYY-MM-DD. */
data class DashboardFilters(
    val week: String,
    val accountId: String? = null,
    val category: String? = null,
    val sender: String? = null,
    val domain: String? = null,
) {
    val active: Boolean get() = accountId != null || category != null || sender != null || domain != null
}

suspend fun Api.dashboard(f: DashboardFilters, tzOffset: Int): DashboardOverview = get(
    "/dashboard/overview",
    mapOf(
        "weekStart" to f.week,
        "tzOffset" to tzOffset,
        "accountId" to f.accountId,
        "category" to f.category,
        "sender" to f.sender,
        "domain" to f.domain,
    ),
)
