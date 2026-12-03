import { Module } from "remult/server";
import { authEntities } from "../authEntities.js";
import { auth as authConfig } from "./auth.js";
import { remult } from "remult";
import { Roles } from "../../../Roles.js";

export const auth = (o?: { ROLES_SUPER_ADMIN_EMAILS?: string }) => {
  const superAdmins = new Set(
    (o?.ROLES_SUPER_ADMIN_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim())
      .filter(Boolean),
  );
  const allRoles: string[] = Object.values(Roles);

  return new Module({
    key: "auth",

    entities: Object.values(authEntities),

    initRequest: async () => {
      const s = await authConfig.api.getSession({
        headers: new Headers(remult.context.headers?.getAll()),
      });

      // A disabled user keeps a session, but gets no remult.user.
      if (s && !s.user.isDisabled) {
        // Roles are computed on each request, never stored as is:
        // super admins come from the env, the others from `permissions`.
        const roles = superAdmins.has(s.user.email)
          ? allRoles
          : (s.user.permissions ?? []).filter(
              (p) => p !== Roles.SuperAdmin && allRoles.includes(p),
            );

        // Tweak the remult.user object.
        remult.user = {
          id: s.user.id,
          name: s.user.name,
          roles,
        };
      }
    },
  });
};
