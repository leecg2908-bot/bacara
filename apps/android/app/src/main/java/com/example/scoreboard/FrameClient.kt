package com.example.scoreboard

import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import java.io.ByteArrayInputStream

/** 앱 안에 실린 웹 화면(https://localhost)이 장면을 요청했는지 확인한다. 다른 출처의 요청에는 장면을 건네지 않는다. 포트가 붙은 localhost는 다른 출처다. */
fun isLocalFrameRequest(scheme: String?, host: String?, path: String?, port: Int = -1): Boolean =
    scheme == "https" && host?.lowercase() == "localhost" && port == -1 && path == "/_screen/frame"

/** 앱 안의 웹 화면이 화면 프로필 차단 목록을 요청했는지 확인한다. */
fun isLocalProfilesRequest(scheme: String?, host: String?, path: String?): Boolean =
    scheme == "https" && host?.lowercase() == "localhost" && path == "/config/profiles.json"

/** 웹 화면의 Worker가 장면을 달라고 하면 가장 최근 것 한 장을 건네고, 서버가 연결된 앱에서는 최신 프로필 차단 목록도 서버에서 먼저 가져온다. */
class FrameClient(
    bridge: Bridge,
    private val onGone: () -> Unit,
    private val take: (share: String?) -> Frame?,
    private val remoteProfiles: () -> ByteArray? = { null },
) : BridgeWebViewClient(bridge) {
    /** 메모리가 모자라면 시스템이 웹 화면의 프로세스만 끝낸다. 맡지 않으면 앱도 함께 죽는다. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        onGone()
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (isLocalProfilesRequest(url.scheme, url.host, url.path)) {
            val bytes = remoteProfiles() ?: return super.shouldInterceptRequest(view, request)
            return WebResourceResponse(
                "application/json",
                "utf-8",
                200,
                "OK",
                mapOf("cache-control" to "no-store"),
                ByteArrayInputStream(bytes),
            )
        }
        if (!isLocalFrameRequest(url.scheme, url.host, url.path, url.port)) return super.shouldInterceptRequest(view, request)
        if (CaptureService.capture == null) return reply(410, "Gone")
        val frame = take(url.getQueryParameter("area")) ?: return reply(204, "No Content")
        val headers = buildMap {
            put("x-size", "${frame.width},${frame.height}")
            put("x-area", frame.area.text())
            frame.cover?.let { put("x-cover", it.text()) }
        }
        return reply(200, "OK", headers, frame.pixels)
    }

    private fun Box.text() = "$left,$top,$width,$height"

    private fun reply(status: Int, reason: String, headers: Map<String, String> = emptyMap(), body: ByteArray? = null) = WebResourceResponse(
        "application/octet-stream", null, status, reason,
        headers + mapOf("cache-control" to "no-store"),
        body?.let(::ByteArrayInputStream),
    )
}
