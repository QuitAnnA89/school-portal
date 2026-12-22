export interface UserProfile {
  id: string;
  email: string | null;
  login: string | null;
  name: string;
  middleName: string | null;
  lastName: string;
  roles: string[];
}
