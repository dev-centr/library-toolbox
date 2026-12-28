import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";

import type { ReadmeResponse, ReadmeVariantMeta } from "~/api";
import { detectForge, forgeDisplayName, type ForgeKind } from "~/lib/catalog-helpers";
import { renderReadmeDocument } from "~/lib/readme-render";
import { cn } from "~/lib/utils";

const ForgeIcon: Component<{ forge: ForgeKind }> = (props) => {
  const path = () => {
    switch (props.forge) {
      case "github":
        return "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z";
      case "gitlab":
        return "m15.97 9.058-.895-2.756L13.3.842a.37.37 0 0 0-.702 0L10.82 6.302H5.18L3.402.842a.37.37 0 0 0-.702 0L.925 6.302.03 9.058a.744.744 0 0 0 .27.832L8 15.487l7.7-5.597a.744.744 0 0 0 .27-.832Z";
      case "codeberg":
        return "M8 0a8 8 0 0 0-6.85 12.14L8 3.24l6.85 8.9A8 8 0 0 0 8 0Zm0 4.88 5.66 8.31A8 8 0 0 1 8 16a8 8 0 0 1-5.66-2.81L8 4.88Z";
      case "bitbucket":
        return "M.96 1.5a.49.49 0 0 0-.48.57l2.06 12.5a.67.67 0 0 0 .66.56h9.86a.49.49 0 0 0 .48-.41l2.06-12.65a.49.49 0 0 0-.48-.57H.96Zm8.66 8.97H6.44L5.58 5.95h4.88l-.84 4.52Z";
      default:
        return "M0 1.75A.75.75 0 0 1 .75 1h4.253c1.227 0 2.317.59 3 1.501A3.743 3.743 0 0 1 11.006 1h4.245a.75.75 0 0 1 .75.75v10.5a.75.75 0 0 1-.75.75h-4.507a2.25 2.25 0 0 0-1.591.659l-.622.621a.75.75 0 0 1-1.06 0l-.622-.621A2.25 2.25 0 0 0 5.258 13H.75a.75.75 0 0 1-.75-.75Zm7.251 10.324.004-5.073-.002-2.253A2.25 2.25 0 0 0 5.003 2.5H1.5v9h3.757a3.75 3.75 0 0 1 1.994.574ZM8.755 4.75l-.004 7.322a3.752 3.752 0 0 1 1.992-.572H14.5v-9h-3.495a2.25 2.25 0 0 0-2.25 2.25Z";
    }
  };
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" class="shrink-0" aria-hidden="true">
      <path fill="currentColor" d={path()} />
    </svg>
  );
};

function langParam(v: ReadmeVariantMeta): string {
  return v.locale || (v.isDefault ? "default" : v.path);
}

export const ReadmeViewer: Component<{
  libraryId: string;
  repoUrl: string;
  defaultBranch?: string;
  readmes?: ReadmeVariantMeta[];
  fetchReadme: (id: string, lang: string) => Promise<ReadmeResponse>;
  onOpenExternal: (url: string) => void;
}> = (props) => {
  const [selectedLang, setSelectedLang] = createSignal("");
  const [data, setData] = createSignal<ReadmeResponse | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");

  createEffect(
    () => [props.libraryId, selectedLang()] as const,
    ([id, lang]) => {
      if ((props.readmes?.length ?? 0) === 0 && !lang) {
        setData(null);
        setError("");
        return;
      }
      let cancelled = false;
      setLoading(true);
      setError("");
      props
        .fetchReadme(id, lang)
        .then((res) => {
          if (!cancelled) setData(res);
        })
        .catch((e) => {
          if (!cancelled) setError(String(e));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
  );

  // Reset selected language when switching libraries
  createEffect(
    () => props.libraryId,
    () => {
      setSelectedLang("");
    },
  );

  const rendered = createMemo(() => {
    const rm = data();
    if (!rm) return null;
    return renderReadmeDocument(rm.content, rm.resolved?.format ?? "markdown", {
      repoUrl: props.repoUrl,
      sourceUrl: rm.resolved?.sourceUrl,
      readmePath: rm.resolved?.path,
      defaultBranch: props.defaultBranch || "main",
    });
  });

  const available = () => data()?.available ?? props.readmes ?? [];
  const forge = () => detectForge(props.repoUrl, data()?.resolved?.sourceUrl ?? "");
  const forgeName = () => forgeDisplayName(forge());

  let outlineRef: HTMLDetailsElement | undefined;
  let bodyRef: HTMLDivElement | undefined;

  const handleBodyClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (!href) return;
    if (href.startsWith("#")) {
      e.preventDefault();
      const id = href.slice(1);
      bodyRef?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    e.preventDefault();
    props.onOpenExternal(href);
  };

  return (
    <Show when={(props.readmes?.length ?? 0) > 0 || data() || loading()}>
      <section class={cn("overflow-hidden rounded-lg border bg-card", `readme-forge-${forge()}`)} aria-labelledby="readme-h">
        <header class="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/60 px-3 py-2">
          <div class="flex min-w-0 items-center gap-2">
            <span class="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs font-semibold">
              <ForgeIcon forge={forge()} />
              <h2 id="readme-h">README</h2>
            </span>
            <Show when={data()?.resolved}>
              {(res) => (
                <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <code class="truncate font-mono">{res().path}</code>
                  <Show when={res().locale}>
                    <span class="rounded border bg-background px-1.5 py-0.5 text-[11px] font-medium">{res().locale}</span>
                  </Show>
                  <Show when={res().rtl}>
                    <span class="rounded border bg-background px-1.5 py-0.5 text-[11px] font-medium">RTL</span>
                  </Show>
                </span>
              )}
            </Show>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={(rendered()?.headings.length ?? 0) >= 2}>
              <details ref={outlineRef} class="relative">
                <summary class="cursor-pointer list-none rounded-md border bg-background px-2 py-1 text-xs font-medium hover:bg-secondary">
                  Outline
                </summary>
                <nav
                  aria-label="README outline"
                  class="absolute right-0 z-20 mt-1 max-h-72 w-60 overflow-auto rounded-md border bg-popover p-1.5 shadow-md"
                >
                  <ul class="flex flex-col gap-0.5">
                    <For each={rendered()!.headings.slice(0, 50)}>
                      {(h) => (
                        <li>
                          <button
                            type="button"
                            class={cn(
                              "w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-secondary",
                              h.level >= 3 && "pl-5 text-muted-foreground",
                              h.level >= 4 && "pl-7",
                            )}
                            onClick={() => {
                              if (outlineRef) outlineRef.open = false;
                              bodyRef?.querySelector(`[id="${CSS.escape(h.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                            }}
                          >
                            {h.text}
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </nav>
              </details>
            </Show>

            <Show when={available().length > 1}>
              <Show
                when={available().length <= 5}
                fallback={
                  <select
                    aria-label="README language"
                    class="rounded-md border bg-background px-2 py-1 text-xs"
                    value={selectedLang() || langParam(data()?.resolved ?? available()[0])}
                    onChange={(e) => setSelectedLang(e.currentTarget.value)}
                  >
                    <For each={available()}>
                      {(v) => (
                        <option value={langParam(v)}>
                          {v.locale ? `${v.displayName} (${v.locale})` : v.displayName}
                        </option>
                      )}
                    </For>
                  </select>
                }
              >
                <div class="flex flex-wrap items-center gap-1">
                  <For each={available()}>
                    {(v) => {
                      const active = () => data()?.resolved?.path === v.path;
                      return (
                        <button
                          type="button"
                          class={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium transition",
                            active()
                              ? "border-primary bg-primary text-primary-foreground"
                              : "bg-background text-muted-foreground hover:bg-secondary",
                          )}
                          onClick={() => setSelectedLang(langParam(v))}
                        >
                          {v.displayName}
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </Show>

            <Show when={data()?.resolved?.sourceUrl}>
              {(srcUrl) => (
                <button
                  type="button"
                  class="rounded-md border bg-background px-2 py-1 text-xs font-medium hover:bg-secondary"
                  onClick={() => props.onOpenExternal(srcUrl())}
                >
                  {forge() === "generic" ? "Source" : `View on ${forgeName()}`}
                </button>
              )}
            </Show>
          </div>
        </header>

        <div class="p-4">
          <Show when={loading() && !data()}>
            <p class="text-sm text-muted-foreground">Loading README…</p>
          </Show>
          <Show when={error() && !data()}>
            <p class="text-sm text-muted-foreground">README is unavailable offline ({error()}).</p>
          </Show>
          <Show when={rendered()}>
            {(rm) => (
              <div
                ref={bodyRef}
                class="readme-body"
                dir={data()?.resolved?.rtl ? "rtl" : undefined}
                lang={data()?.resolved?.locale || "en"}
                onClick={handleBodyClick}
                innerHTML={rm().html}
              />
            )}
          </Show>
        </div>
      </section>
    </Show>
  );
};
