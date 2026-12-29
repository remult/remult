import { Roles_Auth } from "../modules/auth/Roles_Auth.js";

/** ALL ROLES of your application. [Learn more](https://remult.dev/docs/modules#roles) */
export const Roles = {
  SuperAdmin: "super-admin",
  // An example: rename it, add yours.
  Editor: "editor",
  ...Roles_Auth,
} as const;
