package dev.otp2clip.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import dev.otp2clip.core.Extract
import dev.otp2clip.core.OtpWatcher

/**
 * 前台监听服务：IDLE 长连接收验证码。
 * 命中后：① 尽力写入剪贴板（后台受限时失败不致命）② 高优先级通知——点按即复制。
 */
class WatchService : Service() {

    companion object {
        const val NOTIF_ID = 1
        const val ACTION_NEW_CODE = "dev.otp2clip.app.NEW_CODE"
        const val EXTRA_CODE = "code"
        const val EXTRA_SUBJECT = "subject"

        fun start(ctx: Context) {
            ContextCompat.startForegroundService(ctx, Intent(ctx, WatchService::class.java))
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, WatchService::class.java))
        }
    }

    private var watcher: OtpWatcher? = null
    private lateinit var prefs: Prefs
    /** 当前 watcher 对应的账号签名：host/port/user/secret/maxAgeHours 任一变化就要重建 */
    private var watcherSig: String? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        Notif.ensureChannel(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIF_ID, buildNotification("监听中", "等待验证码邮件…"))
        val acc = prefs.account()
        if (acc == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        // 账号配置变了（SetupActivity 改了 host/密码）→ 旧 watcher 拿着过期凭证，
        // 必须停掉重建；否则服务重启后一直用旧连接，连不上也不自知。
        val sig = "${acc.host}:${acc.port}:${acc.user}:${acc.secret}:${acc.maxAgeHours}"
        if (watcher != null && watcherSig != sig) {
            watcher?.stop()
            watcher = null
        }
        if (watcher == null) {
            watcher = OtpWatcher(
                OtpWatcher.Config(
                    host = acc.host,
                    port = acc.port,
                    user = acc.user,
                    secret = acc.secret,
                    maxAgeHours = acc.maxAgeHours,
                ),
                listener,
            ).apply {
                stateProvider = object : OtpWatcher.StateProvider {
                    override fun loadValidity() = prefs.loadValidity()
                    override fun saveValidity(v: Long) = prefs.saveValidity(v)
                    override fun seenUids() = prefs.seenUids()
                    override fun markSeen(uid: Long) = prefs.markSeen(uid)
                    override fun clear() = prefs.clearSeen()
                }
                start()
            }
            watcherSig = sig
        }
        return START_STICKY
    }

    override fun onDestroy() {
        watcher?.stop()
        watcher = null
        super.onDestroy()
    }

    private val listener = object : OtpWatcher.Listener {
        override fun onCode(uid: Long, hit: Extract.Hit, subject: String, internalDateMs: Long?) {
            deliver(hit.code, subject)
        }

        override fun onMailProcessed(uid: Long, hit: Extract.Hit?) {}

        override fun onStatus(status: String) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIF_ID, buildNotification("OTP2Clip · $status", "验证码邮件到达时会自动提醒"))
        }

        override fun onError(e: Exception) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIF_ID, buildNotification("OTP2Clip · 连接异常", e.message ?: e.javaClass.simpleName))
        }
    }

    /** 投递：剪贴板（尽力）+ 通知（确定性路径）+ 历史 + 广播 */
    private fun deliver(code: String, subject: String) {
        prefs.latestCode = code
        prefs.latestSubject = subject
        prefs.appendHistory(code, subject, System.currentTimeMillis())

        // ① 尽力写入剪贴板（Android 10+ 后台可能受限，失败不影响主路径）
        runCatching {
            val cm = getSystemService(ClipboardManager::class.java)
            cm.setPrimaryClip(ClipData.newPlainText("otp", code))
        }

        // ② 高优先级通知：点击/操作按钮 → 打开 MainActivity（前台）完成复制。
        // id 用持久化单调计数器，不用 code.hashCode()——不同码 hashCode 碰撞时
        // 新通知会静默顶掉旧通知，用户直接丢码。
        val notifId = prefs.nextNotifId()
        val copyIntent = Intent(this, MainActivity::class.java).apply {
            action = "COPY"
            putExtra(EXTRA_CODE, code)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this, notifId, copyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(this, Notif.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_otp)
            .setContentTitle("验证码 $code")
            .setContentText("来自「${subject.take(24)}」· 点按复制")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .addAction(R.drawable.ic_otp, "复制", pi)
            .build()
        getSystemService(NotificationManager::class.java).notify(notifId, notif)

        // ③ 广播给界面
        sendBroadcast(Intent(ACTION_NEW_CODE).putExtra(EXTRA_CODE, code).putExtra(EXTRA_SUBJECT, subject))

        // ④ 兜底 Toast（部分机型后台通知不可见时仍能看到）
        runCatching {
            Toast.makeText(applicationContext, "验证码 $code 已就绪，点通知复制", Toast.LENGTH_LONG).show()
        }
    }

    private fun buildNotification(title: String, text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, Notif.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_otp)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}
