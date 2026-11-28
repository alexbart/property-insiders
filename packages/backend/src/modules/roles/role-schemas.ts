import { z } from 'zod';

export const RoleResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  permissions: z.array(z.string()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const RoleListResponseSchema = z.object({
  roles: z.array(RoleResponseSchema),
});

export const AssignPermissionsRequestSchema = z.object({
  permissions: z.array(z.string()).min(1),
});

export type RoleResponse = z.infer<typeof RoleResponseSchema>;
export type RoleListResponse = z.infer<typeof RoleListResponseSchema>;
export type AssignPermissionsRequest = z.infer<typeof AssignPermissionsRequestSchema>;