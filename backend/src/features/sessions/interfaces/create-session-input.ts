export interface CreateSessionInput {
  user_id: string;
  remember_me: boolean;
  created_at: Date;
  expires_at: Date;
  token_hash: string;
}
