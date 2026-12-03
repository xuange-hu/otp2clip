package dev.otp2clip.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 开机自启监听 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (Prefs(context).watchEnabled && Prefs(context).account() != null) {
            WatchService.start(context)
        }
    }
}
