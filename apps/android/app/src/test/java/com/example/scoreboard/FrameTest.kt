package com.example.scoreboard

import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameTest {
    private val screen = Box(0, 0, 120, 200)
    private val window = Box(20, 40, 80, 90)

    /** 화소 하나를 정해진 색으로 칠한 장면. 줄마다 여백이 8바이트 있다. */
    private fun rowsWith(width: Int, height: Int, color: (x: Int, y: Int) -> Int): Rows {
        val stride = width * 4 + 8
        val bytes = ByteArray(stride * height)
        for (y in 0 until height) for (x in 0 until width) {
            for (channel in 0..2) bytes[y * stride + x * 4 + channel] = (color(x, y) shr (16 - channel * 8)).toByte()
        }
        return Rows(width, height, stride, ByteBuffer.wrap(bytes))
    }

    @Test
    fun `줄 끝의 여백을 빼고 붙인다`() {
        // 2×2 화소. 줄마다 4바이트의 여백이 있다.
        val padded = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 9, 10, 11, 12, 13, 14, 15, 16, 0, 0, 0, 0)
        assertArrayEquals(ByteArray(16) { (it + 1).toByte() }, Rows(2, 2, 12, ByteBuffer.wrap(padded)).cut(Box(0, 0, 2, 2)))
    }

    @Test
    fun `마지막 줄에 여백이 없어도 읽는다`() {
        val padded = byteArrayOf(1, 2, 3, 4, 0, 0, 5, 6, 7, 8)
        assertArrayEquals(ByteArray(8) { (it + 1).toByte() }, Rows(1, 2, 6, ByteBuffer.wrap(padded)).cut(Box(0, 0, 1, 2)))
    }

    @Test
    fun `읽을 부분만 잘라 낸다`() {
        val rows = rowsWith(3, 3) { x, y -> (x * 16 + y) shl 16 }
        val cut = rows.cut(Box(1, 1, 3, 2))
        assertEquals(8, cut.size)
        assertEquals(17, cut[0].toInt())
        assertEquals(33, cut[4].toInt())
    }

    @Test
    fun `창의 테두리가 장면에 보일 때만 찍힌 것으로 본다`() {
        val edge = { x: Int, y: Int -> x in 20 until 80 && y in 40 until 90 && (x < 24 || x >= 76 || y < 44 || y >= 86) }
        fun shown(paint: (x: Int, y: Int) -> Boolean) = rowsWith(120, 200) { x, y -> if (paint(x, y)) EDGE_COLOR else 0x202830 }.shows(window, 4)
        assertTrue(shown(edge))
        assertFalse(shown { _, _ -> false })
        // 색이 우연히 한쪽에만 있는 것으로는 부족하다.
        assertFalse(shown { x, y -> edge(x, y) && y < 50 })
        // 화면이 전부 그 색이면 창이 아니다.
        assertFalse(shown { _, _ -> true })
    }

    /** 우리 창이 떠 있는 화면. 바탕과 테두리의 색은 paint가 정한 대로 바뀌어 찍힌다. */
    private fun windowUnder(paint: (color: Int) -> Int) = rowsWith(120, 200) { x, y ->
        paint(
            when {
                x !in 20 until 80 || y !in 40 until 90 -> 0xF4F4F4
                x < 24 || x >= 76 || y < 44 || y >= 86 -> EDGE_COLOR
                y < 56 -> 0x18211F
                else -> 0x0E1413
            },
        )
    }

    private fun Int.channels(change: (value: Int, channel: Int) -> Double) = (0..2).fold(0) { color, it -> (color shl 8) + change(this shr (16 - it * 8) and 0xFF, it).toInt() }

    @Test
    fun `다른 앱이 화면에 색을 덮어도 창의 자리를 안다`() {
        // 화면을 어둡게 하거나 청색광을 줄이는 앱. 덮는 색과 그 불투명도
        for ((color, share) in listOf(0x000000 to 0.25, 0x000000 to 0.6, 0xFF8C00 to 0.2, 0xFF3C00 to 0.5)) {
            val scene = windowUnder { it.channels { value, channel -> value * (1 - share) + (color shr (16 - channel * 8) and 0xFF) * share } }
            assertEquals("덮은 색 ${Integer.toHexString(color)} $share", window, scene.coveredBy(app = null, window, screen, 4, mayHide = false))
        }
        // 색 온도를 바꾸는 휴대폰은 파랑과 초록만 줄인다.
        assertTrue(windowUnder { it.channels { value, channel -> value * listOf(1.0, 0.8, 0.55)[channel] } }.shows(window, 4))
    }

    @Test
    fun `창의 자리에 다른 네모가 있어도 우리 창으로 보지 않는다`() {
        fun framed(border: Int, inside: Int) = rowsWith(120, 200) { x, y -> if (x in 24 until 76 && y in 44 until 86) inside else border }.shows(window, 4)
        assertFalse(framed(border = 0xFFFFFF, inside = 0x101010))
        assertFalse(framed(border = 0x6E6E6E, inside = 0x000000))
        assertFalse(framed(border = 0x101010, inside = 0xFFFFFF))
        assertFalse(framed(border = 0x2A3FC0, inside = 0x0A0A12))
        assertFalse(framed(border = 0xC8C8C8, inside = 0xFFFFFF))
    }

    @Test
    fun `장면마다 우리 창이 가린 자리를 알린다`() {
        val framed = rowsWith(120, 200) { x, y -> if (x in 20 until 80 && y in 40 until 90 && (x < 24 || x >= 76 || y < 44 || y >= 86)) EDGE_COLOR else 0 }
        val plain = rowsWith(120, 200) { _, _ -> 0 }
        // 앱이 앞에 있으면 앱이 차지한 자리
        assertEquals(Box(0, 100, 120, 200), plain.coveredBy(app = Box(0, 100, 120, 200), window = null, screen, 4, mayHide = false))
        // 떠 있는 창은 찍혔을 때만
        assertEquals(window, framed.coveredBy(app = null, window, screen, 4, mayHide = false))
        assertEquals(null, plain.coveredBy(app = null, window, screen, 4, mayHide = false))
        assertEquals(null, plain.coveredBy(app = null, window = null, screen, 4, mayHide = false))
        // 장면의 크기가 화면과 다르면 한 앱만 찍는 것이라 우리 창이 없다.
        assertEquals(null, rowsWith(120, 100) { _, _ -> 0 }.coveredBy(app = Box(0, 100, 120, 200), window = null, screen, 4, mayHide = false))
    }

    @Test
    fun `창이 찍히는 캡처에서 창을 찾지 못하면 다 가려진 것으로 본다`() {
        // 창을 끌거나 휴대폰을 돌리는 중에는 아는 자리와 찍힌 자리가 다르다. 어디를 가렸는지 모르므로 읽으면 안 된다.
        val plain = rowsWith(120, 200) { _, _ -> 0 }
        assertEquals(screen, plain.coveredBy(app = null, window, screen, 4, mayHide = true))
        assertEquals(Box(0, 0, 200, 120), rowsWith(200, 120) { _, _ -> 0 }.coveredBy(app = null, window, screen, 4, mayHide = true))
        assertEquals(null, plain.coveredBy(app = null, window = null, screen, 4, mayHide = true))
    }

    @Test
    fun `창이 찍히는 캡처인지 모르는 처음 2초는 찍힌다고 본다`() {
        // 한 앱만 공유하면 창이 끝까지 찍히지 않는다. 2초가 지나도 보이지 않으면 그런 캡처로 본다.
        val single = WindowSight()
        assertTrue(single.mayHide(now = 5_000))
        assertTrue(single.mayHide(now = 6_999))
        assertFalse(single.mayHide(now = 7_000))
        val whole = WindowSight()
        assertTrue(whole.mayHide(now = 5_000))
        whole.saw()
        assertTrue(whole.mayHide(now = 60_000))
    }

    @Test
    fun `화면을 다 가렸는지 알아본다`() {
        assertTrue(EVERYWHERE.covers(screen))
        assertTrue(screen.covers(screen))
        assertFalse(Box(0, 100, 120, 200).covers(screen))
    }

    @Test
    fun `다 가려진 장면에는 화소를 담지 않는다`() {
        val frame = hiddenFrame(120, 200)
        assertEquals(screen, frame.area)
        assertEquals(screen, frame.cover)
        assertEquals(0, frame.pixels.size)
    }

    @Test
    fun `앱 안의 로컬 출처가 요청할 때만 장면을 건넨다`() {
        assertTrue(isLocalFrameRequest("https", "localhost", "/_screen/frame"))
        assertTrue(isLocalFrameRequest("https", "LOCALHOST", "/_screen/frame"))
        assertTrue(isLocalFrameRequest("https", "localhost", "/_screen/frame", port = -1))
        assertFalse(isLocalFrameRequest("http", "localhost", "/_screen/frame"))
        assertFalse(isLocalFrameRequest("https", "evil.example", "/_screen/frame"))
        assertFalse(isLocalFrameRequest("https", null, "/_screen/frame"))
        assertFalse(isLocalFrameRequest("https", "localhost", "/_screen/frame/extra"))
        assertFalse("포트가 붙은 localhost는 다른 출처다", isLocalFrameRequest("https", "localhost", "/_screen/frame", port = 8443))
    }
}
