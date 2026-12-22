import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreateClassDto {
  @IsInt()
  @Min(1)
  @Max(11)
  classNumber: number;

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  academicYearId: number;

  @IsOptional()
  @IsUUID()
  homeroomTeacherId?: string | null;
}
