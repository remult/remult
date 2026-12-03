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

  // Doors are closed by default: users are managed through remult. Open what you need.
  disabledPaths: [
    // user & session writes
    "/update-user",
    "/update-session",
    "/change-email",
    "/delete-user",
    // these return or need session tokens
    "/list-sessions",
    "/revoke-session",
    "/revoke-sessions",
    "/revoke-other-sessions",
    // password flows
    "/change-password",
    "/verify-password",
    "/request-password-reset",
    "/reset-password",
    // email verification
    "/send-verification-email",
    "/verify-email",
    // social providers
    "/sign-in/social",
    "/link-social",
    "/unlink-account",
    "/list-accounts",
    "/account-info",
    "/get-access-token",
    "/refresh-token",
  ],

  user: {
    additionalFields: {
      // Set by an admin through remult, never from an auth request.
      permissions: { type: "string[]", input: false },
      isDisabled: { type: "boolean", defaultValue: false, input: false },
    },
  },

  // config example:
  emailAndPassword: {
    enabled: true,
  },
});
