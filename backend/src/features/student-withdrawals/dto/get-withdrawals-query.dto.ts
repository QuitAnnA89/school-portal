import { IsUUID } from 'class-validator';

export class GetWithdrawalsQueryDto {
  @IsUUID()
  classId: string;
}
