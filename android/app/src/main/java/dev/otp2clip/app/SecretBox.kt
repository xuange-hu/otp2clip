package dev.otp2clip.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 授权码加密存储（Android Keystore）。
 *
 * - 主密钥 AES-256-GCM 存于 AndroidKeyStore（硬件隔离，别的应用/用户解不开）；
 * - SharedPreferences 里只留 `v1:` + Base64(iv ‖ 密文)；
 * - 旧版本明文 secret：decrypt 原样返回（向后兼容），下次 saveAccount 自动迁移成密文。
 *
 * 不做 XOR 之类的"假加密"——Keystore 不可用时宁可保留旧明文行为也不引入混淆式安全剧场。
 */
object SecretBox {
    private const val KEY_ALIAS = "otp2clip-secret"
    private const val PREFIX = "v1:"
    private const val IV_LEN = 12

    private fun loadKey(): SecretKey? {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return ks.getKey(KEY_ALIAS, null) as? SecretKey
    }

    private fun key(): SecretKey = loadKey() ?: run {
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }
        loadKey()!!
    }

    fun encrypt(plain: String): String {
        if (plain.isEmpty()) return ""
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return PREFIX + Base64.encodeToString(iv + ct, Base64.NO_WRAP)
    }

    fun decrypt(stored: String?): String? {
        if (stored.isNullOrEmpty()) return stored
        if (!stored.startsWith(PREFIX)) return stored // 旧明文：原样返回（调用方保存时迁移）
        return try {
            val data = Base64.decode(stored.removePrefix(PREFIX), Base64.NO_WRAP)
            if (data.size <= IV_LEN) return null
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, IV_LEN)))
            String(cipher.doFinal(data, IV_LEN, data.size - IV_LEN), Charsets.UTF_8)
        } catch (_: Exception) {
            null // 换机/清数据后 Keystore 密钥没了 → 当作读不到，账号需要重配
        }
    }
}
