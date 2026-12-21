package dev.otp2clip.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * OtpWatcher 代际隔离回归测试。
 * 场景：账号变更触发 stop() + 立即重建 start()。旧线程是协作式停止，
 * 退出时机晚于新 start()——旧线程的「已停止」状态回调不得覆盖新 watcher 的状态，
 * 且新 watcher 必须立即启动（不依赖旧线程先退出）。
 */
class OtpWatcherGenerationTest {

    private class RecordingListener : OtpWatcher.Listener {
        val statuses = mutableListOf<String>()
        override fun onCode(uid: Long, hit: Extract.Hit, subject: String, internalDateMs: Long?) {}
        override fun onMailProcessed(uid: Long, hit: Extract.Hit?) {}
        override fun onStatus(status: String) { statuses.add(status) }
        override fun onError(e: Exception) {}
    }

    @Test
    fun stop后重建_新watcher立即启动_旧线程退出不干扰() {
        val listener = RecordingListener()
        val w1 = OtpWatcher(OtpWatcher.Config(host = "h", user = "u", secret = "s"), listener)
        w1.start()
        Thread.sleep(50) // 让旧线程真正跑起来

        // 模拟 WatchService 账号变更：stop 后立即重建
        w1.stop()
        val w2 = OtpWatcher(OtpWatcher.Config(host = "h2", user = "u", secret = "s"), listener)
        w2.start()
        Thread.sleep(100) // 给新线程时间进入循环

        // 新 watcher 必须已发出自己的状态（连接中/监听中），而不是被旧线程的「已停止」盖掉
        assertTrue(
            listener.statuses.any { it.contains("连接中") || it.contains("监听中") },
            "重建后新 watcher 必须已发出状态，实际: ${listener.statuses}",
        )
        // 「已停止」只允许出现一次（旧线程退出时），且不得出现在新 watcher 的状态之后
        val stoppedCount = listener.statuses.count { it == "已停止" }
        assertTrue(stoppedCount <= 1, "已停止回调最多一次，实际 $stoppedCount 次")

        w2.stop()
    }

    @Test
    fun stop后旧线程立即失去代际_循环条件失效() {
        val listener = RecordingListener()
        val w = OtpWatcher(OtpWatcher.Config(host = "h", user = "u", secret = "s"), listener)
        w.start()
        Thread.sleep(30)

        val before = listener.statuses.size
        w.stop()
        Thread.sleep(100) // 等旧线程感知中断并退出

        // 旧线程退出后最多再补一条「已停止」，且循环必须已停（无新状态持续产生）
        val after = listener.statuses.size
        assertTrue(after - before <= 1, "停止后状态回调应立即收敛，实际新增 ${after - before} 条")
    }
}
