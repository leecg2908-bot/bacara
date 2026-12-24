package com.example.scoreboard

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** 네이티브 영역에서만 세션 토큰을 보관한다. 웹 화면(JavaScript)에는 토큰을 넘기지 않는다. */
interface TokenStore {
    fun load(): String?
    fun save(token: String)
    fun clear()
}

/** AES-GCM(12바이트 IV, 128비트 인증 태그) 암복호화. 단위 시험에서도 같은 코드를 검증한다. */
class AesGcmBox(private val secretKey: () -> SecretKey) {
    fun seal(plainText: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        val encoder = Base64.getUrlEncoder().withoutPadding()
        return "${encoder.encodeToString(cipher.iv)}.${encoder.encodeToString(encrypted)}"
    }

    fun open(sealed: String): String? {
        val parts = sealed.split('.')
        if (parts.size != 2) return null
        return try {
            val decoder = Base64.getUrlDecoder()
            val iv = decoder.decode(parts[0])
            val payload = decoder.decode(parts[1])
            if (iv.size != IV_BYTES) return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(payload), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}

/** Android Keystore의 비내보내기 AES-256 키로 세션 토큰을 암호화해 앱 내부 저장소에 둔다 (TRD 8장). */
class KeystoreTokenVault(context: Context) : TokenStore {
    private val prefs = context.getSharedPreferences("session_vault", Context.MODE_PRIVATE)
    private val box = AesGcmBox(::getOrCreateKey)

    override fun load(): String? {
        val raw = prefs.getString(KEY_TOKEN, null) ?: return null
        return box.open(raw) ?: run {
            clear()
            null
        }
    }

    override fun save(token: String) {
        prefs.edit().putString(KEY_TOKEN, box.seal(token)).apply()
    }

    override fun clear() {
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "scoreboard_session_key"
        const val KEY_TOKEN = "sealed_session"
    }
}
