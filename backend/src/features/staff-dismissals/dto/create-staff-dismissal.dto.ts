import { Type } from 'class-transformer';
import { IsArray, IsObject, Matches, ValidateNested } from 'class-validator';
import { ClassSubjectReplacementDto } from './class-subject-replacement.dto.js';
import { HomeroomReplacementDto } from './homeroom-replacement.dto.js';
import { PreviewStaffDismissalDto } from './preview-staff-dismissal.dto.js';

export class CreateStaffDismissalDto extends PreviewStaffDismissalDto {
  @Matches(/^[0-9a-f]{64}$/)
  previewToken: string;

  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => HomeroomReplacementDto)
  homerooms: HomeroomReplacementDto[];

  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ClassSubjectReplacementDto)
  classSubjects: ClassSubjectReplacementDto[];
}
