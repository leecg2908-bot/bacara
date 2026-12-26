package com.example.scoreboard

import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Test

class CaptureServiceTest {
    /** 시험용 안드로이드의 Intent는 넣은 값을 기억하지 않는다. */
    private class Command(private val name: String?) : Intent() {
        override fun getAction() = name
    }

    private val app = object : ContextWrapper(null) {
        override fun startForegroundService(service: Intent): ComponentName? = null
    }

    /** 시스템은 서비스에 온 명령을 보낸 차례대로 건넨다. 답이 온 횟수를 돌려준다. */
    private fun answers(vararg commands: String?): Int {
        var count = 0
        val service = CaptureService()
        CaptureService.start(app, CaptureService.Request(Intent(), "", "") { count++ })
        commands.forEachIndexed { at, name -> service.onStartCommand(Command(name), 0, at + 1) }
        return count
    }

    @Test
    fun `시작 요청에 한 번 답한다`() = assertEquals(1, answers(null))

    @Test
    fun `화면을 다시 고르는 순간 알림의 중단을 눌러도 시작 요청에 답한다`() = assertEquals(1, answers("stop", null))
}
