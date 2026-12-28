import { createMemo, For, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type LibraryCard } from "~/api";
import {
  formatEcosystemName,
  isVisualKind,
  resolveCatalogUrl,
  SORT_OPTIONS,
} from "~/lib/catalog-helpers";
import { cn } from "~/lib/utils";
import {
  bootstrapping,
  clearCatalogFilters,
  collection,
  ecosystem,
  go,
  mergedEcosystems,
  mergedLibraries,
  publisherFilter,
  query,
  setCollection,
  setEcosystem,
  setPublisherFilter,
  setSortMode,
  setTagFilter,
  sortMode,
  tagFilter,
  toggleSaved,
} from "~/store";
import { LibraryIcon, PublisherBadge, RatingRow } from "./CatalogVisuals";
import { StarIcon } from "./Icons";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

function openLibraryCard(lib: LibraryCard) {
  if (lib.snapshotOnly) {
    go({ kind: "catalog", id: lib.id, ecosystem: lib.ecosystem });
  } else {
    go({ kind: "library", id: lib.id });
  }
}

export const LibraryTile: Component<{ lib: LibraryCard; ecoLabel: string }> = (props) => {
  const showPreview = () => isVisualKind(props.lib.kind) && Boolean(props.lib.preview?.url);
  const previewSrc = () => resolveCatalogUrl(props.lib.preview?.url);
  const previewSrcset = () => {
    const vars = props.lib.preview?.variants;
    if (!vars?.length) return undefined;
    return vars.map((v) => `${resolveCatalogUrl(v.url)} ${v.width}w`).join(", ");
  };

  return (
    <article
      class={cn(
        "flex flex-col gap-2.5 rounded-lg border bg-card p-3.5 transition-shadow hover:shadow-lift",
        props.lib.featured && "border-primary/40",
      )}
    >
      <div class="flex items-start gap-2.5">
        <LibraryIcon icon={props.lib.icon} size="card" />
        <div class="min-w-0 flex-1">
          <div class="flex items-start justify-between gap-2">
            <h3 class="min-w-0 flex-1 text-sm font-semibold leading-snug">
              <button
                type="button"
                class="rounded-sm text-left hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => openLibraryCard(props.lib)}
              >
                {props.lib.name}
              </button>
            </h3>
            <div class="flex shrink-0 items-center gap-1">
              <PublisherBadge
                publisher={props.lib.publisher}
                onSelect={(pid) => {
                  setPublisherFilter(pid);
                  setEcosystem("");
                  setCollection("");
                }}
              />
              <Show when={!props.lib.snapshotOnly}>
                <Button
                  variant="quiet"
                  size="icon"
                  class="size-6"
                  aria-label={
                    props.lib.saved
                      ? `Remove ${props.lib.name} from My toolbox`
                      : `Add ${props.lib.name} to My toolbox`
                  }
                  aria-pressed={props.lib.saved ? "true" : "false"}
                  onClick={() => toggleSaved(props.lib.id, props.lib.saved)}
                >
                  <StarIcon filled={props.lib.saved} />
                </Button>
              </Show>
            </div>
          </div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{props.ecoLabel}</span>
            <Show when={props.lib.latestVersion}>
              <span class="font-mono">v{props.lib.latestVersion}</span>
            </Show>
            <Show when={props.lib.license}>
              <span class="max-w-[10rem] truncate" title={props.lib.license}>
                {props.lib.license}
              </span>
            </Show>
          </div>
        </div>
      </div>

      <RatingRow rating={props.lib.rating} uid={props.lib.id} />

      <Show
        when={showPreview()}
        fallback={<p class="line-clamp-3 text-sm leading-snug text-muted-foreground">{props.lib.summary}</p>}
      >
        <button
          type="button"
          class="group block aspect-[16/10] w-full overflow-hidden rounded-md border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${props.lib.name} screenshot preview`}
          onClick={() => openLibraryCard(props.lib)}
        >
          <img
            src={previewSrc()}
            srcset={previewSrcset()}
            sizes="(max-width: 900px) 100vw, 320px"
            alt={props.lib.preview?.alt || `${props.lib.name} preview`}
            width={props.lib.preview?.width}
            height={props.lib.preview?.height}
            loading="lazy"
            decoding="async"
            class="size-full object-cover object-top transition-transform group-hover:scale-[1.02]"
          />
        </button>
      </Show>

      <div class="mt-auto flex min-h-11 items-end justify-between gap-2 pt-1">
        <div class="flex min-w-0 flex-wrap gap-1">
          <For each={props.lib.tags.slice(0, 4)}>
            {(t) =>
              t === "oss" ? (
                <button
                  type="button"
                  class="tag-oss"
                  title="Open-source software"
                  onClick={() => setTagFilter(tagFilter() === t ? "" : t)}
                >
                  OSS
                </button>
              ) : (
                <button
                  type="button"
                  class={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:border-ring",
                    tagFilter() === t ? "border-primary bg-accent text-accent-foreground" : "text-muted-foreground",
                  )}
                  onClick={() => setTagFilter(tagFilter() === t ? "" : t)}
                >
                  {t}
                </button>
              )
            }
          </For>
        </div>
        <Show when={props.lib.featured}>
          <Badge variant="subtle" class="shrink-0 text-[10px]">Featured</Badge>
        </Show>
      </div>
    </article>
  );
};

function matchesQuery(lib: LibraryCard, q: string): boolean {
  if (!q) return true;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [
    lib.name,
    lib.id,
    lib.summary,
    lib.ecosystem,
    lib.license ?? "",
    lib.publisher?.name ?? "",
    ...(lib.tags ?? []),
    ...(lib.registries ?? []).map((r) => `${r.registry} ${r.name}`),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

function sortLibraries(list: LibraryCard[], mode: string): LibraryCard[] {
  const copy = [...list];
  const score = (l: LibraryCard) => l.rating?.overall ?? -1;
  const tier = (l: LibraryCard) => l.rating?.tier ?? "";
  copy.sort((a, b) => {
    switch (mode) {
      case "rating": {
        if (score(a) !== score(b)) return score(b) - score(a);
        return a.name.localeCompare(b.name);
      }
      case "rising": {
        const ta = tier(a) === "rising", tb = tier(b) === "rising";
        if (ta !== tb) return ta ? -1 : 1;
        if (score(a) !== score(b)) return score(b) - score(a);
        return a.name.localeCompare(b.name);
      }
      case "solid": {
        const ta = tier(a) === "solid", tb = tier(b) === "solid";
        if (ta !== tb) return ta ? -1 : 1;
        if (score(a) !== score(b)) return score(b) - score(a);
        return a.name.localeCompare(b.name);
      }
      case "recent": {
        const da = a.latestPublishedAt ?? "", db = b.latestPublishedAt ?? "";
        if (da !== db) return db.localeCompare(da);
        return a.name.localeCompare(b.name);
      }
      default: {
        const fa = Boolean(a.featured), fb = Boolean(b.featured);
        if (fa !== fb) return fa ? -1 : 1;
        if (score(a) !== score(b)) return score(b) - score(a);
        return a.name.localeCompare(b.name);
      }
    }
  });
  return copy;
}

/** The card grid for the chosen ecosystem, shelf, tag, publisher, sort mode, and search box. */
export const Shelf: Component<{ savedOnly?: boolean }> = (props) => {
  const visible = createMemo(() => {
    const q = query().trim();
    const tag = tagFilter();
    const pub = publisherFilter();
    const globalFilter = Boolean(q || tag || pub || props.savedOnly);
    const eco = globalFilter ? "" : ecosystem() || mergedEcosystems()[0]?.id || "";
    const col = globalFilter ? "" : collection();

    const filtered = mergedLibraries().filter((lib) => {
      if (props.savedOnly && !lib.saved) return false;
      if (eco && lib.ecosystem !== eco) return false;
      if (col && !lib.collections.includes(col)) return false;
      if (tag && !lib.tags.includes(tag)) return false;
      if (pub && lib.publisher?.id !== pub) return false;
      return matchesQuery(lib, q);
    });
    return sortLibraries(filtered, sortMode());
  });

  const activePublisher = createMemo(() => {
    const pid = publisherFilter();
    if (!pid) return null;
    return (
      mergedLibraries().find((l) => l.publisher?.id === pid)?.publisher ?? {
        id: pid,
        name: pid,
        url: "",
        iconUrl: "",
        identityVerified: false,
      }
    );
  });

  const hasFilters = () =>
    Boolean(query().trim() || tagFilter() || publisherFilter() || sortMode() !== "featured");

  return (
    <>
      <Show when={activePublisher()}>
        {(pub) => (
          <div class="mb-3 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3.5 py-2.5">
            <Show when={pub().iconUrl}>
              <img
                src={resolveCatalogUrl(pub().iconUrl)}
                alt=""
                width={32}
                height={32}
                class="size-8 rounded-md border object-cover"
              />
            </Show>
            <div class="min-w-0 flex-1">
              <p class="flex items-center gap-2 text-sm font-semibold">
                <span>{pub().name}</span>
                <Show when={pub().identityVerified}>
                  <Badge variant="subtle" class="text-[10px]">Identity verified</Badge>
                </Show>
              </p>
              <Show when={pub().url}>
                <button
                  type="button"
                  class="text-xs text-link hover:underline"
                  onClick={() => api.openUrl(pub().url)}
                >
                  {pub().url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </button>
              </Show>
            </div>
            <Button variant="outline" size="xs" onClick={() => setPublisherFilter("")}>
              All publishers
            </Button>
          </div>
        )}
      </Show>

      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span class="font-medium text-foreground">
            {visible().length} {visible().length === 1 ? "library" : "libraries"}
          </span>
          <Show when={tagFilter()}>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-full border border-primary bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
              onClick={() => setTagFilter("")}
            >
              tag: {tagFilter()} ×
            </button>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <For each={SORT_OPTIONS}>
            {(opt) => (
              <button
                type="button"
                aria-pressed={sortMode() === opt.id ? "true" : "false"}
                class={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition",
                  sortMode() === opt.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-secondary",
                )}
                onClick={() => setSortMode(opt.id)}
              >
                {opt.label}
              </button>
            )}
          </For>
          <Show when={hasFilters()}>
            <Button variant="ghost" size="xs" onClick={clearCatalogFilters}>
              Clear filters
            </Button>
          </Show>
        </div>
      </div>

      <Show
        when={visible().length > 0}
        fallback={
          <p class="text-muted-foreground">
            {bootstrapping() && mergedLibraries().length === 0
              ? "Loading libraries..."
              : props.savedOnly
                ? "Nothing in My toolbox yet. Open a library and use the star to keep it here."
                : "No libraries match. Clear the search or pick another shelf."}
          </p>
        }
      >
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(18.5rem,1fr))] items-stretch gap-4">
          <For each={visible()}>
            {(lib) => (
              <li class="grid">
                <LibraryTile lib={lib} ecoLabel={formatEcosystemName(lib.ecosystem, mergedEcosystems())} />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  );
};
