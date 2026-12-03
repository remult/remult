import { betterAuth } from "better-auth";
import { remultAdapter } from "remult/module/better-auth";
import { authEntities } from "../authEntities.js";

export const auth = betterAuth({
  baseURL: process.env["ORIGIN"],
  database: remultAdapter({
    // `npm run auth:generate` regenerates ../authEntities.ts from this config (check diffs in GIT).
    authEntities,
    usePlural: true,
  }),

  trustedOrigins: ["http://localhost:5173"],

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
