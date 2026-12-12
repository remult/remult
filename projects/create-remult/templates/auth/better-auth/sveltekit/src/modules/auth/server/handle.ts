import type { Handle } from "@sveltejs/kit/hooks";
import { building } from "$app/env";
import { auth } from "./auth";
import { svelteKitHandler } from "better-auth/svelte-kit";

export const handleAuth: Handle = async ({ event, resolve }) => {
  return svelteKitHandler({ event, resolve, auth, building });
};
