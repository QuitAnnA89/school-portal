export interface CreateSessionInput {
  user_id: string;
  verified_password_hash: string;
  verified_identifier: string;
  remember_me: boolean;
  created_at: Date;
  expires_at: Date;
  token_hash: string;
}
