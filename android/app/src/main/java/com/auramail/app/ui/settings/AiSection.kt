package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Lightbulb
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Storage
import androidx.compose.material.icons.outlined.VerifiedUser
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.auramail.app.data.aiStatus
import com.auramail.app.data.clearAiCache
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.OptionCard
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay
import kotlinx.serialization.json.put

private val PROVIDER_LABEL = mapOf("local" to "Built-in", "gemma" to "Gemma (on this server)", "ollama" to "Ollama", "openai_compatible" to "Local OpenAI-compatible server")

@Composable
fun AiSection(vm: MainViewModel) {
    val c = Aura.colors
    val ai = vm.settings.ai
    val status = rememberLoaded { vm.api.aiStatus() }
    var clearing by remember { mutableStateOf(false) }
    val urlHint = if (vm.isAdmin) null else "Set by your administrator"

    fun saveAi(key: String, value: String) {
        vm.patch("ai") { put(key, value) }
        vm.launch { delay(700); status.reload() }
    }

    // While a Gemma model is downloading, keep the progress fresh.
    val downloading = status.data?.gemma?.models?.any { it.isDownloading() } == true
    LaunchedEffect(downloading) {
        while (downloading) {
            delay(1_500)
            status.reload()
        }
    }

    SettingsPage(vm, SettingsId.Ai) {
        Callout("Private by design", "AuraMail never sends your email to a cloud AI. Everything runs on this server — with the built-in engine, Google’s open Gemma model running right here, or a model you host yourself with Ollama or LM Studio.", icon = Icons.Outlined.VerifiedUser, tone = Tone.Success)

        GlassGroup {
            val st = status.data
            SettingRow(
                PROVIDER_LABEL[st?.provider ?: ai.provider] ?: ai.provider,
                subtitle = when {
                    st == null && status.error != null -> status.error
                    st == null -> "Checking your AI engine…"
                    else -> (if (st.model.isNotBlank()) "Model ${st.model}" else "No model selected") + (st.note?.let { " · $it" } ?: "")
                },
                icon = Icons.Outlined.Memory,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    when {
                        st == null && status.error != null -> AuraBadge("Unavailable", Tone.Danger)
                        st == null -> Unit
                        st.available -> AuraBadge("Ready", Tone.Success)
                        else -> AuraBadge("Not reachable", Tone.Warning)
                    }
                    PlainIconButton(Icons.Outlined.Refresh, "Check again", { status.reload() }, size = 36.dp)
                }
            }
        }

        SectionHeader("Engine", description = "Pick where AI features run. You can switch at any time.")
        OptionCard(
            "Built-in", ai.provider == "local", { saveAi("provider", "local") },
            description = "Fast, lightweight on-server engine for suggestions, summaries and writing checks. No setup needed.",
            leading = { ProviderIcon(Icons.Outlined.AutoAwesome) },
            badge = { AuraBadge("Always available", Tone.Success) },
        )
        OptionCard(
            "Gemma — private, on this server", ai.provider == "gemma", { saveAi("provider", "gemma") },
            description = "Google’s open Gemma model runs inside AuraMail itself — no API, no account, nothing sent to Google. Best for drafts in your voice.",
            leading = { ProviderIcon(Icons.Outlined.Diamond) },
            badge = {
                if (status.data?.gemma?.models?.firstOrNull { it.id == ai.gemmaModel }?.installed == true) AuraBadge("Downloaded", Tone.Success)
                else AuraBadge("Needs download")
            },
            extra = if (ai.provider != "gemma" || status.data?.gemma == null) null else ({
                GemmaPanel(vm, ai, status.data, onChanged = { status.reload() }, saveModel = { saveAi("gemmaModel", it) })
            }),
        )
        OptionCard(
            "Ollama", ai.provider == "ollama", { saveAi("provider", "ollama") },
            description = "Run open models like Llama on this machine for higher-quality drafts.",
            leading = { ProviderIcon(Icons.Outlined.Dns) },
            badge = { if (status.data?.ollamaDetected == true) AuraBadge("Detected", Tone.Success) else AuraBadge("Not detected") },
            extra = if (ai.provider != "ollama") null else ({
                val models = status.data?.takeIf { it.provider != "openai_compatible" }?.models.orEmpty()
                AutosaveField("Server URL", ai.ollamaUrl, "http://127.0.0.1:11434", mono = true, hint = urlHint, enabled = vm.isAdmin) { saveAi("ollamaUrl", it) }
                if (models.isNotEmpty()) {
                    val opts = (if (ai.ollamaModel.isNotBlank() && ai.ollamaModel !in models) listOf(ai.ollamaModel to "${ai.ollamaModel} (not installed)") else emptyList()) + models.map { it to it }
                    SelectField(opts, ai.ollamaModel, { saveAi("ollamaModel", it) }, label = "Model", hint = "${models.size} model${if (models.size == 1) "" else "s"} installed")
                } else {
                    AutosaveField("Model", ai.ollamaModel, "llama3.2:3b", mono = true, hint = "Type a model name, or pull one first") { saveAi("ollamaModel", it) }
                }
                if (status.data?.ollamaDetected != true) {
                    Text("Install Ollama from ollama.com, then download a small, capable model:", style = MaterialTheme.typography.bodySmall, color = c.text2)
                    Text("ollama pull llama3.2:3b", Modifier.clip(RoundedCornerShape(8.dp)).background(c.fill).padding(horizontal = 10.dp, vertical = 6.dp), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium, color = c.text)
                }
            }),
        )
        OptionCard(
            "Local OpenAI-compatible server", ai.provider == "openai_compatible", { saveAi("provider", "openai_compatible") },
            description = "LM Studio, llama.cpp, vLLM or LocalAI running on your own hardware.",
            leading = { ProviderIcon(Icons.Outlined.Storage) },
            extra = if (ai.provider != "openai_compatible") null else ({
                val models = status.data?.takeIf { it.provider == "openai_compatible" }?.models.orEmpty()
                AutosaveField("Base URL", ai.compatibleUrl, "http://127.0.0.1:1234/v1", mono = true, hint = urlHint ?: "Must point to a server you control.", enabled = vm.isAdmin) { saveAi("compatibleUrl", it) }
                if (models.isNotEmpty()) {
                    SelectField(listOf("" to "Choose a model…") + models.map { it to it }, ai.compatibleModel, { saveAi("compatibleModel", it) }, label = "Model")
                } else {
                    AutosaveField("Model", ai.compatibleModel, "e.g. qwen2.5-7b-instruct", mono = true, hint = null) { saveAi("compatibleModel", it) }
                }
                AutosaveField("API key", ai.compatibleApiKey, "sk-local-…", "Optional — only if your server requires one.", password = true) { saveAi("compatibleApiKey", it) }
            }),
        )

        GlassGroup("Writing") {
            SettingRow("Default tone", subtitle = "Used for AI drafts unless you pick another tone in the composer.", stacked = true) {
                SelectField(listOf("professional" to "Professional", "friendly" to "Friendly", "concise" to "Concise", "formal" to "Formal"), ai.tone, { v -> vm.patch("ai") { put("tone", v) } })
            }
            Hairline()
            ToggleRow("Learn from my sent mail", ai.learnFromSent, { v -> vm.patch("ai") { put("learnFromSent", v) } }, subtitle = "Match your own phrasing and reuse replies you’ve written before.", icon = Icons.Outlined.MenuBook)
            Hairline()
            ToggleRow("Smart reply suggestions", ai.smartSuggestions, { v -> vm.patch("ai") { put("smartSuggestions", v) } }, subtitle = "Offer quick replies under messages you read.", icon = Icons.Outlined.Lightbulb)
            Hairline()
            ToggleRow("Writing assistant", ai.writingAssist, { v -> vm.patch("ai") { put("writingAssist", v) } }, subtitle = "Spelling, grammar and clarity hints while you compose.", icon = Icons.Outlined.EditNote)
            Hairline()
            ToggleRow("Read attachments for context", ai.includeAttachments, { v -> vm.patch("ai") { put("includeAttachments", v) } }, subtitle = "Let drafts and summaries use the text of PDFs, documents and spreadsheets.", icon = Icons.Outlined.AttachFile)
        }

        AuraGroup(vm, ai, status.data, onChanged = { status.reload() })

        GlassGroup("Performance") {
            ToggleRow("Cache AI responses", ai.cacheResponses, { v -> vm.patch("ai") { put("cacheResponses", v) } }, subtitle = "Reuse answers for identical requests — faster, and saves work on local models. Stored encrypted.", icon = Icons.Outlined.VerifiedUser)
            Hairline()
            val entries = status.data?.cacheEntries
            SettingRow("Cached responses", subtitle = entries?.let { "$it entr${if (it == 1) "y" else "ies"} stored" } ?: "Counting…") {
                AuraButton("Clear", {
                    clearing = true
                    vm.launch("Couldn’t clear the AI cache") {
                        try {
                            val r = vm.api.clearAiCache()
                            vm.toast("AI cache cleared — ${r.removed} cached response${if (r.removed == 1) "" else "s"} removed.")
                            status.reload()
                        } finally {
                            clearing = false
                        }
                    }
                }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Delete, loading = clearing, enabled = (entries ?: 0) > 0, small = true)
            }
        }
    }
}

@Composable
private fun ProviderIcon(icon: ImageVector) {
    val c = Aura.colors
    Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size(20.dp), tint = c.accentText)
    }
}

/** Text field that saves when you tap Save (shown once the value changes). */
@Composable
fun AutosaveField(label: String, value: String, placeholder: String?, hint: String?, enabled: Boolean = true, password: Boolean = false, mono: Boolean = false, onSave: (String) -> Unit) {
    var draft by remember(value) { mutableStateOf(value) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AuraTextField(draft, { draft = it }, label = label, placeholder = placeholder, hint = hint, enabled = enabled, password = password, mono = mono)
        if (draft.trim() != value && enabled) AuraButton("Save", { onSave(draft.trim()) }, small = true)
    }
}
