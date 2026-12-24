package com.example.scoreboard

import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebChromeClient

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // 저장할 곳을 고르던 중에 앱이 꺼졌으면 상태를 되살려 마저 저장한다. 되살릴 것이 없으면 기록이 든 임시 파일을 남기지 않는다.
        if (savedInstanceState == null) draftFile(this).delete()
        registerPlugin(ScreenPlugin::class.java)
        super.onCreate(savedInstanceState)
        bridge.webView.webChromeClient = object : BridgeWebChromeClient(bridge) {
            /** 첫 장면이 오기 전의 미리보기 자리에 웹뷰가 그리는 큰 재생 그림을 없앤다. */
            override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = goBack()
        })
    }

    /** 열린 대화상자나 메뉴를 닫고, 없으면 앞 화면으로, 그것도 없으면 앱을 뒤로 보낸다. 기록 중인 앱을 끝내지 않는다. */
    private fun goBack() {
        val web = bridge.webView
        web.evaluateJavascript("!!document.querySelector('dialog[open], .menu [aria-expanded=\"true\"]')") { isOpen ->
            val visited = web.copyBackForwardList()
            val steps = stepsBack((0..visited.currentIndex).map { Uri.parse(visited.getItemAtIndex(it).url).path })
            when {
                isOpen == "true" -> for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) web.dispatchKeyEvent(KeyEvent(action, KeyEvent.KEYCODE_ESCAPE))
                steps != 0 -> web.goBackOrForward(steps)
                else -> moveTaskToBack(true)
            }
        }
    }
}

/**
 * 앞 화면까지 옮길 칸 수(음수). 갈 곳이 없으면 0. paths는 지금까지 본 화면의 경로이고 마지막이 지금 화면이다.
 * 확인 요청을 열었다 닫으면 같은 화면이 여러 번 남는다. 눌러도 그대로인 일이 없게 경로가 같은 것은 건너뛴다.
 */
fun stepsBack(paths: List<String?>): Int {
    val target = paths.indexOfLast { it != paths.lastOrNull() }
    return if (target < 0) 0 else target - paths.lastIndex
}
