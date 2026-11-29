-- ADR-041 (schema.md §17): uma conta por tipo. A mesma pessoa pode ter, com o mesmo e-mail, uma conta de família (`NONE`) e uma de
-- administrador (`PLATFORM_ADMIN`), independentes. O tipo de uma conta nunca muda.

ALTER TABLE users DROP CONSTRAINT users_email_key;
CREATE UNIQUE INDEX users_email_role_uidx ON users (email, platform_role);

-- Administradores que também usam a app (têm linhas em `family_members`): a conta atual fica a de família, com o mesmo id e todos os
-- dados; o acesso de administrador passa para uma conta nova com o mesmo e-mail e palavra-passe.
CREATE TEMPORARY TABLE admin_split ON COMMIT DROP AS
  SELECT u.id, u.email, u.password_hash, u.name, u.birth_date, u.timezone, u.status, u.admin_role, u.email_verified_at,
         u.terms_accepted_version, u.terms_accepted_at, u.suspended_at, u.suspension_reason
  FROM users u
  WHERE u.platform_role = 'PLATFORM_ADMIN' AND EXISTS (SELECT 1 FROM family_members m WHERE m.user_id = u.id);

-- Antes da divisão, para terminar também a sessão partilhada de quem passa a conta de família.
UPDATE sessions SET revoked_at = now()
WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE platform_role = 'PLATFORM_ADMIN');

UPDATE users SET platform_role = 'NONE', admin_role = NULL, updated_at = now() WHERE id IN (SELECT id FROM admin_split);

INSERT INTO users (email, password_hash, name, birth_date, timezone, status, platform_role, admin_role, email_verified_at,
                   terms_accepted_version, terms_accepted_at, suspended_at, suspension_reason)
SELECT email, password_hash, name, birth_date, timezone, status, 'PLATFORM_ADMIN', admin_role, email_verified_at,
       terms_accepted_version, terms_accepted_at, suspended_at, suspension_reason
FROM admin_split;
