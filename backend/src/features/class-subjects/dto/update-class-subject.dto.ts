import { IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class UpdateClassSubjectDto {
  @ValidateIf(
    (_object: UpdateClassSubjectDto, value: unknown) => value !== undefined,
  )
  @IsInt()
  @Min(1)
  @Max(20)
  lessonsPerWeek?: number;

  @ValidateIf(
    (_object: UpdateClassSubjectDto, value: unknown) =>
      value !== undefined && value !== null,
  )
  @IsUUID()
  teacherId?: string | null;
}
