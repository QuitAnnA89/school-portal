import { EmailLinkToken } from '@/common/decorators/index.js';

export class ConfirmEmailVerificationDto {
  @EmailLinkToken()
  token: string;
}
