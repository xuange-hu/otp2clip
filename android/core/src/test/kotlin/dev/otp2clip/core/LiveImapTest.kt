package dev.otp2clip.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

/**
 * 实网集成测试：只在设置了 ETH_USER/ETH_PASS 时运行，否则自动跳过。
 * 用手写的 ImapClient 真连 imap.ethereal.email:993 —— 验证 TLS/LOGIN/SELECT/UID SEARCH/FETCH/PEEK/MIME/提取 全链路。
 */
class LiveImapTest {

    @Test
    fun 真实服务器收码() {
        val user = System.getenv("ETH_USER") ?: run {
            println("[LiveImapTest] 未设置 ETH_USER，跳过实网测试")
            return
        }
        val pass = System.getenv("ETH_PASS") ?: return

        val client = ImapClient("imap.ethereal.email", 993, user, pass, timeoutMs = 30_000)
        client.connect()
        println("[Live] connected, greeting ok")
        client.login()
        println("[Live] login ok, capabilities=${client.capabilities}")
        val exists = client.selectInbox()
        println("[Live] select INBOX, exists=$exists, uidValidity=${client.uidValidity}")

        val uids = client.uidSearchSince(7)
        println("[Live] uidSearch SINCE 7d => $uids")
        assertNotNull(uids)
        val targets = uids.ifEmpty { client.uidSearchSince(0) }
        val fetched = client.uidFetch(targets)
        println("[Live] fetched ${fetched.size} messages")

        var found: String? = null
        for (f in fetched) {
            val parsed = Mime.parse(f.raw)
            val hit = Extract.extractCode(parsed.subject, parsed.text)
            println("[Live] uid=${f.uid} subject=${parsed.subject} textLen=${parsed.text.length} hit=${hit?.code}")
            if (hit != null) { found = hit.code; break }
        }
        client.close()

        assertEquals("739251", found, "应从真实服务器邮件中提取出验证码 739251")
        println("[Live] PASS: 端到端提取成功 code=$found")
    }
}
