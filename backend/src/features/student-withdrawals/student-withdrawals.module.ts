import { ClassesModule } from '@/features/classes/index.js';
import { Module } from '@nestjs/common';
import { StudentWithdrawalsController } from './student-withdrawals.controller.js';
import { StudentWithdrawalsRepository } from './student-withdrawals.repository.js';
import { StudentWithdrawalsService } from './student-withdrawals.service.js';

@Module({
  imports: [ClassesModule],
  controllers: [StudentWithdrawalsController],
  providers: [StudentWithdrawalsService, StudentWithdrawalsRepository],
})
export class StudentWithdrawalsModule {}
