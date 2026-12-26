import { vi } from 'vitest';
import { SmtpService } from './smtp.service.js';

const { createTransport, sendMail } = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn<() => Promise<void>>(),
}));

vi.mock('nodemailer', () => ({ createTransport }));

const message = {
  to: 'recipient@school.test',
  subject: 'Проверка почты',
  text: 'Тестовое письмо.',
  messageId: '5c349d23-f34f-44a7-93fa-763511b3f4ac',
};

describe('Отправка почты через SMTP', () => {
  beforeEach(() => {
    vi.stubEnv('SMTP_ENABLED', 'true');
    vi.stubEnv('SMTP_HOST', 'mail.school.test');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_FROM', 'portal@school.test');
    vi.stubEnv('SMTP_SECURITY', 'starttls');
    vi.stubEnv('SMTP_USER', undefined);
    vi.stubEnv('SMTP_PASSWORD', undefined);
    vi.stubEnv('NODE_ENV', 'test');
    createTransport.mockReset().mockReturnValue({ sendMail });
    sendMail.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('передаёт письмо с адресами и Message-ID на домене отправителя', async () => {
    const smtp = new SmtpService();
    expect(smtp.enabled).toBe(true);
    await expect(smtp.send(message)).resolves.toBe('sent');
    expect(createTransport).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        host: 'mail.school.test',
        port: 587,
        secure: false,
        requireTLS: true,
        ignoreTLS: false,
      }),
    );
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      from: { name: 'Школьный портал', address: 'portal@school.test' },
      to: { name: '', address: message.to },
      subject: message.subject,
      text: message.text,
      messageId: `<${message.messageId}@school.test>`,
    });
  });

  it.each([
    ['временный ответ сервера 451', { responseCode: 451 }, 'temporary'],
    ['постоянный ответ сервера 550', { responseCode: 550 }, 'permanent'],
    [
      'отказ авторизации',
      { code: 'EAUTH', responseCode: 535 },
      'configuration',
    ],
    ['ошибку TLS', { code: 'ETLS' }, 'configuration'],
    ['сетевой сбой', { code: 'ETIMEDOUT' }, 'temporary'],
  ] as const)(
    'классифицирует %s без текста сервера',
    async (_title, error, result) => {
      sendMail.mockRejectedValueOnce({
        ...error,
        response: 'Диагностика SMTP',
      });
      await expect(new SmtpService().send(message)).resolves.toBe(result);
      expect(sendMail).toHaveBeenCalledOnce();
    },
  );

  it('в production отвергает открытое SMTP-соединение даже с локальным сервером', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SMTP_HOST', 'localhost');
    vi.stubEnv('SMTP_SECURITY', 'plain');
    const smtp = new SmtpService();
    expect(smtp.enabled).toBe(false);
    await expect(smtp.send(message)).resolves.toBe('configuration');
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('отклоняет несколько получателей и перевод строки в теме', async () => {
    const smtp = new SmtpService();
    await expect(
      smtp.send({
        ...message,
        to: 'recipient@school.test, second@school.test',
      }),
    ).resolves.toBe('permanent');
    await expect(
      smtp.send({ ...message, subject: 'Проверка почты\nЛишняя строка' }),
    ).resolves.toBe('permanent');
    expect(sendMail).not.toHaveBeenCalled();
  });
});
