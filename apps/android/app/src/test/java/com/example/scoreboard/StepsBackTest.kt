package com.example.scoreboard

import org.junit.Assert.assertEquals
import org.junit.Test

class StepsBackTest {
    @Test
    fun `처음 화면이거나 아직 열린 화면이 없으면 갈 곳이 없다`() {
        assertEquals(0, stepsBack(listOf("/")))
        assertEquals(0, stepsBack(emptyList()))
    }

    @Test
    fun `바로 앞이 다른 화면이면 한 칸 간다`() = assertEquals(-1, stepsBack(listOf("/", "/capture")))

    @Test
    fun `같은 기록판이 쌓여 있으면 갈 곳이 없다`() = assertEquals(0, stepsBack(listOf("/", "/", "/", "/")))

    @Test
    fun `같은 기록판이 쌓여 있으면 그 앞의 다른 화면까지 건너뛴다`() = assertEquals(-3, stepsBack(listOf("/", "/settings", "/", "/", "/")))
}
