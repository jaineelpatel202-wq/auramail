package com.auramail.app.push

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import com.auramail.app.R
import java.io.File

/**
 * The push-alert sound. By default a built-in chime; the user can record their own (≤ 5 s) in Settings → Notifications.
 *
 * Deliberate exception to "nothing is stored on the phone": the recording is a small audio file in app-private storage
 * (files/sounds/), because Android notification channels can only play a sound file. It never contains mail.
 * The system UI plays it through our FileProvider with a read-only grant.
 */
object AlertSound {
    private const val PREFS = "session"
    private const val KEY_FILE = "alertSoundFile"
    const val MAX_MS = 5_000

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun dir(ctx: Context) = File(ctx.filesDir, "sounds").apply { mkdirs() }

    /** The recorded file in use, or null for the built-in chime. */
    fun recording(ctx: Context): File? = prefs(ctx).getString(KEY_FILE, null)?.let { File(dir(ctx), it) }?.takeIf { it.exists() && it.length() > 0 }

    fun defaultUri(ctx: Context): Uri = Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${ctx.packageName}/${R.raw.aura_chime}")

    /** Uri the notification channel plays; grants the system UI read access to a recording. */
    fun channelUri(ctx: Context): Uri {
        val file = recording(ctx) ?: return defaultUri(ctx)
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
        // Notification sounds are played by the system UI process; it needs a read grant for our content Uri.
        for (pkg in listOf("com.android.systemui", "android")) {
            runCatching { ctx.grantUriPermission(pkg, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
        return uri
    }

    /** Makes [candidate] the alert sound (moved into place) and rebuilds the push channel. */
    fun use(ctx: Context, candidate: File) {
        val name = "alert_${System.currentTimeMillis()}.m4a"
        val target = File(dir(ctx), name)
        candidate.copyTo(target, overwrite = true)
        candidate.delete()
        val old = recording(ctx)
        prefs(ctx).edit().putString(KEY_FILE, name).apply()
        old?.takeIf { it.name != name }?.delete()
        Notifier.recreatePushChannel(ctx)
    }

    /** Back to the built-in chime. */
    fun reset(ctx: Context) {
        recording(ctx)?.delete()
        prefs(ctx).edit().remove(KEY_FILE).apply()
        Notifier.recreatePushChannel(ctx)
    }

    fun tempFile(ctx: Context) = File(dir(ctx), "recording_tmp.m4a")

    /** Records up to [MAX_MS] ms of AAC audio to [out]. Call [stop] (or it stops by itself at the limit). */
    class Recorder(private val ctx: Context, private val out: File, private val onLimit: () -> Unit) {
        private var recorder: MediaRecorder? = null
        var startedAt = 0L
            private set

        fun start() {
            out.delete()
            @Suppress("DEPRECATION")
            val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(ctx) else MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioSamplingRate(44_100)
            r.setAudioEncodingBitRate(96_000)
            r.setMaxDuration(MAX_MS)
            r.setOutputFile(out.absolutePath)
            r.setOnInfoListener { _, what, _ -> if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) onLimit() }
            r.prepare()
            r.start()
            recorder = r
            startedAt = System.currentTimeMillis()
        }

        /** 0..1 input level since the last call (for the live meter). */
        fun level(): Float = runCatching { (recorder?.maxAmplitude ?: 0) / 32767f }.getOrDefault(0f).coerceIn(0f, 1f)

        /** Returns the recording length in ms, or 0 if nothing usable was captured. */
        fun stop(): Long {
            val r = recorder ?: return 0
            recorder = null
            val ms = System.currentTimeMillis() - startedAt
            return runCatching { r.stop(); ms }.getOrDefault(0L).also { r.release() }
        }
    }

    /** Plays a sound once (preview). Returns the player so the caller can stop it. */
    fun play(ctx: Context, uri: Uri, onDone: () -> Unit = {}): MediaPlayer? = runCatching {
        MediaPlayer().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            setDataSource(ctx, uri)
            setOnCompletionListener { it.release(); onDone() }
            prepare()
            start()
        }
    }.getOrNull()
}
