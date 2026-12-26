import { vi } from 'vitest';
import { generateEmailLinkToken } from './email-link-token.js';

const requestId = 'f1404400-a1b1-42b2-83c3-d4e5f6a7b8c9';

describe('Токен почтовой ссылки', () => {
  beforeEach(() => {
    vi.stubEnv('EMAIL_LINK_SECRET', 'ab'.repeat(32));
    vi.stubEnv('JWT_SECRET', 'cd'.repeat(32));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('при повторной отправке возвращает тот же токен независимо от времени', () => {
    vi.setSystemTime(new Date('2026-12-26T10:00:00Z'));
    const token = generateEmailLinkToken('verify-email', requestId);
    expect(token).toMatch(/^[\w-]{43}$/);

    vi.setSystemTime(new Date('2026-12-26T10:05:00Z'));
    expect(
      generateEmailLinkToken('verify-email', requestId.toUpperCase()),
    ).toBe(token);
  });

  it('различает идентификатор запроса, назначение и ключ почтовых ссылок', () => {
    const token = generateEmailLinkToken('verify-email', requestId);
    expect(
      generateEmailLinkToken(
        'verify-email',
        '00194400-a1b1-42b2-83c3-d4e5f6a7b8c9',
      ),
    ).not.toBe(token);
    expect(generateEmailLinkToken('reset-password', requestId)).not.toBe(token);

    vi.stubEnv('JWT_SECRET', 'ef'.repeat(32));
    expect(generateEmailLinkToken('verify-email', requestId)).toBe(token);

    vi.stubEnv('EMAIL_LINK_SECRET', 'fc'.repeat(32));
    expect(generateEmailLinkToken('verify-email', requestId)).not.toBe(token);
  });

  it.each([undefined, 'not-a-hex-key', 'CD'.repeat(32)])(
    'требует настроить отдельный шестнадцатеричный ключ почтовых ссылок (значение %j)',
    (secret) => {
      vi.stubEnv('EMAIL_LINK_SECRET', secret);
      expect(() => generateEmailLinkToken('verify-email', requestId)).toThrow(
        new Error('Для почтовых ссылок нужен отдельный ключ EMAIL_LINK_SECRET'),
      );
    },
  );

  it('отклоняет запрос без UUID', () => {
    expect(() => generateEmailLinkToken('verify-email', 'not-a-uuid')).toThrow(
      new Error('Некорректный идентификатор запроса почтовой ссылки'),
    );
  });
});
