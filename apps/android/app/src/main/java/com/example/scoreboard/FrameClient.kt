package com.example.scoreboard

import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import java.io.ByteArrayInputStream

/** 웹 화면의 Worker가 장면을 달라고 하면 가장 최근 것 한 장을 건넨다. 어디에도 저장하지 않는다. */
class FrameClient(bridge: Bridge, private val onGone: () -> Unit, private val take: (share: String?) -> Frame?) : BridgeWebViewClient(bridge) {
    /** 메모리가 모자라면 시스템이 웹 화면의 프로세스만 끝낸다. 맡지 않으면 앱도 함께 죽는다. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        onGone()
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        if (request.url.path != "/_screen/frame") return super.shouldInterceptRequest(view, request)
        if (CaptureService.capture == null) return reply(410, "Gone")
        val frame = take(request.url.getQueryParameter("area")) ?: return reply(204, "No Content")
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
