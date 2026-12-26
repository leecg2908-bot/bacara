package com.example.scoreboard

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

data class OutboundRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String>,
    val body: ByteArray?,
    val timeoutMs: Int,
)

data class InboundResponse(
    val status: Int,
    val headers: Map<String, String>,
    val body: ByteArray,
)

fun interface HttpTransport {
    fun execute(request: OutboundRequest): InboundResponse
}

object UrlConnectionTransport : HttpTransport {
    override fun execute(request: OutboundRequest): InboundResponse {
        val connection = (URL(request.url).openConnection() as HttpURLConnection).apply {
            requestMethod = request.method
            instanceFollowRedirects = false
            connectTimeout = request.timeoutMs
            readTimeout = request.timeoutMs
            useCaches = false
            for ((name, value) in request.headers) setRequestProperty(name, value)
            if (request.body != null) {
                doOutput = true
                outputStream.use { it.write(request.body) }
            }
        }
        return try {
            val code = connection.responseCode
            val stream = if (code in 200..399) connection.inputStream else connection.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            val headers = buildMap {
                for ((key, values) in connection.headerFields) {
                    if (key != null && !values.isNullOrEmpty()) put(key.lowercase(), values.last())
                }
            }
            InboundResponse(code, headers, bytes)
        } finally {
            connection.disconnect()
        }
    }
}

data class ApiReply(
    val status: Int,
    val body: String,
    val contentType: String?,
    val retryAfter: String?,
)

private val TOKEN_PATTERN = Regex("^[A-Za-z0-9_-]{43}$")
private val ALLOWED_METHODS = setOf("GET", "POST", "PUT", "DELETE")

/** 웹 화면은 5초에 그만둔다(profileFlags.ts). 그 전에 앱 안의 파일로 답할 시간을 남긴다. */
private const val PROFILES_WAIT_MS = 4_000L

/** HTTPS 순수 출처(`https://host` 또는 `https://host:port`)만 허용한다. */
fun normalizeServerOrigin(raw: String?): String? {
    val trimmed = raw?.trim()?.trimEnd('/') ?: return null
    if (trimmed.isEmpty()) return null
    val uri = try {
        URI(trimmed)
    } catch (_: Exception) {
        return null
    }
    if (uri.scheme?.lowercase() != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) return null
    if (!uri.rawPath.isNullOrEmpty() || uri.rawQuery != null || uri.rawFragment != null) return null
    val port = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
    return "https://${uri.host.lowercase()}$port"
}

/** 서버 API 경로(`/api/v1/...`)만 허용하고 경로 이탈 문자를 막는다. */
fun isAllowedApiPath(path: String?): Boolean {
    if (path == null || !path.startsWith("/api/v1/")) return false
    if (path.any { it.isWhitespace() || it == '\\' }) return false
    val pathname = path.substringBefore('?')
    // 서버가 %2e를 점으로 정규화하면 점 세그먼트 검사를 지나칠 수 있어 인코딩된 점도 막는다.
    if (pathname.contains("%2e", ignoreCase = true)) return false
    return !pathname.split('/').any { it == "." || it == ".." }
}

/**
 * 안드로이드 앱과 원격 서버 사이의 중계기.
 * 세션 토큰은 Keystore 저장소에서만 꺼내 붙이고 웹 화면에는 건네지 않으며, 화면 프로필 차단 목록도 서버에서 먼저 읽는다.
 */
class ServerGateway(
    rawOrigin: String?,
    private val tokens: TokenStore,
    private val transport: HttpTransport = UrlConnectionTransport,
) {
    val origin: String? = normalizeServerOrigin(rawOrigin)
    val isConfigured: Boolean get() = origin != null
    /** 서버에서 마지막으로 읽은 차단 목록. 서버를 잠시 읽지 못해도 꺼 둔 프로필이 다시 켜지지 않게 한다. */
    @Volatile private var lastProfiles: ByteArray? = null

    /** 서버의 최신 `/config/profiles.json`을 읽는다. 읽지 못하면 마지막으로 읽은 것을, 그것도 없으면 null을 돌려주어 앱 안의 파일로 이어 간다. */
    fun fetchProfiles(): ByteArray? {
        val base = origin ?: return null
        val asking = FutureTask<Unit> {
            val response = transport.execute(
                OutboundRequest(
                    method = "GET",
                    url = "$base/config/profiles.json",
                    headers = mapOf("accept" to "application/json", "cache-control" to "no-cache"),
                    body = null,
                    timeoutMs = 15_000,
                ),
            )
            val text = String(response.body, Charsets.UTF_8).trim()
            if (response.status == 200 && text.startsWith("{") && text.contains("\"disabled\"")) lastProfiles = response.body
        }
        // 연결의 시간 제한은 연결과 읽기마다 따로 센다. 답을 조금씩 보내는 서버까지 막으려면 전체 시간을 따로 재야 한다.
        thread(isDaemon = true) { asking.run() }
        try {
            asking.get(PROFILES_WAIT_MS, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
            // 읽지 못했거나 시간이 다 됐다. 연결은 끊지 않으므로 늦게 온 목록은 다음에 물을 때 쓴다.
        }
        return lastProfiles
    }

    fun forwardApi(method: String, path: String, body: String?): ApiReply {
        val base = origin ?: throw IOException("server not configured")
        val upper = method.uppercase()
        if (upper !in ALLOWED_METHODS || !isAllowedApiPath(path)) throw IOException("forbidden request")

        val sent = tokens.load()
        val headers = buildMap {
            put("origin", base)
            put("x-scoreboard-client", "android")
            sent?.let { put("authorization", "Bearer $it") }
            if (body != null) put("content-type", "application/json")
        }
        val response = transport.execute(
            OutboundRequest(
                method = upper,
                url = "$base$path",
                headers = headers,
                body = body?.toByteArray(Charsets.UTF_8),
                timeoutMs = 15_000,
            ),
        )
        if (response.status in 300..399) throw IOException("redirect rejected")

        val issued = response.headers["x-session-token"]?.trim()
        if (issued != null && TOKEN_PATTERN.matches(issued)) tokens.save(issued)
        val pathname = path.substringBefore('?')
        val signedOut =
            response.status == 401 ||
                (response.status == 204 && ((upper == "POST" && pathname == "/api/v1/auth/logout") || (upper == "DELETE" && pathname == "/api/v1/me")))
        // 답을 기다리는 사이에 새로 로그인했으면, 이 답은 옛 세션의 것이다.
        if (signedOut && tokens.load() == sent) tokens.clear()

        return ApiReply(
            status = response.status,
            body = String(response.body, Charsets.UTF_8),
            contentType = response.headers["content-type"],
            retryAfter = response.headers["retry-after"],
        )
    }
}
