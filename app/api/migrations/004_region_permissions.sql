-- Region managers may view the boundaries of their own regions (scope is enforced in the API).
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.code = 'REGION_MANAGER' AND p.code = 'boundaries.view'
ON CONFLICT DO NOTHING;
