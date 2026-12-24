import { IsOptional } from 'class-validator';
import { PersonName } from '../utils/index.js';

export class UserNameDto {
  @PersonName()
  name: string;

  @PersonName()
  lastName: string;

  @IsOptional()
  @PersonName()
  middleName?: string | null;
}
