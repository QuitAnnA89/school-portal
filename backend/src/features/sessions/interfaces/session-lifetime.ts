export interface SessionLifetime {
  revoked_at: Date | null;
  expires_at: Date;
  last_activity_at: Date;
}
