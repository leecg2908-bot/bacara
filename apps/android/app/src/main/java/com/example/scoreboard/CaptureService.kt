package com.example.scoreboard

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.content.edit
import java.util.concurrent.CancellationException

/** 화면을 읽는 동안에만 떠 있는 서비스. 동의 하나로 캡처를 한 번만 시작하고, 휴대폰을 잠그면 끝낸다. */
class CaptureService : Service() {
    /** title과 stop은 알림에 보일 글자. 캡처를 시작하기 전에 중단하면 onStarted에 CancellationException을 준다. */
    class Request(consent: Intent, val title: String, val stop: String, val onStarted: (Exception?) -> Unit) {
        /** 중단하면 비운다. 쓰지 않을 동의를 들고 있지 않는다. */
        var consent: Intent? = consent
            private set

        fun cancel() {
            if (consent == null) return
            consent = null
            onStarted(CancellationException())
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val locked = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = finish("locked")
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
        registerReceiver(locked, IntentFilter(Intent.ACTION_SCREEN_OFF))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            // 다시 고르고 동의한 직후에 눌렀으면 아직 시작하지 않은 캡처도 그만둔다.
            pending?.cancel()
            finish("user")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val request = pending.also { pending = null }
        if (request == null) {
            // 중단한 요청의 명령이 늦게 왔다. 그사이 새로 고른 캡처가 돌고 있으면 그대로 둔다.
            if (capture == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        val consent = request.consent
        if (consent == null) {
            // startForegroundService로 온 명령에는 캡처하지 않아도 startForeground를 불러야 한다. 부르지 않으면 시스템이 앱을 끝낸다.
            try {
                enterForeground(request)
            } catch (_: Exception) {
                // 바로 끝낼 서비스다.
            }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        try {
            begin(request, consent)
        } catch (error: Exception) {
            finish("error")
            stopSelf()
            request.onStarted(error)
            return START_NOT_STICKY
        }
        request.onStarted(null)
        // 요청한 뒤에 휴대폰을 잠갔으면 잠금 알림은 이미 지나갔다.
        if (!getSystemService(PowerManager::class.java).isInteractive) finish("locked")
        return START_NOT_STICKY
    }

    private fun enterForeground(request: Request) = startForeground(1, notification(request), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)

    private fun begin(request: Request, consent: Intent) {
        enterForeground(request)
        val projection = checkNotNull(getSystemService(MediaProjectionManager::class.java).getMediaProjection(Activity.RESULT_OK, consent))
        val old = capture
        capture = ScreenCapture(this, projection) { ended -> main.post { if (capture === ended) finish("system") } }
        old?.stop()
        mark(this, true)
    }

    /** 앱을 최근 목록에서 지우면 웹 화면도 없어지므로 함께 끝낸다. 스스로 끝낸 것이라 다음에 끊겼다고 알리지 않는다. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        finish("user")
        mark(this, false)
    }

    override fun onDestroy() {
        finish("system")
        unregisterReceiver(locked)
        running = null
        super.onDestroy()
    }

    private fun finish(reason: String) {
        val ended = capture ?: return
        capture = null
        ended.stop()
        stopForeground(STOP_FOREGROUND_REMOVE)
        // 시작 명령을 기다리는 요청이 있는데 서비스를 끝내면 그 명령까지 버려진다.
        if (pending == null) stopSelf()
        val tell = onEnd ?: return
        mark(this, false)
        tell(reason)
    }

    private fun notification(request: Request): Notification {
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("capture", request.title, NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 0, Intent(this, CaptureService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, "capture")
            .setSmallIcon(R.drawable.ic_app)
            .setContentTitle(request.title)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, request.stop, stop).build())
            .build()
    }

    companion object {
        private const val STOP = "stop"
        private var running: CaptureService? = null
        /** 꺼내면 바로 비운다. 같은 동의로 두 번 시작할 수 없다. */
        private var pending: Request? = null
        /** 장면을 건네는 스레드에서도 읽는다. */
        @Volatile var capture: ScreenCapture? = null
            private set
        /** 끝난 것을 들을 웹 화면. 없으면 다음 웹 화면이 takeCut으로 안다. */
        var onEnd: ((reason: String) -> Unit)? = null

        fun start(context: Context, request: Request) {
            pending = request
            try {
                context.startForegroundService(Intent(context, CaptureService::class.java))
            } catch (error: Exception) {
                pending = null
                request.onStarted(error)
            }
        }

        /** 그 캡처가 아직 돌고 있을 때만 끝낸다. 그사이에 새로 시작한 것은 두어야 한다. id가 null이면 아직 시작하지 않은 것까지 모두 끝낸다. */
        fun stop(id: Int?) {
            if (id == null) pending?.cancel()
            if (id == null || capture?.id == id) running?.finish("user")
        }

        /** 캡처하는 동안 켜 두는 표시. 앱이 꺼지거나 웹 화면이 없어져 끝난 것을 알리지 못하면 켜진 채 남는다. */
        private fun mark(context: Context, isOn: Boolean) = marks(context).edit { putBoolean("isOn", isOn) }

        private fun marks(context: Context) = context.getSharedPreferences("capture", Context.MODE_PRIVATE)

        /** 알리지 못하고 끝난 캡처가 있었는지. 새로 시작한 웹 화면이 한 번만 묻는다. */
        fun takeCut(context: Context) = marks(context).getBoolean("isOn", false).also { if (it) mark(context, false) }
    }
}
