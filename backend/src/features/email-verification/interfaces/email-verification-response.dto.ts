export interface EmailVerificationResponse {
  email: string;
  verified: boolean;
  passwordIsTemporary: boolean;
}
