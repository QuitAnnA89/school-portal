import { Module } from '@nestjs/common';
import { UsersModule } from './features/users/users.module.js';
import { DbModule } from './infrastructure/db/db.module.js';

@Module({
  imports: [DbModule, UsersModule],
})
export class AppModule {}
