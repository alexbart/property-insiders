-- Backfill the catalogue used by the Roles screen. System-role authorization
-- already resolves this permission set from the application.
INSERT INTO roles (id, name, description, is_system, updated_at)
VALUES (gen_random_uuid()::text, 'OPERATIONS_OFFICER', 'System role: OPERATIONS_OFFICER', true, now())
ON CONFLICT (name) DO NOTHING;

INSERT INTO permissions (id, name, resource, action, description, updated_at)
SELECT gen_random_uuid()::text, resource || ':' || action, resource, action,
       action || ' access to ' || resource, now()
FROM (VALUES
    ('auth', 'login'),
    ('auth', 'logout'),
    ('auth', 'me'),
    ('officer-approval', 'request'),
    ('officer-property', 'read')
) AS expected(resource, action)
ON CONFLICT (name) DO NOTHING;

INSERT INTO role_permissions (id, role_id, permission_id)
SELECT gen_random_uuid()::text, r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'OPERATIONS_OFFICER'
  AND r.is_system
  AND p.name IN ('auth:login', 'auth:logout', 'auth:me',
                 'officer-approval:request', 'officer-property:read')
ON CONFLICT (role_id, permission_id) DO NOTHING;
