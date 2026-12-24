import { Module } from '@nestjs/common';
import { StaffDismissalsController } from './staff-dismissals.controller.js';
import { StaffDismissalsRepository } from './staff-dismissals.repository.js';
import { StaffDismissalsService } from './staff-dismissals.service.js';

@Module({
  controllers: [StaffDismissalsController],
  providers: [StaffDismissalsRepository, StaffDismissalsService],
})
export class StaffDismissalsModule {}
