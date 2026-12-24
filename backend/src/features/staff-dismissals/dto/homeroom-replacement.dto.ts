import { IsUUID, ValidateIf } from 'class-validator';

export class HomeroomReplacementDto {
  @IsUUID()
  classId: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== null)
  @IsUUID()
  teacherId: string | null;
}
