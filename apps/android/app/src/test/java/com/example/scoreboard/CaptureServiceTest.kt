package com.example.scoreboard

import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import java.util.concurrent.CancellationException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** 시스템은 서비스에 온 명령을 보낸 차례대로 건넨다. 여기서는 시험이 그 차례를 정한다. */
class CaptureServiceTest {
    /** 시험용 안드로이드의 Intent는 넣은 값을 기억하지 않는다. */
    private class Command(private val name: String?) : Intent() {
        override fun getAction() = name
    }

    private val app = object : ContextWrapper(null) {
        override fun startForegroundService(service: Intent): ComponentName? = null
    }
    private val service = CaptureService()
    private var commands = 0

    /** 시험용 안드로이드에는 캡처할 화면이 없다. 캡처를 시작하려 했으면 "시도", 시작하지 않고 끝냈으면 "중단"이 남는다. */
    private val answers = mutableListOf<String>()

    private fun ask(name: String) = CaptureService.Request(Intent(), "", "") { error ->
        answers += "$name ${if (error is CancellationException) "중단" else "시도"}"
    }.also { CaptureService.start(app, it) }

    private fun arrive(name: String?) = service.onStartCommand(Command(name), 0, ++commands)

    private val running = CaptureService::class.java.getDeclaredField("capture").apply { isAccessible = true }

    /** 이미 돌고 있는 캡처. 만들 때 필요한 화면이 없어 생성자를 거치지 않는다. */
    private fun keepCapturing() {
        val unsafe = Class.forName("sun.misc.Unsafe").getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
        val capture = unsafe.javaClass.getMethod("allocateInstance", Class::class.java).invoke(unsafe, ScreenCapture::class.java)
        ScreenCapture::class.java.getDeclaredField("isEnded").apply { isAccessible = true }.set(capture, true)
        running.set(null, capture)
    }

    @After
    fun `다음 시험에 캡처를 남기지 않는다`() = running.set(null, null)

    @Test
    fun `시작 요청에 한 번 답한다`() {
        ask("처음")
        arrive(null)
        assertEquals(listOf("처음 시도"), answers)
    }

    @Test
    fun `다시 고르고 동의한 직후 알림의 중단을 누르면 앞 캡처를 끝내고 새 캡처도 시작하지 않는다`() {
        keepCapturing()
        val request = ask("새")
        arrive("stop")
        assertNull(CaptureService.capture)
        assertNull("받은 동의를 들고 있지 않는다", request.consent)
        arrive(null)
        assertEquals(listOf("새 중단"), answers)
    }

    @Test
    fun `중단을 두 번 눌러도 한 번만 답한다`() {
        ask("새")
        arrive("stop")
        arrive("stop")
        arrive(null)
        assertEquals(listOf("새 중단"), answers)
    }

    @Test
    fun `떠 있는 창을 닫아도 아직 시작하지 않은 캡처까지 끝낸다`() {
        ask("새")
        CaptureService.stop(null)
        arrive(null)
        assertEquals(listOf("새 중단"), answers)
    }

    @Test
    fun `앞 캡처만 끝내 달라고 하면 새 캡처는 그대로 시작한다`() {
        ask("새")
        CaptureService.stop(3)
        arrive(null)
        assertEquals(listOf("새 시도"), answers)
    }

    @Test
    fun `중단한 뒤 새로 고르면 시작한다`() {
        ask("새")
        arrive("stop")
        arrive(null)
        ask("다음")
        arrive(null)
        assertEquals(listOf("새 중단", "다음 시도"), answers)
    }

    @Test
    fun `중단한 요청의 시작 명령이 늦게 와도 그사이 새로 고른 캡처를 끝내지 않는다`() {
        ask("새")
        arrive("stop")
        ask("다음")
        arrive(null)
        assertEquals(listOf("새 중단", "다음 시도"), answers)
        keepCapturing()
        arrive(null)
        assertNotNull(CaptureService.capture)
    }
}
