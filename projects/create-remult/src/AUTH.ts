import { envVariable, Framework, ServerInfo } from "./FRAMEWORKS.js";
import { ComponentInfo } from "./utils/prepareInfoReadmeAndHomepage.js";
import { Import } from "./utils/writeImports.js";

export type AuthInfo = {
  name: string;
  componentInfo: ComponentInfo;

  scripts?: Record<string, string>;
  devDependencies?: (server: string) => Record<string, string>;
  dependencies?: (server: string) => Record<string, string>;

  apiFiles?: (server: ServerInfo) => {
    imports: Import[];
    serverArguments: string[];
  };

  envVariables?: (framework: Framework) => envVariable[];
};

export const Auths: Record<"better-auth" | "none", AuthInfo | null> = {
  ["better-auth"]: {
    name: "better-auth",
    componentInfo: {
      display: "Better-Auth",
      url: "https://www.better-auth.com/",
      description:
        "The most comprehensive authentication framework for TypeScript.",
      emoji: "🔒",
    },

    scripts: {
      "auth:generate":
        "pnpx @better-auth/cli@latest generate --config ./src/modules/auth/server/auth.ts --output ./src/modules/auth/authEntities.ts -y",
    },
    devDependencies: () => ({
      "better-auth": "1.7.29",
    }),

    apiFiles: (server) => {
      // sveltekit: dynamic env, so the list is read at runtime and not baked at build
      const sveltekit = server.name === "sveltekit";
      return {
        imports: [
          {
            from: "../modules/auth/server/index.js",
            imports: ["auth"],
          },
          ...(sveltekit
            ? [{ from: "$env/dynamic/private", imports: ["env"] }]
            : []),
        ],
        serverArguments: [
          `modules: [
  auth({
    ROLES_SUPER_ADMIN_EMAILS: ${sveltekit ? "env.ROLES_SUPER_ADMIN_EMAILS" : 'process.env["ROLES_SUPER_ADMIN_EMAILS"]'},
  }),
]`,
        ],
      };
    },

    envVariables: (framework) => [
      {
        key: `BETTER_AUTH_SECRET`,
        value: generateSecret(),
        comment:
          "Secret key for authentication. (You can use Online UUID generator: https://www.uuidgenerator.net)",
      },
      {
        key: "ORIGIN",
        value: framework.devUrl,
        comment: "Public URL of your app, used as better-auth base URL.",
      },
      {
        key: "GITHUB_CLIENT_ID",
        comment:
          "Github OAuth App ID & Secret see https://www.better-auth.com/docs/authentication/github",
        optional: true,
      },
      { key: "GITHUB_CLIENT_SECRET", optional: true },
      {
        key: "ROLES_SUPER_ADMIN_EMAILS",
        comment: "List of emails that get all roles. (comma separated)",
        optional: true,
      },
    ],
  },
  // It's not that it's not defined, it's really null.
  none: null,
};

function generateSecret() {
  try {
    return crypto.randomUUID();
  } catch {
    return "something-secret-for-auth-cookie-signature";
  }
}
