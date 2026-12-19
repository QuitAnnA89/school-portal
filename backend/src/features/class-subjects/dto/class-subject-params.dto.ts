import { DecimalId } from '@/common/decorators/index.js';
import { IsUUID } from 'class-validator';

export class ClassSubjectParamsDto {
  @IsUUID()
  classId: string;

  @DecimalId()
  id: number;
}
