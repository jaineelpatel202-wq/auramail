package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * Endpoints behind the Settings screens. Each is a thin wrapper over the REST route of the same name in
 * server/src/routes; validation messages come back from the server and are shown as-is.
 */

private fun enc(id: String) = Uri.encode(id)

/* ───────── Auth & profile ───────── */

suspend fun Api.setup(name: String, email: String, password: String): User =
    send<UserEnvelope, JsonObject>("POST", "/auth/setup", buildJsonObject {
        put("name", name)
        put("email", email)
        put("password", password)
    }).require()

suspend fun Api.updateProfile(name: String): User =
    send<UserEnvelope, JsonObject>("PATCH", "/auth/profile", buildJsonObject { put("name", name) }).require()

suspend fun Api.changePassword(current: String, next: String) {
    send<OkResult, JsonObject>("POST", "/auth/change-password", buildJsonObject {
        put("currentPassword", current)
        put("newPassword", next)
    })
}

suspend fun Api.sessions(): List<DeviceSession> = get("/auth/sessions")
suspend fun Api.revokeSession(id: String): OkResult = delete("/auth/sessions/${enc(id)}")
suspend fun Api.revokeOtherSessions(): RevokeResult = post("/auth/sessions/revoke-others")

/* ───────── Accounts & folders ───────── */

suspend fun Api.presets(): List<ProviderPreset> = get("/accounts/presets")
suspend fun Api.statuses(): List<AccountStatus> = get("/status")
suspend fun Api.testConnection(body: JsonObject): ConnectionTestResult = send("POST", "/accounts/test", body)
suspend fun Api.createAccount(input: AccountInput): Account = send("POST", "/accounts", input)
suspend fun Api.patchAccount(id: String, body: JsonObject): Account = send("PATCH", "/accounts/${enc(id)}", body)
suspend fun Api.deleteAccount(id: String): OkResult = delete("/accounts/${enc(id)}")
suspend fun Api.syncAccount(id: String): OkResult = post("/accounts/${enc(id)}/sync")

suspend fun Api.createFolder(accountId: String, name: String, parentId: String?): Folder =
    send("POST", "/folders", buildJsonObject {
        put("accountId", accountId)
        put("name", name)
        if (parentId != null) put("parentId", parentId)
    })

suspend fun Api.renameFolder(id: String, name: String): Folder = send("PATCH", "/folders/${enc(id)}", buildJsonObject { put("name", name) })
suspend fun Api.deleteFolder(id: String): OkResult = delete("/folders/${enc(id)}")

/* ───────── Labels ───────── */

suspend fun Api.createLabel(name: String, color: String): Label =
    send("POST", "/labels", buildJsonObject {
        put("name", name)
        put("color", color)
    })

suspend fun Api.patchLabel(id: String, body: JsonObject): Label = send("PATCH", "/labels/${enc(id)}", body)
suspend fun Api.deleteLabel(id: String): OkResult = delete("/labels/${enc(id)}")

/* ───────── Filters ───────── */

suspend fun Api.filters(): List<MailFilter> = get("/filters")
suspend fun Api.createFilter(body: JsonObject): MailFilter = send("POST", "/filters", body)
suspend fun Api.patchFilter(id: String, body: JsonObject): MailFilter = send("PATCH", "/filters/${enc(id)}", body)
suspend fun Api.deleteFilter(id: String): OkResult = delete("/filters/${enc(id)}")
suspend fun Api.runFilter(id: String): FilterRunResult = send("POST", "/filters/${enc(id)}/run", JsonObject(emptyMap()))
suspend fun Api.testFilter(body: JsonObject): FilterTestResult = send("POST", "/filters/test", body)
suspend fun Api.reorderFilters(ids: List<String>): List<MailFilter> =
    send("POST", "/filters/reorder", buildJsonObject { put("ids", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } }) })

/* ───────── Signatures ───────── */

suspend fun Api.createSignature(body: JsonObject): Signature = send("POST", "/signatures", body)
suspend fun Api.patchSignature(id: String, body: JsonObject): Signature = send("PATCH", "/signatures/${enc(id)}", body)
suspend fun Api.deleteSignature(id: String): OkResult = delete("/signatures/${enc(id)}")

/* ───────── OpenPGP ───────── */

suspend fun Api.pgpKeys(): List<PgpKey> = get("/security/keys")
suspend fun Api.generateKey(body: JsonObject): PgpKey = send("POST", "/security/keys/generate", body)
suspend fun Api.importKey(armored: String): PgpKey = send("POST", "/security/keys/import", buildJsonObject { put("armored", armored) })
suspend fun Api.publicKey(id: String): String = text("/security/keys/${enc(id)}/public")
suspend fun Api.deleteKey(id: String): OkResult = delete("/security/keys/${enc(id)}")

/* ───────── Integrations ───────── */

suspend fun Api.integrations(): IntegrationsState = get("/integrations")
suspend fun Api.oauthConfig(provider: String): OAuthConfig = get("/integrations/$provider/config")
suspend fun Api.saveOauthConfig(provider: String, body: JsonObject): OkResult = send("PUT", "/integrations/$provider/config", body)
suspend fun Api.deleteOauthConfig(provider: String): OkResult = delete("/integrations/$provider/config")
suspend fun Api.disconnectIntegration(provider: String): OkResult = delete("/integrations/$provider")
suspend fun Api.connectDropbox(token: String): OkResult = send("PUT", "/integrations/dropbox", buildJsonObject { put("accessToken", token) })

/** The page the in-app browser opens to start an OAuth connection (carries the session cookie). */
fun Api.integrationConnectUrl(provider: String): String = url("/integrations/$provider/connect").toString()

/* ───────── Users (admin) ───────── */

suspend fun Api.users(): List<User> = get("/users")
suspend fun Api.createUser(body: JsonObject): User = send("POST", "/users", body)
suspend fun Api.patchUser(id: String, body: JsonObject): User = send("PATCH", "/users/${enc(id)}", body)
suspend fun Api.deleteUser(id: String): OkResult = delete("/users/${enc(id)}")

/* ───────── AI & data ───────── */

suspend fun Api.aiStatus(): AIStatus = get("/ai/status")
suspend fun Api.clearAiCache(): ClearCacheResult = post("/ai/cache/clear")

/* AuraAI memory */
suspend fun Api.auraMemory(): AuraMemory = get("/ai/aura")
suspend fun Api.addAuraNote(text: String, accountId: String?): AuraNote =
    send("POST", "/ai/aura/notes", buildJsonObject {
        put("text", text)
        put("accountId", jsonNullable(accountId))
    })
suspend fun Api.deleteAuraNote(id: String): OkResult = delete("/ai/aura/notes/${enc(id)}")
suspend fun Api.deleteAuraLesson(id: String): OkResult = delete("/ai/aura/lessons/${enc(id)}")
/** [what] is "lessons", "vectors" or "all". */
suspend fun Api.forgetAura(what: String): OkResult = send("POST", "/ai/aura/forget", buildJsonObject { put("what", what) })

/* Gemma models (admin only) */
suspend fun Api.downloadGemmaModel(model: String): GemmaStatus = send("POST", "/ai/gemma/download", buildJsonObject { put("model", model) })
suspend fun Api.deleteGemmaModel(model: String): GemmaStatus = delete("/ai/gemma/models/${enc(model)}")

suspend fun Api.flush(scope: String): OkResult =
    send("POST", "/data/flush", buildJsonObject {
        put("scope", scope)
        put("confirm", "FLUSH")
    })

/** Convenience for building `{ key: value }` patches with an explicit JSON null. */
fun jsonNullable(value: String?): JsonElement = if (value == null) kotlinx.serialization.json.JsonNull else JsonPrimitive(value)
