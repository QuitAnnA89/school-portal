import { DB, type Database } from '@/infrastructure/db/db.module.js';
import {
  refresh_tokens,
  type NewRefreshToken,
} from '@/infrastructure/db/schema/index.js';
import { Inject, Injectable } from '@nestjs/common';

@Injectable()
export class AuthRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async createRefreshToken(data: NewRefreshToken): Promise<void> {
    await this.db.insert(refresh_tokens).values(data);
  }
}
