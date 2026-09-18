package com.auramail.app

import com.auramail.app.data.AppJson
import com.auramail.app.data.DashAccount
import com.auramail.app.data.DashCategory
import com.auramail.app.data.DashDay
import com.auramail.app.data.DashDomain
import com.auramail.app.data.DashPrevious
import com.auramail.app.data.DashRange
import com.auramail.app.data.DashSender
import com.auramail.app.data.DashSenderDays
import com.auramail.app.data.DashTotals
import com.auramail.app.data.DashboardOverview
import com.auramail.app.ui.dashboard.currentWeekStart
import kotlinx.serialization.encodeToString
import java.time.LocalDate

object DashboardFixture {
    fun json(now: Long): String {
        val start = LocalDate.parse(currentWeekStart())
        val received = listOf(34, 41, 28, 52, 47, 12, 9)
        val sent = listOf(8, 12, 6, 14, 10, 2, 1)
        val senders = listOf(
            DashSender("maya@acme.co", "Maya Chen", "acme.co", 18, now - 3_600_000, listOf("a1")),
            DashSender("noreply@github.com", "GitHub", "github.com", 15, now - 7_200_000, listOf("a1", "a2")),
            DashSender("sam@studio.dev", "Sam Rivera", "studio.dev", 12, now - 20_000_000, listOf("a2")),
            DashSender("receipts@stripe.com", "Stripe", "stripe.com", 9, now - 40_000_000, listOf("a2")),
            DashSender("news@figma.com", "Figma", "figma.com", 7, now - 90_000_000, listOf("a1")),
            DashSender("priya@gmail.com", "Priya Nair", "gmail.com", 5, now - 120_000_000, listOf("a1")),
        )
        val d = DashboardOverview(
            range = DashRange(0, 0, ""),
            totals = DashTotals(received.sum(), sent.sum(), 37, 14, 42, 58, 2),
            previousTotals = DashPrevious(196, 61),
            byDay = received.indices.map { DashDay(start.plusDays(it.toLong()).toString(), received[it], sent[it]) },
            bySender = senders,
            byDomain = listOf(DashDomain("acme.co", 26), DashDomain("github.com", 15), DashDomain("studio.dev", 14), DashDomain("stripe.com", 9), DashDomain("gmail.com", 8)),
            byAccount = listOf(DashAccount("a1", "jaineel@gmail.com", "Personal", "#0a84ff", 141, 32, 21), DashAccount("a2", "jaineel@studio.dev", "Work", "#bf5af2", 82, 21, 16)),
            byCategory = listOf(DashCategory("primary", 88), DashCategory("work", 61), DashCategory("updates", 38), DashCategory("promotions", 22), DashCategory("finance", 14)),
            senderByDay = listOf(
                DashSenderDays("maya@acme.co", "Maya Chen", listOf(3, 4, 1, 5, 4, 1, 0)),
                DashSenderDays("noreply@github.com", "GitHub", listOf(2, 3, 2, 4, 3, 1, 0)),
                DashSenderDays("sam@studio.dev", "Sam Rivera", listOf(1, 2, 3, 2, 3, 0, 1)),
                DashSenderDays("receipts@stripe.com", "Stripe", listOf(0, 1, 2, 0, 5, 1, 0)),
                DashSenderDays("news@figma.com", "Figma", listOf(1, 0, 0, 3, 0, 2, 1)),
            ),
        )
        return AppJson.encodeToString(d)
    }
}
