import { IsString, Matches } from 'class-validator';
import { PreviewAcademicYearCopyDto } from './preview-academic-year-copy.dto.js';

export class CopyAcademicYearDto extends PreviewAcademicYearCopyDto {
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  previewToken: string;
}
