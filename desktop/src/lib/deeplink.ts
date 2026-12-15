// libtoolbox:// links from the PackageHub Library Store. The Rust side parses and validates the URL
// (src-tauri/src/deeplink.rs); this file only turns the result into a view.
import { listen } from "@tauri-apps/api/event";

import { api, type DeepLinkEvent } from "~/api";
import { go, type View } from "~/store";

export function viewForDeepLink(ev: DeepLinkEvent): View {
  if (ev.link) {
    return { kind: "catalog", id: ev.link.id, ecosystem: ev.link.ecosystem, version: ev.link.version ?? undefined };
  }
  return { kind: "link-error", url: ev.url, message: ev.error ?? "This link could not be read." };
}

let started = false;

/** Show links that arrive while the app runs, and the one that started it. */
export async function startDeepLinks(): Promise<void> {
  if (started) return;
  started = true;
  await listen<DeepLinkEvent>("deep-link", async (e) => {
    go(viewForDeepLink(e.payload));
    await api.deepLinkTake(); // already shown; clear the slot kept for a window that was not listening
  });
  const pending = await api.deepLinkTake();
  if (pending) go(viewForDeepLink(pending));
}
