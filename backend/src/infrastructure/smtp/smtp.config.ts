import { isEmail } from 'class-validator';

export function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const from = process.env.SMTP_FROM?.trim();
  const security = process.env.SMTP_SECURITY;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;

  if (
    !host ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !from ||
    !isEmail(from) ||
    (security !== 'tls' && security !== 'starttls' && security !== 'plain') ||
    Boolean(user) !== Boolean(pass)
  ) {
    return undefined;
  }
  // Открытое соединение допустимо только для локального Mailpit без пароля.
  if (
    security === 'plain' &&
    (process.env.NODE_ENV === 'production' ||
      !['localhost', '127.0.0.1', '::1'].includes(host) ||
      user)
  ) {
    return undefined;
  }

  return {
    from,
    transport: {
      host,
      port,
      secure: security === 'tls',
      requireTLS: security === 'starttls',
      ignoreTLS: security === 'plain',
      auth: user && pass ? { user, pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      dnsTimeout: 5_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  };
}
