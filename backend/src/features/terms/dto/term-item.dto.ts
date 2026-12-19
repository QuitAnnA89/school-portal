import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class TermItemDto {
  @IsInt()
  @Min(1)
  @Max(3)
  number: number;

  @IsString()
  @Matches(ISO_DATE_PATTERN)
  startDate: string;

  @IsString()
  @Matches(ISO_DATE_PATTERN)
  endDate: string;
}
