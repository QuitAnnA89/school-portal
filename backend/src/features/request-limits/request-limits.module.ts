import { Module } from '@nestjs/common';
import { RequestLimitsService } from './request-limits.service.js';

@Module({
  providers: [RequestLimitsService],
  exports: [RequestLimitsService],
})
export class RequestLimitsModule {}
