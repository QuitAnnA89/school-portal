import { setTimeout as delay } from 'node:timers/promises';

const endpoint = 'http://localhost:3000/users/me';
const deadline = AbortSignal.timeout(60_000);

console.log('Ждём запуска NestJS…');
while (true) {
  try {
    // Без токена работающий API отвечает 401, не обращаясь к данным пользователя.
    const response = await fetch(endpoint, { signal: deadline });
    await response.body?.cancel();
    if (response.status !== 401) {
      throw new Error(`${endpoint} вернул HTTP ${response.status}. Проверьте порт 3000.`);
    }
    break;
  } catch (error) {
    if (deadline.aborted) {
      throw new Error('NestJS не ответил за 60 секунд. Проверьте журнал backend.');
    }
    if (error.cause?.code !== 'ECONNREFUSED') {
      throw error;
    }
    await delay(250);
  }
}
