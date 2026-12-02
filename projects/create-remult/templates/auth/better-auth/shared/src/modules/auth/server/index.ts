import { Module } from "remult/server";
import { authEntities } from "../authEntities.js";
import { auth as authConfig } from "./auth.js";
import { remult } from "remult";
import { Roles } from "../../../Roles.js";
import {
  addRolesToUsers,
  isSessionStale,
  stringToArray,
} from "./authHelpers.js";

export const auth = (o?: { SUPER_ADMIN_EMAILS?: string }) =>
  new Module({
    key: "auth",

    entities: Object.values(authEntities),

    initApi: async () => {
      // Add some roles to some users.
      const emails = stringToArray(o?.SUPER_ADMIN_EMAILS);
      await addRolesToUsers(emails, Object.values(Roles));
    },

    initRequest: async () => {
      const headers = new Headers(remult.context.headers?.getAll());
      // full page load (F5, new tab): skip the cookie cache so role changes show up
      const pageLoad =
        remult.context.headers?.get("sec-fetch-dest") === "document";
      let s = await authConfig.api.getSession({
        headers,
        query: { disableCookieCache: pageLoad },
      });
      if (s && !pageLoad && isSessionStale(s.user.id)) {
        s = await authConfig.api.getSession({
          headers,
          query: { disableCookieCache: true },
        });
      }

      if (s) {
        const roles = s.user.roles;

        // Tweak the remult.user object.
        remult.user = {
          id: s.user.id,
          name: s.user.name,
          roles,
        };
      }
    },
  });
