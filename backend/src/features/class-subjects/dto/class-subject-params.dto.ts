import { DecimalId } from '@/common/decorators/decimal-id.decorator.js';
import { IsUUID } from 'class-validator';

export class ClassSubjectParamsDto {
  @IsUUID()
  classId: string;

  @DecimalId()
  id: number;
}
