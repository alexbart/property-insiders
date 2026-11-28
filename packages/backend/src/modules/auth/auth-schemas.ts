import { z } from 'zod';

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const LoginResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    fullName: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    roles: z.array(z.string()),
    permissions: z.array(z.string()),
  }),
  accessToken: z.string(),
  refreshToken: z.string(),
});

export const AuthMeResponseSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  phone: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'PENDING']),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  lastLoginAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export const PasswordRecoveryRequestSchema = z.object({
  email: z.string().email(),
});

export const PasswordRecoveryResponseSchema = z.object({
  message: z.string(),
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;
export type PasswordRecoveryRequest = z.infer<typeof PasswordRecoveryRequestSchema>;
export type PasswordRecoveryResponse = z.infer<typeof PasswordRecoveryResponseSchema>;