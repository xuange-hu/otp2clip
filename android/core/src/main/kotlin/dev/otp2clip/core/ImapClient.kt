package dev.otp2clip.core

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.charset.Charset
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import javax.net.ssl.SSLSocketFactory

class ImapException(val tag: String?, message: String) : Exception(message)

/**
 * 最小 IMAP4rev1 客户端（IMAPS 993/TLS）——只实现 otp2clip 需要的子集：
 * CAPABILITY / LOGIN / AUTHENTICATE PLAIN / SELECT / UID SEARCH / UID FETCH BODY.PEEK[] / IDLE / NOOP / LOGOUT。
 * 只读语义：不 STORE、不 EXPUNGE、不标已读。
 */
class ImapClient(
    private val host: String,
    private val port: Int = 993,
    private val user: String,
    private val secret: String,
    private val timeoutMs: Int = 60_000,
) {
    private var socket: Socket? = null
    private var input: BufferedInputStream? = null
    private var output: BufferedOutputStream? = null
    private var tagSeq = 0

    var capabilities: Set<String> = emptySet()
        private set
    var uidValidity: Long = 0
        private set

    data class FetchResult(val uid: Long, val internalDateMs: Long?, val raw: ByteArray)

    private sealed class RespLine {
        class Text(val line: String) : RespLine()
        class Literal(val prefix: String, val bytes: ByteArray, val suffix: String) : RespLine()
    }

    // ---------- 连接 ----------

    fun connect() {
        val s = SSLSocketFactory.getDefault().createSocket(host, port)
        s.soTimeout = timeoutMs
        socket = s
        input = BufferedInputStream(s.getInputStream())
        output = BufferedOutputStream(s.getOutputStream())
        readLine() // greeting
    }

    fun close() {
        try {
            if (socket?.isConnected == true) {
                sendRaw("${nextTag()} LOGOUT")
                drainUntilTagged()
            }
        } catch (_: Exception) {
        }
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        socket = null
    }

    fun login() {
        val cap = runCatching { command("CAPABILITY") }.getOrDefault(emptyList())
        capabilities = cap.filter { it.startsWith("* CAPABILITY", ignoreCase = true) }
            .flatMap { it.substring(11).trim().split(Regex("\\s+")) }
            .map { it.uppercase() }
            .toSet()

        val loginOk = runCatching {
            command("LOGIN ${quote(user)} ${quote(secret)}")
        }.isSuccess
        if (!loginOk) {
            // 有些服务器禁用 LOGIN，改走 AUTHENTICATE PLAIN
            authPlain()
        }
    }

    private fun authPlain() {
        val payload = java.util.Base64.getEncoder()
            .encodeToString(("\u0000$user\u0000$secret").toByteArray(Charsets.UTF_8))
        val tag = nextTag()
        sendRaw("$tag AUTHENTICATE PLAIN")
        readLine() // "+ "
        sendRaw(payload)
        val lines = collectUntil(tag)
        if (lines.none { it.startsWith("$tag OK") }) {
            throw ImapException(tag, "AUTHENTICATE PLAIN 失败: ${lines.lastOrNull() ?: ""}")
        }
    }

    /** SELECT INBOX，返回 exists 数量；解析 UIDVALIDITY */
    fun selectInbox(): Int {
        val lines = command("SELECT INBOX")
        var exists = 0
        for (l in lines) {
            Regex("\\* (\\d+) EXISTS").find(l)?.let { exists = it.groupValues[1].toInt() }
            Regex("\\[UIDVALIDITY (\\d+)\\]").find(l)?.let { uidValidity = it.groupValues[1].toLong() }
        }
        return exists
    }

    /** UID SEARCH SINCE <date>；sinceDaysAgo=0 表示今天 */
    fun uidSearchSince(sinceDaysAgo: Int): List<Long> {
        val cal = java.util.Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.add(java.util.Calendar.DAY_OF_MONTH, -sinceDaysAgo)
        val date = SimpleDateFormat("dd-MMM-yyyy", Locale.ENGLISH).format(cal.time)
        val lines = command("UID SEARCH SINCE $date")
        val searchLine = lines.firstOrNull { it.startsWith("* SEARCH") } ?: return emptyList()
        return searchLine.removePrefix("* SEARCH").trim()
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .mapNotNull { it.toLongOrNull() }
    }

    /** UID FETCH (UID INTERNALDATE BODY.PEEK[]) —— 只读正文，不动已读标志 */
    fun uidFetch(uids: List<Long>): List<FetchResult> {
        if (uids.isEmpty()) return emptyList()
        val set = uids.sorted().joinToString(",")
        val tag = nextTag()
        sendRaw("$tag UID FETCH $set (UID INTERNALDATE BODY.PEEK[])")
        val resps = collectUntilRaw(tag)
        val out = mutableListOf<FetchResult>()
        for (r in resps) {
            val prefix = when (r) {
                is RespLine.Literal -> r.prefix
                is RespLine.Text -> continue
            }
            if (!prefix.startsWith("*")) continue
            val uid = Regex("\\bUID (\\d+)").find(prefix)?.groupValues?.get(1)?.toLongOrNull() ?: continue
            val dateMs = Regex("INTERNALDATE \"([^\"]+)\"").find(prefix)?.groupValues?.get(1)?.let { parseInternalDate(it) }
            val raw = (r as RespLine.Literal).bytes
            out.add(FetchResult(uid, dateMs, raw))
        }
        return out
    }

    /**
     * IDLE 一次（最长 timeoutMs）。收到新邮件（EXISTS/RECENT）返回 true；超时返回 false。
     * 结束后自动 DONE 并等待 tagged OK。
     */
    fun idle(timeoutMs: Int = 240_000): Boolean {
        val tag = nextTag()
        sendRaw("$tag IDLE")
        val soTimeoutBackup = socket?.soTimeout ?: 0
        var gotNew = false
        try {
            socket?.soTimeout = timeoutMs
            // "+ idling" continuation
            val first = readLine()
            if (!first.startsWith("+")) {
                throw ImapException(tag, "IDLE 被拒绝: $first")
            }
            while (true) {
                val l = readLine()
                if (l.startsWith("*") && (l.endsWith("EXISTS") || l.endsWith("RECENT") || l.contains(" EXPUNGE"))) {
                    gotNew = true
                    break
                }
                if (l.startsWith("$tag ")) break
            }
        } catch (_: SocketTimeoutException) {
            // 心跳超时，正常路径
        } finally {
            socket?.soTimeout = soTimeoutBackup
        }
        sendRaw("DONE")
        drainUntilTagged()
        return gotNew
    }

    fun noop() {
        command("NOOP")
    }

    // ---------- 协议底层 ----------

    private fun nextTag(): String = "a" + (++tagSeq)

    private fun sendRaw(s: String) {
        val out = output ?: throw ImapException(null, "未连接")
        out.write((s + "\r\n").toByteArray(Charsets.ISO_8859_1))
        out.flush()
    }

    private fun quote(s: String): String = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun readLine(): String {
        val inp = input ?: throw ImapException(null, "未连接")
        val buf = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = inp.read()
            if (b == -1) throw EOFException("连接已关闭")
            if (b == '\n'.code && prev == '\r'.code) {
                buf.write(b)
                break
            }
            buf.write(b)
            prev = b
        }
        return buf.toByteArray().toString(Charsets.ISO_8859_1).trimEnd('\r', '\n')
    }

    /** 读一行；若以 {n} 结尾（literal 标记），再读 n 字节与续行 */
    private fun readRespLine(): RespLine {
        val line = readLine()
        val m = Regex("\\{(\\d+)\\}$").find(line)
        if (m == null) return RespLine.Text(line)
        val n = m.groupValues[1].toInt()
        val inp = input!!
        val bytes = ByteArray(n)
        var off = 0
        while (off < n) {
            val r = inp.read(bytes, off, n - off)
            if (r == -1) throw EOFException("literal 读取中断")
            off += r
        }
        val suffix = readLine() // 通常是 ")" 或 ""
        return RespLine.Literal(line, bytes, suffix)
    }

    private fun collectUntilRaw(tag: String): List<RespLine> {
        val out = mutableListOf<RespLine>()
        while (true) {
            val r = readRespLine()
            out.add(r)
            val line = when (r) {
                is RespLine.Text -> r.line
                is RespLine.Literal -> r.prefix + " " + r.suffix
            }
            if (line.startsWith("$tag ")) {
                if (line.startsWith("$tag OK")) return out
                throw ImapException(tag, line)
            }
        }
    }

    private fun collectUntil(tag: String): List<String> =
        collectUntilRaw(tag).map {
            when (it) {
                is RespLine.Text -> it.line
                is RespLine.Literal -> it.prefix
            }
        }

    private fun drainUntilTagged() {
        val tag = "a$tagSeq"
        collectUntilRaw(tag)
    }

    private fun command(cmd: String): List<String> {
        val tag = nextTag()
        sendRaw("$tag $cmd")
        return collectUntil(tag)
    }

    private fun parseInternalDate(s: String): Long? = try {
        // 03-Dec-2026 12:00:00 +0800
        val fmt = SimpleDateFormat("dd-MMM-yyyy HH:mm:ss Z", Locale.ENGLISH)
        fmt.parse(s)?.time
    } catch (_: Exception) {
        null
    }
}
