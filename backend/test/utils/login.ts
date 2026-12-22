import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { type App } from 'supertest/types.js';

export async function login(
  app: INestApplication<App>,
  identifier: string,
  password: string,
): Promise<{ accessToken: string; refreshCookie: string }> {
  const response = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ identifier, password })
    .expect(200);

  const body: unknown = response.body;
  if (
    typeof body !== 'object' ||
    body === null ||
    !('accessToken' in body) ||
    typeof body.accessToken !== 'string'
  ) {
    throw new Error('В ответе логина нет accessToken');
  }

  const cookie = response.get('Set-Cookie')?.[0];
  if (cookie === undefined) {
    throw new Error('Логин не поставил cookie');
  }

  return {
    accessToken: body.accessToken,
    refreshCookie: cookie.split('; ')[0],
  };
}
