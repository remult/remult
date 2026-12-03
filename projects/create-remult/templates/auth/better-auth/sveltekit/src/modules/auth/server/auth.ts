import { betterAuth } from "better-auth";
import { remultAdapter } from "remult/module/better-auth";
import { env } from "$env/dynamic/private";
import { authEntities } from "../authEntities.js";

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.ORIGIN,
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

  // config example:
  emailAndPassword: {
    enabled: true,
  },
});
