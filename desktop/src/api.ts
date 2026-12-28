// Thin wrappers over the Rust commands. The Rust side talks to the engine's loopback HTTP API
// (http://127.0.0.1:17380/v1/) with the X-LibToolbox-Client header, so the webview needs neither
// CORS nor an allow-listed Origin. The contract is docs/modules/ROOT/pages/api-v1.adoc.
import { invoke } from "@tauri-apps/api/core";

export interface CardPreviewVariant {
  url: string;
  width: number;
  height?: number;
}

export interface CardPreview {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
  variants?: CardPreviewVariant[];
}

export type RatingTier = "rising" | "solid";

export interface RatingAxis {
  key: string;
  label: string;
  score: number;
}

export interface LibraryRating {
  overall: number;
  tier?: RatingTier | null;
  axes: RatingAxis[];
  scores?: { completeness: number; modernity: number; maintenance: number };
}

export interface PublisherSummary {
  id: string;
  name: string;
  url: string;
  iconUrl: string;
  iconSourceKind?: string;
  iconSourceUrl?: string;
  identityVerified: boolean;
}

export interface ScreenshotItem {
  url: string;
  thumbUrl?: string;
  label?: string;
  alt?: string;
}

export interface ReadmeVariantMeta {
  path: string;
  format: "markdown" | "asciidoc" | "text" | string;
  displayName: string;
  locale: string;
  isDefault: boolean;
  rtl: boolean;
  sourceUrl: string;
}

export interface ReadmeResponse {
  libraryId: string;
  requested: string | null;
  resolved: ReadmeVariantMeta;
  matchedRequested: boolean;
  content: string;
  available: ReadmeVariantMeta[];
}

export type CatalogSortMode = "featured" | "rating" | "rising" | "solid" | "recent";

export interface RegistryCard {
  registry: string;
  name: string;
  url?: string;
}

export interface LibraryCard {
  id: string;
  name: string;
  summary: string;
  ecosystem: string;
  kind?: string;
  icon: string;
  preview?: CardPreview | null;
  rating?: LibraryRating | null;
  publisher?: PublisherSummary | null;
  latestVersion?: string;
  latestPublishedAt?: string;
  license?: string;
  featured?: boolean;
  collections: string[];
  tags: string[];
  registries: RegistryCard[];
  saved: boolean;
  snapshotOnly?: boolean;
}

export interface Link {
  label: string;
  url: string;
}

export interface RegistryDetail {
  registry: string;
  name: string;
  version: string;
  install: Record<string, string>;
}

export interface RelatedLibrary {
  id: string;
  name: string;
  relation: string;
  note: string;
  known: boolean;
}

export interface LibraryDetail extends Omit<LibraryCard, "registries"> {
  description: string;
  repo: string;
  homepage: string;
  license: string;
  packagehubUrl: string;
  provider: string;
  registries: RegistryDetail[];
  demos: Link[];
  screenshots: Link[];
  examples: Link[];
  related: RelatedLibrary[];
  demoRun: DemoRunInfo | null;
  demoView: DemoViewInfo | null;
}

export interface DemoViewInfo {
  ecosystem: string;
  available: boolean;
  reason: string;
}

export interface ViewTheme {
  id: string;
  name: string;
  mode: string;
  source: string;
  files: string[];
}

export interface DemoViewState {
  id: string;
  status: string;
  message: string;
  ecosystem: string;
  port: number;
  url: string;
  sandbox: string;
  fetched: boolean;
  theme: string;
  renders: number;
  themesFrom: string;
  shippedLayout: boolean;
  layoutNote: string;
  components: number;
  themes: ViewTheme[];
  log: string[];
}

export interface DemoViewPlan {
  id: string;
  available: boolean;
  reason: string;
  ecosystem: string;
  sandbox: string;
  fetched: boolean;
  steps: DemoStep[];
  note: string;
  state: DemoViewState;
}

export interface StyleFile {
  path: string;
  text: string;
  language: string;
  edited: boolean;
}

export interface ViewComponent {
  name: string;
  tag: string;
  props: number;
  renderable: boolean;
}

export interface DemoRunInfo {
  kind: string;
  fetch: string;
  runnable: boolean;
  reason: string;
}

export interface DemoStep {
  cwd: string;
  command: string;
}

export interface DemoPlan {
  id: string;
  available: boolean;
  reason: string;
  sandbox: string;
  fetched: boolean;
  steps: DemoStep[];
  note: string;
  state: DemoState;
}

export interface DemoState {
  id: string;
  status: "idle" | "fetching" | "installing" | "starting" | "running" | "failed" | "stopped";
  message: string;
  port: number;
  url: string;
  sandbox: string;
  fetched: boolean;
  startedAt?: string;
  log: string[];
}

export interface CollectionInfo {
  id: string;
  ecosystem: string;
  name: string;
  summary: string;
  libraries: number;
}

export interface EcosystemInfo {
  id: string;
  name: string;
  summary: string;
  libraries: number;
  collections: CollectionInfo[];
}

export interface EngineInfo {
  schema: string;
  name: string;
  version: string;
  pid: number;
  port: number;
  stateDir: string;
  libraries: number;
  warnings: string[];
  providers: { id: string; libraries: number }[];
}

export interface EngineStatus {
  running: boolean;
  started: boolean;
  path: string | null;
  info: EngineInfo | null;
  error: string | null;
}

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  notesUrl: string | null;
  installChannel: string;
  message: string;
}

/** A library from the PackageHub catalog API (opened through a libtoolbox:// link or snapshot). */
export interface CatalogLibrary {
  id: string;
  name: string;
  summary: string;
  description: string;
  ecosystem: string;
  kind?: string;
  icon?: string;
  preview?: CardPreview | null;
  rating?: LibraryRating | null;
  publisher?: PublisherSummary | null;
  featured?: boolean;
  collections?: string[];
  license: string;
  repo: string;
  homepage: string;
  packagehubUrl: string;
  latestVersion: string;
  latestPublishedAt: string;
  tags: string[];
  registries: { registry: string; name: string; url?: string }[];
  screenshots?: ScreenshotItem[];
  demos?: Link[];
  examples?: Link[];
  related?: RelatedLibrary[];
  readmes?: ReadmeVariantMeta[];
  download: { url: string; kind: string; label: string } | null;
  versions: { version: string; publishedAt?: string; download?: string }[];
  install: { manager: string; command: string }[];
  facts: { sources?: string[]; fetchedAt?: string; defaultBranch?: string; [key: string]: unknown };
}

export interface CatalogSnapshot {
  schema?: string;
  revision?: string;
  updatedAt?: string;
  ecosystems?: EcosystemInfo[];
  publishers?: PublisherSummary[];
  libraries: CatalogLibrary[];
}

export interface DeepLinkEvent {
  url: string;
  link: { ecosystem: string; id: string; version: string | null } | null;
  error: string | null;
}

export interface AppInfo {
  version: string;
  buildId: string;
}

export interface BootstrapPayload {
  engine: EngineInfo;
  ecosystems: EcosystemInfo[];
  libraries: LibraryCard[];
  savedIds: string[];
}

function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  return invoke<T>("api", { method, path, body: body ?? null });
}

const q = encodeURIComponent;

export const api = {
  ensureEngine: () => invoke<EngineStatus>("engine_ensure"),
  engine: () => call<EngineInfo>("GET", "/v1/engine"),
  bootstrap: () => call<BootstrapPayload>("GET", "/v1/bootstrap"),
  ecosystems: () => call<{ ecosystems: EcosystemInfo[] }>("GET", "/v1/ecosystems"),
  libraries: (p: { ecosystem?: string; collection?: string; q?: string; saved?: boolean }) =>
    call<{ libraries: LibraryCard[] }>(
      "GET",
      `/v1/libraries?ecosystem=${q(p.ecosystem ?? "")}&collection=${q(p.collection ?? "")}&q=${q(p.q ?? "")}${
        p.saved ? "&saved=true" : ""
      }`,
    ),
  library: (id: string) => call<LibraryDetail>("GET", `/v1/libraries/${q(id)}`),
  save: (id: string) => call<{ saved: boolean }>("POST", `/v1/libraries/${q(id)}/save`, {}),
  unsave: (id: string) => call<{ saved: boolean }>("POST", `/v1/libraries/${q(id)}/unsave`, {}),
  sync: () => call<EngineInfo>("POST", "/v1/sync", {}),
  demoPlan: (id: string) => call<DemoPlan>("GET", `/v1/libraries/${q(id)}/demo`),
  demoStatus: (id: string) => call<DemoState>("GET", `/v1/demos/${q(id)}/status`),
  demoStart: (id: string) => call<DemoState>("POST", `/v1/libraries/${q(id)}/demo-start`, { confirm: true }),
  demoStop: (id: string) => call<DemoState>("POST", `/v1/demos/${q(id)}/stop`, {}),
  demoClean: (id: string) => call<DemoState>("POST", `/v1/demos/${q(id)}/cleanup`, { confirm: true }),
  viewPlan: (id: string) => call<DemoViewPlan>("GET", "/v1/libraries/" + q(id) + "/demo-view"),
  viewStatus: (id: string) => call<DemoViewState>("GET", "/v1/demo-views/" + q(id) + "/status"),
  viewStart: (id: string) => call<DemoViewState>("POST", "/v1/libraries/" + q(id) + "/demo-view-start", { confirm: true }),
  viewStop: (id: string) => call<DemoViewState>("POST", "/v1/demo-views/" + q(id) + "/stop", {}),
  viewClean: (id: string) => call<DemoViewState>("POST", "/v1/demo-views/" + q(id) + "/cleanup", { confirm: true }),
  viewTheme: (id: string, theme: string) => call<DemoViewState>("POST", "/v1/demo-views/" + q(id) + "/theme", { theme }),
  viewStyle: (id: string, file: string, text: string, revert: boolean) =>
    call<DemoViewState>("POST", "/v1/demo-views/" + q(id) + "/style", { file, text, revert }),
  viewStyles: (id: string, theme: string) =>
    call<{ theme: string; files: StyleFile[] }>("GET", "/v1/demo-views/" + q(id) + "/styles?theme=" + q(theme)),
  viewRender: (id: string) => call<{ png: string; theme: string; renders: number }>("GET", "/v1/demo-views/" + q(id) + "/render"),
  viewManifest: (id: string) => call<{ kdl: string; components: ViewComponent[] }>("GET", "/v1/demo-views/" + q(id) + "/manifest"),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  appInfo: () => invoke<AppInfo>("app_info"),
  catalogLibrary: (id: string) => invoke<CatalogLibrary>("catalog_library", { id }),
  catalogSnapshot: () => invoke<CatalogSnapshot>("catalog_snapshot"),
  catalogReadme: (id: string, lang?: string) =>
    invoke<ReadmeResponse>("catalog_readme", { id, lang: lang || null }),
  deepLinkTake: () => invoke<DeepLinkEvent | null>("deep_link_take"),
  checkUpdate: () => invoke<UpdateStatus>("update_check"),
};