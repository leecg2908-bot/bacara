package com.example.scoreboard

import java.io.File
import java.util.Properties
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/** 앱에 실제로 들어가는 매니페스트를 본다. 라이브러리가 더한 권한과 구성 요소도 들어 있다. */
class ManifestTest {
    private val config = Properties().apply { load(checkNotNull(ManifestTest::class.java.getResourceAsStream("/com/android/tools/test_config.properties"))) }
    private val manifest = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(config.getProperty("android_merged_manifest"))).documentElement

    private fun all(tag: String) = manifest.getElementsByTagName(tag).let { found -> List(found.length) { found.item(it) as Element } }
    private fun Element.android(name: String) = getAttribute("android:$name")

    @Test
    fun `필요한 권한만 쓴다`() {
        assertEquals(emptyList<Element>(), all("permission"))
        assertEquals(
            setOf("INTERNET", "VIBRATE", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PROJECTION", "SYSTEM_ALERT_WINDOW"),
            all("uses-permission").map { it.android("name").removePrefix("android.permission.") }.toSet(),
        )
    }

    @Test
    fun `서비스는 화면 캡처 하나뿐이고 접근성 서비스가 없다`() {
        val service = all("service").single()
        assertEquals("com.example.scoreboard.CaptureService", service.android("name"))
        assertEquals("mediaProjection", service.android("foregroundServiceType"))
        assertEquals("false", service.android("exported"))
        assertEquals("", service.android("permission"))
    }

    @Test
    fun `밖에서 열 수 있는 것은 앱 화면 하나뿐이다`() {
        val parts = listOf("activity", "activity-alias", "service", "receiver", "provider").flatMap(::all)
        assertEquals(listOf("com.example.scoreboard.MainActivity"), parts.filter { it.android("exported") == "true" }.map { it.android("name") })
        assertEquals(emptyList<Element>(), all("receiver") + all("provider"))
    }

    @Test
    fun `자동 기록 중에 휴대폰의 설정을 바꿔도 화면을 새로 만들지 않는다`() {
        // 여기에 없는 설정이 바뀌면 시스템이 웹 화면을 없애고 다시 만들어 캡처가 끝난다. 굵은 글자와 배경화면의 색도 그렇다.
        // 통신사(mcc, mnc)는 8부터 적지 않아도 다시 만들지 않는다.
        assertEquals(
            setOf(
                "assetsPaths", "colorMode", "density", "fontScale", "fontWeightAdjustment", "grammaticalGender", "keyboard", "keyboardHidden", "layoutDirection",
                "locale", "navigation", "orientation", "screenLayout", "screenSize", "smallestScreenSize", "touchscreen", "uiMode",
            ),
            all("activity").single().android("configChanges").split("|").toSet(),
        )
    }

    @Test
    fun `기록을 클라우드 백업에 보내지 않고 암호화하지 않은 통신을 막는다`() {
        val app = all("application").single()
        assertEquals("false", app.android("allowBackup"))
        assertEquals("false", app.android("usesCleartextTraffic"))
    }

    @Test
    fun `런처가 모양을 정하는 적응형 아이콘을 쓴다`() {
        assertEquals("@mipmap/ic_launcher", all("application").single().android("icon"))
        assertTrue(File("src/main/res/mipmap-anydpi-v26/ic_launcher.xml").readText().contains("<adaptive-icon"))
    }

    @Test
    fun `알림 아이콘은 바탕을 칠하지 않는다`() {
        // 시스템은 알림의 작은 아이콘에서 투명도만 쓴다. 바탕을 칠하면 상태 표시줄에 네모 하나로 보인다.
        assertTrue(File("src/main/java/com/example/scoreboard/CaptureService.kt").readText().contains("setSmallIcon(R.drawable.ic_app)"))
        assertFalse(File("src/main/res/drawable/ic_app.xml").readText().contains("fillColor"))
    }

    @Test
    fun `임시 com_example 패키지 이름을 쓰지 않는다`() {
        val pkg = manifest.getAttribute("package")
        assertTrue(pkg.isNotBlank())
        assertFalse("정식 applicationId여야 한다: $pkg", pkg.startsWith("com.example."))
    }
}
