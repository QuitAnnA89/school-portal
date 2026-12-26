import { jwtConfig } from '@/features/auth/configs/index.js';
import { RequestLimitsModule } from '@/features/request-limits/index.js';
import { SessionsModule } from '@/features/sessions/index.js';
import { UsersModule } from '@/features/users/index.js';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/index.js';
import { RolesGuard } from './guards/index.js';

@Module({
  imports: [
    UsersModule,
    SessionsModule,
    RequestLimitsModule,
    JwtModule.registerAsync({ useFactory: jwtConfig }),
  ],
  providers: [
    AuthService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  controllers: [AuthController],
})
export class AuthModule {}
