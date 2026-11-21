import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [DbModule, UsersModule],
})
export class AppModule {}
