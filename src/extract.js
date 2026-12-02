/**
 * 验证码提取引擎。
 * 策略：先跑高精度"关键词锚定"正则，全部失手再走候选打分兜底。
 * 目标：一封"验证码邮件"里只挑验证码本身——排除年份、金额、时长、订单号等噪音。
 */

// 中英文验证码关键词（含常见小语种）
const KW = [
  '验证码', '校验码', '校验代码', '验证代码', '动态码', '动态密码', '安全码', '短信码', '登录码', '登陆码', '邮件验证码', '短信验证码',
  'verification\\s*code', 'verify\\s*code', 'security\\s*code', 'login\\s*code', 'sign[\\s-]*in\\s*code',
  'one[\\s-]*time\\s*(?:code|password|pin)', 'otp', 'otc', '2fa\\s*code', 'mfa\\s*code', 'passcode',
  'authentication\\s*code', 'auth\\s*code', 'confirmation\\s*code', 'access\\s*code', 'email\\s*code',
  'Bestätigungscode', 'code\\s*de\\s*v[ée]rification',
].join('|');

// 代码后紧跟这些词通常不是验证码（"5 分钟""2026 年""8 位"）
const NEG_AFTER = '(?:年|月|日|天|小时|分钟|秒钟|位|个|次|层|楼|期|元|折|张|条|件|页|行|列|排|座|室|栋|单元|路|街|米|公里|kg|GB|MB|TB|%|折|起|以上|以内|以下)';

// 高精度模式：按顺序尝试，第一个命中即返回
export const DEFAULT_PATTERNS = [
  // P1 关键词在前：「验证码: 123456」「verification code is 482913」
  new RegExp(
    `(?:${KW})[^0-9A-Za-z]{0,8}(?:是|为|:|：|=|is)?\\s*[“"'\`]?([0-9A-Za-z]{4,8})(?![0-9A-Za-z])(?!\\s*(?:${NEG_AFTER}))`,
    'i',
  ),
  // P2 代码在前：「123456 是您的验证码」
  new RegExp(
    `([0-9A-Za-z]{4,8})(?![0-9A-Za-z])\\s*(?:是|为|is)?\\s*(?:您的|你的|the|your)?\\s*(?:${KW})`,
    'i',
  ),
  // P3 通用键值：「code: X7K2M9」「pin = 4821」
  new RegExp(
    `\\b(?:code|pin|codice|passcode)\\s*(?:is|:|：|=)\\s*([0-9A-Za-z]{4,8})(?![0-9A-Za-z])`,
    'i',
  ),
];

const UNIT_TAIL = new RegExp(`^\\s*(?:${NEG_AFTER})`);
const YEAR_LIKE = /^(?:19|20)\d{2}$/;
const TOKEN_RE = /[0-9A-Za-z]{4,8}(?![0-9A-Za-z])/g;

// 「code」前紧跟这些修饰词时不是验证码（"tracking code: 123456""zip code: 100080"）
const NEG_BEFORE = 'error|err|zip|postal|promo|promotional|coupon|discount|tracking|trace|order|serial|batch|voucher|ticket|booking|booking|flight|room|gate|platform|invoice|receipt|campaign|referral|reference|record|file|folder|page|line|item|product|model|version|region|country|reservation|appointment|account|member|student|employee|badge|parking|bus|train|seat|parcel|package|shipment|delivery|lot|consignment|loyalty|gift|prize|draw';
const NEG_BEFORE_RE = new RegExp(`(?:^|[^0-9A-Za-z])(?:${NEG_BEFORE})\\s*$`, 'i');

/**
 * 兜底打分：在关键词邻域内找最像验证码的 token。
 * 返回 { code, score } 或 null。
 */
function fallbackScan(text) {
  if (!text) return null;
  let best = null;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    const token = m[0];
    const idx = m.index;
    const before = text.slice(Math.max(0, idx - 48), idx);
    const after = text.slice(idx + token.length, idx + token.length + 24);

    const kwBefore = new RegExp(`(?:${KW})[^0-9A-Za-z]{0,12}$`, 'i').test(before);
    const kwAfter = new RegExp(`^(?:是|为|is)?\\s*(?:您的|你的|the|your)?\\s*(?:${KW})`, 'i').test(after);
    if (!kwBefore && !kwAfter) continue;
    if (kwBefore && NEG_BEFORE_RE.test(before)) continue; // 「tracking code: 123456」不是验证码

    let score = 0;
    if (kwBefore) score += 4;
    if (kwAfter) score += 3;
    if (/^\d+$/.test(token)) score += 2;
    if (token.length === 6) score += 1;
    if (/^[0-9A-Za-z]+$/.test(token) && /[A-Za-z]/.test(token) && /\d/.test(token)) score += 1;
    if (YEAR_LIKE.test(token)) score -= 5;
    if (UNIT_TAIL.test(after)) score -= 3;
    if (/[¥$€£]\s*\d*$/.test(before) || /\d+\.\d*$/.test(before)) score -= 3; // 金额
    if (/[:/?=#&]$/.test(before) || /https?:$/.test(before.slice(-6))) score -= 4; // URL 片段

    if (score >= 3 && (!best || score > best.score)) best = { code: token, score };
  }
  return best;
}

/**
 * 从一封邮件提取验证码。
 * @param {string} subject 主题
 * @param {string} body    正文（纯文本或已去标签 HTML）
 * @param {object} [opts]  { extraPatterns: RegExp[], excludePatterns: RegExp[] }
 * @returns {{code: string, source: string, via: string}|null}
 */
export function extractCode(subject, body, opts = {}) {
  const sources = [
    ['subject', String(subject || '')],
    ['body', String(body || '')],
  ];
  const patterns = [
    ...(opts.extraPatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i'))),
    ...DEFAULT_PATTERNS,
  ];
  const excludes = (opts.excludePatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')));

  for (const [source, text] of sources) {
    if (!text) continue;
    for (const re of patterns) {
      re.lastIndex = 0;
      const m = re.exec(text);
      if (m && m[1]) {
        const code = m[1].trim();
        if (YEAR_LIKE.test(code)) continue;
        // 「tracking code: 123456」这类：code 关键词前有修饰词，不是验证码
        const kwAt = m[0].search(/(?:code|pin|codice|passcode|码|password|otp|otc)/i);
        const checks = [text.slice(Math.max(0, m.index - 32), m.index)];
        if (kwAt > 0) checks.push(text.slice(Math.max(0, m.index + kwAt - 32), m.index + kwAt));
        if (checks.some((seg) => NEG_BEFORE_RE.test(seg))) continue;
        if (excludes.some((x) => x.test(code) || x.test(m[0]))) continue;
        return { code, source, via: 'pattern' };
      }
    }
  }

  for (const [source, text] of sources) {
    const best = fallbackScan(text);
    if (best && !excludes.some((x) => x.test(best.code))) {
      return { code: best.code, source, via: 'score' };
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
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
