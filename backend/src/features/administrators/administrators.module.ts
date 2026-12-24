import { Module } from '@nestjs/common';
import { AdministratorsController } from './administrators.controller.js';
import { AdministratorsRepository } from './administrators.repository.js';
import { AdministratorsService } from './administrators.service.js';

@Module({
  controllers: [AdministratorsController],
  providers: [AdministratorsRepository, AdministratorsService],
})
export class AdministratorsModule {}
