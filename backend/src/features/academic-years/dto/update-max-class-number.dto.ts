import { IsInt, Max, Min } from 'class-validator';

export class UpdateMaxClassNumberDto {
  @IsInt()
  @Min(1)
  @Max(11)
  maxClassNumber: number;
}
