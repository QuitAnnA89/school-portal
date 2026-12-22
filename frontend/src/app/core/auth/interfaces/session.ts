export interface Session {
  accessToken?: string;
  refreshRequest?: Promise<string | null>;
}
