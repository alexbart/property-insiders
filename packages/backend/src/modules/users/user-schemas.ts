import { z } from 'zod';

export const CreateUserRequestSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1).max(255).optional(),
  phone: z.string().max(50).optional(),
  roles: z.array(z.string()).optional(),
});

export const UpdateUserRequestSchema = z.object({
  fullName: z.string().min(1).max(255).optional(),
  phone: z.string().max(50).optional(),
  avatarUrl: z.string().url().optional(),
});

export const UpdateUserStatusRequestSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'PENDING']),
});

export const AssignRolesRequestSchema = z.object({
  roles: z.array(z.string()).min(1),
});

export const UserResponseSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  phone: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'PENDING']),
  roles: z.array(z.string()),
  lastLoginAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const UserListResponseSchema = z.object({
  users: z.array(UserResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

export const UserRolesResponseSchema = z.object({
  userId: z.string().uuid(),
  roles: z.array(z.string()),
});

export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>;
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;
export type UpdateUserStatusRequest = z.infer<typeof UpdateUserStatusRequestSchema>;
export type AssignRolesRequest = z.infer<typeof AssignRolesRequestSchema>;
export type UserResponse = z.infer<typeof UserResponseSchema>;
export type UserListResponse = z.infer<typeof UserListResponseSchema>;
export type UserRolesResponse = z.infer<typeof UserRolesResponseSchema>;