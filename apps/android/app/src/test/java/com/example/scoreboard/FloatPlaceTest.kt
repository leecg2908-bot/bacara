package com.example.scoreboard

import org.junit.Assert.assertEquals
import org.junit.Test

class FloatPlaceTest {
    private val screen = Box(0, 0, 1080, 2400)

    @Test
    fun `창은 화면 밖으로 나가지 않는다`() {
        assertEquals(Box(0, 0, 840, 630), Box(-50, -20, 790, 610).inside(screen))
        assertEquals(Box(240, 1770, 1080, 2400), Box(900, 2300, 1740, 2930).inside(screen))
        assertEquals(Box(100, 200, 940, 830), Box(100, 200, 940, 830).inside(screen))
    }

    @Test
    fun `창이 화면보다 크면 왼쪽 위에 맞춘다`() {
        assertEquals(Box(0, 0, 1200, 630), Box(-300, 0, 900, 630).inside(screen))
    }

    @Test
    fun `비율로 적은 자리를 화소로 바꾼다`() {
        assertEquals(Box(0, 1200, 540, 1800), screen.part("0.0,0.5,0.5,0.25"))
        // 화면을 벗어난 값은 화면 안으로 자르고, 가장자리의 화소가 빠지지 않게 바깥으로 넓힌다.
        assertEquals(Box(0, 0, 1080, 2400), screen.part("-0.5,-0.5,2,2"))
        assertEquals(Box(0, 0, 2, 3), Box(0, 0, 10, 10).part("0.01,0.01,0.12,0.22"))
        for (broken in listOf(null, "", "1,2,3", "a,b,c,d", "0,0,0,0", "NaN,0,1,1", "2,2,1,1")) assertEquals(null, screen.part(broken))
    }

    private val topLeft = Box(0, 100, 840, 730)
    private val topRight = Box(240, 100, 1080, 730)
    private val bottomRight = Box(240, 1670, 1080, 2300)
    private val bottomLeft = Box(0, 1670, 840, 2300)
    private val room = Box(0, 100, 1080, 2300)

    @Test
    fun `로드 판의 자리를 모르면 네 구석을 차례로 돈다`() {
        assertEquals(topRight, topLeft.nextCorner(room, null))
        assertEquals(bottomRight, topRight.nextCorner(room, null))
        assertEquals(bottomLeft, bottomRight.nextCorner(room, null))
        assertEquals(topLeft, bottomLeft.nextCorner(room, null))
    }

    @Test
    fun `끌어서 옮긴 창은 가장 가까운 구석의 다음 구석으로 간다`() {
        assertEquals(bottomRight, Box(200, 300, 1040, 930).nextCorner(room, null))
    }

    @Test
    fun `로드 판을 가리는 구석은 건너뛴다`() {
        val board = Box(0, 1700, 1080, 2010)
        assertEquals(topLeft, topRight.nextCorner(room, board))
        assertEquals(topRight, topLeft.nextCorner(room, board))
        assertEquals(topLeft, bottomLeft.nextCorner(room, board))
    }

    @Test
    fun `가로 화면에서 옆이 비어 있으면 옆으로 간다`() {
        val board = Box(0, 0, 1300, 1080)
        assertEquals(Box(1560, 450, 2400, 1080), Box(1560, 0, 2400, 630).nextCorner(Box(0, 0, 2400, 1080), board))
    }

    @Test
    fun `모든 구석이 가리면 가장 덜 가리는 곳으로 간다`() {
        assertEquals(topLeft, bottomLeft.nextCorner(room, Box(0, 700, 1080, 2300)))
    }

    @Test
    fun `창이 화면만큼 넓으면 왼쪽과 오른쪽을 같은 구석으로 본다`() {
        assertEquals(Box(0, 1670, 1080, 2300), Box(0, 100, 1080, 730).nextCorner(room, null))
    }

    @Test
    fun `휴대폰을 돌렸다가 되돌리면 창을 놓았던 자리로 돌아간다`() {
        val wide = Box(0, 0, 2400, 1080)
        val wideRoom = Box(100, 60, 2300, 1080)
        val spots = Spots()
        spots.keep(screen, bottomLeft)
        val turned = spots.find(wide, bottomLeft, wideRoom)
        assertEquals(Box(100, 450, 940, 1080), turned)
        assertEquals(bottomLeft, spots.find(screen, turned, room))
        // 돌린 동안 옮긴 자리는 그 화면에서만 쓴다.
        val moved = spots.keep(wide, Box(1400, 60, 2240, 690))
        assertEquals(bottomLeft, spots.find(screen, moved, room))
        assertEquals(moved, spots.find(wide, bottomLeft, wideRoom))
    }

    @Test
    fun `창이 커지면 놓았던 자리에서 화면 안으로만 옮긴다`() {
        val spots = Spots()
        spots.keep(screen, bottomLeft)
        assertEquals(Box(0, 1400, 1080, 2300), spots.find(screen, Box(0, 1670, 1080, 2570), room))
    }

    @Test
    fun `큰 글자는 창과 함께 화면에 들어가는 만큼만 키운다`() {
        val wide = Box(0, 0, 1080, 2300)
        assertEquals(1f, fitScale(1f, 840, 630, wide))
        assertEquals(1.2f, fitScale(1.2f, 840, 630, wide))
        assertEquals(1080f / 840, fitScale(2f, 840, 630, wide))
        assertEquals(1000f / 630, fitScale(2f, 840, 630, Box(0, 0, 2400, 1000)))
        // 작은 글자를 골라도 누르는 자리가 줄지 않게 창은 줄이지 않는다.
        assertEquals(1f, fitScale(0.85f, 840, 630, wide))
    }
}
