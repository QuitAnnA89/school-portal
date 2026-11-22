import { jwtConfig } from '@/configs/jwt.config.js';
import { UsersModule } from '@/features/users/users.module.js';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [UsersModule, JwtModule.registerAsync({ useFactory: jwtConfig })],
  providers: [AuthService, AuthRepository],
})
export class AuthModule {}
