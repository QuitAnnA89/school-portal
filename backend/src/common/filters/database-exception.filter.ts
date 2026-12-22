import {
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { DrizzleQueryError } from 'drizzle-orm';
import { type Request } from 'express';
import { DatabaseError } from 'pg';
import {
  CHECK_MESSAGES,
  FOREIGN_KEY_MESSAGES,
  UNIQUE_MESSAGES,
} from './database-error-messages.js';

@Catch(DrizzleQueryError)
export class DatabaseExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(DatabaseExceptionFilter.name);

  catch(exception: DrizzleQueryError, host: ArgumentsHost): void {
    const dbError = exception.cause;

    if (!(dbError instanceof DatabaseError)) {
      super.catch(exception, host);
      return;
    }
    const request = host.switchToHttp().getRequest<Request>();
    const httpError = this.toHttpError(dbError, request.method);
    super.catch(httpError ?? exception, host);
  }

  private toHttpError(
    dbError: DatabaseError,
    method: string,
  ): HttpException | undefined {
    switch (dbError.code) {
      case '23505':
        return new ConflictException(
          this.messageFor(
            UNIQUE_MESSAGES,
            dbError.constraint,
            'Такая запись уже существует',
          ),
        );
      case '23503':
        if (method === 'DELETE') {
          return new ConflictException(
            'Запись используется, её нельзя удалить',
          );
        }
        return new BadRequestException(
          this.messageFor(
            FOREIGN_KEY_MESSAGES,
            dbError.constraint,
            'Связанная запись не найдена',
            false,
          ),
        );
      case '23514':
        return new BadRequestException(
          this.messageFor(
            CHECK_MESSAGES,
            dbError.constraint,
            'Неверные данные',
          ),
        );
      default:
        return undefined;
    }
  }

  private messageFor(
    messages: Record<string, string | undefined>,
    constraint: string | undefined,
    fallback: string,
    warnIfMissing = true,
  ): string {
    const message = constraint === undefined ? undefined : messages[constraint];

    if (message === undefined && warnIfMissing) {
      this.logger.warn(
        `Нет сообщения для ограничения ${constraint ?? '(без имени)'}`,
      );
    }
    return message ?? fallback;
  }
}
