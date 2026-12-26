import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
  subjects,
} from '@/infrastructure/db/schema/index.js';
import { Logger, type INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { onTestFinished } from 'vitest';
import { createTestApp, DbFilterTestController } from './utils/index.js';

const subjectName = 'Фильтр-тест';

describe('Фильтр ошибок базы данных (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let yearId: number;

  beforeAll(async () => {
    app = await createTestApp([DbFilterTestController]);
    db = app.get<Database>(DB);

    await db.insert(subjects).values({ name: subjectName });
    const [year] = await db
      .insert(academic_years)
      .values({ start_year: 2095, status: 'closed' })
      .returning({ id: academic_years.id });
    yearId = year.id;
    await db
      .insert(classes)
      .values({ class_number: 5, academic_year_id: yearId });
  });

  afterAll(async () => {
    await db.delete(classes).where(eq(classes.academic_year_id, yearId));
    await db.delete(academic_years).where(eq(academic_years.id, yearId));
    await db.delete(subjects).where(eq(subjects.name, subjectName));
    await app.close();
  });

  it('возвращает 409 с сообщением из справочника при повторе названия предмета', async () => {
    await request(app.getHttpServer())
      .post('/db-filter-test/unique')
      .send({ name: subjectName })
      .expect(409, {
        statusCode: 409,
        message: 'Предмет с таким именем существует',
        error: 'Conflict',
      });
  });

  it('возвращает 400 с общим сообщением, если для CHECK нет своего текста', async () => {
    await request(app.getHttpServer())
      .post('/db-filter-test/check')
      .expect(400, {
        statusCode: 400,
        message: 'Неверные данные',
        error: 'Bad Request',
      });
  });

  it('возвращает 400 при создании класса в несуществующем году', async () => {
    await request(app.getHttpServer()).post('/db-filter-test/fk').expect(400, {
      statusCode: 400,
      message: 'Связанная запись не найдена',
      error: 'Bad Request',
    });
  });

  it('возвращает 409 при удалении года, в котором есть класс', async () => {
    await request(app.getHttpServer())
      .delete(`/db-filter-test/fk/${yearId}`)
      .expect(409, {
        statusCode: 409,
        message: 'Запись используется, её нельзя удалить',
        error: 'Conflict',
      });
  });

  it.each([
    ['other', 'Необработанная ошибка базы данных (22P02)'],
    ['non-postgres', 'Необработанная ошибка базы данных'],
  ])(
    'возвращает 500 и пишет в лог только разрешённое сообщение для /db-filter-test/%s',
    async (route, logMessage) => {
      const logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      onTestFinished(() => {
        logError.mockRestore();
      });

      await request(app.getHttpServer())
        .get(`/db-filter-test/${route}`)
        .expect(500, {
          statusCode: 500,
          message: 'Internal server error',
        });
      expect(logError.mock.calls).toEqual([[logMessage]]);
    },
  );
});
