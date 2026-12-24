import { StrictBody, StrictQuery } from '@/common/decorators/index.js';
import { EmptyBodyPipe } from '@/common/pipes/index.js';
import { CurrentUser, Roles } from '@/features/auth/decorators/index.js';
import type { JwtPayload } from '@/features/auth/interfaces/index.js';
import type { ClassStudentResponse } from '@/features/class-students/interfaces/index.js';
import { CLASS_ROSTER_MANAGERS } from '@/features/class-students/utils/index.js';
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
import {
  CreateWithdrawalDto,
  GetWithdrawalsQueryDto,
  PreviewWithdrawalDto,
  ReadmitStudentDto,
} from './dto/index.js';
import type {
  WithdrawalListEntryResponse,
  WithdrawalPreviewResponse,
  WithdrawalResponse,
} from './interfaces/index.js';
import { StudentWithdrawalsService } from './student-withdrawals.service.js';

@Controller('student-withdrawals')
@Roles(...CLASS_ROSTER_MANAGERS)
export class StudentWithdrawalsController {
  constructor(private readonly withdrawalsService: StudentWithdrawalsService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async preview(
    @StrictBody(PreviewWithdrawalDto) dto: PreviewWithdrawalDto,
  ): Promise<WithdrawalPreviewResponse> {
    return this.withdrawalsService.preview(dto);
  }

  @Post()
  async create(
    @StrictBody(CreateWithdrawalDto) dto: CreateWithdrawalDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<WithdrawalResponse> {
    return this.withdrawalsService.create(dto, user.sub);
  }

  @Get()
  async getByClass(
    @StrictQuery(GetWithdrawalsQueryDto) dto: GetWithdrawalsQueryDto,
  ): Promise<WithdrawalListEntryResponse[]> {
    return this.withdrawalsService.getByClass(dto.classId);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(EmptyBodyPipe) _body: unknown,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassStudentResponse> {
    return this.withdrawalsService.cancel(id, user.sub);
  }

  @Post(':id/readmit')
  async readmit(
    @Param('id', ParseUUIDPipe) id: string,
    @StrictBody(ReadmitStudentDto) dto: ReadmitStudentDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ClassStudentResponse> {
    return this.withdrawalsService.readmit(id, dto, user.sub);
  }
}
