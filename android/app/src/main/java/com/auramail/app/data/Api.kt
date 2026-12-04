package com.auramail.app.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import com.auramail.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.Response
import okio.BufferedSink
import okio.source
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, message: String, val details: JsonElement? = null) : IOException(message) {
    /** The server wants the account password again (e.g. adding a forwarding address to a filter). */
    val passwordRequired: Boolean
        get() = runCatching { (details as? kotlinx.serialization.json.JsonObject)?.get("passwordRequired")?.let { (it as kotlinx.serialization.json.JsonPrimitive).content == "true" } }.getOrNull() == true
}

val AppJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
    encodeDefaults = true
    classDiscriminator = "kind"
}

/**
 * Thin client for the AuraMail REST API. There is deliberately no HTTP cache, database or file cache:
 * every screen asks the server each time it is shown.
 *
 * The only thing persisted is the server address and the session token (so you stay signed in), in app-private
 * SharedPreferences that are excluded from backups.
 */
class Api(context: Context) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val secure = SecureStore(context, prefs)
    private val resolver = context.contentResolver

    var serverUrl: String = prefs.getString("server", null) ?: BuildConfig.DEFAULT_SERVER
        private set
    private var token: String? = secure.getString("token")

    val hasSession: Boolean get() = token != null

    /** The raw session token, used only to hand the session to the in-app integrations browser. */
    val sessionToken: String? get() = token

    private val _unauthorized = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    /** Emits when the server rejects the session (expired / revoked). */
    val unauthorized = _unauthorized.asSharedFlow()

    val http: OkHttpClient = OkHttpClient.Builder()
        .cache(null)
        // Never follow redirects: OkHttp would carry the manually-set session Cookie header to another host.
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            // Unit/screenshot tests answer requests in-process; always null in the app.
            testResponder?.invoke(chain.request())?.let { (code, body) ->
                return@addInterceptor Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1)
                    .code(code).message(if (code in 200..299) "OK" else "Error")
                    .body(body.toResponseBody(JSON)).build()
            }
            val req = chain.request()
            val b = req.newBuilder()
                .header("User-Agent", USER_AGENT)
                .header("X-AuraMail", "1")
                .header("Accept", "application/json")
                .header("Cache-Control", "no-store")
            val t = token
            // Over HTTPS the server names the cookie `__Host-am_session` (plain `am_session` over HTTP); send both names
            // so the token is found either way.
            if (t != null && isOurHost(req.url)) b.header("Cookie", "$SECURE_SESSION_COOKIE=$t; $SESSION_COOKIE=$t")
            val res = chain.proceed(b.build())
            captureSession(res)
            res
        }
        .build()

    /** Long-lived connection for server-sent events (no read timeout). */
    val streaming: OkHttpClient = http.newBuilder().readTimeout(0, TimeUnit.SECONDS).build()

    /** Same origin as the configured server: scheme, host and port must all match. */
    fun isOurHost(url: HttpUrl): Boolean {
        val server = serverUrl.toHttpUrlOrNull() ?: return false
        return url.scheme == server.scheme && url.host.equals(server.host, ignoreCase = true) && url.port == server.port
    }

    private fun captureSession(res: Response) {
        for (h in res.headers("Set-Cookie")) {
            val pair = h.substringBefore(';')
            if (!pair.startsWith("$SESSION_COOKIE=") && !pair.startsWith("$SECURE_SESSION_COOKIE=")) continue
            val value = pair.substringAfter('=')
            val expired = value.isEmpty() || h.contains("Expires=Thu, 01 Jan 1970", ignoreCase = true)
            setToken(if (expired) null else value)
        }
    }

    private fun setToken(value: String?) {
        token = value
        secure.putString("token", value)
    }

    fun clearSession() = setToken(null)

    /** Tests only: pretend to be signed in without a network round-trip. */
    internal fun setSessionForTest(value: String?) {
        token = value
    }

    /** Normalises and stores the server address. Returns an error message when invalid. */
    fun setServer(raw: String): String? {
        var s = raw.trim().trimEnd('/')
        if (s.isEmpty()) return "Enter the server address"
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://$s"
        val parsed = s.toHttpUrlOrNull() ?: return "That doesn't look like a web address"
        if (!BuildConfig.DEBUG && parsed.scheme != "https") return "Use an https:// address"
        val normalized = parsed.toString().trimEnd('/')
        if (normalized != serverUrl) clearSession()
        serverUrl = normalized
        prefs.edit().putString("server", normalized).apply()
        return null
    }

    fun url(path: String, query: Map<String, Any?> = emptyMap()): HttpUrl {
        val b = "$serverUrl/api$path".toHttpUrl().newBuilder()
        for ((k, v) in query) if (v != null && v != "") b.addQueryParameter(k, v.toString())
        return b.build()
    }

    fun attachmentUrl(messageId: String, attachmentId: String, disposition: String = "inline"): String =
        url("/attachments/${Uri.encode(messageId)}/${Uri.encode(attachmentId)}", mapOf("disposition" to disposition)).toString()

    /* ───────────── Generic request helpers ───────────── */

    suspend fun execute(request: Request): String = withContext(io) {
        http.newCall(request).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (res.isRedirect) throw ApiException(res.code, "The server redirected the request — check the server address")
            if (!res.isSuccessful) {
                // A wrong sign-in password or two-step code is a 401 too, but must not end the half-finished sign-in.
                if (res.code == 401 && request.url.encodedPath != "/api/auth/login" && !request.url.encodedPath.startsWith("/api/auth/2fa/")) {
                    clearSession()
                    _unauthorized.tryEmit(Unit)
                }
                val err = runCatching { AppJson.decodeFromString(ApiErrorBody.serializer(), body) }.getOrNull()
                throw ApiException(res.code, err?.error?.takeIf { it.isNotBlank() } ?: "Server error (${res.code})", err?.details)
            }
            body
        }
    }

    suspend fun bytes(url: String): Pair<ByteArray, String?> = withContext(io) {
        http.newCall(Request.Builder().url(url).build()).execute().use { res ->
            if (!res.isSuccessful || res.isRedirect) throw ApiException(res.code, "Download failed (${res.code})")
            (res.body?.bytes() ?: ByteArray(0)) to res.header("Content-Type")
        }
    }

    suspend inline fun <reified T> get(path: String, query: Map<String, Any?> = emptyMap()): T =
        AppJson.decodeFromString(execute(Request.Builder().url(url(path, query)).get().build()))

    suspend inline fun <reified T, reified B> send(method: String, path: String, body: B): T {
        val json = AppJson.encodeToString(body).toRequestBody(JSON)
        return AppJson.decodeFromString(execute(Request.Builder().url(url(path)).method(method, json).build()))
    }

    suspend inline fun <reified T> post(path: String): T =
        AppJson.decodeFromString(execute(Request.Builder().url(url(path)).post("{}".toRequestBody(JSON)).build()))

    suspend inline fun <reified T> delete(path: String): T =
        AppJson.decodeFromString(execute(Request.Builder().url(url(path)).delete().build()))

    /** GET returning the raw response body (e.g. an armored public key). */
    suspend fun text(path: String): String = execute(Request.Builder().url(url(path)).get().build())

    /* ───────────── Endpoints ───────────── */

    suspend fun authState(): AuthState = get("/auth/state")
    suspend fun login(email: String, password: String): LoginResponse =
        send<LoginResponse, LoginRequest>("POST", "/auth/login", LoginRequest(email, password))

    /** Second step of sign-in: a code from the authenticator app, or a recovery code. */
    suspend fun verifySecondFactor(code: String): User =
        send<UserEnvelope, JsonObject>("POST", "/auth/2fa/verify", buildJsonObject { put("code", code.filterNot { it.isWhitespace() }) }).require()

    suspend fun startTotpEnrolment(): TotpStart = post("/auth/2fa/enrol/totp/start")

    suspend fun finishTotpEnrolment(secret: String, code: String): EnrolResult =
        send("POST", "/auth/2fa/enrol/totp", buildJsonObject { put("secret", secret); put("code", code.filterNot { it.isWhitespace() }); put("name", "Android") })

    suspend fun logout() {
        runCatching { post<JsonElement>("/auth/logout") }
        clearSession()
    }

    suspend fun settings(): UserSettings = get("/settings")
    suspend fun updateSettings(patch: JsonElement): UserSettings = send("PUT", "/settings", patch)
    suspend fun accounts(): List<Account> = get("/accounts")
    suspend fun folders(): List<Folder> = get("/folders")
    suspend fun labels(): List<Label> = get("/labels")
    suspend fun signatures(): List<Signature> = get("/signatures")

    suspend fun threads(query: Map<String, Any?>): Page<ThreadSummary> = get("/messages", query)
    suspend fun thread(threadId: String): ThreadDetail = get("/threads/${Uri.encode(threadId)}")
    suspend fun message(id: String): MessageDetail = get("/messages/${Uri.encode(id)}")
    suspend fun act(req: ActionRequest): JsonElement = send("POST", "/messages/actions", req)
    suspend fun search(query: Map<String, Any?>): SearchResponse = get("/search", query)

    suspend fun sendMail(req: SendRequest): SendResponse = send("POST", "/send", req)
    suspend fun cancelSend(outboxId: String): CancelSendResponse = post("/send/${Uri.encode(outboxId)}/cancel")
    suspend fun attachmentPreview(messageId: String, attachmentId: String): AttachmentPreview =
        get("/attachments/${Uri.encode(messageId)}/${Uri.encode(attachmentId)}/preview")

    /** Streams a picked file straight from the content provider to the server — no local copy is made. */
    suspend fun upload(uri: Uri): UploadedFile = withContext(Dispatchers.IO) {
        var name = "attachment"
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                c.getString(0)?.let { name = it }
                if (!c.isNull(1)) size = c.getLong(1)
            }
        }
        val type = (resolver.getType(uri) ?: "application/octet-stream").toMediaTypeOrNull()
        val body = object : RequestBody() {
            override fun contentType(): MediaType? = type
            override fun contentLength(): Long = size
            override fun writeTo(sink: BufferedSink) {
                resolver.openInputStream(uri)?.source()?.use { sink.writeAll(it) } ?: throw IOException("Cannot read file")
            }
        }
        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("file", name, body).build()
        AppJson.decodeFromString(execute(Request.Builder().url(url("/uploads")).post(multipart).build()))
    }

    companion object {
        const val SESSION_COOKIE = "am_session"
        const val SECURE_SESSION_COOKIE = "__Host-am_session"
        /** Lets the server label this device in the signed-in devices list. */
        val USER_AGENT = "AuraMail-Android/${BuildConfig.VERSION_NAME}"
        val JSON = "application/json; charset=utf-8".toMediaType()

        /** Test hook: answer a request with (status, JSON body) instead of the network. Never set in the app. */
        @Volatile
        var testResponder: ((Request) -> Pair<Int, String>?)? = null

        /** Dispatcher for blocking network calls; tests swap in an immediate one. */
        @Volatile
        var io: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.IO
    }
}
