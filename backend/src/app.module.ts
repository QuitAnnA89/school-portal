import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from './features/auth/auth.module.js';
import { UsersModule } from './features/users/users.module.js';
import { DbModule } from './infrastructure/db/db.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DbModule,
    UsersModule,
    AuthModule,
  ],
})
export class AppModule {}
