# Security Policy

## Reporting a vulnerability in otp2clip

Open a [GitHub security advisory](https://github.com/xuange-hu/otp2clip/security/advisories/new) rather than a public issue. We aim to respond within 72 hours.

Threat model note: otp2clip is a read-only IMAP client. It only ever talks to the mail server you configure, never to any third-party endpoint; no mail body or code value is uploaded anywhere. If you find a path where credentials, mailbox contents or extracted codes can leave the machine through anything other than the local clipboard, that is a vulnerability - please report it.
