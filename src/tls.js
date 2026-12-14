/**
 * IMAP 的 TLS 选项（v1.5.1）。
 *
 * 背景：此前 `tls: { rejectUnauthorized: true }` 硬编码在 4 处，遇到校园网 / 企业邮箱
 * 的中间人或自签证书时只会抛一句 `self-signed certificate`，用户没有开关可用。
 * 现在默认仍然严格校验；要放宽必须**显式**打开 allowInvalidCert，并会在日志里留痕。
 */
export function imapTlsOptions(acc = {}, cfg = {}) {
  const insecure = acc?.allowInvalidCert ?? cfg?.allowInvalidCert ?? false;
  if (insecure === true) return { rejectUnauthorized: false };
  return { rejectUnauthorized: true };
}

/** 这条连接是否放宽了证书校验（用于日志告警，避免"静默降低安全"） */
export function isInsecureTls(acc = {}, cfg = {}) {
  return (acc?.allowInvalidCert ?? cfg?.allowInvalidCert ?? false) === true;
}