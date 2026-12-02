import { betterAuth } from "better-auth";
import { sveltekitCookies } from "better-auth/svelte-kit";
import { getRequestEvent } from "$app/server";
import { remultAdapter } from "remult/module/better-auth";
import { env } from "$env/dynamic/private";
import { authEntities } from "../authEntities.js";

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  database: remultAdapter({
    // `npm run auth:generate` regenerates ../authEntities.ts from this config (check diffs in GIT).
    authEntities,
    usePlural: true,
  }),

  user: {
    additionalFields: {
      roles: { type: "string[]" },
    },
  },

  // roles are read from a signed cookie, refreshed from the DB on full page loads (see initRequest)
  session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
  plugins: [sveltekitCookies(getRequestEvent)],

  // config example:
  emailAndPassword: {
    enabled: true,
  },
});
