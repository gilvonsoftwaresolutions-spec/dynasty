DELETE FROM role_permissions WHERE permission_code = 'postAuthMfaEnrol';
DELETE FROM permissions WHERE code = 'postAuthMfaEnrol';
DROP TABLE user_mfa;
