import { HttpException } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { onTestFinished } from 'vitest';
import { RequestLimitsService } from './request-limits.service.js';

describe('RequestLimitsService', () => {
  const ip = '192.0.2.1';

  it('отсчитывает минуту от первой попытки входа для пары IP и логина', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    onTestFinished(() => {
      clock.mockRestore();
    });
    const limits = new RequestLimitsService();
    limits.assertLogin(ip, 'school.login');
    clock.mockReturnValue(60_099);
    for (let attempt = 1; attempt < 10; attempt += 1) {
      limits.assertLogin(ip, 'school.login');
    }
    expect(() => limits.assertLogin(ip, 'school.login')).toThrow(
      new HttpException('Слишком много запросов. Повторите через минуту.', 429),
    );
    limits.assertLogin(ip, 'another.login');
    limits.assertLogin('192.0.2.2', 'school.login');

    clock.mockReturnValue(60_100);
    limits.assertLogin(ip, 'school.login');
  });

  it('ограничивает вход с одного IP после 180 попыток по разным логинам', () => {
    const limits = new RequestLimitsService();
    for (let attempt = 0; attempt < 180; attempt += 1) {
      limits.assertLogin(ip, `school.login.${attempt}`);
    }
    expect(() => limits.assertLogin(ip, 'another.login')).toThrow(
      new HttpException('Слишком много запросов. Повторите через минуту.', 429),
    );
    limits.assertLogin('192.0.2.2', 'another.login');
  });

  it('ведёт отдельные лимиты смены, выдачи и почты для каждого пользователя', () => {
    const limits = new RequestLimitsService();
    for (const method of [
      'assertChangePassword',
      'assertIssueTemporaryPassword',
      'assertEmailRequest',
    ] as const) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        limits[method]('actor');
      }
      expect(() => limits[method]('actor')).toThrow(
        new HttpException(
          'Слишком много запросов. Повторите через минуту.',
          429,
        ),
      );
      limits[method]('other-actor');
    }
  });

  it('ограничивает число ключей и освобождает место после истечения окна', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    onTestFinished(() => {
      clock.mockRestore();
    });
    const limits = new RequestLimitsService();
    let allowedCount = 0;
    for (let key = 0; key < 10_000; key += 1) {
      allowedCount += Number(limits.allowPasswordReset(`client-${key}`));
    }
    expect(allowedCount).toBe(10_000);
    expect(limits.allowPasswordReset('new-client')).toBe(false);
    expect(limits.allowPasswordReset('client-0')).toBe(true);

    clock.mockReturnValue(60_100);
    expect(limits.allowPasswordReset('new-client')).toBe(true);
  });
});
