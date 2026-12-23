package com.example.scoreboard

import java.nio.ByteBuffer
import kotlin.math.abs

/** 떠 있는 창의 테두리 색. 캡처한 장면에 우리 창이 찍혔는지 이 색으로 알아낸다. */
const val EDGE_COLOR = 0x7FD1B9

/** 화면 한 장에서 읽을 부분. RGBA를 줄 사이 여백 없이 담는다. cover는 우리 창이 가린 자리 */
class Frame(val width: Int, val height: Int, val area: Box, val pixels: ByteArray, val cover: Box?)

/** 우리 앱이 화면을 다 가린 동안 대신 건네는 장면. 앱이 찍힌 화소는 담지 않는다. */
fun hiddenFrame(width: Int, height: Int) = Box(0, 0, width, height).let { Frame(width, height, it, ByteArray(0), it) }

/** 이 캡처에 우리 창이 찍히는지 알아 간다. 화면 전체인지 한 앱인지 시스템이 알려 주지 않는다. */
class WindowSight {
    private var isSeen = false
    private var since: Long? = null

    fun saw() {
        isSeen = true
    }

    /** 아직 본 적이 없으면 잠시 찍힌다고 본다. 그동안 가려진 로드를 읽지 않기 위해서다. */
    fun mayHide(now: Long): Boolean {
        val from = since ?: now.also { since = it }
        return isSeen || now - from < 2_000
    }
}

/** 캡처한 이미지의 화소. 줄마다 끝에 여백이 있을 수 있다. */
class Rows(val width: Int, val height: Int, private val stride: Int, private val bytes: ByteBuffer) {
    fun cut(area: Box): ByteArray {
        val row = area.width * 4
        val pixels = ByteArray(row * area.height)
        for (y in 0 until area.height) {
            bytes.position((area.top + y) * stride + area.left * 4)
            bytes.get(pixels, y * row, row)
        }
        return pixels
    }

    private fun isEdge(x: Int, y: Int): Boolean {
        if (x !in 0 until width || y !in 0 until height) return false
        val at = y * stride + x * 4
        return (0..2).all { abs((bytes.get(at + it).toInt() and 0xFF) - (EDGE_COLOR shr (16 - it * 8) and 0xFF)) <= 24 }
    }

    /** 장면에 우리 창이 찍혔는지. 한 앱만 공유하면 창은 찍히지 않는다. edge는 테두리의 굵기 */
    fun shows(window: Box, edge: Int): Boolean {
        fun ring(inset: Int) = listOf(0.25, 0.5, 0.75).flatMap {
            val x = window.left + (window.width * it).toInt()
            val y = window.top + (window.height * it).toInt()
            listOf(isEdge(x, window.top + inset), isEdge(x, window.bottom - 1 - inset), isEdge(window.left + inset, y), isEdge(window.right - 1 - inset, y))
        }.count { it }
        return ring(edge / 2) >= 10 && ring(edge * 3) <= 4
    }

    /**
     * 우리 앱이나 창이 이 장면에서 가린 자리. 가리지 않았으면 null
     * mayHide는 우리 창이 찍힐 수 있는 캡처인지. 그런데 이번에 보이지 않으면 창을 옮기거나 휴대폰을 돌리는 중이라 어디를 가렸는지 모른다.
     */
    fun coveredBy(app: Box?, window: Box?, screen: Box, edge: Int, mayHide: Boolean): Box? {
        val isWhole = width == screen.width && height == screen.height
        return when {
            isWhole && app != null -> app
            isWhole && window != null && shows(window, edge) -> window
            window != null && mayHide -> Box(0, 0, width, height)
            else -> null
        }
    }
}
