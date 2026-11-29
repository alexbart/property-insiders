// Permission definitions and authorization service for Property Insiders

export enum Permission {
  // User management
  USER_CREATE = 'user:create',
  USER_READ = 'user:read',
  USER_UPDATE = 'user:update',
  USER_DELETE = 'user:delete',
  USER_LIST = 'user:list',
  USER_ACTIVATE = 'user:activate',
  USER_DEACTIVATE = 'user:deactivate',
  USER_ASSIGN_ROLES = 'user:assign_roles',
  USER_REVOKE_ROLES = 'user:revoke_roles',

  // Role management
  ROLE_CREATE = 'role:create',
  ROLE_READ = 'role:read',
  ROLE_UPDATE = 'role:update',
  ROLE_DELETE = 'role:delete',
  ROLE_LIST = 'role:list',
  ROLE_ASSIGN_PERMISSIONS = 'role:assign_permissions',
  ROLE_REVOKE_PERMISSIONS = 'role:revoke_permissions',

  // Landlord management
  LANDLORD_CREATE = 'landlord:create',
  LANDLORD_READ = 'landlord:read',
  LANDLORD_UPDATE = 'landlord:update',
  LANDLORD_DELETE = 'landlord:delete',
  LANDLORD_LIST = 'landlord:list',
  LANDLORD_MANAGE = 'landlord:manage',

  // Property management
  PROPERTY_CREATE = 'property:create',
  PROPERTY_READ = 'property:read',
  PROPERTY_UPDATE = 'property:update',
  PROPERTY_DELETE = 'property:delete',
  PROPERTY_LIST = 'property:list',
  PROPERTY_MANAGE = 'property:manage',

  // Ownership management
  OWNERSHIP_CREATE = 'ownership:create',
  OWNERSHIP_READ = 'ownership:read',
  OWNERSHIP_UPDATE = 'ownership:update',
  OWNERSHIP_DELETE = 'ownership:delete',
  OWNERSHIP_LIST = 'ownership:list',

  // Building management
  BUILDING_CREATE = 'building:create',
  BUILDING_READ = 'building:read',
  BUILDING_UPDATE = 'building:update',
  BUILDING_DELETE = 'building:delete',
  BUILDING_LIST = 'building:list',
  BUILDING_MANAGE = 'building:manage',

  // Unit management
  UNIT_CREATE = 'unit:create',
  UNIT_READ = 'unit:read',
  UNIT_UPDATE = 'unit:update',
  UNIT_DELETE = 'unit:delete',
  UNIT_LIST = 'unit:list',
  UNIT_MANAGE = 'unit:manage',


  TENANT_CREATE = 'tenant:create',
  TENANT_READ = 'tenant:read',
  TENANT_UPDATE = 'tenant:update',
  TENANT_DELETE = 'tenant:delete',
  TENANT_LIST = 'tenant:list',
  TENANT_MANAGE = 'tenant:manage',
  TENANT_DOCUMENT_READ = 'tenant_document:read',
  TENANT_DOCUMENT_MANAGE = 'tenant_document:manage',
  LEASE_CREATE = 'lease:create',
  LEASE_READ = 'lease:read',
  LEASE_LIST = 'lease:list',
  LEASE_UPDATE = 'lease:update',
  LEASE_ACTIVATE = 'lease:activate',
  LEASE_TERMINATE = 'lease:terminate',
  LEASE_CANCEL = 'lease:cancel',
  LEASE_RENEW = 'lease:renew',
  LEASE_DOCUMENT_READ = 'lease_document:read',
  LEASE_DOCUMENT_MANAGE = 'lease_document:manage',

  // Authentication
  AUTH_LOGIN = 'auth:login',
  AUTH_LOGOUT = 'auth:logout',
  AUTH_ME = 'auth:me',
  AUTH_PASSWORD_RECOVERY = 'auth:password_recovery',

  // Audit
  AUDIT_READ = 'audit:read',
  AUDIT_LIST = 'audit:list',

  // System
  SYSTEM_ADMIN = 'system:admin',
}

export enum RoleName {
  ADMIN = 'ADMIN',
  PROPERTY_MANAGER = 'PROPERTY_MANAGER',
  LANDLORD = 'LANDLORD',
  TENANT = 'TENANT',
  CARETAKER = 'CARETAKER',
  AGENT = 'AGENT',
  FINANCE_OFFICER = 'FINANCE_OFFICER',
}

export const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  [RoleName.ADMIN]: [
    Permission.USER_CREATE,
    Permission.USER_READ,
    Permission.USER_UPDATE,
    Permission.USER_DELETE,
    Permission.USER_LIST,
    Permission.USER_ACTIVATE,
    Permission.USER_DEACTIVATE,
    Permission.USER_ASSIGN_ROLES,
    Permission.USER_REVOKE_ROLES,
    Permission.ROLE_CREATE,
    Permission.ROLE_READ,
    Permission.ROLE_UPDATE,
    Permission.ROLE_DELETE,
    Permission.ROLE_LIST,
    Permission.ROLE_ASSIGN_PERMISSIONS,
    Permission.ROLE_REVOKE_PERMISSIONS,
    Permission.LANDLORD_CREATE,
    Permission.LANDLORD_READ,
    Permission.LANDLORD_UPDATE,
    Permission.LANDLORD_DELETE,
    Permission.LANDLORD_LIST,
    Permission.LANDLORD_MANAGE,
    Permission.PROPERTY_CREATE,
    Permission.PROPERTY_READ,
    Permission.PROPERTY_UPDATE,
    Permission.PROPERTY_DELETE,
    Permission.PROPERTY_LIST,
    Permission.PROPERTY_MANAGE,
    Permission.OWNERSHIP_CREATE,
    Permission.OWNERSHIP_READ,
    Permission.OWNERSHIP_UPDATE,
    Permission.OWNERSHIP_DELETE,
    Permission.OWNERSHIP_LIST,
    Permission.BUILDING_CREATE,
    Permission.BUILDING_READ,
    Permission.BUILDING_UPDATE,
    Permission.BUILDING_DELETE,
    Permission.BUILDING_LIST,
    Permission.BUILDING_MANAGE,
    Permission.UNIT_CREATE,
    Permission.UNIT_READ,
    Permission.UNIT_UPDATE,
    Permission.UNIT_DELETE,
    Permission.UNIT_LIST,
    Permission.UNIT_MANAGE,
    Permission.TENANT_CREATE,
    Permission.TENANT_READ,
    Permission.TENANT_UPDATE,
    Permission.TENANT_DELETE,
    Permission.TENANT_LIST,
    Permission.TENANT_MANAGE,
    Permission.TENANT_DOCUMENT_READ,
    Permission.TENANT_DOCUMENT_MANAGE,
    Permission.LEASE_CREATE,
    Permission.LEASE_READ,
    Permission.LEASE_LIST,
    Permission.LEASE_UPDATE,
    Permission.LEASE_ACTIVATE,
    Permission.LEASE_TERMINATE,
    Permission.LEASE_CANCEL,
    Permission.LEASE_RENEW,
    Permission.LEASE_DOCUMENT_READ,
    Permission.LEASE_DOCUMENT_MANAGE,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
    Permission.AUTH_PASSWORD_RECOVERY,
    Permission.AUDIT_READ,
    Permission.AUDIT_LIST,
    Permission.SYSTEM_ADMIN,
  ],
  [RoleName.PROPERTY_MANAGER]: [
    Permission.USER_READ,
    Permission.USER_LIST,
    Permission.USER_UPDATE,
    Permission.LANDLORD_CREATE,
    Permission.LANDLORD_READ,
    Permission.LANDLORD_UPDATE,
    Permission.LANDLORD_LIST,
    Permission.PROPERTY_CREATE,
    Permission.PROPERTY_READ,
    Permission.PROPERTY_UPDATE,
    Permission.PROPERTY_LIST,
    Permission.PROPERTY_MANAGE,
    Permission.OWNERSHIP_CREATE,
    Permission.OWNERSHIP_READ,
    Permission.OWNERSHIP_UPDATE,
    Permission.OWNERSHIP_DELETE,
    Permission.OWNERSHIP_LIST,
    Permission.BUILDING_CREATE,
    Permission.BUILDING_READ,
    Permission.BUILDING_UPDATE,
    Permission.BUILDING_LIST,
    Permission.BUILDING_MANAGE,
    Permission.UNIT_CREATE,
    Permission.UNIT_READ,
    Permission.UNIT_UPDATE,
    Permission.UNIT_LIST,
    Permission.UNIT_MANAGE,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
    Permission.AUDIT_READ,
  ],
  [RoleName.LANDLORD]: [
    Permission.LEASE_READ,
    Permission.LEASE_LIST,
    Permission.USER_READ,
    Permission.USER_UPDATE,
    Permission.PROPERTY_READ,
    Permission.OWNERSHIP_READ,
    Permission.BUILDING_READ,
    Permission.UNIT_READ,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
  ],
  [RoleName.TENANT]: [
    Permission.LEASE_READ,
    Permission.LEASE_LIST,
    Permission.USER_READ,
    Permission.USER_UPDATE,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
  ],
  [RoleName.CARETAKER]: [
    Permission.USER_READ,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
  ],
  [RoleName.AGENT]: [
    Permission.USER_READ,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
  ],
  [RoleName.FINANCE_OFFICER]: [
    Permission.USER_READ,
    Permission.USER_LIST,
    Permission.AUTH_LOGIN,
    Permission.AUTH_LOGOUT,
    Permission.AUTH_ME,
    Permission.AUDIT_READ,
  ],
};

export function getPermissionsForRole(roleName: RoleName): Permission[] {
  return ROLE_PERMISSIONS[roleName] ?? [];
}

export function getAllPermissions(): Permission[] {
  return Object.values(Permission);
}

export function getAllRoles(): RoleName[] {
  return Object.values(RoleName);
}

export function isSystemRole(roleName: string): boolean {
  return Object.values(RoleName).includes(roleName as RoleName);
}
