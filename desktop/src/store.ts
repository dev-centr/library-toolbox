// View and catalog state for the single window. Client-only app: module scope is fine here.
import { createMemo, createSignal } from "solid-js";

import {
  api,
  type CatalogLibrary,
  type CatalogSnapshot,
  type CatalogSortMode,
  type EcosystemInfo,
  type EngineInfo,
  type LibraryCard,
  type LibraryDetail,
} from "./api";

export type View =
  | { kind: "shelf" }
  | { kind: "saved" }
  | { kind: "library"; id: string }
  | { kind: "catalog"; id: string; ecosystem: string; version?: string }
  | { kind: "link-error"; url: string; message: string }
  | { kind: "help" }
  | { kind: "about" };

const CACHE_KEY = "lt.catalogCache.v1";
const SNAPSHOT_CACHE_KEY = "lt.catalogSnapshot.v1";

interface CatalogCache {
  ecosystems: EcosystemInfo[];
  libraries: LibraryCard[];
  details: Record<string, LibraryDetail>;
}

function readCache(): CatalogCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CatalogCache>;
    if (!Array.isArray(parsed.ecosystems) || !Array.isArray(parsed.libraries)) return null;
    return {
      ecosystems: parsed.ecosystems,
      libraries: parsed.libraries,
      details: parsed.details && typeof parsed.details === "object" ? parsed.details : {},
    };
  } catch {
    return null;
  }
}

function writeCache(ecosystemsValue: EcosystemInfo[], librariesValue: LibraryCard[], detailsValue: Record<string, LibraryDetail>) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        ecosystems: ecosystemsValue,
        libraries: librariesValue,
        details: detailsValue,
      } satisfies CatalogCache),
    );
  } catch {
    /* ignore storage quota / private mode issues */
  }
}

function readSnapshotCache(): CatalogSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CatalogSnapshot>;
    if (!Array.isArray(parsed.libraries)) return null;
    return parsed as CatalogSnapshot;
  } catch {
    return null;
  }
}

function writeSnapshotCache(snap: CatalogSnapshot) {
  try {
    localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snap));
  } catch {
    /* ignore storage quota / private mode issues */
  }
}

const initialCache = readCache();
const initialSnapshot = readSnapshotCache();

const [view, setViewSignal] = createSignal<View>({ kind: "shelf" });
const [history, setHistory] = createSignal<View[]>([]);
export { view };

function sameView(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "library" && b.kind === "library") return a.id === b.id;
  if (a.kind === "catalog" && b.kind === "catalog") {
    return a.id === b.id && a.ecosystem === b.ecosystem && a.version === b.version;
  }
  if (a.kind === "link-error" && b.kind === "link-error") return a.url === b.url;
  return true;
}

export function go(next: View) {
  const cur = view();
  if (sameView(cur, next)) return;
  if (next.kind === "shelf" || next.kind === "saved") {
    setHistory([]);
  } else {
    setHistory((h) => [...h.slice(-19), cur]);
  }
  setViewSignal(next);
}

export function back() {
  const h = history();
  if (h.length > 0) {
    const prev = h[h.length - 1];
    setHistory(h.slice(0, -1));
    setViewSignal(prev);
    return;
  }
  setViewSignal({ kind: "shelf" });
}

const [ecosystem, setEcosystem] = createSignal("");
const [collection, setCollection] = createSignal("");
const [query, setQuery] = createSignal("");
const [tagFilter, setTagFilter] = createSignal("");
const [publisherFilter, setPublisherFilter] = createSignal("");
const [sortMode, setSortMode] = createSignal<CatalogSortMode>("featured");
export {
  ecosystem,
  setEcosystem,
  collection,
  setCollection,
  query,
  setQuery,
  tagFilter,
  setTagFilter,
  publisherFilter,
  setPublisherFilter,
  sortMode,
  setSortMode,
};

export function clearCatalogFilters() {
  setQuery("");
  setTagFilter("");
  setPublisherFilter("");
  setSortMode("featured");
}

const [ecosystems, setEcosystems] = createSignal<EcosystemInfo[]>(initialCache?.ecosystems ?? []);
const [libraries, setLibraries] = createSignal<LibraryCard[]>(initialCache?.libraries ?? []);
const [libraryDetails, setLibraryDetails] = createSignal<Record<string, LibraryDetail>>(initialCache?.details ?? {});
const [snapshot, setSnapshot] = createSignal<CatalogSnapshot | null>(initialSnapshot);
const [snapshotSource, setSnapshotSource] = createSignal<"live" | "cache" | "empty">(
  initialSnapshot && initialSnapshot.libraries.length > 0 ? "cache" : "empty",
);
const [engineInfo, setEngineInfo] = createSignal<EngineInfo | null>(null);
const [engineError, setEngineError] = createSignal("");
const [catalogSource, setCatalogSource] = createSignal<"live" | "cache" | "empty">(
  initialCache && initialCache.libraries.length > 0
    ? "cache"
    : initialSnapshot && initialSnapshot.libraries.length > 0
      ? "cache"
      : "empty",
);
const [bootstrapping, setBootstrapping] = createSignal(true);
export {
  ecosystems,
  libraries,
  libraryDetails,
  snapshot,
  snapshotSource,
  engineInfo,
  engineError,
  catalogSource,
  bootstrapping,
};

export const snapshotMap = createMemo(() => {
  const m = new Map<string, CatalogLibrary>();
  for (const lib of snapshot()?.libraries ?? []) {
    m.set(lib.id, lib);
  }
  return m;
});

/** Local engine libraries enriched with PackageHub snapshot fields, plus snapshot-only libraries. */
export const mergedLibraries = createMemo<LibraryCard[]>(() => {
  const snapById = snapshotMap();
  const seen = new Set<string>();
  const out: LibraryCard[] = [];

  for (const local of libraries()) {
    seen.add(local.id);
    const online = snapById.get(local.id);
    if (!online) {
      out.push(local);
      continue;
    }
    const mergedTags = Array.from(new Set([...(local.tags ?? []), ...(online.tags ?? [])]));
    const regUrls = new Map((online.registries ?? []).map((r) => [r.registry, r.url]));
    const mergedRegs = (local.registries ?? []).map((r) => ({
      ...r,
      url: r.url || regUrls.get(r.registry),
    }));
    const mergedCols = Array.from(new Set([...(local.collections ?? []), ...(online.collections ?? [])]));
    out.push({
      ...local,
      kind: online.kind ?? local.kind,
      icon: online.icon || local.icon,
      preview: online.preview ?? local.preview ?? null,
      rating: online.rating ?? local.rating ?? null,
      publisher: online.publisher ?? local.publisher ?? null,
      latestVersion: online.latestVersion || local.latestVersion,
      latestPublishedAt: online.latestPublishedAt || local.latestPublishedAt,
      license: online.license || local.license,
      featured: online.featured ?? local.featured,
      collections: mergedCols,
      tags: mergedTags,
      registries: mergedRegs.length > 0 ? mergedRegs : (online.registries ?? []),
      saved: local.saved,
      snapshotOnly: false,
    });
  }

  for (const online of snapshot()?.libraries ?? []) {
    if (seen.has(online.id)) continue;
    out.push({
      id: online.id,
      name: online.name,
      summary: online.summary,
      ecosystem: online.ecosystem,
      kind: online.kind,
      icon: online.icon || "",
      preview: online.preview ?? null,
      rating: online.rating ?? null,
      publisher: online.publisher ?? null,
      latestVersion: online.latestVersion,
      latestPublishedAt: online.latestPublishedAt,
      license: online.license,
      featured: online.featured,
      collections: online.collections ?? [],
      tags: online.tags ?? [],
      registries: (online.registries ?? []).map((r) => ({ registry: r.registry, name: r.name, url: r.url })),
      saved: false,
      snapshotOnly: true,
    });
  }

  return out;
});

/** Local ecosystems plus any snapshot-only ecosystems, with counts updated for mergedLibraries(). */
export const mergedEcosystems = createMemo<EcosystemInfo[]>(() => {
  const libs = mergedLibraries();
  const byId = new Map<string, EcosystemInfo>();
  const order: string[] = [];

  for (const e of ecosystems()) {
    byId.set(e.id, {
      ...e,
      collections: (e.collections ?? []).map((c) => ({ ...c })),
    });
    order.push(e.id);
  }
  for (const e of snapshot()?.ecosystems ?? []) {
    if (byId.has(e.id)) {
      const existing = byId.get(e.id)!;
      const colIds = new Set(existing.collections.map((c) => c.id));
      for (const c of e.collections ?? []) {
        if (!colIds.has(c.id)) {
          existing.collections.push({ ...c });
          colIds.add(c.id);
        }
      }
      continue;
    }
    byId.set(e.id, {
      ...e,
      collections: (e.collections ?? []).map((c) => ({ ...c })),
    });
    order.push(e.id);
  }

  // Recompute counts from mergedLibraries so sidebar numbers match visible shelves.
  if (libs.length > 0) {
    for (const id of order) {
      const eco = byId.get(id)!;
      const ecoLibs = libs.filter((l) => l.ecosystem === id);
      eco.libraries = ecoLibs.length;
      eco.collections = eco.collections.map((c) => ({
        ...c,
        libraries: ecoLibs.filter((l) => l.collections.includes(c.id)).length,
      }));
    }
  }

  return order.map((id) => byId.get(id)!);
});

/** Bumped after a write (save, sync) or explicit refresh. */
const [version, setVersion] = createSignal(0);
export { version };

let inflightBootstrap: Promise<void> | null = null;
let inflightSnapshot: Promise<void> | null = null;

export async function refreshSnapshot(): Promise<void> {
  if (inflightSnapshot) return inflightSnapshot;
  inflightSnapshot = (async () => {
    try {
      const snap = await api.catalogSnapshot();
      if (Array.isArray(snap?.libraries)) {
        setSnapshot(snap);
        setSnapshotSource("live");
        writeSnapshotCache(snap);
        if (catalogSource() === "empty" && snap.libraries.length > 0) {
          setCatalogSource("cache");
        }
      }
    } catch {
      // Online snapshot enrichment is optional; keep cached snapshot or local catalog silently.
      if (snapshotSource() === "live") {
        setSnapshotSource(snapshot()?.libraries?.length ? "cache" : "empty");
      }
    } finally {
      inflightSnapshot = null;
    }
  })();
  return inflightSnapshot;
}

export async function refreshBootstrap(opts?: { ensure?: boolean }): Promise<void> {
  if (inflightBootstrap) return inflightBootstrap;
  void refreshSnapshot();
  inflightBootstrap = (async () => {
    try {
      if (opts?.ensure) {
        const status = await api.ensureEngine();
        if (!status.running) {
          setEngineError(status.error || "The Library Toolbox engine is not running.");
          if (catalogSource() === "live") setCatalogSource(libraries().length > 0 ? "cache" : "empty");
          return;
        }
      }
      const data = await api.bootstrap();
      setEngineInfo(data.engine);
      setEcosystems(data.ecosystems);
      setLibraries(data.libraries);
      setEngineError("");
      setCatalogSource("live");
      writeCache(data.ecosystems, data.libraries, libraryDetails());
    } catch (e) {
      setEngineError(String(e));
      if (catalogSource() === "live") {
        setCatalogSource(libraries().length > 0 ? "cache" : "empty");
      }
    } finally {
      setBootstrapping(false);
      inflightBootstrap = null;
    }
  })();
  return inflightBootstrap;
}

export async function loadLibraryDetail(id: string): Promise<LibraryDetail> {
  try {
    const detail = await api.library(id);
    const next = { ...libraryDetails(), [id]: detail };
    setLibraryDetails(next);
    setEngineError("");
    if (libraries().length > 0) writeCache(ecosystems(), libraries(), next);
    return detail;
  } catch (e) {
    setEngineError(String(e));
    const cached = libraryDetails()[id];
    if (cached) return cached;
    throw e;
  }
}

export async function toggleSaved(id: string, saved: boolean) {
  const target = !saved;
  const prevLibs = libraries();
  const prevDetails = libraryDetails();

  const updatedLibs = prevLibs.map((l) => (l.id === id ? { ...l, saved: target } : l));
  const updatedDetails = prevDetails[id] ? { ...prevDetails, [id]: { ...prevDetails[id], saved: target } } : prevDetails;
  setLibraries(updatedLibs);
  setLibraryDetails(updatedDetails);
  try {
    await (saved ? api.unsave(id) : api.save(id));
    setEngineError("");
    writeCache(ecosystems(), updatedLibs, updatedDetails);
    setVersion((v) => v + 1);
  } catch (e) {
    setLibraries(prevLibs);
    setLibraryDetails(prevDetails);
    setEngineError(String(e));
  }
}

export async function syncCatalog() {
  try {
    await api.sync();
    await Promise.all([refreshBootstrap(), refreshSnapshot()]);
    setVersion((v) => v + 1);
  } catch (e) {
    setEngineError(String(e));
  }
}
