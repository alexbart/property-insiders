export interface Role {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RoleListParams {
  page?: number;
  limit?: number;
  search?: string;
}

export interface RoleListResponse {
  roles: Role[];
}

export interface AssignPermissionsRequest {
  permissions: string[];
}