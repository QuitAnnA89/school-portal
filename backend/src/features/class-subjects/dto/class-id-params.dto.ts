import { IsUUID } from 'class-validator';

export class ClassIdParamsDto {
  @IsUUID()
  classId: string;
}
