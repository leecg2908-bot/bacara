package com.example.scoreboard

import android.content.Context
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.view.Display

/** 화면 캡처 한 번. 가장 최근 장면 한 장만 들고 있다가 건네고, 어디에도 저장하지 않는다. */
class ScreenCapture(private val context: Context, private val projection: MediaProjection, private val onEnd: (ScreenCapture) -> Unit) {
    val id = ++count
    private val thread = HandlerThread("screen-capture").apply { start() }
    private val handler = Handler(thread.looper)
    private val displays = context.getSystemService(DisplayManager::class.java)
    private val density = context.resources.displayMetrics.densityDpi
    private var reader: ImageReader
    private var latest: Image? = null
    private var isEnded = false
    private val sight = WindowSight()
    private val virtual: VirtualDisplay

    /** 14부터는 시스템이 캡처한 내용의 크기를 알려 준다. */
    private val rotation = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) = Unit
        override fun onDisplayRemoved(id: Int) = Unit
        override fun onDisplayChanged(id: Int) {
            if (id == Display.DEFAULT_DISPLAY) context.screenBox().let { resize(it.width, it.height) }
        }
    }

    init {
        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() = end()
            override fun onCapturedContentResize(width: Int, height: Int) = resize(width, height)
        }, handler)
        val size = context.screenBox()
        reader = newReader(size.width, size.height)
        virtual = checkNotNull(
            projection.createVirtualDisplay(
                "screen", reader.width, reader.height, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.surface, null, handler,
            ),
        )
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) displays.registerDisplayListener(rotation, handler)
    }

    /**
     * 마지막으로 건넨 뒤에 새로 온 장면. 없으면 null
     * share는 읽을 부분의 비율. 없으면 전체를 준다. app과 window는 지금 우리 앱과 떠 있는 창의 자리
     * 앱이 화면을 다 가렸으면 새 장면이 없어도 가려졌다고 답한다. 한 앱만 공유하면 그동안 장면이 오지 않는다.
     * 읽는 동안 reader를 닫으면 앱이 죽는다. 그래서 장면을 읽고 바꾸고 닫는 일은 한 번에 하나만 한다.
     */
    @Synchronized
    fun take(share: String?, app: Box?, window: Box?, edge: Int): Frame? {
        val screen = context.screenBox()
        if (app?.covers(screen) == true) {
            drop()
            return hiddenFrame(reader.width, reader.height)
        }
        val image = latest ?: return null
        latest = null
        return image.use {
            val plane = it.planes[0]
            val rows = Rows(it.width, it.height, plane.rowStride, plane.buffer)
            val whole = Box(0, 0, it.width, it.height)
            val area = whole.part(share) ?: whole
            val cover = rows.coveredBy(app, window, screen, edge, window != null && sight.mayHide(SystemClock.elapsedRealtime()))
            if (cover != null && cover == window) sight.saw()
            if (cover == whole) hiddenFrame(it.width, it.height) else Frame(it.width, it.height, area, rows.cut(area), cover)
        }
    }

    /** 들고 있던 장면을 버린다. 앱이 뒤로 간 직후에는 앱이 찍힌 장면이 남아 있다. */
    @Synchronized
    fun drop() {
        latest?.close()
        latest = null
    }

    fun stop() {
        if (isEnded) return
        projection.stop()
        end()
    }

    private fun newReader(width: Int, height: Int) = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3).apply {
        setOnImageAvailableListener({ keep(it) }, handler)
    }

    @Synchronized
    private fun keep(from: ImageReader) {
        if (from !== reader || isEnded) return
        val image = from.acquireLatestImage() ?: return
        drop()
        latest = image
    }

    @Synchronized
    private fun resize(width: Int, height: Int) {
        val old = reader
        if (isEnded || (old.width == width && old.height == height)) return
        latest = null
        reader = newReader(width, height)
        // 받을 곳을 비우지 않고 크기를 바꾸면, 가끔 시스템이 돌리기 전의 배율로 계속 그려 장면이 작게 찍힌다.
        virtual.surface = null
        virtual.resize(width, height, density)
        virtual.surface = reader.surface
        old.close()
    }

    private fun end() {
        synchronized(this) {
            if (isEnded) return
            isEnded = true
            latest = null
            displays.unregisterDisplayListener(rotation)
            virtual.release()
            reader.close()
        }
        thread.quitSafely()
        onEnd(this)
    }

    private companion object {
        var count = 0
    }
}
