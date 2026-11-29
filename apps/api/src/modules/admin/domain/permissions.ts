// Matriz de papéis do administrador (ADR-040, BR-ADM-10; authorization.md §7.0). Pura: é a única fonte das permissões de `/admin/*`.
export type AdminRole = "SUPER_ADMIN" | "SUPPORT" | "MODERATOR";

export const ADMIN_ROLES: readonly AdminRole[] = ["SUPER_ADMIN", "SUPPORT", "MODERATOR"];

export type AdminPermission = "users" | "support" | "broadcast" | "clinics" | "professionals" | "moderation" | "admins" | "settings" | "backups";

const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  SUPER_ADMIN: ["users", "support", "broadcast", "clinics", "professionals", "moderation", "admins", "settings", "backups"],
  SUPPORT: ["users", "support"],
  MODERATOR: ["clinics", "professionals", "moderation"],
};

export function permissionsOf(role: AdminRole): readonly AdminPermission[] {
  return ROLE_PERMISSIONS[role];
}

/** Primeiro segmento depois de `/admin`. `broadcast` não tem rota própria: é verificada no caso de uso dos avisos. */
const SEGMENT_PERMISSION: Readonly<Record<string, AdminPermission>> = {
  users: "users",
  "support-threads": "support",
  announcements: "support",
  clinics: "clinics",
  professionals: "professionals",
  specialties: "professionals",
  "message-reports": "moderation",
  "payment-disputes": "moderation",
  "review-reports": "moderation",
  admins: "admins",
  settings: "settings",
  backups: "backups",
};

/**
 * `path` relativo a `/admin` (ex.: `/users/123`). Compara em minúsculas porque o Express encaminha sem distinguir maiúsculas.
 * Nega por omissão: um prefixo não listado só passa para `SUPER_ADMIN`.
 */
export function canAccessAdminPath(role: AdminRole, path: string): boolean {
  const segments = path.toLowerCase().split("/").filter(Boolean);
  const first = segments[0];
  if (first === "me" && segments.length === 1) return true;
  const permission = first !== undefined && Object.hasOwn(SEGMENT_PERMISSION, first) ? SEGMENT_PERMISSION[first] : undefined;
  if (permission === undefined) return role === "SUPER_ADMIN";
  return ROLE_PERMISSIONS[role].includes(permission);
}

export interface AdminSnapshot {
  id: string;
  status: string;
  adminRole?: AdminRole;
}

/** BR-ADM-13: depois de a conta `userId` deixar de ser super admin ativo, ainda resta algum? Chamar com `admins` bloqueados. */
export function keepsActiveSuperAdmin(admins: readonly AdminSnapshot[], userId: string): boolean {
  return admins.some((a) => a.id !== userId && a.adminRole === "SUPER_ADMIN" && a.status === "ACTIVE");
}
