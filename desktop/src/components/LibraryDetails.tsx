import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type CatalogLibrary, type LibraryDetail, type RegistryDetail, type ScreenshotItem } from "~/api";
import { formatEcosystemName } from "~/lib/catalog-helpers";
import {
  back,
  clearCatalogFilters,
  go,
  libraries,
  libraryDetails,
  loadLibraryDetail,
  mergedEcosystems,
  refreshBootstrap,
  setEcosystem,
  setPublisherFilter,
  setTagFilter,
  snapshotMap,
  toggleSaved,
  version,
} from "~/store";
import { LibraryIcon, PublisherBadge, RatingPanel, ScreenshotGallery } from "./CatalogVisuals";
import { DemoRunner } from "./DemoRunner";
import { DemoView } from "./DemoView";
import { ArrowLeftIcon, CopyIcon, ExternalIcon, StarIcon } from "./Icons";
import { ReadmeViewer } from "./ReadmeViewer";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const ExternalLink: Component<{ url: string; label: string }> = (props) => (
  <Button variant="outline" size="sm" onClick={() => api.openUrl(props.url)}>
    {props.label}
    <ExternalIcon />
  </Button>
);

const CopyLine: Component<{ text: string }> = (props) => {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    await navigator.clipboard.writeText(props.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div class="flex items-center gap-2 rounded-md border bg-muted p-2 font-mono text-sm">
      <code class="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{props.text}</code>
      <Button variant="outline" size="xs" onClick={copy}>
        <CopyIcon />
        {copied() ? "Copied" : "Copy"}
      </Button>
    </div>
  );
};

const InstallBox: Component<{ reg: RegistryDetail }> = (props) => {
  const tools = () => Object.keys(props.reg.install);
  const [copied, setCopied] = createSignal("");
  const copy = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopied(cmd);
    setTimeout(() => setCopied(""), 1500);
  };
  return (
    <Show
      when={tools().length > 0}
      fallback={<p class="text-muted-foreground">No install command is known for {props.reg.registry} yet.</p>}
    >
      <Tabs defaultValue={tools()[0]}>
        <TabsList>
          <For each={tools()}>{(t) => <TabsTrigger value={t}>{t}</TabsTrigger>}</For>
        </TabsList>
        <For each={tools()}>
          {(t) => (
            <TabsContent value={t}>
              <div class="flex items-center gap-2 rounded-md border bg-muted p-2 font-mono text-sm">
                <code class="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{props.reg.install[t]}</code>
                <Button variant="outline" size="xs" onClick={() => copy(props.reg.install[t])}>
                  <CopyIcon />
                  {copied() === props.reg.install[t] ? "Copied" : "Copy"}
                </Button>
              </div>
            </TabsContent>
          )}
        </For>
      </Tabs>
    </Show>
  );
};

const Body: Component<{ lib: LibraryDetail; online: CatalogLibrary | null }> = (props) => {
  const ecoLabel = () => formatEcosystemName(props.lib.ecosystem, mergedEcosystems());
  const icon = () => props.online?.icon || props.lib.icon;
  const license = () => props.online?.license || props.lib.license;
  const latestVersion = () => props.online?.latestVersion || props.lib.registries[0]?.version || "";
  const latestPublishedAt = () => props.online?.latestPublishedAt || "";
  const repo = () => props.online?.repo || props.lib.repo;
  const homepage = () => props.online?.homepage || props.lib.homepage;
  const packagehubUrl = () => props.online?.packagehubUrl || props.lib.packagehubUrl;
  const description = () => props.online?.description || props.lib.description;
  const tags = () => Array.from(new Set([...(props.lib.tags ?? []), ...(props.online?.tags ?? [])]));
  const demos = () => (props.online?.demos?.length ? props.online.demos : props.lib.demos);
  const examples = () => (props.online?.examples?.length ? props.online.examples : props.lib.examples);
  const screenshots = createMemo<ScreenshotItem[]>(() => {
    if (props.online?.screenshots?.length) return props.online.screenshots;
    return (props.lib.screenshots ?? []).map((s) => ({ url: s.url, label: s.label, alt: s.label }));
  });
  const related = () => (props.lib.related.length > 0 ? props.lib.related : props.online?.related ?? []);

  return (
    <div class="flex max-w-6xl flex-col gap-6">
      <header class="flex flex-col gap-3 rounded-lg border bg-card p-5">
        <div class="flex items-start justify-between gap-4">
          <div class="flex min-w-0 flex-1 items-start gap-4">
            <LibraryIcon icon={icon()} size="detail" />
            <div class="min-w-0 flex-1">
              <h1 class="text-2xl font-semibold tracking-tight">{props.lib.name}</h1>
              <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
                <span>{ecoLabel()}</span>
                <Show when={latestVersion()}>
                  <span class="font-mono">v{latestVersion()}</span>
                </Show>
                <Show when={license()}>
                  <span>{license()}</span>
                </Show>
              </div>
            </div>
          </div>
          <Button
            variant={props.lib.saved ? "default" : "outline"}
            size="sm"
            onClick={() => toggleSaved(props.lib.id, props.lib.saved)}
            aria-pressed={props.lib.saved ? "true" : "false"}
          >
            <StarIcon filled={props.lib.saved} />
            {props.lib.saved ? "In My toolbox" : "Add to My toolbox"}
          </Button>
        </div>

        <p class="text-base text-muted-foreground">{props.lib.summary}</p>

        <div class="flex flex-wrap gap-2">
          <Show when={demos().length > 0}>
            <ExternalLink url={demos()[0].url} label={demos()[0].label || "Official Demo"} />
          </Show>
          <Show when={props.online?.download?.url}>
            <ExternalLink url={props.online!.download!.url} label={props.online!.download!.label || "Download"} />
          </Show>
          <Show when={repo()}>
            <ExternalLink url={repo()} label="Repository" />
          </Show>
          <Show when={homepage() && homepage() !== repo()}>
            <ExternalLink url={homepage()} label="Home page" />
          </Show>
          <Show
            when={packagehubUrl()}
            fallback={<span class="self-center text-sm text-muted-foreground">Not on PackageHub yet.</span>}
          >
            <ExternalLink url={packagehubUrl()} label="On packagehub.dev" />
          </Show>
        </div>
      </header>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18.5rem]">
        <div class="flex min-w-0 flex-col gap-6">
          <Show when={description() && description() !== props.lib.summary}>
            <section class="flex flex-col gap-1.5" aria-labelledby="about-h">
              <h2 id="about-h" class="text-base font-semibold">About</h2>
              <p class="text-sm leading-relaxed text-muted-foreground">{description()}</p>
            </section>
          </Show>

          <ScreenshotGallery
            screenshots={screenshots()}
            libraryName={props.lib.name}
            onOpenExternal={(u) => api.openUrl(u)}
          />

          <Card>
            <CardHeader>
              <CardTitle>Install</CardTitle>
              <CardDescription>Copy a command and run it in your project. The toolbox never installs anything for you.</CardDescription>
            </CardHeader>
            <CardContent class="flex flex-col gap-4">
              <Show
                when={props.lib.registries.length > 0}
                fallback={
                  <Show
                    when={(props.online?.install ?? []).length > 0}
                    fallback={<p class="text-muted-foreground">No registry is listed for this library.</p>}
                  >
                    <For each={props.online!.install}>
                      {(i) => (
                        <div class="flex flex-col gap-1">
                          <span class="text-xs font-medium text-muted-foreground">{i.manager}</span>
                          <CopyLine text={i.command} />
                        </div>
                      )}
                    </For>
                  </Show>
                }
              >
                <For each={props.lib.registries}>
                  {(reg) => (
                    <div class="flex flex-col gap-2">
                      <p class="text-sm font-medium">
                        {reg.registry}: <code class="font-mono">{reg.name}</code>
                        <Show when={reg.version}> <span class="text-muted-foreground">v{reg.version}</span></Show>
                      </p>
                      <InstallBox reg={reg} />
                    </div>
                  )}
                </For>
              </Show>
            </CardContent>
          </Card>

          <ReadmeViewer
            libraryId={props.lib.id}
            repoUrl={repo()}
            defaultBranch={typeof props.online?.facts?.defaultBranch === "string" ? props.online.facts.defaultBranch : "main"}
            readmes={props.online?.readmes}
            fetchReadme={(id, lang) => api.catalogReadme(id, lang)}
            onOpenExternal={(u) => api.openUrl(u)}
          />

          <Show when={(props.online?.versions ?? []).length > 0}>
            <Card>
              <CardHeader>
                <CardTitle>Versions</CardTitle>
                <CardDescription>Recent releases from the library's own registry.</CardDescription>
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
                    <For each={props.online!.versions}>
                      {(v) => (
                        <tr class="border-b last:border-0">
                          <td class="py-2 pr-4 font-mono">{v.version}</td>
                          <td class="py-2 pr-4 text-muted-foreground">
                            {v.publishedAt ? v.publishedAt.slice(0, 10) : "—"}
                          </td>
                          <td class="py-2">
                            <Show when={v.download} fallback={"—"}>
                              <Button variant="link" size="xs" onClick={() => api.openUrl(v.download!)}>
                                Download
                              </Button>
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

          <DemoView lib={props.lib} />

          <Show when={props.lib.demoRun}>
            <DemoRunner lib={props.lib} />
          </Show>

          <Show when={related().length > 0}>
            <Card>
              <CardHeader>
                <CardTitle>Related libraries</CardTitle>
              </CardHeader>
              <CardContent>
                <ul class="flex flex-col gap-3">
                  <For each={related()}>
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
          <RatingPanel rating={props.online?.rating} uid={props.lib.id} />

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
              <Show when={props.online?.publisher}>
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
                <dd>{license() || "Not stated by the registry"}</dd>
              </div>
              <div class="flex flex-col gap-0.5 py-2">
                <dt class="text-muted-foreground">Latest version</dt>
                <dd class="font-mono">{latestVersion() || "No tagged release"}</dd>
              </div>
              <Show when={latestPublishedAt()}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Published</dt>
                  <dd>{latestPublishedAt().slice(0, 10)}</dd>
                </div>
              </Show>
              <For each={props.lib.registries}>
                {(r) => (
                  <div class="flex flex-col gap-0.5 py-2">
                    <dt class="text-muted-foreground">Registry: {r.registry}</dt>
                    <dd>
                      <code class="font-mono">{r.name}</code>
                    </dd>
                  </div>
                )}
              </For>
              <Show when={repo()}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Repository</dt>
                  <dd>
                    <button
                      type="button"
                      class="break-all text-left text-link hover:underline"
                      onClick={() => api.openUrl(repo())}
                    >
                      {repo().replace(/^https?:\/\//, "")}
                    </button>
                  </dd>
                </div>
              </Show>
              <Show when={homepage() && homepage() !== repo()}>
                <div class="flex flex-col gap-0.5 py-2">
                  <dt class="text-muted-foreground">Homepage</dt>
                  <dd>
                    <button
                      type="button"
                      class="break-all text-left text-link hover:underline"
                      onClick={() => api.openUrl(homepage())}
                    >
                      {homepage().replace(/^https?:\/\//, "").replace(/\/$/, "")}
                    </button>
                  </dd>
                </div>
              </Show>
              <Show when={demos().length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">{demos().length === 1 ? "Official demo" : "Official demos"}</dt>
                  <dd class="flex flex-wrap gap-2">
                    <For each={demos()}>
                      {(d) => (
                        <button type="button" class="text-link hover:underline" onClick={() => api.openUrl(d.url)}>
                          {d.label || "Demo"}
                        </button>
                      )}
                    </For>
                  </dd>
                </div>
              </Show>
              <Show when={examples().length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">Examples</dt>
                  <dd class="flex flex-wrap gap-2">
                    <For each={examples()}>
                      {(d) => (
                        <button type="button" class="text-link hover:underline" onClick={() => api.openUrl(d.url)}>
                          {d.label || "Example"}
                        </button>
                      )}
                    </For>
                  </dd>
                </div>
              </Show>
              <Show when={tags().length > 0}>
                <div class="flex flex-col gap-1 py-2">
                  <dt class="text-muted-foreground">Tags</dt>
                  <dd class="flex flex-wrap gap-1">
                    <For each={tags()}>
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
              <Show when={props.online?.facts?.fetchedAt}>
                <div class="flex flex-col gap-0.5 py-2 last:pb-0">
                  <dt class="text-muted-foreground">Facts read</dt>
                  <dd class="text-muted-foreground">
                    {String(props.online!.facts!.fetchedAt).slice(0, 10)}
                    <Show when={(props.online!.facts?.sources ?? []).length > 0}>
                      {" "}from {props.online!.facts!.sources!.join(", ")}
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

export const LibraryDetails: Component<{ id: string }> = (props) => {
  const lib = createMemo(() => libraryDetails()[props.id] ?? null);
  const online = createMemo(() => snapshotMap().get(props.id) ?? null);
  const cachedCard = createMemo(() => libraries().find((l) => l.id === props.id) ?? null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");

  const retry = async () => {
    setError("");
    setLoading(true);
    try {
      await refreshBootstrap({ ensure: true });
      await loadLibraryDetail(props.id);
    } catch (e) {
      if (!libraryDetails()[props.id]) setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => [props.id, version()] as const,
    ([id]) => {
      let cancelled = false;
      setError("");
      if (!libraryDetails()[id]) setLoading(true);
      loadLibraryDetail(id)
        .catch((e) => {
          if (!cancelled && !libraryDetails()[id]) setError(String(e));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
  );

  return (
    <div class="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={back}>
          <ArrowLeftIcon />
          Back
        </Button>
      </div>
      <Show
        when={lib()}
        fallback={
          <Show
            when={error()}
            fallback={<p class="text-muted-foreground">{loading() ? "Loading..." : "Library details unavailable."}</p>}
          >
            <div class="flex max-w-2xl flex-col gap-4">
              <Show when={cachedCard()}>
                {(card) => (
                  <Card>
                    <CardHeader class="flex-row items-start justify-between gap-4">
                      <div>
                        <CardTitle>{card().name}</CardTitle>
                        <CardDescription class="mt-1">{card().summary}</CardDescription>
                      </div>
                      <Button
                        variant={card().saved ? "default" : "outline"}
                        size="sm"
                        onClick={() => toggleSaved(card().id, card().saved)}
                      >
                        <StarIcon filled={card().saved} />
                        {card().saved ? "In My toolbox" : "Add to My toolbox"}
                      </Button>
                    </CardHeader>
                    <CardContent class="flex flex-wrap gap-1.5">
                      <For each={card().registries}>{(r) => <Badge variant="subtle">{r.registry}</Badge>}</For>
                      <For each={card().tags}>{(t) => <Badge variant="outline">{t}</Badge>}</For>
                    </CardContent>
                  </Card>
                )}
              </Show>
              <div class="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm">
                <p class="font-medium text-destructive">Full details unavailable while disconnected</p>
                <p class="mt-1 text-muted-foreground">{error()}</p>
                <Button class="mt-3" size="sm" variant="outline" onClick={() => void retry()}>
                  Reconnect &amp; retry
                </Button>
              </div>
            </div>
          </Show>
        }
      >
        {(detail) => <Body lib={detail()} online={online()} />}
      </Show>
    </div>
  );
};
