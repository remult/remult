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
      // Set by an admin through remult, never from an auth request.
      permissions: { type: "string[]", input: false },
      isDisabled: { type: "boolean", defaultValue: false, input: false },
    },
  },

  // config example:
  emailAndPassword: {
    enabled: true,
  },

  // Doors are closed by default: users are managed through remult.
  // All better-auth endpoints are listed: a commented line is an open door.
  disabledPaths: [
    // needed to sign up, in and out
    // "/sign-up/email",
    // "/sign-in/email",
    // "/sign-out",
    // "/get-session",
    // health check & error page
    // "/ok",
    // "/error",

    // user & session writes
    "/update-user",
    "/update-session",
    "/change-email",
    "/delete-user",
    "/delete-user/callback",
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
    // email verification: open both once you send verification emails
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
    // "/callback/:id" and "/reset-password/:token" can't be listed: only exact paths match.
  ],
});
