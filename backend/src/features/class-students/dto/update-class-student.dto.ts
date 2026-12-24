import { IsIn, IsUUID } from 'class-validator';

export class UpdateClassStudentDto {
  @IsUUID()
  targetClassId: string;

  @IsIn(['current', 'draft'])
  expectedYearStatus: 'current' | 'draft';
}
