package dev.otp2clip.core

import java.util.concurrent.atomic.AtomicBoolean

/**
 * 账号监听调度：连接 → 登录 → 时间窗补取 → IDLE 推送（无 IDLE 则轮询）→ 断线退避重连。
 * 同一封信只回调一次（seen 去重 + UIDVALIDITY 变化时清空账本）。
 */
class OtpWatcher(
    private val config: Config,
    private val listener: Listener,
) {
    data class Config(
        val host: String,
        val port: Int = 993,
        val user: String,
        val secret: String,
        val maxAgeHours: Int = 24,
        val pollSeconds: Int = 60,
        val markSeen: Boolean = false,
    )

    interface Listener {
        /** 命中验证码（同一 uid 只回调一次） */
        fun onCode(uid: Long, hit: Extract.Hit, subject: String, internalDateMs: Long?)
        /** 一封邮件处理完（无论是否命中） */
        fun onMailProcessed(uid: Long, hit: Extract.Hit?)
        fun onStatus(status: String)
        fun onError(e: Exception)
    }

    private val running = AtomicBoolean(false)
    private var thread: Thread? = null
    /** 代际标记：stop() 后旧线程退出时的回调必须只认自己的代际，
     *  否则旧 watcher 线程退出时 onStatus("已停止") 会盖掉新 watcher 刚发出的状态通知。 */
    private var generation = 0L

    /** uid 去重账本：uidValidity 变化即整体作废 */
    var stateProvider: StateProvider = InMemoryState()

    interface StateProvider {
        fun loadValidity(): Long
        fun saveValidity(v: Long)
        fun seenUids(): Set<Long>
        fun markSeen(uid: Long)
        fun clear()
    }

    class InMemoryState : StateProvider {
        private var validity = 0L
        private val uids = mutableSetOf<Long>()
        override fun loadValidity() = validity
        override fun saveValidity(v: Long) {
            validity = v
        }
        override fun seenUids(): Set<Long> = synchronized(uids) { uids.toSet() }
        override fun markSeen(uid: Long) {
            synchronized(uids) { uids.add(uid) }
        }
        override fun clear() {
            synchronized(uids) { uids.clear() }
        }
    }

    fun start() {
        // 不用 compareAndSet(false,true) 做独占门：stop() 是协作式的，旧线程可能还没退出，
        // 此时 running 仍为 true，新 start() 会直接 return 导致新 watcher 永不启动、服务假死。
        // 用代际推进：start 即推进代际并复位 running，新线程以新代际运行，旧线程循环条件
        // gen == generation 立即失效自行退出。
        val gen = ++generation
        running.set(true)
        thread = Thread({ loop(gen) }, "otp2clip-watch").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running.set(false)
        generation++ // 旧代际立即作废，旧线程的退出回调与后续状态都不再生效
        thread?.interrupt()
        thread = null
    }

    private fun loop(gen: Long) {
        var backoff = 3_000L
        while (running.get() && gen == generation) {
            var client: ImapClient? = null
            try {
                listener.onStatus("连接中…")
                client = ImapClient(config.host, config.port, config.user, config.secret)
                client.connect()
                client.login()
                client.selectInbox()
                backoff = 3_000L

                if (stateProvider.loadValidity() != client.uidValidity) {
                    stateProvider.clear()
                    stateProvider.saveValidity(client.uidValidity)
                }
                listener.onStatus("监听中")

                // 补取：时间窗内所有未处理邮件
                drain(client)

                // RFC3501：CAPABILITY 响应缺失时不等于支持 IDLE（旧实现把空列表当支持，
                // 服务器不支持时idle()抛异常 → 外层catch → 断连退避 → 再试IDLE → 死循环敲命令）。
                // 正确语义：能力已知且含 IDLE 才用；一旦 IDLE 失败/返回 false 就降级轮询。
                var supportsIdle = client.capabilities.isNotEmpty() && client.capabilities.contains("IDLE")
                while (running.get()) {
                    if (supportsIdle) {
                        val got = runCatching { client.idle() }.getOrDefault(false)
                        if (got) {
                            drain(client)
                            continue
                        }
                        // IDLE 不可用（服务器拒绝/异常）→ 降级轮询，别再反复敲 IDLE
                        supportsIdle = false
                        listener.onStatus("服务器不支持 IDLE，切换轮询")
                    }
                    Thread.sleep(config.pollSeconds * 1000L)
                    drain(client)
                }
            } catch (e: InterruptedException) {
                break
            } catch (e: Exception) {
                if (!running.get()) break
                listener.onError(e)
                listener.onStatus("连接断开，${backoff / 1000}s 后重连")
                try {
                    Thread.sleep(backoff)
                } catch (_: InterruptedException) {
                    break
                }
                backoff = (backoff * 2).coerceAtMost(60_000L)
            } finally {
                runCatching { client?.close() }
            }
        }
        // 退出回调带代际守卫：旧代线程退出时不得再碰 listener（它已指向新的 watcher）
        if (gen == generation) listener.onStatus("已停止")
    }

    /** 扫描时间窗内未处理的邮件并分发 */
    private fun drain(client: ImapClient) {
        val days = (config.maxAgeHours + 23) / 24
        val uids = client.uidSearchSince(days.coerceAtLeast(1))
        val seen = stateProvider.seenUids()
        val todo = uids.filter { it !in seen }
        if (todo.isEmpty()) return
        for (f in client.uidFetch(todo)) {
            if (!running.get()) return
            try {
                val parsed = Mime.parse(f.raw)
                val body = parsed.text.ifEmpty { Extract.stripHtml(String(f.raw, Charsets.UTF_8)) }
                val hit = Extract.extractCode(parsed.subject, body)
                stateProvider.markSeen(f.uid)
                if (hit != null && Extract.meetsConfidence(hit, 0.0)) {
                    listener.onCode(f.uid, hit, parsed.subject, f.internalDateMs)
                }
                listener.onMailProcessed(f.uid, hit)
            } catch (e: Exception) {
                listener.onError(e)
                stateProvider.markSeen(f.uid) // 解析失败也不重复扫
            }
        }
    }
}
