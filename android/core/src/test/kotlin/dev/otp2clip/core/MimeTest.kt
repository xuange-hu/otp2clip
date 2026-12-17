package dev.otp2clip.core

import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class MimeTest {

    @Test
    fun 纯文本邮件() {
        val raw = "From: a@b.com\r\nSubject: hello\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n您的验证码是 882154".toByteArray()
        val p = Mime.parse(raw)
        assertEquals("hello", p.subject)
        assertTrue(p.text.contains("882154"))
    }

    @Test
    fun RFC2047主题_Q编码() {
        val raw = "Subject: =?UTF-8?Q?=E6=82=A8=E7=9A=84=E9=AA=8C=E8=AF=81=E7=A0=81?=\r\n\r\nbody".toByteArray()
        val p = Mime.parse(raw)
        assertEquals("您的验证码", p.subject)
    }

    @Test
    fun RFC2047主题_B编码() {
        val b64 = Base64.getEncoder().encodeToString("验证码".toByteArray(Charsets.UTF_8))
        val raw = "Subject: =?UTF-8?B?$b64?=\r\n\r\nbody".toByteArray()
        val p = Mime.parse(raw)
        assertEquals("验证码", p.subject)
    }

    @Test
    fun quotedPrintable正文() {
        val raw = ("Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n" +
            "=E6=82=A8=E7=9A=84=E9=AA=8C=E8=AF=81=E7=A0=81=EF=BC=9A882154").toByteArray()
        val p = Mime.parse(raw)
        assertTrue(p.text.contains("882154"))
    }

    @Test
    fun base64正文() {
        val b64 = Base64.getEncoder().encodeToString("您的验证码是 123456".toByteArray(Charsets.UTF_8))
        val raw = ("Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n$b64").toByteArray()
        val p = Mime.parse(raw)
        assertTrue(p.text.contains("123456"))
    }

    @Test
    fun multipart取textPlain() {
        val raw = ("Content-Type: multipart/alternative; boundary=\"BOUNDS\"\r\n\r\n" +
            "--BOUNDS\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n验证码 111222\r\n" +
            "--BOUNDS\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<html><body><b>111222</b></body></html>\r\n" +
            "--BOUNDS--\r\n").toByteArray()
        val p = Mime.parse(raw)
        assertTrue(p.text.contains("111222"))
        assertTrue(!p.text.contains("<html"))
    }

    @Test
    fun GBK字符集() {
        val gbkBytes = "验证码：654321".toByteArray(charset("GBK"))
        val b64 = Base64.getEncoder().encodeToString(gbkBytes)
        val raw = ("Content-Type: text/plain; charset=GBK\r\nContent-Transfer-Encoding: base64\r\n\r\n$b64").toByteArray()
        val p = Mime.parse(raw)
        assertTrue(p.text.contains("654321"))
    }

    @Test
    fun quotedPrintable软换行() {
        val decoded = Mime.decodeQuotedPrintable("AB=\r\nCD=31".toByteArray())
        assertEquals("ABCD1", String(decoded, Charsets.ISO_8859_1))
    }

    @Test
    fun Q编码词_尾部转义完整解码() {
        // 回归钉住：Q 词的 =XY 转义在词尾时必须完整解码（码字的 =A0=81 就在词尾）
        // 旧审计怀疑这里 off-by-one drop 尾部 =XY，实测条件 `i+2 < s.length` 语义正确，
        // 用用例把行为钉死，防止以后"好心改错"。
        val raw = "Subject: =?UTF-8?Q?=E9=AA=8C=E8=AF=81=E7=A0=81?=\r\n\r\nbody".toByteArray()
        val p = Mime.parse(raw)
        assertEquals("验证码", p.subject)
    }

    @Test
    fun Q编码词_不完整转义保留原样() {
        // RFC2047：残缺转义（=E 后没有两位十六进制）保留字面，不抛异常
        val raw = "Subject: =?UTF-8?Q?abc=E?=\r\n\r\nbody".toByteArray()
        val p = Mime.parse(raw)
        assertTrue(p.subject.contains("abc=E"))
    }
}
