import { IsUUID, ValidateIf } from 'class-validator';

export class UpdateHomeroomTeacherDto {
  @ValidateIf(
    (_object: UpdateHomeroomTeacherDto, value: unknown) => value !== null,
  )
  @IsUUID()
  homeroomTeacherId: string | null;
}
