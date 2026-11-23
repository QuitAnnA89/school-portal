import { jwtConfig } from '@/configs/jwt.config.js';
import { UsersModule } from '@/features/users/users.module.js';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [UsersModule, JwtModule.registerAsync({ useFactory: jwtConfig })],
  providers: [AuthService, AuthRepository],
  controllers: [AuthController],
})
export class AuthModule {}
