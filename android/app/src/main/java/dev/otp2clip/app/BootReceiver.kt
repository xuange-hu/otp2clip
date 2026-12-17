package dev.otp2clip.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 开机自启监听 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val prefs = Prefs(context)
        if (prefs.watchEnabled && prefs.account() != null) {
            WatchService.start(context)
            // WorkManager 的周期任务一般能挺过重启，但个别 ROM 会清空调度表；
            // 这里幂等补一次（KEEP 策略不会重复排队），保底轮询不依赖运气。
            runCatching { PollWorker.schedule(context) }
        }
    }
}
