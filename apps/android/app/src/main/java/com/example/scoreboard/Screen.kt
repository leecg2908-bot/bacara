package com.example.scoreboard

import android.content.Context
import android.hardware.display.DisplayManager
import android.util.DisplayMetrics
import android.view.Display

/** 막대까지 포함한 화면 전체. 서비스와 다른 스레드에서도 부르고, 앱이 뒤에 있을 때 휴대폰을 돌려도 맞는다. */
@Suppress("DEPRECATION")
fun Context.screenBox(): Box {
    val screen = getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
    return DisplayMetrics().also(screen::getRealMetrics).let { Box(0, 0, it.widthPixels, it.heightPixels) }
}
