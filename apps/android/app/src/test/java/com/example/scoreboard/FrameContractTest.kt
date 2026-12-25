package com.example.scoreboard

import java.io.File
import java.nio.ByteBuffer
import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 웹 ↔ 안드로이드 장면 전달 계약. tests/contract/screen-frame.txt의 골든 값을
 * 웹 쪽 시험(tests/contract/screenFrame.test.ts)과 공유한다. 한쪽을 바꾸면 반대쪽 시험이 깨진다.
 */
class FrameContractTest {
    private val golden: Map<String, String> by lazy {
        var dir: File? = File(System.getProperty("user.dir"))
        while (dir != null && !File(dir, "tests/contract/screen-frame.txt").exists()) dir = dir.parentFile
        val file = File(dir ?: error("tests/contract/screen-frame.txt를 찾을 수 없습니다"), "tests/contract/screen-frame.txt")
        file.readLines()
            .filter { it.contains('=') && !it.startsWith("#") }
            .associate { it.substringBefore('=') to it.substringAfter('=') }
    }

    /** 골든과 같은 화소 공식. 화소 (x,y)의 RGBA = (x*10+1, y*10+2, x+y, 255). 줄마다 여백 8바이트를 더해 stride 처리까지 본다. */
    private fun screenRows(width: Int, height: Int): Rows {
        val stride = width * 4 + 8
        val bytes = ByteArray(stride * height)
        for (y in 0 until height) for (x in 0 until width) {
            val at = y * stride + x * 4
            bytes[at] = (x * 10 + 1).toByte()
            bytes[at + 1] = (y * 10 + 2).toByte()
            bytes[at + 2] = (x + y).toByte()
            bytes[at + 3] = 255.toByte()
        }
        return Rows(width, height, stride, ByteBuffer.wrap(bytes))
    }

    @Test
    fun `웹이 보내는 area 비율을 골든의 화소 상자로 푼다`() {
        val (width, height) = golden.getValue("screen").split(",").map(String::toInt)
        val area = Box(0, 0, width, height).part(golden.getValue("area-query")) ?: error("area를 풀지 못했습니다")
        // FrameClient가 x-area 머리말에 적는 형식: "왼쪽,위,너비,높이"
        assertEquals(golden.getValue("x-area"), "${area.left},${area.top},${area.width},${area.height}")
        // x-size 머리말에 적는 형식: "화면너비,화면높이"
        assertEquals(golden.getValue("x-size"), "$width,$height")
    }

    @Test
    fun `잘라 낸 화소가 골든의 몸체와 바이트 단위로 같다`() {
        val (width, height) = golden.getValue("screen").split(",").map(String::toInt)
        val area = Box(0, 0, width, height).part(golden.getValue("area-query")) ?: error("area를 풀지 못했습니다")
        val body = screenRows(width, height).cut(area)
        assertArrayEquals(Base64.getDecoder().decode(golden.getValue("body-base64")), body)
    }
}
