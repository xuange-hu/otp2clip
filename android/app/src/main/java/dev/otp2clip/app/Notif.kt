package dev.otp2clip.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

/**
 * 通知渠道单入口：WatchService 与 PollWorker 都可能先于对方创建，
 * 渠道必须各自 ensure——Android 8+ 上渠道不存在时 notify() 会静默吞掉通知，
 * 保底轮询的通知全丢就是这个原因。
 */
object Notif {
    const val CHANNEL_ID = "otp"

    fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(CHANNEL_ID, "验证码通知", NotificationManager.IMPORTANCE_HIGH)
            .apply { description = "验证码邮件到达提醒" }
        nm.createNotificationChannel(channel)
    }
}
