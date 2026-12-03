package dev.otp2clip.core

import java.io.ByteArrayOutputStream
import java.nio.charset.Charset

/**
 * 最小可用 RFC822/MIME 解析 —— 够提取验证码用，不是完整邮件库。
 * 支持：头部解析、RFC2047 编码词、multipart 递归、quoted-printable/base64、
 * text/plain 优先 / text/html 兜底去标签、常见中文字符集（GBK/GB18030/Big5）。
 */
object Mime {

    data class Parsed(val subject: String, val text: String)

    fun parse(raw: ByteArray): Parsed {
        val (headers, body) = splitHeaders(raw)
        val ct = headerValue(headers, "Content-Type") ?: "text/plain"
        val cte = headerValue(headers, "Content-Transfer-Encoding") ?: "7bit"
        val charsetName = paramOf(ct, "charset") ?: "UTF-8"

        val subject = decodeEncodedWords(headerValue(headers, "Subject") ?: "")
        val text = if (ct.startsWith("multipart/", ignoreCase = true)) {
            val boundary = paramOf(ct, "boundary") ?: return Parsed(subject, "")
            extractMultipart(body, boundary)
        } else {
            decodeBody(body, cte, charsetName)
        }
        return Parsed(subject, text)
    }

    // ---------- 头部 ----------

    private fun splitHeaders(raw: ByteArray): Pair<String, ByteArray> {
        val s = raw.toString(Charsets.ISO_8859_1)
        val idx = s.indexOf("\r\n\r\n").let { if (it >= 0) it else s.indexOf("\n\n") }
        val sepLen = if (idx >= 0 && s.startsWith("\r\n\r\n", idx)) 4 else 2
        return if (idx < 0) s to ByteArray(0)
        else s.substring(0, idx) to raw.copyOfRange(idx + sepLen, raw.size)
    }

    /** 解析头部（含折叠行），名字大小写不敏感 */
    private fun headerValue(headers: String, name: String): String? {
        val unfolded = headers.replace(Regex("\\r?\\n[ \\t]"), " ")
        for (line in unfolded.split(Regex("\\r?\\n"))) {
            val i = line.indexOf(':')
            if (i > 0 && line.substring(0, i).trim().equals(name, ignoreCase = true)) {
                return line.substring(i + 1).trim()
            }
        }
        return null
    }

    /** Content-Type 里的参数：charset=... / boundary=...（支持引号） */
    private fun paramOf(value: String, key: String): String? {
        val re = Regex(""";\s*$key\s*=\s*(?:"([^"]*)"|([^;\s]+))""", RegexOption.IGNORE_CASE)
        val m = re.find(value) ?: return null
        return (m.groupValues[1].ifEmpty { m.groupValues[2] }).ifEmpty { null }
    }

    // ---------- RFC2047 编码词 ----------

    private val ENCODED_WORD = Regex("=\\?([^?]+)\\?([BbQq])\\?([^?]*)\\?=")

    fun decodeEncodedWords(s: String): String {
        if (!s.contains("=?")) return s.trim()
        val sb = StringBuilder()
        var last = 0
        for (m in ENCODED_WORD.findAll(s)) {
            sb.append(s, last, m.range.first)
            val charset = charsetOf(m.groupValues[1])
            val text = try {
                when (m.groupValues[2].uppercase()) {
                    "B" -> String(java.util.Base64.getMimeDecoder().decode(m.groupValues[3].replace(' ', '+')), charset)
                    else -> decodeQWord(m.groupValues[3], charset)
                }
            } catch (_: Exception) {
                m.value
            }
            sb.append(text)
            last = m.range.last + 1
        }
        sb.append(s, last, s.length)
        return sb.toString().trim()
    }

    private fun decodeQWord(s: String, charset: Charset): String {
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            when (val c = s[i]) {
                '_' -> out.write(' '.code)
                '=' -> {
                    if (i + 2 < s.length) {
                        out.write(s.substring(i + 1, i + 3).toIntOrNull(16)?.also { i += 2 } ?: '='.code)
                    } else out.write('='.code)
                }
                else -> out.write(c.code)
            }
            i++
        }
        return String(out.toByteArray(), charset)
    }

    private fun charsetOf(name: String): Charset = try {
        when (name.lowercase()) {
            "gb2312", "gbk" -> Charset.forName("GBK")
            else -> Charset.forName(name)
        }
    } catch (_: Exception) {
        Charsets.UTF_8
    }

    // ---------- 正文解码 ----------

    private fun decodeBody(body: ByteArray, cte: String, charsetName: String): String {
        val decoded = when (cte.trim().lowercase()) {
            "base64" -> try {
                java.util.Base64.getMimeDecoder().decode(body)
            } catch (_: Exception) {
                body
            }
            "quoted-printable" -> decodeQuotedPrintable(body)
            else -> body
        }
        return String(decoded, charsetOf(charsetName)).trim()
    }

    fun decodeQuotedPrintable(body: ByteArray): ByteArray {
        val s = body.toString(Charsets.ISO_8859_1)
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '=' && i + 1 < s.length && (s[i + 1] == '\n') -> i += 2 // soft line break (LF)
                c == '=' && i + 2 < s.length && s[i + 1] == '\r' && s[i + 2] == '\n' -> i += 3
                c == '=' && i + 2 < s.length -> {
                    out.write(s.substring(i + 1, i + 3).toIntOrNull(16) ?: '='.code)
                    i += 3
                }
                else -> {
                    out.write(c.code)
                    i++
                }
            }
        }
        return out.toByteArray()
    }

    // ---------- multipart ----------

    /** 提取 multipart 中的正文：text/plain 优先，其次 text/html 去标签 */
    private fun extractMultipart(body: ByteArray, boundary: String): String {
        val s = body.toString(Charsets.ISO_8859_1)
        val parts = s.split("--$boundary")
            .drop(1) // 首段是 preamble
            .mapNotNull { part ->
                val end = part.indexOf("--")
                if (part.startsWith("--")) null else part.substring(0, if (end >= 0) end else part.length)
            }
        var plain = ""
        var html = ""
        for (part in parts) {
            if (part.isBlank()) continue
            val (headers, bodyBytes) = splitHeaders(part.toByteArray(Charsets.ISO_8859_1))
            val ct = headerValue(headers, "Content-Type") ?: "text/plain"
            when {
                ct.startsWith("multipart/", ignoreCase = true) -> {
                    val inner = paramOf(ct, "boundary") ?: continue
                    val innerText = extractMultipart(bodyBytes, inner)
                    if (plain.isEmpty() && innerText.isNotEmpty()) plain = innerText
                }
                ct.startsWith("text/plain", ignoreCase = true) -> {
                    if (plain.isEmpty()) {
                        plain = decodeBody(bodyBytes, headerValue(headers, "Content-Transfer-Encoding") ?: "7bit",
                            paramOf(ct, "charset") ?: "UTF-8")
                    }
                }
                ct.startsWith("text/html", ignoreCase = true) -> {
                    if (html.isEmpty()) {
                        val decoded = decodeBody(bodyBytes, headerValue(headers, "Content-Transfer-Encoding") ?: "7bit",
                            paramOf(ct, "charset") ?: "UTF-8")
                        html = Extract.stripHtml(decoded)
                    }
                }
            }
        }
        return plain.ifEmpty { html }.trim()
    }
}
