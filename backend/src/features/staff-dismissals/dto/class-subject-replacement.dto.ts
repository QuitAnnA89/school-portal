import { IsInt, IsPositive, IsUUID, ValidateIf } from 'class-validator';

export class ClassSubjectReplacementDto {
  @IsInt()
  @IsPositive()
  id: number;

  @ValidateIf((_object: unknown, value: unknown) => value !== null)
  @IsUUID()
  teacherId: string | null;
}
