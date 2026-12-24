import { Type } from 'class-transformer';
import { IsObject, IsUUID, ValidateIf, ValidateNested } from 'class-validator';
import { NewAdultUserDto } from './new-adult-user.dto.js';

export abstract class AdultSelectionDto {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsUUID()
  userId?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => NewAdultUserDto)
  newUser?: NewAdultUserDto;
}
