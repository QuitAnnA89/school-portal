import { Module } from '@nestjs/common';
import { DeputiesController } from './deputies.controller.js';
import { DeputiesService } from './deputies.service.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

@Module({
  providers: [UsersService, UsersRepository, DeputiesService],
  controllers: [UsersController, DeputiesController],
  exports: [UsersService],
})
export class UsersModule {}
