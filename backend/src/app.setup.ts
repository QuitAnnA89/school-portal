import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { json, Router } from 'express';
import { DatabaseExceptionFilter } from './common/filters/index.js';

export function setupApp(app: INestApplication): void {
  const { httpAdapter } = app.get(HttpAdapterHost);
  // Пакет на 11 классов по 5 дней может превысить стандартные 100 КБ JSON.
  app.use(Router().put('/bell-times', json({ limit: '512kb' })));
  app.useGlobalFilters(new DatabaseExceptionFilter(httpAdapter));
  app.enableShutdownHooks();
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
