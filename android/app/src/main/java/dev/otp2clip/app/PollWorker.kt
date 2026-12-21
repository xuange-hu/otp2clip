package dev.otp2clip.app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.otp2clip.core.Extract
import dev.otp2clip.core.ImapClient
import dev.otp2clip.core.Mime
import java.util.concurrent.TimeUnit

/**
 * 保底轮询（每 15 分钟）：前台服务被系统回收/配额暂停时仍能补到验证码。
 * 顺带尝试拉起前台服务（部分设备允许）。
 */
class PollWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    companion object {
        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<PollWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("otp2clip-poll", ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }

    override suspend fun doWork(): Result {
        val prefs = Prefs(applicationContext)
        val acc = prefs.account() ?: return Result.success()
        if (!prefs.watchEnabled) return Result.success()

        Notif.ensureChannel(applicationContext) // 渠道与服务创建顺序无关，轮询路径也能发通知

        runCatching { WatchService.start(applicationContext) }

        // 短平快补取：连接 → 时间窗搜索 → 提取 → 通知
        val client = ImapClient(acc.host, acc.port, acc.user, acc.secret)
        try {
            client.connect()
            client.login()
            client.selectInbox()
            if (prefs.loadValidity() != client.uidValidity) {
                prefs.clearSeen()
                prefs.saveValidity(client.uidValidity)
            }
            val days = (acc.maxAgeHours + 23) / 24
            val todo = client.uidSearchSince(days.coerceAtLeast(1)).filter { it !in prefs.seenUids() }
            for (f in client.uidFetch(todo)) {
                // 单封坏信跳过：Mime.parse 抛错（畸形 MIME/编码异常）不应中断整批，
                // 否则这一批里其余验证码邮件全部漏掉（与服务侧 drain 的容错语义一致）。
                try {
                    val parsed = Mime.parse(f.raw)
                    val hit = Extract.extractCode(parsed.subject, parsed.text)
                    prefs.markSeen(f.uid)
                    if (hit != null) {
                    prefs.latestCode = hit.code
                    prefs.latestSubject = parsed.subject
                    prefs.appendHistory(hit.code, parsed.subject, System.currentTimeMillis())
                    // 通知路径与服务一致：点按复制；id 用持久化单调计数器（ hashCode 会碰撞）
                    val notifId = prefs.nextNotifId()
                    val nm = applicationContext.getSystemService(android.app.NotificationManager::class.java)
                    val pi = android.app.PendingIntent.getActivity(
                        applicationContext, notifId,
                        android.content.Intent(applicationContext, MainActivity::class.java).apply {
                            action = "COPY"
                            putExtra(WatchService.EXTRA_CODE, hit.code)
                            flags = android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP
                        },
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
                    )
                    val notif = androidx.core.app.NotificationCompat.Builder(applicationContext, Notif.CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_otp)
                        .setContentTitle("验证码 ${hit.code}")
                        .setContentText("来自「${parsed.subject.take(24)}」· 点按复制")
                        .setPriority(androidx.core.app.NotificationCompat.PRIORITY_HIGH)
                        .setAutoCancel(true)
                        .setContentIntent(pi)
                        .addAction(R.drawable.ic_otp, "复制", pi)
                        .build()
                    nm.notify(notifId, notif)
                }
                } catch (_: Exception) {
                    // 坏信跳过，留给下一轮扫描
                }
            }
        } catch (_: Exception) {
            // 轮询失败留给下一轮；服务是主路径
        } finally {
            runCatching { client.close() }
        }
        return Result.success()
    }
}
