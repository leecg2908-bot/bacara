package com.example.scoreboard

import java.nio.ByteBuffer
import kotlin.math.abs

/** 떠 있는 창의 테두리 색. 캡처한 장면에 우리 창이 찍혔는지 이 색으로 알아낸다. */
const val EDGE_COLOR = 0x7FD1B9
/** 창의 바탕색(tokens.css의 --bg). 머리줄의 색도 이와 거의 같다. */
private const val WINDOW_COLOR = 0x0E1413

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

private fun Int.channels() = (0..2).map { this shr (16 - it * 8) and 0xFF }

private fun Int.isNear(other: Int) = channels().zip(other.channels()).all { (one, two) -> abs(one - two) <= 24 }

/**
 * 화면을 어둡게 하거나 청색광을 줄이는 앱이 색을 덮은 우리 창의 테두리와 안쪽인지. 그런 화면에서는 테두리가 정해 둔 색으로 찍히지 않는다.
 * 덮은 색이 무엇이든 테두리와 바탕의 차이는 빨강, 초록, 파랑이 같은 비율로 준다. 색 온도를 바꾸면 파랑, 초록, 빨강 순서로 더 준다.
 */
private fun isTinted(border: Int, inside: Int): Boolean {
    val (red, green, blue) = (0..2).map {
        (border.channels()[it] - inside.channels()[it]).toDouble() / (EDGE_COLOR.channels()[it] - WINDOW_COLOR.channels()[it])
    }
    return red <= 1.1 && red >= green - 0.05 && green >= blue - 0.05 && blue >= 0.15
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

    private fun color(x: Int, y: Int): Int? {
        if (x !in 0 until width || y !in 0 until height) return null
        val at = y * stride + x * 4
        return (0..2).fold(0) { color, it -> (color shl 8) + (bytes.get(at + it).toInt() and 0xFF) }
    }

    /** 장면에 우리 창이 찍혔는지. 한 앱만 공유하면 창은 찍히지 않는다. edge는 테두리의 굵기 */
    fun shows(window: Box, edge: Int): Boolean {
        fun ring(inset: Int) = listOf(0.25, 0.5, 0.75).flatMap {
            val x = window.left + (window.width * it).toInt()
            val y = window.top + (window.height * it).toInt()
            listOfNotNull(color(x, window.top + inset), color(x, window.bottom - 1 - inset), color(window.left + inset, y), color(window.right - 1 - inset, y))
        }
        val border = ring(edge / 2)
        val inside = ring(edge * 3)
        if (border.count { it.isNear(EDGE_COLOR) } >= 10 && inside.count { it.isNear(EDGE_COLOR) } <= 4) return true
        val tinted = border.firstOrNull { one -> border.count(one::isNear) >= 10 } ?: return false
        return inside.count { isTinted(tinted, it) } >= 7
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
