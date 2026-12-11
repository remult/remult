import { Allow, Entity, Fields, Relations, Validators } from "remult";
import { Roles_Auth } from "./Roles_Auth.js";

@Entity<User>("users", {
  // admin can do anything
  allowApiCrud: Roles_Auth.Auth_Admin,
  // signed in users read id, name and image
  allowApiRead: Allow.authenticated,
})
export class User {
  @Fields.string({
    required: true,
    minLength: 8,
    maxLength: 40,
    validate: Validators.unique(),
    allowApiUpdate: false,
  })
  id = "";

  @Fields.string({ required: true })
  name = "";

  @Fields.string({
    required: true,
    validate: [Validators.unique(), Validators.email()],
    includeInApi: false,
  })
  email = "";

  @Fields.boolean({
    required: true,
    defaultValue: () => false,
    includeInApi: false,
  })
  emailVerified = false;

  @Fields.string({ required: false })
  image = "";

  @Fields.createdAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
    includeInApi: Roles_Auth.Auth_Admin,
  })
  createdAt = new Date();

  @Fields.updatedAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
    includeInApi: Roles_Auth.Auth_Admin,
  })
  updatedAt = new Date();

  @Fields.json({ includeInApi: Roles_Auth.Auth_Admin })
  permissions: string[] = [];

  @Fields.boolean({
    defaultValue: () => false,
    includeInApi: Roles_Auth.Auth_Admin,
  })
  isDisabled = false;
}

@Entity<Session>("sessions", { allowApiCrud: Roles_Auth.Auth_Admin })
export class Session {
  @Fields.string({
    required: true,
    minLength: 8,
    maxLength: 40,
    validate: Validators.unique(),
    allowApiUpdate: false,
  })
  id = "";

  @Fields.date({ required: true })
  expiresAt = new Date();

  @Fields.string({
    required: true,
    validate: Validators.unique(),
    allowApiUpdate: false,
    includeInApi: false,
  })
  token = "";

  @Fields.createdAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
  })
  createdAt = new Date();

  @Fields.updatedAt({ required: true, allowApiUpdate: false })
  updatedAt = new Date();

  @Fields.string({ required: false })
  ipAddress = "";

  @Fields.string({ required: false })
  userAgent = "";

  @Fields.string({ required: true })
  userId = "";
  @Relations.toOne<Session, User>(() => User, "userId")
  user?: User;
}

@Entity<Account>("accounts", { allowApiCrud: Roles_Auth.Auth_Admin })
export class Account {
  @Fields.string({
    required: true,
    minLength: 8,
    maxLength: 40,
    validate: Validators.unique(),
    allowApiUpdate: false,
  })
  id = "";

  @Fields.string({ required: true, allowApiUpdate: false })
  accountId = "";

  @Fields.string({ required: true, allowApiUpdate: false })
  providerId = "";

  @Fields.string({ required: true })
  userId = "";
  @Relations.toOne<Account, User>(() => User, "userId")
  user?: User;

  @Fields.string({
    required: false,
    allowApiUpdate: false,
    includeInApi: false,
  })
  accessToken = "";

  @Fields.string({
    required: false,
    allowApiUpdate: false,
    includeInApi: false,
  })
  refreshToken = "";

  @Fields.string({
    required: false,
    allowApiUpdate: false,
    includeInApi: false,
  })
  idToken = "";

  @Fields.date({ required: false, allowNull: true })
  accessTokenExpiresAt?: Date;

  @Fields.date({ required: false, allowNull: true })
  refreshTokenExpiresAt?: Date;

  @Fields.string({ required: false })
  scope = "";

  @Fields.string({
    required: false,
    allowApiUpdate: false,
    includeInApi: false,
  })
  password = "";

  @Fields.createdAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
  })
  createdAt = new Date();

  @Fields.updatedAt({ required: true, allowApiUpdate: false })
  updatedAt = new Date();
}

@Entity<Verification>("verifications", { allowApiCrud: Roles_Auth.Auth_Admin })
export class Verification {
  @Fields.string({
    required: true,
    minLength: 8,
    maxLength: 40,
    validate: Validators.unique(),
    allowApiUpdate: false,
  })
  id = "";

  @Fields.string({ required: true, includeInApi: false })
  identifier = "";

  @Fields.string({ required: true, includeInApi: false })
  value = "";

  @Fields.date({ required: true })
  expiresAt = new Date();

  @Fields.createdAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
  })
  createdAt = new Date();

  @Fields.updatedAt({
    required: true,
    defaultValue: () => new Date(),
    allowApiUpdate: false,
  })
  updatedAt = new Date();
}

export const authEntities = { User, Session, Account, Verification };
