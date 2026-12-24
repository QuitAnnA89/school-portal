import {
  ArrayUnique,
  IsArray,
  IsString,
  IsUUID,
  Matches,
  ValidateIf,
} from 'class-validator';
import { PreviewNextYearDto } from './preview-next-year.dto.js';

export class StartNextYearDto extends PreviewNextYearDto {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  previewToken?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayUnique((id: unknown) =>
    typeof id === 'string' ? id.toLowerCase() : id,
  )
  confirmedEmptyClassIds?: string[];
}
