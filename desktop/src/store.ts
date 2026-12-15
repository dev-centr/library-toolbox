// View state for the single window. Client-only app: module scope is fine here.
import { createSignal } from "solid-js";

import { api } from "./api";

export type View =
  | { kind: "shelf" }
  | { kind: "saved" }
  | { kind: "library"; id: string }
  | { kind: "catalog"; id: string; ecosystem: string; version?: string }
  | { kind: "link-error"; url: string; message: string }
  | { kind: "help" }
  | { kind: "about" };

const [view, setViewSignal] = createSignal<View>({ kind: "shelf" });
const [previous, setPrevious] = createSignal<View>({ kind: "shelf" });
export { view };

export function go(next: View) {
  setPrevious(view());
  setViewSignal(next);
}

export function back() {
  const p = previous();
  setViewSignal(p.kind === "library" || p.kind === "shelf" || p.kind === "saved" ? p : { kind: "shelf" });
}

const [ecosystem, setEcosystem] = createSignal("");
const [collection, setCollection] = createSignal("");
const [query, setQuery] = createSignal("");
export { ecosystem, setEcosystem, collection, setCollection, query, setQuery };

/** Bumped after a write (save, sync) so lists and details read again. */
const [version, setVersion] = createSignal(0);
export { version };

export async function toggleSaved(id: string, saved: boolean) {
  await (saved ? api.unsave(id) : api.save(id));
  setVersion((v) => v + 1);
}

export async function syncCatalog() {
  await api.sync();
  setVersion((v) => v + 1);
}