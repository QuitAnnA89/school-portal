import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './features/users/users.module.js';
import { DbModule } from './infrastructure/db/db.module.js';

@Module({
  imports: [DbModule, UsersModule, AuthModule],
})
export class AppModule {}
