import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class UpdateSubjectDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  name: string;
}
