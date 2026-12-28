import { createMemo, createSignal, Errored, For, Loading, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type CatalogLibrary } from "~/api";
import { formatEcosystemName } from "~/lib/catalog-helpers";
import {
  back,
  clearCatalogFilters,
  go,
  libraries,
  mergedEcosystems,
  setEcosystem,
  setPublisherFilter,
  setTagFilter,
  snapshotMap,
} from "~/store";
import { LibraryIcon, PublisherBadge, RatingPanel, ScreenshotGallery } from "./CatalogVisuals";
import { ArrowLeftIcon, CopyIcon, ExternalIcon } from "./Icons";
import { ReadmeViewer } from "./ReadmeViewer";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

const CopyLine: Component<{ text: string }> = (props) => {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    await navigator.clipboard.writeText(props.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div class="flex items-start gap-2 rounded-md border bg-muted p-2 font-mono text-sm">
      <pre class="min-w-0 flex-1 overflow-x-auto whitespace-pre">{props.text}</pre>
      <Button variant="outline" size="xs" onClick={copy}>
        <CopyIcon />
        {copied() ? "Copied" : "Copy"}
      </Button>
    </div>
  );
};

const Body: Component<{ lib: CatalogLibrary; linkEcosystem: string; version?: string }> = (props) => {
  const ecoLabel = () => formatEcosystemName(props.lib.ecosystem, mergedEcosystems());
  const chosen = () => props.lib.versions.find((v) => v.version === props.version);
  const download = () => chosen()?.download ?? props.lib.download?.url ?? "";
  const downloadLabel = () => (chosen() ? `Download ${chosen()!.version}` : props.lib.download?.label ?? "Download");

  return (
    <div class="flex max-w-6xl flex-col gap-6">
      <header class="flex flex-col gap-3 rounded-lg border bg-card p-5">
        <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">From the PackageHub Library Store</p>
        <div class="flex items-start gap-4">
          <LibraryIcon icon={props.lib.icon} size="detail" />
          <div class="min-w-0 flex-1">
            <h1 class="text-2xl font-semibold tracking-tight">{props.lib.name}</h1>
            <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
              <span>{ecoLabel()}</span>
              <Show when={props.lib.latestVersion}>
                <span class="font-mono">v{props.lib.latestVersion}</span>
              </Show>
              <Show when={props.lib.license}>
                <span>{props.lib.license}</span>
              </Show>
            </div>
          </div>
        </div>
        <p class="text-base text-muted-foreground">{props.lib.summary}</p>
        <Show when={props.linkEcosystem && props.linkEcosystem !== props.lib.ecosystem}>
          <p class="text-sm text-muted-foreground" role="status">
            The link named the {props.linkEcosystem} ecosystem; PackageHub lists this library under {props.lib.ecosystem}.
          </p>
        </Show>
        <Show when={props.version && !chosen()}>
          <p class="text-sm text-muted-foreground" role="status">
            Version {props.version} is not in PackageHub's recent versions, so the latest is offered instead.
          </p>
        </Show>
        <div class="flex flex-wrap gap-2">
          <Show when={(props.lib.demos ?? []).length > 0}>
            <Button size="sm" variant="outline" onClick={() => api.openUrl(props.lib.demos![0].url)}>
              {props.lib.demos![0].label || "Official Demo"}
              <ExternalIcon />
            </Button>
          </Show>
          <Show when={download()}>
            <Button size="sm" onClick={() => api.openUrl(download())}>{downloadLabel()}</Button>
          </Show>
          <Show when={props.lib.repo}>
            <Button size="sm" variant="outline" onClick={() => api.openUrl(props.lib.repo)}>
              Repository
              <ExternalIcon />
            </Button>
          </Show>
          <Show when={props.lib.packagehubUrl}>
            <Button size="sm" variant="outline" onClick={() => api.openUrl(props.lib.packagehubUrl)}>
              On packagehub.dev
              <ExternalIcon />
            </Button>
          </Show>
        </div>
      </header>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18.5rem]">
        <div class="flex min-w-0 flex-col gap-6">
          <Show when={props.lib.description && props.lib.description !== props.lib.summary}>
            <section class="flex flex-col gap-1.5" aria-labelledby="about-h">
              <h2 id="about-h" class="text-base font-semibold">About</h2>
              <p class="text-sm leading-relaxed text-muted-foreground">{props.lib.description}</p>
            </section>
          </Show>

          <ScreenshotGallery
            screenshots={props.lib.screenshots ?? []}
            libraryName={props.lib.name}
            onOpenExternal={(u) => api.openUrl(u)}
          />

          <Show when={props.lib.install.length > 0}>
            <Card>
              <CardHeader>
                <CardTitle>Install</CardTitle>
                <CardDescription>Copy a command and run it in your project. The toolbox never installs anything for you.</CardDescription>
              </CardHeader>
              <CardContent class="flex flex-col gap-2.5">
                <For each={props.lib.install}>
                  {(s) => (
                    <div class="flex flex-col gap-1">
                      <span class="text-xs font-medium text-muted-foreground">{s.manager}</span>
                      <CopyLine text={s.command} />
                    </div>
                  )}
                </For>
              </CardContent>
            </Card>
          </Show>

          <ReadmeViewer
            libraryId={props.lib.id}
            repoUrl={props.lib.repo}
            defaultBranch={typeof props.lib.facts?.defaultBranch === "string" ? props.lib.facts.defaultBranch : "main"}
            readmes={props.lib.readmes}
            fetchReadme={(id, lang) => api.catalogReadme(id, lang)}
            onOpenExternal={(u) => api.openUrl(u)}
          />

          <Show when={props.lib.versions.length > 0}>
            <Card>
              <CardHeader>
                <CardTitle>Versions</CardTitle>
                <CardDescription>Downloads come straight from {props.lib.registries[0]?.registry ?? "the repository"}.</CardDescription>
              </CardHeader>
              <CardContent>
                <table class="w-full text-left text-sm">
                  <thead>
                    <tr class="border-b text-xs text-muted-foreground">
                      <th scope="col" class="py-2 pr-4 font-medium">Version</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Published</th>
                      <th scope="col" class="py-2 font-medium">File</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={props.lib.versions}>
                      {(v) => (
                        <tr class="border-b last:border-0" aria-current={v.version === props.version ? "true" : undefined}>
                          <td class="py-2 pr-4 font-mono">{v.version}</td>
                          <td class="py-2 pr-4 text-muted-foreground">{v.publishedAt ? v.publishedAt.slice(0, 10) : "—"}</td>
                          <td class="py-2">
                            <Show when={v.download} fallback={"—"}>
                              <Button variant="link" size="xs" onClick={() => api.openUrl(v.download!)}>Download</Button>
                            </Show>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </Show>

          <Show when={(props.lib.related ?? []).length > 0}>
            <Card>
              <CardHeader>
                <CardTitle>Related libraries</CardTitle>
              </CardHeader>
              <CardContent>
                <ul class="flex flex-col gap-3">
                  <For each={props.lib.related}>
                    {(r) => (
                      <li class="flex flex-col gap-0.5">
                        <span class="flex flex-wrap items-center gap-1.5">
                          <Badge variant="subtle">{r.relation}</Badge>
                          <Show when={r.known} fallback={<span class="text-sm">{r.name}</span>}>
                            <Button
                              variant="link"
                              size="xs"
                              onClick={() => {
                                if (libraries().some((l) => l.id === r.id)) {
                                  go({ kind: "library", id: r.id });
                                } else {
                                  go({ kind: "catalog", id: r.id, ecosystem: props.lib.ecosystem });
                                }
                              }}
                            >
                              {r.name}
                            </Button>
                          </Show>
                        </span>
                        <Show when={r.note}>
                          <span class="text-xs text-muted-foreground">{r.note}</span>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </CardContent>
            </Card>
          </Show>
        </div>

        <aside class="flex flex-col gap-4" aria-label="Facts">
          <RatingPanel rating={props.lib.rating} uid={props.lib.id} />

          <section class="rounded-lg border bg-card p-4">
            <h2 class="mb-2 text-sm font-semibold">Facts</h2>
            <dl class="flex flex-col divide-y text-xs">
              <div class="flex flex-col gap-0.5 py-2 first:pt-0">
                <dt class="text-muted-foreground">Ecosystem</dt>
                <dd>
                  <button
                    type="button"
                    class="font-medium text-link hover:underline"
                    onClick={() => {
                      clearCatalogFilters();
                      setEcosystem(props.lib.ecosystem);
                      go({ kind: "shelf" });
                    }}
                  >
                    {ecoLabel()}
                  </button>
                </dd>
              </div>
              <Show when={props.lib.publisher}>
                {(p) => (
                  <div class="flex flex-col gap-1 py-2">
                    <dt class="text-muted-foreground">Publisher</dt>
                    <dd class="flex items-center gap-2">
                      <PublisherBadge
                        publisher={p()}
                        onSelect={(pid) => {
                          clearCatalogFilters();
                          setPublisherFilter(pid);
                          go({ kind: "shelf" });
                        }}
                      />
                      <button
                        type="button"
                        class="font-medium text-link hover:underline"
                        onClick={() => {
                          clearCatalogFilters();
                          setPublisherFilter(p().id);
                          go({ kind: "shelf" });
                        }}
                      >
                        {p().name}
                      </button>
                      <Show when={p().identityVerified}>
                        <Badge variant="subtle" class="text-[10px]">Identity</Badge>
                      </Show>
                    </dd>
                  </div>
                )}
              </Show>
              <div class="flex flex-col gap-0.5 py-2">
                <dt class="text-muted-foreground">License</dt>
                <dd>{props.lib.license || "Not stated by the registry"}</dd>
              </div>
              <div class="flex flex-col gap-0.5 py-2">
                <dt class="text-muted-foreground">Latest version</dt>
                <dd class="font-mono">{props.lib.latestVersion || "No tagged release"}</dd>
              </div>
              <Show when={props.lib.latestPublishedAt}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Published</dt>
                  <dd>{props.lib.latestPublishedAt.slice(0, 10)}</dd>
                </div>
              </Show>
              <For each={props.lib.registries}>
                {(r) => (
                  <div class="flex flex-col gap-0.5 py-2">
                    <dt class="text-muted-foreground">Registry: {r.registry}</dt>
                    <dd>
                      <Show when={r.url} fallback={<code class="font-mono">{r.name}</code>}>
                        <button
                          type="button"
                          class="font-mono text-link hover:underline"
                          onClick={() => api.openUrl(r.url!)}
                        >
                          {r.name}
                        </button>
                      </Show>
                    </dd>
                  </div>
                )}
              </For>
              <Show when={props.lib.repo}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Repository</dt>
                  <dd>
                    <button
                      type="button"
                      class="break-all text-left text-link hover:underline"
                      onClick={() => api.openUrl(props.lib.repo)}
                    >
                      {props.lib.repo.replace(/^https?:\/\//, "")}
                    </button>
                  </dd>
                </div>
              </Show>
              <Show when={props.lib.homepage && props.lib.homepage !== props.lib.repo}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Homepage</dt>
                  <dd>
                    <button
                      type="button"
                      class="break-all text-left text-link hover:underline"
                      onClick={() => api.openUrl(props.lib.homepage)}
                    >
                      {props.lib.homepage.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                    </button>
                  </dd>
                </div>
              </Show>
              <Show when={(props.lib.demos ?? []).length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">{props.lib.demos!.length === 1 ? "Official demo" : "Official demos"}</dt>
                  <dd class="flex flex-wrap gap-2">
                    <For each={props.lib.demos}>
                      {(d) => (
                        <button type="button" class="text-link hover:underline" onClick={() => api.openUrl(d.url)}>
                          {d.label || "Demo"}
                        </button>
                      )}
                    </For>
                  </dd>
                </div>
              </Show>
              <Show when={(props.lib.examples ?? []).length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">Examples</dt>
                  <dd class="flex flex-wrap gap-2">
                    <For each={props.lib.examples}>
                      {(d) => (
                        <button type="button" class="text-link hover:underline" onClick={() => api.openUrl(d.url)}>
                          {d.label || "Example"}
                        </button>
                      )}
                    </For>
                  </dd>
                </div>
              </Show>
              <Show when={props.lib.tags.length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">Tags</dt>
                  <dd class="flex flex-wrap gap-1">
                    <For each={props.lib.tags}>
                      {(t) => (
                        <button
                          type="button"
                          class="rounded-full border px-1.5 py-0.5 text-[11px] hover:border-ring hover:text-link"
                          onClick={() => {
                            clearCatalogFilters();
                            setTagFilter(t);
                            go({ kind: "shelf" });
                          }}
                        >
                          {t}
                        </button>
                      )}
                    </For>
                  </dd>
                </div>
              </Show>
              <Show when={props.lib.facts?.fetchedAt}>
                <div class="flex flex-col gap-0.5 py-2 last:pb-0">
                  <dt class="text-muted-foreground">Facts read</dt>
                  <dd class="text-muted-foreground">
                    {props.lib.facts.fetchedAt!.slice(0, 10)}
                    <Show when={(props.lib.facts.sources ?? []).length > 0}>
                      {" "}from {props.lib.facts.sources!.join(", ")}
                    </Show>
                  </dd>
                </div>
              </Show>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
};

/** A library opened from a libtoolbox:// link or snapshot-only card, read from the PackageHub catalog API. */
export const CatalogLibraryView: Component<{ id: string; ecosystem: string; version?: string }> = (props) => {
  const fromSnap = createMemo(() => snapshotMap().get(props.id) ?? null);
  const lib = createMemo(() => {
    const snap = fromSnap();
    if (snap && !props.version) return Promise.resolve(snap);
    return api.catalogLibrary(props.id).catch((e) => {
      if (snap) return snap;
      throw e;
    });
  });

  return (
    <div class="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={back}>
          <ArrowLeftIcon />
          Back
        </Button>
      </div>
      <Errored
        fallback={(err) => (
          <div class="max-w-xl">
            <p class="text-base font-medium">Could not open this library from PackageHub.</p>
            <p class="mt-2 text-muted-foreground">{String(err())}</p>
          </div>
        )}
      >
        <Loading fallback={<p class="text-muted-foreground">Reading {props.id} from PackageHub...</p>}>
          <Body lib={lib()} linkEcosystem={props.ecosystem} version={props.version} />
        </Loading>
      </Errored>
    </div>
  );
};

export const LinkError: Component<{ url: string; message: string }> = (props) => (
  <div class="flex max-w-xl flex-col gap-3">
    <div>
      <Button variant="ghost" size="sm" onClick={back}>
        <ArrowLeftIcon />
        Back
      </Button>
    </div>
    <h1 class="text-2xl font-semibold tracking-tight">This link did not open a library</h1>
    <p class="text-muted-foreground">{props.message}</p>
    <p class="break-all font-mono text-sm text-muted-foreground">{props.url}</p>
  </div>
);
