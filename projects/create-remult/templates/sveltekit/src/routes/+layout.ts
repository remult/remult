import { remult } from "remult";
import type { LayoutLoad } from "./$types";

export const load = (async (event) => {
  // remult.user is reactive: re-assigning an equal user would re-run every effect reading it
  if (JSON.stringify(remult.user) !== JSON.stringify(event.data.user)) {
    remult.user = event.data.user;
  }
  return { user: event.data.user };
}) satisfies LayoutLoad;
