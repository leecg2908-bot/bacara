package com.example.scoreboard

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AppOpsManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.webkit.WebView
import android.widget.FrameLayout
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt

/** 웹 화면 하나를 앱과 다른 앱 위의 창 사이에서 옮긴다. 같은 화면이라 기록과 상태가 하나로 이어진다. onBlocked는 창이 떠 있는데 권한을 껐을 때 부른다. */
class FloatingHost(activity: Activity, private val web: WebView, private val onChange: () -> Unit, private val onBlocked: () -> Unit) {
    /** 앱이 뒤에 있으면 액티비티의 화면 정보는 휴대폰을 돌려도 바뀌지 않는다. 그래서 창의 것을 따로 만든다. */
    private val context: Context =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) activity.createWindowContext(LayoutParams.TYPE_APPLICATION_OVERLAY, null) else activity.applicationContext
    private val windows = context.getSystemService(WindowManager::class.java)
    private var frame: DragFrame? = null
    private var home: ViewGroup? = null
    private var homeParams: ViewGroup.LayoutParams? = null
    private val params = LayoutParams(
        0, 0, LayoutParams.TYPE_APPLICATION_OVERLAY,
        LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCH_MODAL or LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.OPAQUE,
    ).apply {
        gravity = Gravity.TOP or Gravity.START
        // 막대와 카메라 구멍은 room이 피한다. 시스템이 또 밀어내면 막대가 숨고 나타날 때마다 창이 움직인다.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fitInsetsTypes = 0
            layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
    }

    /** 테두리의 굵기(화소) */
    val edge = ceil(2 * context.resources.displayMetrics.density).toInt()
    @Volatile private var place: Box? = null
    private val spots = Spots()
    private val permissions = context.getSystemService(AppOpsManager::class.java)
    /** 권한을 끄면 시스템은 창을 숨기기만 하고 알리지 않는다. */
    private val onPermission = AppOpsManager.OnOpChangedListener { _, _ ->
        context.mainExecutor.execute { if (isShown && !Settings.canDrawOverlays(context)) onBlocked() }
    }
    val isShown get() = frame != null

    /** 화면에서 창이 차지한 자리. 휴대폰을 돌리면 알림 없이 바뀌므로 볼 때마다 다시 잰다. 다른 스레드에서도 부른다. */
    fun place(): Box? {
        web.post { frame?.settle() }
        return place
    }

    fun show() {
        if (frame != null) return
        home = web.parent as ViewGroup
        homeParams = web.layoutParams
        home?.removeView(web)
        val next = DragFrame()
        next.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        fit()
        windows.addView(next, params)
        frame = next
        permissions.startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, context.packageName, onPermission)
        onChange()
    }

    fun hide() {
        val shown = frame ?: return
        frame = null
        place = null
        permissions.stopWatchingMode(onPermission)
        shown.removeView(web)
        windows.removeViewImmediate(shown)
        matchFont(context.resources.configuration)
        home?.addView(web, 0, homeParams)
        onChange()
    }

    /** 앱에서는 시스템의 글자 크기를 그대로 쓴다. 웹뷰는 만들어질 때의 크기만 알고 그 뒤에 바뀐 것은 모른다. */
    fun matchFont(config: Configuration) {
        if (!isShown) web.settings.textZoom = (config.fontScale * 100).roundToInt()
    }

    /** 끌지 않고도 옮길 수 있게, 읽을 로드 판을 가리지 않는 다음 구석으로 보낸다. */
    fun move(board: String?) {
        val shown = frame ?: return
        val here = Box(params.x, params.y, params.x + params.width, params.y + params.height)
        shown.moveTo(here.nextCorner(room(), context.screenBox().part(board)))
    }

    /** 창을 놓을 수 있는 자리. 막대와 카메라 구멍을 뺀다. 전체 화면 앱에서는 막대가 숨어 있다가 다시 나오므로 숨어 있어도 비워 둔다. */
    private fun room(): Box {
        val screen = context.screenBox()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val taken = windows.maximumWindowMetrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            return Box(taken.left, taken.top, screen.right - taken.right, screen.bottom - taken.bottom)
        }
        // 10에는 창 밖에서 막대의 자리를 묻는 방법이 없다. 막대는 위와 아래에 있고, 가로로 돌리면 옆으로 갈 수 있다.
        val top = systemSize("status_bar_height")
        val bottom = systemSize("navigation_bar_height")
        val side = if (screen.width > screen.height) maxOf(top, bottom) else 0
        return Box(side, top, screen.right - side, screen.bottom - bottom)
    }

    @SuppressLint("DiscouragedApi", "InternalInsetResource")
    private fun systemSize(name: String) = context.resources.run { getDimensionPixelSize(getIdentifier(name, "dimen", "android")) }

    /** 화면과 글자 크기에 맞춰 창의 크기와 자리를 정한다. */
    private fun fit() {
        val room = room()
        val density = context.resources.displayMetrics.density
        val font = context.resources.configuration.fontScale
        val inner = Box(0, 0, room.width - 2 * edge, room.height - 2 * edge)
        val scale = fitScale(font, (WIDTH * density).roundToInt(), (HEIGHT * density).roundToInt(), inner)
        params.width = (WIDTH * density * scale).roundToInt() + 2 * edge
        params.height = (HEIGHT * density * scale).roundToInt() + 2 * edge
        web.settings.textZoom = (min(font, scale) * 100).toInt()
        val spot = spots.find(context.screenBox(), Box(params.x, params.y, params.x + params.width, params.y + params.height), room)
        params.x = spot.left
        params.y = spot.top
    }

    private companion object {
        /** 웹의 떠 있는 창 화면이 쓰는 크기(dp) */
        const val WIDTH = 320
        const val HEIGHT = 240
    }

    /** 누르면 웹 화면으로 보내고, 끌면 창을 옮긴다. */
    private inner class DragFrame : FrameLayout(context) {
        private val slop = ViewConfiguration.get(context).scaledTouchSlop
        private var fromX = 0f
        private var fromY = 0f
        private var from = Box(0, 0, 0, 0)

        init {
            setBackgroundColor(EDGE_COLOR or (0xFF shl 24))
            setPadding(edge, edge, edge, edge)
        }

        fun moveTo(next: Box) {
            val inside = next.inside(room())
            if (inside.left == params.x && inside.top == params.y) return
            spots.keep(context.screenBox(), inside)
            params.x = inside.left
            params.y = inside.top
            windows.updateViewLayout(this, params)
        }

        /** 휴대폰을 돌리거나 글자 크기를 바꾸면 불린다. */
        override fun onConfigurationChanged(newConfig: Configuration) {
            super.onConfigurationChanged(newConfig)
            if (frame !== this) return
            fit()
            windows.updateViewLayout(this, params)
        }

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            super.onLayout(changed, left, top, right, bottom)
            settle()
        }

        fun settle(): Box? {
            if (!isAttachedToWindow || frame !== this) return null
            val at = IntArray(2).also(::getLocationOnScreen)
            return Box(at[0], at[1], at[0] + width, at[1] + height).also { place = it }
        }

        override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
            if (event.actionMasked == MotionEvent.ACTION_DOWN) {
                fromX = event.rawX
                fromY = event.rawY
                from = settle() ?: from
            }
            return event.actionMasked == MotionEvent.ACTION_MOVE && (abs(event.rawX - fromX) > slop || abs(event.rawY - fromY) > slop)
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (event.actionMasked == MotionEvent.ACTION_MOVE) moveTo(from.at(from.left + (event.rawX - fromX).roundToInt(), from.top + (event.rawY - fromY).roundToInt()))
            return true
        }
    }
}
