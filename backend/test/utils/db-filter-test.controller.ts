import { Public } from '@/features/auth/decorators/index.js';
import { type Database, DB } from '@/infrastructure/db/index.js';
import {
  academic_years,
  classes,
  subjects,
  users,
} from '@/infrastructure/db/schema/index.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { DrizzleQueryError, eq } from 'drizzle-orm';

@Public()
@Controller('db-filter-test')
export class DbFilterTestController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Post('check')
  async check(): Promise<void> {
    await this.db.insert(users).values({
      email: 'UPPER@school.test',
      password_hash: 'x',
      name: 'Тест',
      last_name: 'Тестов',
    });
  }

  @Post('fk')
  async fkInsert(): Promise<void> {
    await this.db
      .insert(classes)
      .values({ class_number: 5, academic_year_id: 999999 });
  }

  @Delete('fk/:yearId')
  async fkDelete(@Param('yearId', ParseIntPipe) yearId: number): Promise<void> {
    await this.db.delete(academic_years).where(eq(academic_years.id, yearId));
  }

  @Get('other')
  async other(): Promise<void> {
    await this.db.select().from(users).where(eq(users.id, 'abc'));
  }

  @Get('non-postgres')
  nonPostgres(): never {
    throw new DrizzleQueryError(
      'select $1',
      ['test-query-parameter'],
      new Error('Тестовая причина ошибки запроса'),
    );
  }

  @Post('unique')
  async unique(@Body('name') name: string): Promise<void> {
    await this.db.insert(subjects).values({ name });
  }
}
