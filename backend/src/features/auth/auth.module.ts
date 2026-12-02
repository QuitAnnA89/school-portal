import { jwtConfig } from '@/features/auth/configs/jwt.config.js';
import { UsersModule } from '@/features/users/users.module.js';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { RefreshTokensCleanupService } from './refresh-tokens-cleanup.service.js';

@Module({
  imports: [UsersModule, JwtModule.registerAsync({ useFactory: jwtConfig })],
  providers: [
    RefreshTokensCleanupService,
    AuthService,
    AuthRepository,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  controllers: [AuthController],
})
export class AuthModule {}
