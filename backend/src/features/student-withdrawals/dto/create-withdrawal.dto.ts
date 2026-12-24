import { IsString, Length, Matches } from 'class-validator';
import { PreviewWithdrawalDto } from './preview-withdrawal.dto.js';

export class CreateWithdrawalDto extends PreviewWithdrawalDto {
  @IsString()
  @Length(64, 64)
  @Matches(/^[0-9a-f]{64}$/)
  previewToken: string;
}
