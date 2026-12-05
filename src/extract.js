/**
 * 验证码提取引擎。
 * 策略：先跑高精度"关键词锚定"正则，全部失手再走候选打分兜底。
 * 目标：一封"验证码邮件"里只挑验证码本身——排除年份、金额、时长、订单号等噪音。
 *
 * 设计参考 OpenOTP 的 claimer 思路：URL / IP / 日期 / 金额 / 电话等
 * "属于别的东西"的 token 先被圈走，剩下的才有资格当验证码候选。
 */

// 验证码关键词（中/英/日/韩/西/葡/俄/意/德/法/荷/土）
const KW = [
  // 中文
  '验证码', '校验码', '校验代码', '验证代码', '动态码', '动态密码', '安全码', '短信码', '登录码', '登陆码', '邮件验证码', '短信验证码',
  // 英文
  'verification\\s*code', 'verify\\s*code', 'security\\s*code', 'login\\s*code', 'sign[\\s-]*in\\s*code',
  'one[\\s-]*time\\s*(?:code|password|pin)', 'otp', 'otc', '2fa\\s*code', 'mfa\\s*code', 'passcode',
  'authentication\\s*code', 'auth\\s*code', 'confirmation\\s*code', 'access\\s*code', 'email\\s*code',
  // 德 / 法 / 意 / 西 / 葡 / 荷 / 土
  'Bestätigungscode', 'code\\s*de\\s*v[ée]rification', 'codice\\s*di\\s*(?:verifica|conferma|accesso)',
  'c[oó]digo\\s*de\\s*(?:verificaci[oó]n|verifica|acesso|acceso|confirmaci[oó]n|confirmaç[aã]o)',
  'verificatiecode', 'toegangscode', 'doğrulama\\s*kodu', 'onay\\s*kodu',
  // 日 / 韩 / 俄
  '認証コード', '認証番号', '確認コード', 'ワンタイムパスワード', 'ログインコード',
  '인증\\s*코드', '인증번호', '일회용\\s*비밀번호',
  'код\\s*подтверждения', 'проверочный\\s*код', 'код\\s*безопасности',
].join('|');

// 代码后紧跟这些词通常不是验证码（"5 分钟""2026 年""8 位"）
const NEG_AFTER = '(?:年|月|日|天|小时|分钟|秒钟|位|个|次|层|楼|期|元|折|张|条|件|页|行|列|排|座|室|栋|单元|路|街|米|公里|kg|GB|MB|TB|%|折|起|以上|以内|以下)';

// 高精度模式：按顺序尝试，第一个命中即返回
export const DEFAULT_PATTERNS = [
  // P1 关键词在前：「验证码: 123456」「verification code is 482913」「código de verificación es 112233」
  // 关键词后加 (?![0-9A-Za-z])：防止 otp2clip / otpify 这类词内部误命中（"otp" + "2clip"）
  new RegExp(
    `(?:${KW})(?![0-9A-Za-z])[^0-9A-Za-z]{0,8}(?:是|为|:|：|=|is|es|é|são)?\\s*[“"'\`]?([0-9A-Za-z]{4,8})(?![0-9A-Za-z])(?!\\s*(?:${NEG_AFTER}))`,
    'ig',
  ),
  // P2 代码在前：「123456 是您的验证码」
  new RegExp(
    `([0-9A-Za-z]{4,8})(?![0-9A-Za-z])\\s*(?:是|为|is|es|это)?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:${KW})(?![0-9A-Za-z])`,
    'ig',
  ),
  // P3 通用键值：「code: X7K2M9」「pin = 4821」
  new RegExp(
    `\\b(?:code|pin|codice|passcode|código)\\s*(?:is|es|é|:|：|=)\\s*([0-9A-Za-z]{4,8})(?![0-9A-Za-z])`,
    'ig',
  ),
];

const UNIT_TAIL = new RegExp(`^\\s*(?:${NEG_AFTER})`);
const YEAR_LIKE = /^(?:19|20)\d{2}$/;
const TOKEN_RE = /[0-9A-Za-z]{4,8}(?![0-9A-Za-z])/g;

// 「code」前紧跟这些修饰词时不是验证码（"tracking code: 123456""zip code: 100080"）
const NEG_BEFORE = 'error|err|zip|postal|promo|promotional|coupon|discount|tracking|trace|order|serial|batch|voucher|ticket|booking|flight|room|gate|platform|invoice|receipt|campaign|referral|reference|record|file|folder|page|line|item|product|model|version|region|country|reservation|appointment|account|member|student|employee|badge|parking|bus|train|seat|parcel|package|shipment|delivery|lot|consignment|loyalty|gift|prize|draw|transaction|payment|billing|invoice|card|cvv|iban|swift|tax|vat|amount|total|price|cost|phone|tel|fax|ext|area|postcode|checkin|boarding|pnr|locator|claim|case|incident|report|survey|poll|lottery|raffle|draw|contest|entry|registration|signup|subscription|license|activation|warranty|return|rma|exchange|refund';
const NEG_BEFORE_RE = new RegExp(`(?:^|[^0-9A-Za-z])(?:${NEG_BEFORE})\\s*$`, 'i');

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
    const before = text.slice(Math.max(0, idx - 48), idx);
    const after = text.slice(idx + token.length, idx + token.length + 24);

    const kwBefore = new RegExp(`(?:${KW})[^0-9A-Za-z]{0,12}$`, 'i').test(before);
    const kwAfter = new RegExp(`^(?:是|为|is|es)?\\s*(?:您的|你的|the|your|su|sua|seu)?\\s*(?:${KW})`, 'i').test(after);
    if (!kwBefore && !kwAfter) continue;
    if (kwBefore && NEG_BEFORE_RE.test(before)) continue; // 「tracking code: 123456」不是验证码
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

/** 置信度（0~1）：pattern 命中看模式级别，score 命中归一化打分 */
function confidenceOf(via, detail = 0) {
  if (via === 'pattern') return detail >= 1 ? 0.98 : 0.9; // P1/P2 关键词锚定 > P3 通用键值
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
  const patterns = [
    ...(opts.extraPatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i'))),
    ...DEFAULT_PATTERNS,
  ];
  const excludes = (opts.excludePatterns || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')));

  for (const [source, text] of sources) {
    if (!text) continue;
    for (let pi = 0; pi < patterns.length; pi++) {
      const re = patterns[pi];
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
        // extraPatterns 与 P1/P2 视为高置信（detail=1），P3 通用键值次之（detail=0）
        const detail = pi < (opts.extraPatterns?.length || 0) + 2 ? 1 : 0;
        return { code, source, via: 'pattern', confidence: confidenceOf('pattern', detail) };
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
