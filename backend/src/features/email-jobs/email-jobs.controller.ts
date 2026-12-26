import { StrictQuery } from '@/common/decorators/index.js';
import { EmptyBodyPipe } from '@/common/pipes/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { GetEmailJobsQueryDto } from './dto/index.js';
import { EmailJobsService } from './email-jobs.service.js';
import type {
  EmailJobsListResponse,
  QueuedEmailJobResponse,
} from './interfaces/index.js';

@Controller('email-jobs')
@Roles('admin')
export class EmailJobsController {
  constructor(private readonly emailJobsService: EmailJobsService) {}

  @Post('test')
  @HttpCode(HttpStatus.ACCEPTED)
  async createTest(
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<QueuedEmailJobResponse> {
    return this.emailJobsService.createTest(user.sub);
  }

  @Get()
  async list(
    @StrictQuery(GetEmailJobsQueryDto) dto: GetEmailJobsQueryDto,
  ): Promise<EmailJobsListResponse> {
    return this.emailJobsService.getJobs(dto);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retry(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<QueuedEmailJobResponse> {
    return this.emailJobsService.retryJob(id, user.sub);
  }
}
