package com.auramail.app.ui.shell

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.auramail.app.ui.AppArea
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.IconTile
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.theme.Aura

/** Ask AI, Dashboard, Contacts, Notifications and Status have a home in the shell; their screens ship next. */
@Composable
fun PlaceholderScreen(vm: MainViewModel, area: AppArea) {
    val c = Aura.colors
    val (icon, tint) = areaTile(area)
    Column(Modifier.fillMaxSize()) {
        GlassTopBar(area.title, nav = NavIcon.Menu, onNav = LocalOpenDrawer.current)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            GlassCard(corner = 26.dp) {
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 36.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    IconTile(icon, tint, size = 72.dp)
                    Spacer(Modifier.height(20.dp))
                    Text(area.title, style = MaterialTheme.typography.headlineSmall, color = c.text)
                    Spacer(Modifier.height(8.dp))
                    AuraBadge("Coming in the next update", Tone.Accent)
                    Spacer(Modifier.height(14.dp))
                    Text(area.blurb, style = MaterialTheme.typography.bodyLarge, color = c.text2, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(24.dp))
                    AuraButton("Back to Mail", { vm.openArea(Route.Mail) }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Email)
                }
            }
        }
    }
}
