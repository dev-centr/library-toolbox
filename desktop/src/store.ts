// View and catalog state for the single window. Client-only app: module scope is fine here.
import { createSignal } from "solid-js";

import { api, type EcosystemInfo, type EngineInfo, type LibraryCard, type LibraryDetail } from "./api";

export type View =
  | { kind: "shelf" }
  | { kind: "saved" }
  | { kind: "library"; id: string }
  | { kind: "catalog"; id: string; ecosystem: string; version?: string }
  | { kind: "link-error"; url: string; message: string }
  | { kind: "help" }
  | { kind: "about" };

const CACHE_KEY = "lt.catalogCache.v1";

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

const initialCache = readCache();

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
export { ecosystem, setEcosystem, collection, setCollection, query, setQuery };

const [ecosystems, setEcosystems] = createSignal<EcosystemInfo[]>(initialCache?.ecosystems ?? []);
const [libraries, setLibraries] = createSignal<LibraryCard[]>(initialCache?.libraries ?? []);
const [libraryDetails, setLibraryDetails] = createSignal<Record<string, LibraryDetail>>(initialCache?.details ?? {});
const [engineInfo, setEngineInfo] = createSignal<EngineInfo | null>(null);
const [engineError, setEngineError] = createSignal("");
const [catalogSource, setCatalogSource] = createSignal<"live" | "cache" | "empty">(
  initialCache && initialCache.libraries.length > 0 ? "cache" : "empty",
);
const [bootstrapping, setBootstrapping] = createSignal(true);
export {
  ecosystems,
  libraries,
  libraryDetails,
  engineInfo,
  engineError,
  catalogSource,
  bootstrapping,
};

/** Bumped after a write (save, sync) or explicit refresh. */
const [version, setVersion] = createSignal(0);
export { version };

let inflightBootstrap: Promise<void> | null = null;

export async function refreshBootstrap(opts?: { ensure?: boolean }): Promise<void> {
  if (inflightBootstrap) return inflightBootstrap;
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
    await refreshBootstrap();
    setVersion((v) => v + 1);
  } catch (e) {
    setEngineError(String(e));
  }
}