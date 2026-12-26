import { isUUID } from 'class-validator';
import { createHmac } from 'node:crypto';
import { hashToken } from './token.js';

type EmailLinkPurpose = 'verify-email' | 'reset-password';

function getEmailLinkSecret() {
  const secret = process.env.EMAIL_LINK_SECRET;
  if (
    secret &&
    /^[a-f0-9]{64}$/i.test(secret) &&
    secret.toLowerCase() !== process.env.JWT_SECRET?.toLowerCase()
  ) {
    return secret;
  }
}

export function isEmailLinkConfigured(): boolean {
  return getEmailLinkSecret() !== undefined;
}

export function getCurrentEmailLinkToken(
  purpose: EmailLinkPurpose,
  requestId: string,
  tokenHash: string,
): string | undefined {
  const token = generateEmailLinkToken(purpose, requestId);
  return hashToken(token) === tokenHash ? token : undefined;
}

// Срок и одноразовость определяет запись запроса в БД. Повторная доставка
// использует её прежний UUID и не создаёт новый запрос.
export function generateEmailLinkToken(
  purpose: EmailLinkPurpose,
  requestId: string,
): string {
  const secret = getEmailLinkSecret();
  if (!secret) {
    throw new Error(
      'Для почтовых ссылок нужен отдельный ключ EMAIL_LINK_SECRET',
    );
  }
  if (!isUUID(requestId)) {
    throw new Error('Некорректный идентификатор запроса почтовой ссылки');
  }

  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`school-portal:v1:${purpose}:${requestId.toLowerCase()}`)
    .digest('base64url');
}
