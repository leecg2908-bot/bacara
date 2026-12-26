package com.example.scoreboard

import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import javax.crypto.KeyGenerator
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** apps/web/src/capture/profileFlags.ts의 TIMEOUT_MS */
private const val WEB_TIMEOUT_MS = 5_000

class ServerGatewayTest {
    private class MemoryTokens : TokenStore {
        var value: String? = null
        override fun load(): String? = value
        override fun save(token: String) {
            value = token
        }
        override fun clear() {
            value = null
        }
    }

    private fun newKey() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun `AES-GCM으로 토큰을 암호화하고 변조된 값은 거절한다`() {
        val key = newKey()
        val box = AesGcmBox { key }
        val first = box.seal("a".repeat(43))
        val second = box.seal("a".repeat(43))
        assertNotEquals("매번 새 IV를 쓴다", first, second)
        assertEquals("a".repeat(43), box.open(first))

        // 마지막 글자의 아래 비트는 base64의 남는 비트라 JDK에 따라 디코더가 무시한다. 반드시 쓰이는 암호문 첫 글자를 바꾼다.
        val at = first.indexOf('.') + 1
        val tampered = first.take(at) + (if (first[at] == 'A') 'B' else 'A') + first.drop(at + 1)
        assertNull(box.open(tampered))
        assertNull(AesGcmBox { newKey() }.open(first))
        assertNull(box.open("broken"))
    }

    @Test
    fun `HTTPS 순수 출처만 서버 주소로 받는다`() {
        assertEquals("https://app.example.com", normalizeServerOrigin(" https://App.Example.com/ "))
        assertEquals("https://app.example.com:8443", normalizeServerOrigin("https://app.example.com:8443/"))
        assertEquals("https://app.example.com", normalizeServerOrigin("https://app.example.com:443"))
        for (bad in listOf(null, "", "http://app.example.com", "https://user@app.example.com", "https://app.example.com/api", "https://app.example.com?x=1")) {
            assertNull("거절해야 함: $bad", normalizeServerOrigin(bad))
        }
    }

    @Test
    fun `허용된 API 경로와 로컬 프로필 요청만 통과시킨다`() {
        assertTrue(isAllowedApiPath("/api/v1/shoes?cursor=10_abc"))
        assertTrue(isAllowedApiPath("/api/v1/auth/verify"))
        assertFalse(isAllowedApiPath("/api/v1/../admin"))
        assertFalse("인코딩된 점 세그먼트도 막는다", isAllowedApiPath("/api/v1/%2e%2e/x"))
        assertFalse("대문자 인코딩도 막는다", isAllowedApiPath("/api/v1/%2E%2E/x"))
        assertFalse(isAllowedApiPath("/config/profiles.json"))
        assertFalse(isAllowedApiPath("/api/v1/shoes with space"))

        assertTrue(isLocalProfilesRequest("https", "localhost", "/config/profiles.json"))
        assertFalse(isLocalProfilesRequest("http", "localhost", "/config/profiles.json"))
        assertFalse(isLocalProfilesRequest("https", "evil.example", "/config/profiles.json"))
    }

    @Test
    fun `원격 프로필 차단 목록을 읽고 실패하면 앱 내장 파일로 넘긴다`() {
        val tokens = MemoryTokens()
        val ok = ServerGateway("https://app.example", tokens) { req ->
            assertEquals("https://app.example/config/profiles.json", req.url)
            InboundResponse(200, mapOf("content-type" to "application/json"), """{"disabled":["evolution-speed-mobile"]}""".toByteArray())
        }
        assertEquals("""{"disabled":["evolution-speed-mobile"]}""", String(checkNotNull(ok.fetchProfiles())))

        val html = ServerGateway("https://app.example", tokens) {
            InboundResponse(200, mapOf("content-type" to "text/html"), "<!doctype html>".toByteArray())
        }
        assertNull(html.fetchProfiles())
        assertNull(ServerGateway("", tokens).fetchProfiles())
    }

    /** 연결은 받지만 답을 끝내지 않는 서버에 물었을 때 fetchProfiles가 걸린 시간(ms) */
    private fun waitFor(talk: (Socket) -> Unit): Long = ServerSocket(0, 5, InetAddress.getLoopbackAddress()).use { server ->
        thread(isDaemon = true) { runCatching { while (true) server.accept().let { thread(isDaemon = true) { runCatching { talk(it) } } } } }
        val gateway = ServerGateway("https://app.example", MemoryTokens()) { UrlConnectionTransport.execute(it.copy(url = "http://127.0.0.1:${server.localPort}/")) }
        val from = System.nanoTime()
        assertNull(gateway.fetchProfiles())
        (System.nanoTime() - from) / 1_000_000
    }

    @Test
    fun `서버가 답하지 않으면 웹 화면이 그만두기 전에 앱 내장 파일로 넘긴다`() {
        val took = waitFor { Thread.sleep(20_000) }
        assertTrue("웹 화면은 5초에 그만둔다: ${took}ms", took < WEB_TIMEOUT_MS)
    }

    @Test
    fun `서버가 답을 조금씩 흘려보내도 웹 화면이 그만두기 전에 앱 내장 파일로 넘긴다`() {
        val took = waitFor {
            val out = it.getOutputStream()
            out.write("HTTP/1.1 200 OK\r\ncontent-length: 8\r\n\r\n".toByteArray())
            repeat(8) { out.write(' '.code); out.flush(); Thread.sleep(1_000) }
        }
        assertTrue("웹 화면은 5초에 그만둔다: ${took}ms", took < WEB_TIMEOUT_MS)
    }

    @Test
    fun `서버의 답이 늦어 앱 내장 파일로 넘겼어도 늦게 온 차단 목록은 다음에 물을 때 쓴다`() {
        val list = """{"disabled":["evolution-speed-mobile"]}"""
        val server = ServerSocket(0, 5, InetAddress.getLoopbackAddress())
        val gateway = ServerGateway("https://app.example", MemoryTokens()) { UrlConnectionTransport.execute(it.copy(url = "http://127.0.0.1:${server.localPort}/")) }
        server.use {
            val answered = thread(isDaemon = true) {
                val client = it.accept()
                Thread.sleep(4_500)
                // 연결을 바로 닫으면 답이 버려질 수 있어 열어 둔다.
                runCatching { client.getOutputStream().write("HTTP/1.1 200 OK\r\ncontent-length: ${list.length}\r\n\r\n$list".toByteArray()) }
            }
            assertNull(gateway.fetchProfiles())
            answered.join()
        }
        // 서버는 이미 닫혔다. 늦게 온 답을 옮겨 적을 때까지만 기다린다.
        repeat(50) { if (gateway.fetchProfiles() == null) Thread.sleep(100) }
        assertEquals(list, gateway.fetchProfiles()?.let { String(it) })
    }

    @Test
    fun `서버에서 읽은 차단 목록은 나중에 서버를 읽지 못해도 풀리지 않는다`() {
        var isDown = false
        val gateway = ServerGateway("https://app.example", MemoryTokens()) {
            if (isDown) throw IOException("down")
            InboundResponse(200, emptyMap(), """{"disabled":["evolution-speed-mobile"]}""".toByteArray())
        }
        gateway.fetchProfiles()
        isDown = true
        assertEquals("""{"disabled":["evolution-speed-mobile"]}""", gateway.fetchProfiles()?.let { String(it) })
    }

    @Test
    fun `세션 토큰을 네이티브에만 저장해 다음 요청에 붙이고 로그아웃이나 401에서 지운다`() {
        val tokens = MemoryTokens()
        val token = "T".repeat(43)
        val seen = mutableListOf<OutboundRequest>()
        var nextStatus = 200
        var issueToken: String? = token

        val gateway = ServerGateway("https://app.example", tokens) { req ->
            seen += req
            val headers = buildMap {
                put("content-type", "application/json")
                issueToken?.let { put("x-session-token", it) }
            }
            issueToken = null
            InboundResponse(nextStatus, headers, """{"ok":true}""".toByteArray())
        }

        val verified = gateway.forwardApi("POST", "/api/v1/auth/verify", """{"email":"a@b.co","code":"123456"}""")
        assertEquals(200, verified.status)
        assertFalse("웹 응답 본문에 토큰이 없어야 한다", verified.body.contains(token))
        assertEquals(token, tokens.load())
        assertEquals("https://app.example", seen.last().headers["origin"])
        assertEquals("android", seen.last().headers["x-scoreboard-client"])

        gateway.forwardApi("GET", "/api/v1/shoes", null)
        assertEquals("Bearer $token", seen.last().headers["authorization"])

        nextStatus = 204
        gateway.forwardApi("POST", "/api/v1/auth/logout", "{}")
        assertNull(tokens.load())

        tokens.save(token)
        nextStatus = 401
        gateway.forwardApi("GET", "/api/v1/me", null)
        assertNull(tokens.load())
    }

    @Test
    fun `옛 토큰으로 보낸 요청의 401이 늦게 와도 새로 로그인한 토큰을 지우지 않는다`() {
        val tokens = MemoryTokens()
        val old = "O".repeat(43)
        val fresh = "N".repeat(43)
        tokens.save(old)
        lateinit var gateway: ServerGateway
        gateway = ServerGateway("https://app.example", tokens) { req ->
            if (req.url.endsWith("/me")) {
                // 이 요청의 답을 기다리는 사이에 로그인이 끝난다.
                gateway.forwardApi("POST", "/api/v1/auth/verify", """{"email":"a@b.co","code":"123456"}""")
                InboundResponse(401, emptyMap(), ByteArray(0))
            } else {
                InboundResponse(200, mapOf("x-session-token" to fresh), ByteArray(0))
            }
        }
        assertEquals(401, gateway.forwardApi("GET", "/api/v1/me", null).status)
        assertEquals(fresh, tokens.load())
    }

    @Test(expected = IOException::class)
    fun `리디렉션 응답은 따라가지 않고 거절한다`() {
        val gateway = ServerGateway("https://app.example", MemoryTokens()) {
            InboundResponse(302, mapOf("location" to "https://evil.example"), ByteArray(0))
        }
        gateway.forwardApi("GET", "/api/v1/me", null)
    }
}
