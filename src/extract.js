/**
 * 验证码提取引擎。
 * 策略：先跑高精度"关键词锚定"正则，全部失手再走候选打分兜底。
 * 目标：一封"验证码邮件"里只挑验证码本身——排除年份、金额、时长、订单号等噪音。
 *
 * 设计参考 OpenOTP 的 claimer 思路：URL / IP / 日期 / 金额 / 电话等
 * "属于别的东西"的 token 先被圈走，剩下的才有资格当验证码候选。
 *
 * 2026-12 修订（v1.5.0）：修复"把普通单词当验证码"的结构性缺陷。
 *   事故样本：`Your Discord verification code is: 482913` → 取成 `Discord`（置信度 0.98）
 *   `Your one-time password is: 12345678` → 取成 `Your`
 *   `Ihr Bestätigungscode lautet 482913` → 取成 `lautet`
 *   根因两条：① 捕获组 [0-9A-Za-z]{4,8} 不要求含数字，任何 4~8 位单词都合法；
 *            ② P2 允许 token 与关键词零间隔，句式「X your … code」必然吃掉 X。
 *   修法：内置模式统一过 looksLikeCode() 形态闸（必须含至少一个数字），
 *        并补齐 code is: / 登录验证码 / 分段码 / 拉丁填充词 等真实句式。
 */

// 验证码关键词（中/英/日/韩/西/葡/俄/意/德/法/荷/土）
const KW = [
  // 中文
  '验证码', '校验码', '校验代码', '验证代码', '动态码', '动态密码', '安全码', '短信码', '登录码', '登陆码',
  '邮件验证码', '短信验证码', '登录验证码', '登陆验证码', '动态验证码', '安全验证码', '身份验证码', '支付验证码',
  // 英文
  'verification\\s*code', 'verify\\s*code', 'security\\s*code', 'login\\s*code', 'sign[\\s-]*in\\s*code',
  'one[\\s-]*time\\s*(?:code|password|pin)', 'otp', 'otc', '2fa\\s*code', 'mfa\\s*code', 'passcode',
  'authentication\\s*code', 'auth\\s*code', 'confirmation\\s*code', 'access\\s*code', 'email\\s*code',
  // 裸 code 放在最后：靠 NEG_BEFORE 词表（promo/zip/order/tracking…）挡住非验证码场景。
  // 真实缺口：Apple 的「Your Apple ID Code is: 482913」只有裸 code，此前整封漏检。
  'code',
  // 德 / 法 / 意 / 西 / 葡 / 荷 / 土
  'Bestätigungscode', 'code\\s*de\\s*v[ée]rification', 'codice\\s*di\\s*(?:verifica|conferma|accesso)',
  'c[oó]digo\\s*de\\s*(?:verificaci[oó]n|verifica|acesso|acceso|confirmaci[oó]n|confirmaç[aã]o)',
  'verificatiecode', 'toegangscode', 'doğrulama\\s*kodu', 'onay\\s*kodu',
  // 日 / 韩 / 俄
  '認証コード', '認証番号', '確認コード', 'ワンタイムパスワード', 'ログインコード',
  '인증\\s*코드', '인증번호', '일회용\\s*비밀번호',
  'код\\s*подтверждения', 'проверочный\\s*код', 'код\\s*безопасности',
].join('|');

// 关键词与码值之间允许出现的连接词（德语 lautet / 法语 est 等真实写法）
const CONNECTOR = '(?:是|为|:|：|=|is|es|é|são|lautet|ist|est|are)';

// 代码后紧跟这些词通常不是验证码（"5 分钟""2026 年""8 位"）
const NEG_AFTER = '(?:年|月|日|天|小时|分钟|秒钟|位|个|次|层|楼|期|元|折|张|条|件|页|行|列|排|座|室|栋|单元|路|街|米|公里|kg|GB|MB|TB|%|折|起|以上|以内|以下)';

// 高精度模式：按顺序尝试，第一个命中即返回
export const DEFAULT_PATTERNS = [
  // P1 关键词在前：「验证码: 123456」「verification code is 482913」「Code is: 482913」
  // 关键词后加 (?![0-9A-Za-z])：防止 otp2clip / otpify 这类词内部误命中（"otp" + "2clip"）
  // 连接词后允许再加一个冒号：真实邮件里 "code is: 482913" 极常见
  new RegExp(
    `(?:${KW})(?![0-9A-Za-z])[^0-9A-Za-z]{0,8}${CONNECTOR}?\\s*[:：]?\\s*[“"'\`]?([0-9A-Za-z]{4,8})(?![0-9A-Za-z])(?!\\s*(?:${NEG_AFTER}))`,
    'ig',
  ),
  // P2 代码在前：「123456 是您的验证码」「482913 is your login code」
  new RegExp(
    `([0-9A-Za-z]{4,8})(?![0-9A-Za-z])\\s*${CONNECTOR}?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:${KW})(?![0-9A-Za-z])`,
    'ig',
  ),
  // P3 通用键值：「code: X7K2M9」「pin = 4821」
  // 注：自从把裸 `code` 加入关键词表，P1 已覆盖这一类（P1 的连接词/分隔符更宽），
  // 保留 P3 只为兼容 old behavior，它在 P1 之后执行、实际命中路径极窄。
  new RegExp(
    `\\b(?:code|pin|codice|passcode|código)\\s*(?:is|es|é|:|：|=)\\s*[:：]?\\s*([0-9A-Za-z]{4,8})(?![0-9A-Za-z])`,
    'ig',
  ),
  // P4 拉丁填充词句式：代码在前、中间夹少量英文单词、关键词在后
  // 真实样本：`G-482913 is your Google verification code`（Google 官方模板）
  // 只用拉丁字母做填充，天然不会误吃中文正文
  new RegExp(
    `([0-9A-Za-z]{4,8})(?![0-9A-Za-z])[\\s,:：-]{0,4}(?:is|are|es|é)?[\\s:：]{0,3}(?:your|the|a|an)?[\\s]{0,3}(?:[A-Za-z]{2,12}[\\s]){0,3}(?:${KW})(?![0-9A-Za-z])`,
    'ig',
  ),
];

// 每个内置模式的置信度（不再是"命中即 0.98"：minConfidence 要真能筛）
// P1 关键词在前、紧邻验证码 → 0.98；P2 代码在前 + 关键词在后 → 0.95；
// P3 通用键值对（code: / pin:）→ 0.90；P4 拉丁填充句式 → 0.95。
const PATTERN_TIERS = [0.98, 0.95, 0.90, 0.95];

// 分段验证码：「验证码 123 456」「您的验证码是 123-456」（银行 / 券商常见）
// 两个数字段拼接后返回，避免只取到 3 位而被 4 位下限挡掉。
const SEGMENTED = new RegExp(
  `(?:${KW})(?![0-9A-Za-z])[^0-9A-Za-z]{0,8}${CONNECTOR}?\\s*[:：]?\\s*(\\d{3,4})[\\s-](\\d{3,4})(?!\\d)`,
  'i',
);

const UNIT_TAIL = new RegExp(`^\\s*(?:${NEG_AFTER})`);
const YEAR_LIKE = /^(?:19|20)\d{2}$/;
const TOKEN_RE = /[0-9A-Za-z]{4,8}(?![0-9A-Za-z])/g;

// 「code」前紧跟这些修饰词时不是验证码（"tracking code: 123456""zip code: 100080"）
const NEG_BEFORE = 'error|err|zip|postal|promo|promotional|coupon|discount|tracking|trace|order|serial|batch|voucher|ticket|booking|flight|room|gate|platform|invoice|receipt|campaign|referral|reference|record|file|folder|page|line|item|product|model|version|region|country|reservation|appointment|account|member|student|employee|badge|parking|bus|train|seat|parcel|package|shipment|delivery|lot|consignment|loyalty|gift|prize|draw|transaction|payment|billing|invoice|card|cvv|iban|swift|tax|vat|amount|total|price|cost|phone|tel|fax|ext|area|postcode|checkin|boarding|pnr|locator|claim|case|incident|report|survey|poll|lottery|raffle|draw|contest|entry|registration|signup|subscription|license|activation|warranty|return|rma|exchange|refund|discount|source|binary|hex|color|country|currency|language|charset|dial|access';
const NEG_BEFORE_RE = new RegExp(`(?:^|[^0-9A-Za-z])(?:${NEG_BEFORE})\\s*$`, 'i');

/**
 * 形态闸：验证码至少含一个数字。
 * 纯字母 token（Discord / Your / lautet / account…）一律不算码——
 * 这条闸门是 v1.5.0 修掉"把单词贴进剪贴板"的关键。
 * 字母数字混排（Steam 的 K7F2M、GitHub 的 X7K2M9）因为含数字，照常通过。
 */
export function looksLikeCode(s) {
  if (typeof s !== 'string') return false;
  if (s.length < 4 || s.length > 8) return false;
  return /[0-9]/.test(s);
}

/**
 * 去掉紧贴 code 值的关键词尾巴，使「前置修饰词」判定能穿过关键词看到修饰词。
 * 例：`promo code: SAVE20` 的 token 前是 "promo code: "，
 *     去掉 "code:" 之后才是 "promo "，这时 NEG_BEFORE 才能拦住它。
 * gap 字符类必须放得下中文连接词（是/为）：「验证码是 123456」的 before 以
 * "验证码是 " 结尾，「是」是字母字符，旧 gap `[^0-9A-Za-z]{0,12}` 匹配不到，
 * stripTrailingKeyword 原样返回，NEG_BEFORE 看到的是整段中文而漏判。
 */
function stripTrailingKeyword(seg) {
  try {
    return seg.replace(new RegExp(`(?:${KW})(?:[^0-9A-Za-z]|是|为){0,12}$`, 'i'), '');
  } catch {
    return seg;
  }
}

/** token 前面是否是「订单号/促销码/邮编」这类非验证码语境 */
function isNegContext(seg) {
  return NEG_BEFORE_RE.test(seg) || NEG_BEFORE_RE.test(stripTrailingKeyword(seg));
}

/**
 * Claimer：token 属于别的东西（URL / IP / MAC / 日期 / 金额 / 电话 / 版本号）时圈走。
 * 被圈走的 token 不参与打分。返回 true 表示"这不是验证码候选"。
 */
export function isClaimed(text, idx, token) {
  const before = text.slice(Math.max(0, idx - 6), idx);
  const after = text.slice(idx + token.length, idx + token.length + 6);

  // URL 片段：前面是 :// 或域名路径字符
  if (/(?:https?:\/\/|www\.)\S*$/i.test(text.slice(Math.max(0, idx - 60), idx))) return true;
  if (/[:/?=#&]$/.test(before)) return true;

  // IPv4 / IPv6 片段（token 两侧带 . 或 : 且邻域像地址）
  if (/(?:\d{1,3}\.){2,}\d{1,3}/.test(text.slice(Math.max(0, idx - 12), idx + token.length + 12))) {
    if (/^\d+$/.test(token)) return true;
  }
  if (/\b[0-9A-Fa-f]{1,4}:[0-9A-Fa-f:]+\b/.test(text.slice(Math.max(0, idx - 20), idx + token.length + 20))) return true;

  // 日期片段：2026-12-03 / 03/12/2026 / 2026.12.03
  if (/(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/.test(text.slice(Math.max(0, idx - 12), idx + token.length + 12))) return true;

  // 金额：前面是货币符号或数字.数字
  if (/[¥$€£₩]\s*\d*$/.test(before) || /\d+\.\d*$/.test(before)) return true;

  // 电话：+86 / 0086 / 1xx-xxxx-xxxx 形态的邻域
  if (/(?:\+\d{1,3}[- ]?|00\d{1,3}[- ]?)?(?:\d{2,4}[- ])?\d{3,4}[- ]\d{3,4}$/.test(before) && /^\d+$/.test(token)) return true;

  // 版本号 / 型号：v1.2.3 、R2.5
  if (/(?:^|[^0-9A-Za-z])[vVrR]\d+\.\d+$/.test(before)) return true;

  return false;
}

/**
 * 兜底打分：在关键词邻域内找最像验证码的 token。
 * 返回 { code, score, confidence } 或 null。
 */
function fallbackScan(text) {
  if (!text) return null;
  let best = null;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    const token = m[0];
    const idx = m.index;
    if (!looksLikeCode(token)) continue; // 纯字母单词直接出局（v1.5.0 形态闸）
    const before = text.slice(Math.max(0, idx - 48), idx);
    const after = text.slice(idx + token.length, idx + token.length + 24);

    // gap 必须放得下中文连接词（是/为）：「验证码是 123456」的 before 以
    // "验证码是 " 结尾——「是」是字母字符，旧 gap 匹配不到，kwBefore 恒 false，
    // 这类最典型的中文验证码反而进不了兜底打分（与 stripTrailingKeyword 同源问题）。
    const kwBefore = new RegExp(`(?:${KW})(?:[^0-9A-Za-z]|是|为){0,12}$`, 'i').test(before);
    const kwAfter = new RegExp(`^(?:是|为|is|es)?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:${KW})`, 'i').test(after);
    if (!kwBefore && !kwAfter) continue;
    if (kwBefore && isNegContext(before)) continue; // 「tracking code: 123456」不是验证码
    if (isClaimed(text, idx, token)) continue; // URL/IP/日期/金额/电话圈走

    let score = 0;
    if (kwBefore) score += 4;
    if (kwAfter) score += 3;
    if (/^\d+$/.test(token)) score += 2;
    if (token.length === 6) score += 1;
    if (/^[0-9A-Za-z]+$/.test(token) && /[A-Za-z]/.test(token) && /\d/.test(token)) score += 1;
    if (YEAR_LIKE.test(token)) score -= 5;
    if (UNIT_TAIL.test(after)) score -= 3;
    if (/[¥$€£₩]\s*\d*$/.test(before) || /\d+\.\d*$/.test(before)) score -= 3; // 金额
    if (/[:/?=#&]$/.test(before) || /https?:$/.test(before.slice(-6))) score -= 4; // URL 片段

    if (score >= 3 && (!best || score > best.score)) best = { code: token, score };
  }
  return best;
}

/** 置信度（0~1）：pattern 命中按模式本身给的权重，score 命中归一化打分 */
function confidenceOf(via, detail = 0) {
  // pattern 的 detail 直接就是该模式的可信度（见 PATTERN_TIERS）；
  // 这样 minConfidence 才有真实粒度，而不是"只要命中就 0.98"。
  if (via === 'pattern') return Math.max(0, Math.min(1, Number(detail) || 0.9));
  return Math.max(0.5, Math.min(0.85, 0.45 + detail * 0.05)); // 兜底打分 0.5~0.85
}

/**
 * 从一封邮件提取验证码。
 * @param {string} subject 主题
 * @param {string} body    正文（纯文本或已去标签 HTML）
 * @param {object} [opts]  { extraPatterns: RegExp[], excludePatterns: RegExp[] }
 * @returns {{code: string, source: string, via: string, confidence: number}|null}
 */
export function extractCode(subject, body, opts = {}) {
  const sources = [
    ['subject', String(subject || '')],
    ['body', String(body || '')],
  ];
  const extra = (opts.extraPatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')));
  const patterns = [
    ...extra,
    ...DEFAULT_PATTERNS,
  ];
  // 用户自定义正则由用户负责形态，不套内部闸门；内置模式一律过闸
  const tiers = [...extra.map(() => 1), ...PATTERN_TIERS]; // 自定义正则按最高档（用户自己负责形态）
  const excludes = (opts.excludePatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')));

  for (const [source, text] of sources) {
    if (!text) continue;
    // 分段码优先于单段模式：「验证码 1234-5678」若先走 P1 只会拿到 "1234"。
    // 分段模式要求关键词锚定 + 两段纯数字，误报面比单段模式更窄。
    const seg = SEGMENTED.exec(text);
    if (seg) {
      const code = `${seg[1]}${seg[2]}`;
      const kwAt = seg[0].search(/(?:code|pin|codice|passcode|码|password|otp|otc)/i);
      const checks = [text.slice(Math.max(0, seg.index - 32), seg.index)];
      if (kwAt > 0) checks.push(text.slice(Math.max(0, seg.index + kwAt - 32), seg.index + kwAt));
      if (!checks.some((s2) => isNegContext(s2)) && !excludes.some((x) => x.test(code))) {
        return { code, source, via: 'pattern', confidence: 0.98 };
      }
    }
    for (let pi = 0; pi < patterns.length; pi++) {
      const re = patterns[pi];
      re.lastIndex = 0;
      const m = re.exec(text);
      if (m && m[1]) {
        const code = m[1].trim();
        if (YEAR_LIKE.test(code)) continue;
        if (pi >= extra.length && !looksLikeCode(code)) continue; // 纯字母单词不是验证码
        // 「tracking code: 123456」这类：code 关键词前有修饰词，不是验证码
        const kwAt = m[0].search(/(?:code|pin|codice|passcode|码|password|otp|otc)/i);
        const checks = [text.slice(Math.max(0, m.index - 32), m.index)];
        if (kwAt > 0) checks.push(text.slice(Math.max(0, m.index + kwAt - 32), m.index + kwAt));
        if (checks.some((s3) => isNegContext(s3))) continue;
        if (excludes.some((x) => x.test(code) || x.test(m[0]))) continue;
        return { code, source, via: 'pattern', confidence: confidenceOf('pattern', tiers[pi]) };
      }
    }
  }

  for (const [source, text] of sources) {
    const best = fallbackScan(text);
    if (best && !excludes.some((x) => x.test(best.code))) {
      return { code: best.code, source, via: 'score', confidence: confidenceOf('score', best.score) };
    }
  }
  return null;
}

/** HTML → 纯文本（粗去标签，够提取用） */
export function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 置信度门槛（config.minConfidence）：低于阈值的命中宁可不要 */
export function meetsConfidence(hit, min) {
  if (!hit) return false;
  if (!min || min <= 0) return true;
  return (hit.confidence ?? 1) >= min;
}