export interface AuthMeResponse {
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'PENDING';
  roles: string[];
  permissions: string[];
  lastLoginAt: string | null;
  createdAt: string;
}
