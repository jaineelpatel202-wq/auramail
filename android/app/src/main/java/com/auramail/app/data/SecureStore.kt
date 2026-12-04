package com.auramail.app.data

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Secrets at rest (only the session token): AES-256-GCM with a non-exportable key that lives in the Android Keystore.
 * The ciphertext is kept in app-private SharedPreferences (excluded from backups).
 *
 * If the Keystore is unavailable the secret is kept in memory only — it is never written in plaintext.
 */
class SecureStore(context: Context, private val prefs: SharedPreferences = context.getSharedPreferences("session", Context.MODE_PRIVATE)) {
    private val memory = HashMap<String, String?>()

    private fun key(): SecretKey? = runCatching {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(true)
                    .build(),
            )
        }.generateKey()
    }.getOrNull()

    fun getString(name: String): String? {
        if (memory.containsKey(name)) return memory[name]
        val stored = prefs.getString("enc_$name", null)
        if (stored != null) {
            val value = runCatching { decrypt(stored) }.getOrNull()
            memory[name] = value
            if (value == null) prefs.edit().remove("enc_$name").apply() // key lost (e.g. restored device): sign in again
            return value
        }
        // One-time migration of a plaintext value written by an older version of the app.
        val legacy = prefs.getString(name, null) ?: return null
        prefs.edit().remove(name).apply()
        putString(name, legacy)
        return legacy
    }

    fun putString(name: String, value: String?) {
        memory[name] = value
        val edit = prefs.edit().remove(name)
        if (value == null) edit.remove("enc_$name")
        else runCatching { encrypt(value) }.getOrNull()?.let { edit.putString("enc_$name", it) } ?: edit.remove("enc_$name")
        edit.apply()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key() ?: error("Keystore unavailable")) }
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(byteArrayOf(iv.size.toByte()) + iv + ct, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String {
        val all = Base64.decode(encoded, Base64.NO_WRAP)
        val ivLen = all[0].toInt()
        val iv = all.copyOfRange(1, 1 + ivLen)
        val ct = all.copyOfRange(1 + ivLen, all.size)
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.DECRYPT_MODE, key() ?: error("Keystore unavailable"), GCMParameterSpec(128, iv)) }
        return String(cipher.doFinal(ct), Charsets.UTF_8)
    }

    companion object {
        private const val KEYSTORE = "AndroidKeyStore"
        private const val ALIAS = "auramail.session.v1"
        private const val TRANSFORM = "AES/GCM/NoPadding"
    }
}

/** This-phone-only preferences (not synced to the server): screenshots and app lock. */
class DevicePrefs(context: Context) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)

    var allowScreenshots: Boolean
        get() = prefs.getBoolean("allowScreenshots", false)
        set(v) = prefs.edit().putBoolean("allowScreenshots", v).apply()

    var appLock: Boolean
        get() = prefs.getBoolean("appLock", false)
        set(v) = prefs.edit().putBoolean("appLock", v).apply()

    var askedNotifications: Boolean
        get() = prefs.getBoolean("askedNotifications", false)
        set(v) = prefs.edit().putBoolean("askedNotifications", v).apply()

    /** Keep a live connection in the background so new-mail alerts arrive while the app is closed. */
    var backgroundListening: Boolean
        get() = prefs.getBoolean("backgroundListening", true)
        set(v) = prefs.edit().putBoolean("backgroundListening", v).apply()

    var askedBiometric: Boolean
        get() = prefs.getBoolean("askedBiometric", false)
        set(v) = prefs.edit().putBoolean("askedBiometric", v).apply()

    var askedBatteryExemption: Boolean
        get() = prefs.getBoolean("askedBatteryExemption", false)
        set(v) = prefs.edit().putBoolean("askedBatteryExemption", v).apply()

    /** Re-lock after the app has been in the background this long (0 = immediately). */
    var lockAfterMinutes: Int
        get() = prefs.getInt("lockAfterMinutes", 5)
        set(v) = prefs.edit().putInt("lockAfterMinutes", v).apply()
}
