import {
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  HttpStatus,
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
    const cause = exception.cause;
    const dbError = cause instanceof DatabaseError ? cause : undefined;

    if (dbError) {
      const request = host.switchToHttp().getRequest<Request>();
      const httpError = this.toHttpError(dbError, request.method);
      if (httpError) {
        super.catch(httpError, host);
        return;
      }
    }

    const sqlState = dbError?.code;
    this.logger.error(
      typeof sqlState === 'string' && /^[A-Z0-9]{5}$/.test(sqlState)
        ? `Необработанная ошибка базы данных (${sqlState})`
        : 'Необработанная ошибка базы данных',
    );
    super.catch(
      new HttpException(
        'Internal server error',
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
      host,
    );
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
    const message =
      constraint !== undefined && Object.hasOwn(messages, constraint)
        ? messages[constraint]
        : undefined;

    if (message === undefined && warnIfMissing) {
      this.logger.warn('Нет сообщения для ограничения');
    }
    return message ?? fallback;
  }
}
