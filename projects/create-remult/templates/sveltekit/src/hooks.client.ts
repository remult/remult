import type { ClientInit } from "@sveltejs/kit/hooks";
import { remult, Remult } from "remult";
import { createSubscriber } from "svelte/reactivity";

export const init: ClientInit = () => {
  // Auth reactivity (remult.user, remult.authenticated(), ...)
  {
    let update = () => {};
    const s = createSubscriber((u) => {
      update = u;
    });
    remult.subscribeAuth({
      reportObserved: () => s(),
      reportChanged: () => update(),
    });
  }

  // Entities reactivity
  Remult.entityRefInit = (x) => {
    let update = () => {};
    const s = createSubscriber((u) => {
      update = u;
    });
    x.subscribe({
      reportObserved: () => s(),
      reportChanged: () => update(),
    });
  };
};
