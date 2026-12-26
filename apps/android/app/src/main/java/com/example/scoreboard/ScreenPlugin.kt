package com.example.scoreboard

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException
import java.util.concurrent.CancellationException
import kotlin.concurrent.thread

/** 저장할 곳을 고르는 동안 파일의 내용을 두는 곳 */
fun draftFile(context: Context) = File(context.cacheDir, "draft")

/** 화면 캡처와 떠 있는 창을 웹 화면에 이어 준다. 로드를 읽거나 기록을 판단하지 않는다. */
@CapacitorPlugin(name = "Screen")
class ScreenPlugin : Plugin() {
    private lateinit var floating: FloatingHost
    private lateinit var gateway: ServerGateway
    /** 앱이 앞에 있을 때 화면에서 차지한 자리. 뒤에 있으면 null. 장면을 건네는 스레드에서도 읽는다. */
    @Volatile private var place: Box? = null
    /** 캡처하지 않을 때도 떠 있는 창을 쓰겠다고 했다. */
    private var wantsFloating = false
    private val draft by lazy { draftFile(context) }
    private val tellEnd = { reason: String -> notifyListeners("ended", JSObject().put("reason", reason)) }

    override fun load() {
        floating = FloatingHost(activity, bridge.webView, ::surface, ::close)
        gateway = ServerGateway(BuildConfig.SERVER_ORIGIN, KeystoreTokenVault(context))
        // 웹 화면이 죽으면 앱의 화면을 새로 만든다. 끊긴 캡처는 새 웹 화면이 알린다.
        bridge.webViewClient = FrameClient(bridge, activity::recreate, ::frame, gateway::fetchProfiles)
        CaptureService.onEnd = tellEnd
        activity.window.decorView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> look() }
    }

    /** 화면을 나눠 쓰면 앱의 크기는 그대로인데 자리만 알림 없이 바뀔 수 있다. 그래서 건넬 때마다 다시 잰다. */
    private fun frame(share: String?): Frame? {
        bridge.webView.post(::look)
        return CaptureService.capture?.take(share, place, floating.place(), floating.edge)
    }

    /**
     * 웹 화면이 시작할 때 한 번 묻는다. name은 휴대폰의 앱 목록에 나오는 이름. 앱에서 고른 언어와 다를 수 있다.
     * wasCut이면 앞의 웹 화면이 캡처하던 중에 없어졌다. 그 캡처가 아직 돌고 있어도 읽을 화면이 없으므로 끝낸다.
     */
    @PluginMethod
    fun status(call: PluginCall) {
        val wasCut = CaptureService.takeCut(context)
        if (wasCut) activity.runOnUiThread { CaptureService.stop(null) }
        call.resolve(
            surfaceNow()
                .put("name", context.applicationInfo.loadLabel(context.packageManager).toString())
                .put("wasCut", wasCut)
                .put("hasServer", gateway.isConfigured),
        )
    }

    /** 서버 주소가 설정된 빌드에서 Keystore 토큰을 붙여 API를 부른다. 웹 화면에는 토큰을 건네지 않는다. */
    @PluginMethod
    fun api(call: PluginCall) {
        val method = call.getString("method") ?: "GET"
        val path = call.getString("path").orEmpty()
        val body = call.getString("body")
        thread {
            try {
                val reply = gateway.forwardApi(method, path, body)
                call.resolve(
                    JSObject()
                        .put("status", reply.status)
                        .put("body", reply.body)
                        .apply {
                            reply.contentType?.let { put("contentType", it) }
                            reply.retryAfter?.let { put("retryAfter", it) }
                        },
                )
            } catch (error: Exception) {
                call.reject("network", "network", error)
            }
        }
    }

    /** 다른 앱 위에 표시하는 권한의 설정을 연다. 앱으로 돌아오면 surface로 결과를 알린다. */
    @PluginMethod
    fun allowOverlay(call: PluginCall) {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")))
        call.resolve()
    }

    /** 동의는 저장하지 않고 연결할 때마다 받는다. title과 stop은 알림에 보일 글자 */
    @PluginMethod
    fun start(call: PluginCall) =
        startActivityForResult(call, context.getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent(), "consented")

    @ActivityCallback
    private fun consented(call: PluginCall?, result: ActivityResult) {
        val consent = result.data
        if (call == null || result.resultCode != Activity.RESULT_OK || consent == null) {
            call?.reject("cancelled", "cancelled")
            return
        }
        // 한 앱만 고르면 그 앱이 먼저 열려 이 앱은 이미 뒤에 있다. 창을 먼저 띄워야 뒤에서도 캡처를 시작할 수 있다.
        if (place == null) float()
        CaptureService.start(context, CaptureService.Request(consent, call.getString("title").orEmpty(), call.getString("stop").orEmpty()) { error ->
            when (error) {
                null -> call.resolve(JSObject().put("id", CaptureService.capture?.id))
                is CancellationException -> call.reject("cancelled", "cancelled")
                else -> call.reject("failed", "failed", error)
            }
        })
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        val id = call.getInt("id")
        activity.runOnUiThread { CaptureService.stop(id) }
        call.resolve()
    }

    /** 앱을 뒤로 보내고 떠 있는 창을 띄운다. */
    @PluginMethod
    fun leave(call: PluginCall) {
        wantsFloating = true
        activity.runOnUiThread { activity.moveTaskToBack(true) }
        call.resolve()
    }

    @PluginMethod
    fun openApp(call: PluginCall) {
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    @PluginMethod
    fun closeWindow(call: PluginCall) {
        activity.runOnUiThread(::close)
        call.resolve()
    }

    /** 떠 있는 창을 닫고 캡처도 끝낸다. 보이지 않는 채로 기록하지 않는다. 앱은 뒤에 그대로 있다. */
    private fun close() {
        wantsFloating = false
        CaptureService.stop(null)
        floating.hide()
    }

    @PluginMethod
    fun moveWindow(call: PluginCall) {
        val board = call.getString("board")
        activity.runOnUiThread { floating.move(board) }
        call.resolve()
    }

    /**
     * 사용자가 고른 곳에 파일을 저장한다. 시스템은 고르는 동안 call의 값을 1MB까지만 보관하고, 넘으면 앱이 죽는다.
     * 그래서 내용은 앱 안의 임시 파일에 둔다. 고르는 사이에 앱이 꺼졌다 켜져도 저장된다.
     */
    @PluginMethod
    fun saveFile(call: PluginCall) {
        try {
            draft.writeText(call.getString("content").orEmpty())
        } catch (error: IOException) {
            return call.reject("failed", "failed", error)
        }
        call.data.remove("content")
        val picker = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(call.getString("type") ?: "text/plain").putExtra(Intent.EXTRA_TITLE, call.getString("name"))
        try {
            startActivityForResult(call, picker, "picked")
        } catch (error: ActivityNotFoundException) {
            // 파일을 고르는 시스템 앱을 꺼 둔 휴대폰이 있다.
            draft.delete()
            call.reject("failed", "failed", error)
        }
    }

    @ActivityCallback
    private fun picked(call: PluginCall?, result: ActivityResult) {
        val target = result.data?.data
        if (call == null || result.resultCode != Activity.RESULT_OK || target == null) {
            draft.delete()
            call?.reject("cancelled", "cancelled")
            return
        }
        thread {
            try {
                checkNotNull(context.contentResolver.openOutputStream(target, "wt")).use { out -> draft.inputStream().use { it.copyTo(out) } }
                call.resolve()
            } catch (error: Exception) {
                call.reject("failed", "failed", error)
            } finally {
                draft.delete()
            }
        }
    }

    override fun handleOnStart() {
        place = placeNow()
        wantsFloating = false
        floating.hide()
    }

    /** 앱을 떠난 사이에 설정에서 권한을 바꿨을 수 있다. */
    override fun handleOnResume() = surface()

    override fun handleOnConfigurationChanged(newConfig: Configuration) = floating.matchFont(newConfig)

    override fun handleOnStop() {
        place = null
        CaptureService.capture?.drop()
        if (!activity.isFinishing && (wantsFloating || CaptureService.capture != null)) float()
    }

    override fun handleOnDestroy() {
        // 앱을 새로 열면 새 화면이 먼저 만들어지고 이 화면은 나중에 없어진다. 새 화면이 받을 알림을 지우지 않는다.
        if (CaptureService.onEnd === tellEnd) CaptureService.onEnd = null
        close()
    }

    /** 창을 띄울 수 없으면 캡처도 끝낸다. */
    private fun float() {
        if (Settings.canDrawOverlays(context)) floating.show() else CaptureService.stop(null)
    }

    private fun surface() = notifyListeners("surface", surfaceNow())

    private fun surfaceNow() = JSObject().put("isFloating", floating.isShown).put("canOverlay", Settings.canDrawOverlays(context))

    private fun look() {
        if (place != null) place = placeNow()
    }

    private fun placeNow(): Box {
        if (!activity.isInMultiWindowMode) return EVERYWHERE
        val view = activity.window.decorView
        val at = IntArray(2).also(view::getLocationOnScreen)
        return Box(at[0], at[1], at[0] + view.width, at[1] + view.height)
    }
}
