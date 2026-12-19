import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreateClassSubjectDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  subjectId: number;

  @IsInt()
  @Min(1)
  @Max(20)
  lessonsPerWeek: number;

  @IsOptional()
  @IsUUID()
  teacherId?: string | null;
}
