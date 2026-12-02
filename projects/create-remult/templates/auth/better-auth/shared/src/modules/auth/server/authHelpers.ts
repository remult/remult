import type { BetterAuthOptions } from "better-auth";
import { repo } from "remult";
import { User } from "../authEntities.js";
import { auth } from "./auth.js";

// userId (or "*" for everyone) -> until when its session cookie may hold stale data
// In memory: one server only. With several, disable the cookie cache or broadcast refreshSession (e.g. Postgres NOTIFY).
const staleUntil = new Map<string, number>();

/** Call after changing data the session carries (roles, ...). No userId: every user. */
export const refreshSession = (userId = "*") => {
  const options: BetterAuthOptions = auth.options;
  const cookieCache = options.session?.cookieCache;
  if (!cookieCache?.enabled) return;
  // after maxAge every cookie re-reads the DB anyway
  staleUntil.set(userId, Date.now() + (cookieCache.maxAge ?? 300) * 1000);
};

export const isSessionStale = (userId: string) => {
  const now = Date.now();
  return [userId, "*"].some((key) => {
    const until = staleUntil.get(key);
    if (until !== undefined && until <= now) staleUntil.delete(key);
    return until !== undefined && until > now;
  });
};

export const stringToArray = (s?: string): string[] =>
  (s ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

export const addRolesToUsers = async (emails: string[], roles: string[]) => {
  if (emails.length === 0 || roles.length === 0) return;

  const users = await repo(User).find({ where: { email: emails } });

  const userNotFounds = emails.filter((e) => !users.some((u) => u.email === e));
  for (const nf of userNotFounds) {
    console.info(`addRolesToUsers: User`, nf, "not found, roles", roles);
  }

  const usersAlreadyHaveRoles = [];
  for (const user of users) {
    const rolesToAdd = roles.filter((r) => !user.roles.includes(r));
    if (rolesToAdd.length > 0) {
      await repo(User).update(user.id, {
        roles: [...new Set([...user.roles, ...rolesToAdd])],
      });
      refreshSession(user.id);
      console.info(
        `addRolesToUsers: User`,
        user.email,
        "roles added",
        rolesToAdd,
      );
    } else {
      usersAlreadyHaveRoles.push(user.email);
    }
  }

  if (usersAlreadyHaveRoles.length > 0) {
    console.info(
      `addRolesToUsers: Users`,
      usersAlreadyHaveRoles,
      "already have roles",
      roles,
    );
  }
};
