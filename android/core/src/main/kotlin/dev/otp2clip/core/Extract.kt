package dev.otp2clip.core

/**
 * 验证码提取引擎 —— 从 otp2clip/src/extract.js 忠实移植。
 * 策略：先跑高精度"关键词锚定"正则，全部失手再走候选打分兜底。
 * 目标：一封"验证码邮件"里只挑验证码本身——排除年份、金额、时长、订单号等噪音。
 */

object Extract {

    data class Hit(
        val code: String,
        val source: String,   // subject | body
        val via: String,      // pattern | score
        val confidence: Double,
    )

    // 验证码关键词（中/英/日/韩/西/葡/俄/意/德/法/荷/土）
    private const val KW =
        // 中文
        "验证码|校验码|校验代码|验证代码|动态码|动态密码|安全码|短信码|登录码|登陆码|邮件验证码|短信验证码|" +
        // 英文
        "verification\\s*code|verify\\s*code|security\\s*code|login\\s*code|sign[\\s-]*in\\s*code|" +
        "one[\\s-]*time\\s*(?:code|password|pin)|otp|otc|2fa\\s*code|mfa\\s*code|passcode|" +
        "authentication\\s*code|auth\\s*code|confirmation\\s*code|access\\s*code|email\\s*code|" +
        // 德/法/意/西/葡/荷/土
        "Bestätigungscode|code\\s*de\\s*v[ée]rification|codice\\s*di\\s*(?:verifica|conferma|accesso)|" +
        "c[oó]digo\\s*de\\s*(?:verificaci[oó]n|verifica|acesso|acceso|confirmaci[oó]n|confirmaç[aã]o)|" +
        "verificatiecode|toegangscode|doğrulama\\s*kodu|onay\\s*kodu|" +
        // 日/韩/俄
        "認証コード|認証番号|確認コード|ワンタイムパスワード|ログインコード|" +
        "인증\\s*코드|인증번호|일회용\\s*비밀번호|" +
        "код\\s*подтверждения|проверочный\\s*код|код\\s*безопасности"

    // 代码后紧跟这些词通常不是验证码（"5 分钟""2026 年""8 位"）
    private const val NEG_AFTER =
        "(?:年|月|日|天|小时|分钟|秒钟|位|个|次|层|楼|期|元|折|张|条|件|页|行|列|排|座|室|栋|单元|路|街|米|公里|kg|GB|MB|TB|%|起|以上|以内|以下)"

    // 「code」前紧跟这些修饰词时不是验证码（"tracking code: 123456"）
    private const val NEG_BEFORE =
        "error|err|zip|postal|promo|promotional|coupon|discount|tracking|trace|order|serial|batch|voucher|ticket|booking|flight|room|gate|platform|invoice|receipt|campaign|referral|reference|record|file|folder|page|line|item|product|model|version|region|country|reservation|appointment|account|member|student|employee|badge|parking|bus|train|seat|parcel|package|shipment|delivery|lot|consignment|loyalty|gift|prize|draw|transaction|payment|billing|card|cvv|iban|swift|tax|vat|amount|total|price|cost|phone|tel|fax|ext|area|postcode|checkin|boarding|pnr|locator|claim|case|incident|report|survey|poll|lottery|raffle|contest|entry|registration|signup|subscription|license|activation|warranty|return|rma|exchange|refund"

    private val UNIT_TAIL = Regex("^\\s*(?:$NEG_AFTER)")
    private val YEAR_LIKE = Regex("^(?:19|20)\\d{2}$")
    private val TOKEN_RE = Regex("[0-9A-Za-z]{4,8}(?![0-9A-Za-z])")
    private val NEG_BEFORE_RE = Regex("(?:^|[^0-9A-Za-z])(?:$NEG_BEFORE)\\s*$", RegexOption.IGNORE_CASE)

    /**
     * 形态闸：验证码至少含一个数字（与 JS looksLikeCode 一致）。
     * 纯字母 token（Google / Discord / Your…）一律不算码——
     * 缺这条闸门时 P2 会把「Google verification code」里的 Google 当验证码提走。
     */
    private fun looksLikeCode(s: String): Boolean =
        s.length in 4..8 && s.any { it.isDigit() }

    // 关键词与码值之间允许出现的连接词（与 JS 版 CONNECTOR 保持一致：
    // 德语 lautet / 法语 est / 葡语 são 等真实写法，缺一个就漏一类邮件）
    private const val CONNECTOR = "(?:是|为|:|：|=|is|es|é|são|lautet|ist|est|are)"

    // 高精度模式：按顺序尝试，第一个命中即返回（档位与 JS PATTERN_TIERS 一致）
    val DEFAULT_PATTERNS: List<Regex> = listOf(
        // P1 关键词在前：「验证码: 123456」「verification code is 482913」
        // (?![0-9A-Za-z]) 防止 otp2clip / otpify 词内误命中
        Regex(
            "(?:$KW)(?![0-9A-Za-z])[^0-9A-Za-z]{0,8}$CONNECTOR?\\s*[“\"'`]?([0-9A-Za-z]{4,8})(?![0-9A-Za-z])(?!\\s*(?:$NEG_AFTER))",
            RegexOption.IGNORE_CASE,
        ),
        // P2 代码在前，同样补右边界
        Regex(
            "([0-9A-Za-z]{4,8})(?![0-9A-Za-z])\\s*$CONNECTOR?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:$KW)(?![0-9A-Za-z])",
            RegexOption.IGNORE_CASE,
        ),
        // P3 通用键值：「code: X7K2M9」「pin = 4821」
        Regex(
            "\\b(?:code|pin|codice|passcode|código)\\s*(?:is|es|é|:|：|=)\\s*([0-9A-Za-z]{4,8})(?![0-9A-Za-z])",
            RegexOption.IGNORE_CASE,
        ),
        // P4 拉丁填充词句式（Google 官方模板「G-482913 is your Google verification code」）
        Regex(
            "([0-9A-Za-z]{4,8})(?![0-9A-Za-z])[\\s,:：-]{0,4}(?:is|are|es|é)?[\\s:：]{0,3}(?:your|the|a|an)?[\\s]{0,3}(?:[A-Za-z]{2,12}[\\s]){0,3}(?:$KW)(?![0-9A-Za-z])",
            RegexOption.IGNORE_CASE,
        ),
    )

    // 分段验证码：「验证码 123 456」「您的验证码是 123-456」（银行/券商常见），拼接后返回
    private val SEGMENTED = Regex(
        "(?:$KW)(?![0-9A-Za-z])[^0-9A-Za-z]{0,8}$CONNECTOR?\\s*[:：]?\\s*(\\d{3,4})[\\s-](\\d{3,4})(?!\\d)",
        RegexOption.IGNORE_CASE,
    )

    // 与 JS PATTERN_TIERS 完全对齐：P1 0.98 / P2 0.95 / P3 0.90 / P4 0.95
    // （旧版 P2 给 0.9，与 JS 的 0.95 不一致——minConfidence=0.95 时同句式两端行为分裂）
    private val TIERS = listOf(0.98, 0.95, 0.90, 0.95)

    /** Claimer：token 属于别的东西（URL/IP/MAC/日期/金额/电话/版本号）时圈走。 */
    fun isClaimed(text: String, idx: Int, token: String): Boolean {
        val before = text.substring((idx - 6).coerceAtLeast(0), idx)
        val after = text.substring((idx + token.length).coerceAtMost(text.length), (idx + token.length + 6).coerceAtMost(text.length))

        // URL 片段
        if (Regex("(?:https?://|www\\.)\\S*$", RegexOption.IGNORE_CASE).containsMatchIn(text.substring((idx - 60).coerceAtLeast(0), idx))) return true
        if (Regex("[:/?=#&]$").containsMatchIn(before)) return true

        // IPv4 / IPv6 片段
        val around = text.substring((idx - 12).coerceAtLeast(0), (idx + token.length + 12).coerceAtMost(text.length))
        if (Regex("(?:\\d{1,3}\\.){2,}\\d{1,3}").containsMatchIn(around) && token.all { it.isDigit() }) return true
        if (Regex("\\b[0-9A-Fa-f]{1,4}:[0-9A-Fa-f:]+\\b").containsMatchIn(around)) return true

        // 日期片段
        val dateAround = text.substring((idx - 12).coerceAtLeast(0), (idx + token.length + 12).coerceAtMost(text.length))
        if (Regex("(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4})").containsMatchIn(dateAround)) return true

        // 金额
        if (Regex("[¥\$€£₩]\\s*\\d*$").containsMatchIn(before) || Regex("\\d+\\.\\d*$").containsMatchIn(before)) return true

        // 电话邻域
        if (Regex("(?:\\+\\d{1,3}[- ]?|00\\d{1,3}[- ]?)?(?:\\d{2,4}[- ])?\\d{3,4}[- ]\\d{3,4}$").containsMatchIn(before) && token.all { it.isDigit() }) return true

        // 版本号 / 型号
        if (Regex("(?:^|[^0-9A-Za-z])[vVrR]\\d+\\.\\d+$").containsMatchIn(before)) return true

        return false
    }

    private data class Scored(val code: String, val score: Int)

    /** 兜底打分：在关键词邻域内找最像验证码的 token。 */
    private fun fallbackScan(text: String): Scored? {
        if (text.isEmpty()) return null
        var best: Scored? = null
        for (m in TOKEN_RE.findAll(text)) {
            val token = m.value
            val idx = m.range.first
            if (!looksLikeCode(token)) continue // 纯字母单词直接出局（与 JS 一致）
            val before = text.substring((idx - 48).coerceAtLeast(0), idx)
            val after = text.substring((idx + token.length).coerceAtMost(text.length), (idx + token.length + 24).coerceAtMost(text.length))

            // gap 必须放得下中文连接词（是/为）：「验证码是 123456」的 before 以
            // "验证码是 " 结尾——「是」是字母字符，旧 gap 匹配不到，kwBefore 恒 false。
            val kwBefore = Regex("(?:$KW)(?:[^0-9A-Za-z]|是|为){0,12}$", RegexOption.IGNORE_CASE).containsMatchIn(before)
            val kwAfter = Regex("^(?:是|为|is|es)?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:$KW)", RegexOption.IGNORE_CASE).containsMatchIn(after)
            if (!kwBefore && !kwAfter) continue
            if (kwBefore && NEG_BEFORE_RE.containsMatchIn(before)) continue
            if (isClaimed(text, idx, token)) continue

            var score = 0
            if (kwBefore) score += 4
            if (kwAfter) score += 3
            if (token.all { it.isDigit() }) score += 2
            if (token.length == 6) score += 1
            if (token.any { it.isLetter() } && token.any { it.isDigit() }) score += 1
            if (YEAR_LIKE.matches(token)) score -= 5
            if (UNIT_TAIL.containsMatchIn(after)) score -= 3
            if (Regex("[¥\$€£₩]\\s*\\d*$").containsMatchIn(before) || Regex("\\d+\\.\\d*$").containsMatchIn(before)) score -= 3
            if (Regex("[:/?=#&]$").containsMatchIn(before) || Regex("https?:$").containsMatchIn(before.takeLast(6))) score -= 4

            if (score >= 3 && (best == null || score > best.score)) best = Scored(token, score)
        }
        return best
    }

    private fun confidenceOf(via: String, detail: Int): Double = when {
        // pattern 的 detail 是模式下标（负数 = 用户自定义正则，按最高档）
        via == "pattern" -> TIERS.getOrElse(detail) { 1.0 }
        else -> (0.45 + detail * 0.05).coerceIn(0.5, 0.85) // 兜底打分 0.5~0.85
    }

    /**
     * 从一封邮件提取验证码。
     * @param extraPatterns 自定义正则（优先级最高），必须带一个捕获组
     * @param excludePatterns 自定义排除正则
     */
    fun extractCode(
        subject: String?,
        body: String?,
        extraPatterns: List<Regex> = emptyList(),
        excludePatterns: List<Regex> = emptyList(),
    ): Hit? {
        val sources = listOf("subject" to (subject ?: ""), "body" to (body ?: ""))
        val patterns = extraPatterns + DEFAULT_PATTERNS

        for ((source, text) in sources) {
            if (text.isEmpty()) continue
            // 分段码优先于单段模式（与 JS 版一致）：「验证码 1234-5678」若先走 P1 只会拿到 "1234"
            val seg = SEGMENTED.find(text)
            if (seg != null) {
                val code = "${seg.groupValues[1]}${seg.groupValues[2]}"
                val kwRe = Regex("(?:code|pin|codice|passcode|码|password|otp|otc)", RegexOption.IGNORE_CASE)
                val kwAt = kwRe.find(seg.value)?.range?.first ?: -1
                val checks = mutableListOf(text.substring((seg.range.first - 32).coerceAtLeast(0), seg.range.first))
                if (kwAt > 0) checks.add(text.substring((seg.range.first + kwAt - 32).coerceAtLeast(0), seg.range.first + kwAt))
                if (checks.none { NEG_BEFORE_RE.containsMatchIn(it) } &&
                    excludePatterns.none { it.containsMatchIn(code) || it.containsMatchIn(seg.value) }
                ) {
                    return Hit(code, source, "pattern", 0.98)
                }
            }
            for ((pi, re) in patterns.withIndex()) {
                val m = re.find(text) ?: continue
                val code = m.groupValues[1].trim()
                if (code.isEmpty()) continue
                if (YEAR_LIKE.matches(code)) continue
                if (!looksLikeCode(code)) continue // 纯字母单词不是验证码（与 JS 形态闸对齐）
                // 「tracking code: 123456」这类：code 关键词前有修饰词，不是验证码
                val kwAt = Regex("(?:code|pin|codice|passcode|码|password|otp|otc)", RegexOption.IGNORE_CASE).find(m.value)?.range?.first ?: -1
                val checks = mutableListOf(text.substring((m.range.first - 32).coerceAtLeast(0), m.range.first))
                if (kwAt > 0) checks.add(text.substring((m.range.first + kwAt - 32).coerceAtLeast(0), m.range.first + kwAt))
                if (checks.any { NEG_BEFORE_RE.containsMatchIn(it) }) continue
                if (excludePatterns.any { it.containsMatchIn(code) || it.containsMatchIn(m.value) }) continue
                val detail = if (pi < extraPatterns.size) -1 else pi - extraPatterns.size
                return Hit(code, source, "pattern", confidenceOf("pattern", detail))
            }
        }

        for ((source, text) in sources) {
            val best = fallbackScan(text) ?: continue
            if (!excludePatterns.any { it.containsMatchIn(best.code) }) {
                return Hit(best.code, source, "score", confidenceOf("score", best.score))
            }
        }
        return null
    }

    /** HTML → 纯文本（粗去标签，够提取用） */
    fun stripHtml(html: String?): String =
        (html ?: "")
            .replace(Regex("<style[\\s\\S]*?</style>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("<script[\\s\\S]*?</script>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("<[^>]+>"), " ")
            .replace(Regex("&nbsp;", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("&quot;", RegexOption.IGNORE_CASE), "\"")
            .replace(Regex("&#0?39;", RegexOption.IGNORE_CASE), "'")
            .replace(Regex("&#x27;", RegexOption.IGNORE_CASE), "'")
            .replace(Regex("&amp;", RegexOption.IGNORE_CASE), "&")
            .replace(Regex("&lt;", RegexOption.IGNORE_CASE), "<")
            .replace(Regex("&gt;", RegexOption.IGNORE_CASE), ">")
            .replace(Regex("&#\\d+;"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

    /** 置信度门槛：低于阈值的命中宁可不要 */
    fun meetsConfidence(hit: Hit?, min: Double): Boolean {
        if (hit == null) return false
        if (min <= 0) return true
        return hit.confidence >= min
    }
}
