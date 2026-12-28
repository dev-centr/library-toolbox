import { createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";

import type { LibraryRating, PublisherSummary, ScreenshotItem } from "~/api";
import { ratingSummaryTitle, resolveCatalogUrl, tierLabel } from "~/lib/catalog-helpers";
import { cn } from "~/lib/utils";
import { Button } from "./ui/button";

const STAR_PATH =
  "M9 1.2l2.35 4.76 5.25.76-3.8 3.7.9 5.23L9 13.18l-4.7 2.47.9-5.23-3.8-3.7 5.25-.76L9 1.2z";
const STAR_OFFSETS = [0, 20, 40, 60, 80];

export const EmptyIconX: Component = () => (
  <svg class="lib-icon-x" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" />
  </svg>
);

export const LibraryIcon: Component<{ icon?: string; size: "card" | "detail" }> = (props) => {
  const [failed, setFailed] = createSignal(false);
  const src = () => resolveCatalogUrl(props.icon);
  const px = () => (props.size === "detail" ? 56 : 40);
  return (
    <Show
      when={src() && !failed()}
      fallback={
        <span
          class={cn(
            "lib-icon lib-icon-empty flex shrink-0 items-center justify-center rounded-md",
            props.size === "detail" ? "size-14" : "size-10",
          )}
          aria-hidden="true"
          title="No icon yet"
        >
          <EmptyIconX />
        </span>
      }
    >
      <span
        class={cn(
          "lib-icon flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background",
          props.size === "detail" ? "size-14 p-1.5" : "size-10 p-1",
        )}
      >
        <img
          src={src()}
          alt=""
          width={px()}
          height={px()}
          loading={props.size === "card" ? "lazy" : undefined}
          decoding="async"
          class="size-full object-contain"
          onError={() => setFailed(true)}
        />
      </span>
    </Show>
  );
};

export const PublisherBadge: Component<{
  publisher?: PublisherSummary | null;
  onSelect?: (id: string) => void;
}> = (props) => {
  const [failed, setFailed] = createSignal(false);
  const iconUrl = () => resolveCatalogUrl(props.publisher?.iconUrl);
  const title = () => {
    const p = props.publisher;
    if (!p) return "";
    return p.identityVerified ? `Published by ${p.name} (Identity verified)` : `Published by ${p.name}`;
  };
  return (
    <Show when={props.publisher && iconUrl() && !failed()}>
      <button
        type="button"
        class={cn(
          "org-badge flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background transition hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          props.publisher?.identityVerified && "ring-1 ring-emerald-500/50",
        )}
        title={title()}
        aria-label={title()}
        onClick={(e) => {
          e.stopPropagation();
          if (props.publisher && props.onSelect) props.onSelect(props.publisher.id);
        }}
      >
        <img
          src={iconUrl()}
          alt=""
          width={24}
          height={24}
          loading="lazy"
          decoding="async"
          class="size-full object-cover"
          onError={() => setFailed(true)}
        />
      </button>
    </Show>
  );
};

export const StarsSvg: Component<{ score: number; uid: string; size?: "sm" | "md" }> = (props) => {
  const clamped = () => Math.min(5, Math.max(0, Number.isFinite(props.score) ? props.score : 0));
  const fillW = () => ((clamped() / 5) * 100).toFixed(1);
  const clipId = () => `sc-${props.uid.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const w = () => (props.size === "md" ? 105 : 80);
  const h = () => (props.size === "md" ? 19 : 14);
  return (
    <svg
      class={cn("stars-svg", props.size === "md" ? "stars-md" : "stars-sm")}
      viewBox="0 0 98 18"
      width={w()}
      height={h()}
      role="img"
      aria-label={`${clamped().toFixed(1)} out of 5 stars`}
    >
      <defs>
        <clipPath id={clipId()}>
          <rect x="0" y="0" width={fillW()} height="18" />
        </clipPath>
      </defs>
      <g class="stars-track">
        <For each={STAR_OFFSETS}>
          {(x) => <path transform={x === 0 ? undefined : `translate(${x} 0)`} d={STAR_PATH} />}
        </For>
      </g>
      <g class="stars-fill" clip-path={`url(#${clipId()})`}>
        <For each={STAR_OFFSETS}>
          {(x) => <path transform={x === 0 ? undefined : `translate(${x} 0)`} d={STAR_PATH} />}
        </For>
      </g>
    </svg>
  );
};

export const TierPill: Component<{ tier?: "rising" | "solid" | null }> = (props) => (
  <Show when={props.tier}>
    <span class={cn("tier-pill", props.tier === "rising" ? "tier-rising" : "tier-solid")}>
      {tierLabel(props.tier)}
    </span>
  </Show>
);

export const RatingRow: Component<{ rating?: LibraryRating | null; uid: string }> = (props) => (
  <Show when={props.rating}>
    {(r) => (
      <div class="flex items-center gap-1.5 text-xs" title={ratingSummaryTitle(r())}>
        <StarsSvg score={r().overall} uid={`card-${props.uid}`} size="sm" />
        <span class="font-semibold tabular-nums text-foreground">{r().overall.toFixed(1)}</span>
        <TierPill tier={r().tier} />
      </div>
    )}
  </Show>
);

export const RatingPanel: Component<{ rating?: LibraryRating | null; uid: string }> = (props) => (
  <Show when={props.rating}>
    {(r) => (
      <section class="rounded-lg border bg-card p-4" aria-labelledby="rating-h">
        <div class="flex items-center justify-between gap-2">
          <h2 id="rating-h" class="text-sm font-semibold">Rating</h2>
          <TierPill tier={r().tier} />
        </div>
        <div class="mt-2 flex items-center gap-2.5">
          <StarsSvg score={r().overall} uid={`detail-${props.uid}`} size="md" />
          <span class="flex items-baseline gap-1">
            <span class="text-2xl font-bold leading-none tabular-nums">{r().overall.toFixed(1)}</span>
            <span class="text-xs text-muted-foreground">/ 5</span>
          </span>
        </div>
        <div class="mt-3 flex flex-col gap-2">
          <For each={r().axes ?? []}>
            {(a) => (
              <div class="flex flex-col gap-1">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-muted-foreground">{a.label}</span>
                  <strong class="font-semibold tabular-nums">{a.score.toFixed(1)}</strong>
                </div>
                <meter
                  class="axis-meter"
                  min="0"
                  max="5"
                  low="3"
                  high="4.3"
                  optimum="5"
                  value={a.score.toFixed(1)}
                >
                  {a.score.toFixed(1)} out of 5
                </meter>
              </div>
            )}
          </For>
        </div>
      </section>
    )}
  </Show>
);

export const ScreenshotGallery: Component<{
  screenshots: ScreenshotItem[];
  libraryName: string;
  onOpenExternal: (url: string) => void;
}> = (props) => {
  let dialogRef: HTMLDialogElement | undefined;
  const [idx, setIdx] = createSignal(0);

  const current = () => props.screenshots[idx()] ?? props.screenshots[0];
  const isSingle = () => props.screenshots.length === 1;

  const openShot = (i: number) => {
    setIdx(i);
    if (dialogRef && typeof dialogRef.showModal === "function") {
      dialogRef.showModal();
    } else {
      const s = props.screenshots[i];
      if (s) props.onOpenExternal(resolveCatalogUrl(s.url));
    }
  };

  const step = (delta: number) => {
    const len = props.screenshots.length;
    if (len < 2) return;
    setIdx((cur) => (cur + delta + len) % len);
  };

  return (
    <Show when={props.screenshots.length > 0}>
      <section class="flex flex-col gap-2.5" aria-labelledby="shots-h">
        <h2 id="shots-h" class="text-base font-semibold">Screenshots</h2>
        <div class={cn("grid gap-3", isSingle() ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
          <For each={props.screenshots}>
            {(shot, i) => {
              const url = () => resolveCatalogUrl(shot.thumbUrl || shot.url);
              const alt = () => shot.alt || shot.label || `${props.libraryName} screenshot`;
              return (
                <figure class="flex flex-col gap-1.5 overflow-hidden rounded-lg border bg-card">
                  <button
                    type="button"
                    class="block w-full overflow-hidden bg-muted text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => openShot(i())}
                    title="Inspect screenshot"
                  >
                    <img
                      src={url()}
                      alt={alt()}
                      loading="lazy"
                      decoding="async"
                      class={cn("w-full object-contain", isSingle() ? "max-h-96" : "max-h-56")}
                    />
                  </button>
                  <Show when={shot.label}>
                    <figcaption class="px-3 pb-2 text-xs text-muted-foreground">{shot.label}</figcaption>
                  </Show>
                </figure>
              );
            }}
          </For>
        </div>

        <dialog
          ref={dialogRef}
          class="shot-lightbox"
          aria-label="Screenshot viewer"
          onClick={(e) => {
            if (e.target === dialogRef) dialogRef?.close();
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") step(-1);
            else if (e.key === "ArrowRight") step(1);
          }}
        >
          <Show when={current()}>
            {(shot) => {
              const fullUrl = () => resolveCatalogUrl(shot().url);
              return (
                <>
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-2.5">
                    <span class="min-w-0 truncate text-sm font-medium">
                      {shot().label || props.libraryName}
                      <Show when={!isSingle()}>
                        <span class="ml-1.5 text-muted-foreground">
                          ({idx() + 1}/{props.screenshots.length})
                        </span>
                      </Show>
                    </span>
                    <div class="flex items-center gap-1.5">
                      <Show when={!isSingle()}>
                        <Button variant="outline" size="xs" onClick={() => step(-1)}>Prev</Button>
                        <Button variant="outline" size="xs" onClick={() => step(1)}>Next</Button>
                      </Show>
                      <Button variant="outline" size="xs" onClick={() => props.onOpenExternal(fullUrl())}>
                        Open image
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => dialogRef?.close()}>
                        Close
                      </Button>
                    </div>
                  </div>
                  <div class="flex max-h-[82vh] items-center justify-center overflow-auto bg-background p-4">
                    <img
                      src={fullUrl()}
                      alt={shot().alt || shot().label || props.libraryName}
                      class="max-h-[76vh] max-w-full rounded-sm object-contain"
                    />
                  </div>
                </>
              );
            }}
          </Show>
        </dialog>
      </section>
    </Show>
  );
};
