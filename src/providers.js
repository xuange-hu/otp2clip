/**
 * 内置邮箱服务商预设表。
 * 新增一个服务商只需在 PROVIDERS 里加一条记录 —— 欢迎 PR。
 *
 * auth 字段说明（凭证类型，决定用户去哪里生成"专用密码"）：
 *   - 'authcode'     授权码 / 客户端授权码（国内邮箱主流做法，不等于登录密码）
 *   - 'apppassword'  App Password / 应用专用密码（Gmail / iCloud / Yahoo 等，需先开两步验证）
 *   - 'oauth2'       OAuth2 XOAUTH2（Gmail / Outlook 推荐方式，持 token 而非密码）
 *   - 'password'     直接使用登录密码（自建 / 部分企业邮箱）
 */

export const AUTH_MODES = ['authcode', 'apppassword', 'oauth2', 'password'];

export const PROVIDERS = {
  qq: {
    name: 'QQ 邮箱',
    domains: ['qq.com'],
    imap: { host: 'imap.qq.com', port: 993, secure: true },
    auth: 'authcode',
    secretName: '授权码',
    howto: 'QQ 邮箱网页版 → 设置 → 账户 → 找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」→ 开启 IMAP/SMTP 服务 → 按提示用手机发短信 → 生成授权码',
    docs: 'https://service.mail.qq.com/detail/0/74',
  },
  exmail: {
    name: '腾讯企业邮',
    domains: [],
    imap: { host: 'imap.exmail.qq.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码或专用密码',
    howto: '网页版 → 设置 → 客户端收发信 → 开启 IMAP → 如账号要求，生成「客户端专用密码」',
    docs: 'https://exmail.qq.com/qy_mng_logic/doc/10030',
  },
  '163': {
    name: '网易 163 邮箱',
    domains: ['163.com'],
    imap: { host: 'imap.163.com', port: 993, secure: true },
    auth: 'authcode',
    secretName: '客户端授权码',
    howto: '网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务 → 生成「客户端授权码」（不是登录密码）',
    docs: 'https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b',
  },
  '126': {
    name: '网易 126 邮箱',
    domains: ['126.com'],
    imap: { host: 'imap.126.com', port: 993, secure: true },
    auth: 'authcode',
    secretName: '客户端授权码',
    howto: '网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务 → 生成「客户端授权码」',
    docs: 'https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b',
  },
  yeah: {
    name: '网易 yeah 邮箱',
    domains: ['yeah.net'],
    imap: { host: 'imap.yeah.net', port: 993, secure: true },
    auth: 'authcode',
    secretName: '客户端授权码',
    howto: '同 163：设置 → POP3/SMTP/IMAP → 开启并生成客户端授权码',
    docs: 'https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b',
  },
  sina: {
    name: '新浪邮箱',
    domains: ['sina.com', 'sina.cn', 'vip.sina.com'],
    imap: { host: 'imap.sina.com', port: 993, secure: true },
    auth: 'authcode',
    secretName: 'IMAP 授权码',
    howto: '网页版 → 设置 → 客户端设置/POP、SMTP、IMAP → 开启 IMAP 并生成授权码',
    docs: 'https://mail.sina.com.cn/help/',
  },
  sohu: {
    name: '搜狐邮箱',
    domains: ['sohu.com', 'sohu.net'],
    imap: { host: 'imap.sohu.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码（或设置中的客户端密码）',
    howto: '网页版 → 设置 → 客户端设置 → 开启 IMAP；若被拒，改用「客户端专用密码」',
    docs: 'https://help.mail.sohu.com/',
  },
  aliyun: {
    name: '阿里云邮箱',
    domains: ['aliyun.com', 'alibaba-inc.com'],
    imap: { host: 'imap.aliyun.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码',
    howto: '网页版 → 设置 → 邮箱代收/客户端 → 开启 IMAP 服务',
    docs: 'https://help.aliyun.com/document_detail/邮箱.html',
  },
  qiye: {
    name: '阿里企业邮',
    domains: [],
    imap: { host: 'imap.qiye.aliyun.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码或专用密码',
    howto: '管理后台/网页版 → 开启 IMAP → 需要时生成「客户端专用密码」',
    docs: 'https://help.aliyun.com/product/邮箱.html',
  },
  '139': {
    name: '139 邮箱',
    domains: ['139.com', '10086.cn'],
    imap: { host: 'imap.10086.cn', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码或第三方客户端密码',
    howto: '网页版 → 设置 → 帐户与安全 → 开启 IMAP；部分账号需生成「第三方客户端密码」（以官网帮助为准）',
    docs: 'https://mail.10086.cn/',
  },
  '189': {
    name: '189 邮箱',
    domains: ['189.cn'],
    imap: { host: 'imap.189.cn', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码或客户端密码',
    howto: '网页版 → 设置 → 开启 IMAP/SMTP；密码不对时生成「客户端专用密码」',
    docs: 'https://mail.189.cn/',
  },
  gmail: {
    name: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: 'App Password（应用专用密码）或 OAuth2 token',
    howto: 'Google 账号 → 安全 → 两步验证（必须先开启）→ 搜索「应用专用密码」→ 生成 16 位密码。2025-03 起普通密码已不可用于 IMAP；也可用 OAuth2（见 docs/PROVIDERS.md）',
    docs: 'https://support.google.com/mail/answer/185833',
  },
  outlook: {
    name: 'Outlook / Hotmail',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    auth: 'oauth2',
    secretName: 'OAuth2 access token（个别账号仍可生成应用专用密码）',
    howto: '微软已停用基本认证：需要 OAuth2（浏览器授权拿 token，见 docs/PROVIDERS.md），或在 账户安全 → 高级安全选项 里尝试生成「应用专用密码」（并非所有账号都有）',
    docs: 'https://support.microsoft.com/zh-cn/office/outlook-com-的-pop-imap-和-smtp-设置-d088b986-291d-42b8-9564-9c414e2aa040',
  },
  icloud: {
    name: 'iCloud 邮箱',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: 'App-Specific Password（应用专用密码）',
    howto: 'appleid.apple.com → 登录与安全 → App 专用密码 → 生成（需开启双重认证）',
    docs: 'https://support.apple.com/zh-cn/102596',
  },
  yahoo: {
    name: 'Yahoo 邮箱',
    domains: ['yahoo.com', 'yahoo.co.jp'],
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: 'App password（应用专用密码）',
    howto: 'Yahoo 账户安全 → 生成应用专用密码（需开启两步验证）',
    docs: 'https://help.yahoo.com/kb/generate-manage-third-party-passwords-sln15241.html',
  },
  aol: {
    name: 'AOL 邮箱',
    domains: ['aol.com'],
    imap: { host: 'imap.aol.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: 'App password',
    howto: '同 Yahoo：账户安全 → 生成应用专用密码',
    docs: 'https://help.aol.com/articles/create-and-manage-app-passwords',
  },
  zoho: {
    name: 'Zoho Mail',
    domains: ['zoho.com', 'zohomail.com'],
    imap: { host: 'imap.zoho.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码或 App Password',
    howto: 'Zoho 账户 → 安全 → 应用密码（启用两步验证后）；IMAP 需在设置中开启',
    docs: 'https://www.zoho.com/mail/help/imap-access.html',
  },
  fastmail: {
    name: 'Fastmail',
    domains: ['fastmail.com', 'fastmail.fm'],
    imap: { host: 'imap.fastmail.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: 'App password',
    howto: 'Settings → Privacy & security → App passwords → 生成',
    docs: 'https://www.fastmail.com/help/clients/app-passwords.html',
  },
  gmx: {
    name: 'GMX 邮箱',
    domains: ['gmx.com', 'gmx.net', 'gmx.de'],
    imap: { host: 'imap.gmx.com', port: 993, secure: true },
    auth: 'password',
    secretName: '登录密码',
    howto: 'Einstellungen → POP3 & IMAP → 开启 IMAP',
    docs: 'https://support.gmx.com/',
  },
  mailru: {
    name: 'Mail.ru',
    domains: ['mail.ru', 'inbox.ru', 'list.ru', 'bk.ru'],
    imap: { host: 'imap.mail.ru', port: 993, secure: true },
    auth: 'apppassword',
    secretName: '外部应用密码（пароль приложения）',
    howto: '安全设置 → 外部应用密码 → 生成（需绑定手机）；Mail.ru 不支持 IDLE，本工具会自动退化为轮询',
    docs: 'https://help.mail.ru/mail-help/mail/apppassword',
  },
  yandex: {
    name: 'Yandex 邮箱',
    domains: ['yandex.com', 'yandex.ru', 'ya.ru'],
    imap: { host: 'imap.yandex.com', port: 993, secure: true },
    auth: 'apppassword',
    secretName: '应用密码',
    howto: '账户安全 → 应用密码 → 生成（需开启两步验证）',
    docs: 'https://yandex.com/support/mail/mail-clients.html',
  },
  proton: {
    name: 'Proton Mail（需 Bridge）',
    domains: ['proton.me', 'protonmail.com', 'pm.me'],
    imap: { host: '127.0.0.1', port: 1143, secure: false },
    auth: 'password',
    secretName: 'Bridge 本地密码',
    howto: 'Proton 不开放公网 IMAP：先安装官方 Proton Mail Bridge，用 Bridge 给出的本机 IMAP 地址/端口/密码覆盖 host/port（Bridge 里查看）',
    docs: 'https://proton.me/support/imap-smtp-and-pop3-setup',
  },
  custom: {
    name: '任意 IMAP 服务器（自建 / 企业 / 校园邮箱）',
    domains: [],
    imap: null,
    auth: 'password',
    secretName: '按服务器要求（登录密码或专用密码）',
    howto: '在 config.json 里直接写 imap.host / imap.port / imap.secure；支持企业微信邮箱、Coremail、Exchange 网关、学校邮箱等一切标准 IMAP',
    docs: '',
  },
};

/** 根据邮箱域名猜 provider key */
export function guessProvider(user) {
  const m = /@([^@]+)$/.exec(String(user || ''));
  if (!m) return null;
  const domain = m[1].toLowerCase();
  for (const [key, p] of Object.entries(PROVIDERS)) {
    if (key === 'custom') continue;
    if (p.domains && p.domains.some((d) => domain === d || domain.endsWith('.' + d))) return key;
  }
  return null;
}
