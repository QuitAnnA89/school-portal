import { IsUUID } from 'class-validator';

export class IssueTemporaryPasswordDto {
  @IsUUID()
  userId: string;
}
