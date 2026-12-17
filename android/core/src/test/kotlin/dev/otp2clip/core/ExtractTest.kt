package dev.otp2clip.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ExtractTest {

    @Test
    fun 中文常见格式() {
        val r = Extract.extractCode("", "【某网站】您的验证码是 882154，5 分钟内有效，请勿泄露。")
        assertNotNull(r)
        assertEquals("882154", r.code)
    }

    @Test
    fun 英文常见格式() {
        val r = Extract.extractCode("", "Your verification code is 482913. It expires in 10 minutes.")
        assertNotNull(r)
        assertEquals("482913", r.code)
    }

    @Test
    fun 冒号键值() {
        val r = Extract.extractCode("", "verification code: 123456")
        assertNotNull(r)
        assertEquals("123456", r.code)
    }

    @Test
    fun 代码在前格式() {
        val r = Extract.extractCode("", "123456 是您的验证码")
        assertNotNull(r)
        assertEquals("123456", r.code)
    }

    @Test
    fun P2档位与JS对齐() {
        // 回归：旧版 P2 置信度 0.9，JS 版是 0.95——minConfidence=0.95 时两端行为分裂
        val r = Extract.extractCode("", "123456 是您的验证码")
        assertNotNull(r)
        assertEquals(0.95, r.confidence, 1e-9)
    }

    @Test
    fun 分段验证码() {
        // 回归：Kotlin 版没移植 SEGMENTED，「您的验证码是 123-456」会被 P1 截成 "123"
        val r = Extract.extractCode("", "您的验证码是 123-456，请勿泄露")
        assertNotNull(r)
        assertEquals("123456", r.code)
        assertEquals("pattern", r.via)
    }

    @Test
    fun 拉丁填充词句式() {
        // Google 官方模板；回归：Kotlin 版没移植 P4，整句漏检
        val r = Extract.extractCode("", "G-482913 is your Google verification code")
        assertNotNull(r)
        assertEquals("482913", r.code)
    }

    @Test
    fun 德语连接词lautet() {
        // 回归：CONNECTOR 缺 lautet/ist/est/are 时这类邮件漏检
        val r = Extract.extractCode("", "Ihr Bestätigungscode lautet 482913")
        assertNotNull(r)
        assertEquals("482913", r.code)
    }

    @Test
    fun 字母数字混合码() {
        val r = Extract.extractCode("", "登录码：X7K2M9，请勿泄露")
        assertNotNull(r)
        assertEquals("X7K2M9", r.code)
    }

    @Test
    fun 主题优先() {
        val r = Extract.extractCode("您的验证码是 111222", "正文里有个 333444 但主题更优先")
        assertNotNull(r)
        assertEquals("111222", r.code)
        assertEquals("subject", r.source)
    }

    @Test
    fun 排除年份() {
        val r = Extract.extractCode("年度验证码报告 2026", "正文没有任何码值")
        assertNull(r)
    }

    @Test
    fun 排除时长单位() {
        val r = Extract.extractCode("", "验证码将在 30 分钟 后失效")
        assertNull(r)
    }

    @Test
    fun 通用键值次级置信() {
        val r = Extract.extractCode("", "pin = 4821")
        assertNotNull(r)
        assertEquals("4821", r.code)
        assertEquals("pattern", r.via)
        assertTrue(r.confidence < 0.95)
    }

    @Test
    fun 自定义正则优先() {
        val r = Extract.extractCode(
            "", "SN: 999999", extraPatterns = listOf(Regex("SN: (\\d{6})")),
        )
        assertNotNull(r)
        assertEquals("999999", r.code)
        assertEquals("pattern", r.via)
    }

    @Test
    fun 自定义排除正则() {
        val r = Extract.extractCode(
            "", "verification code: 123456",
            excludePatterns = listOf(Regex("123456")),
        )
        assertNull(r)
    }

    @Test
    fun 防误报_tracking_code() {
        assertNull(Extract.extractCode("", "Your tracking code: 123456"))
    }

    @Test
    fun 防误报_zip_code() {
        assertNull(Extract.extractCode("", "zip code: 100080"))
    }

    @Test
    fun 防误报_error_code() {
        assertNull(Extract.extractCode("", "error code: 40404"))
    }

    @Test
    fun 防误报_promo_code() {
        assertNull(Extract.extractCode("", "promo code: SAVE20"))
    }

    @Test
    fun 防误报_order_serial() {
        assertNull(Extract.extractCode("", "order code: 555666777"))
    }

    @Test
    fun 兜底打分_非常规格式() {
        val r = Extract.extractCode("", "系统生成的动态验证，编号 445566，用它完成登录。")
        if (r != null) assertEquals("445566", r.code)
    }

    @Test
    fun stripHtml_去标签() {
        val t = Extract.stripHtml("<html><style>a{}</style><body><p>验证码&nbsp;是 <b>882154</b></p></body></html>")
        assertTrue(t.contains("882154"))
        assertTrue(!t.contains("<"))
    }

    @Test
    fun 置信度门槛() {
        val hit = Extract.extractCode("", "pin = 4821")
        assertNotNull(hit)
        assertTrue(Extract.meetsConfidence(hit, 0.5))
        assertTrue(!Extract.meetsConfidence(hit, 0.99))
        assertTrue(!Extract.meetsConfidence(null, 0.1))
    }

    @Test
    fun claimer_圈走金额() {
        assertTrue(Extract.isClaimed("合计 ¥882154 元", 4, "882154"))
    }
}
