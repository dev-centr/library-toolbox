import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type LibraryDetail, type RegistryDetail } from "~/api";
import { back, go, libraries, libraryDetails, loadLibraryDetail, refreshBootstrap, toggleSaved, version } from "~/store";
import { ArrowLeftIcon, CopyIcon, ExternalIcon, StarIcon } from "./Icons";
import { DemoRunner } from "./DemoRunner";
import { DemoView } from "./DemoView";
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

const Body: Component<{ lib: LibraryDetail }> = (props) => (
  <div class="flex max-w-4xl flex-col gap-6">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-2xl font-semibold tracking-tight">{props.lib.name}</h1>
        <p class="mt-1 text-base text-muted-foreground">{props.lib.summary}</p>
        <div class="mt-3 flex flex-wrap gap-1.5">
          <For each={props.lib.tags}>{(t) => <Badge variant="outline">{t}</Badge>}</For>
          <Show when={props.lib.license}>
            <Badge variant="subtle">{props.lib.license}</Badge>
          </Show>
        </div>
      </div>
      <Button
        variant={props.lib.saved ? "default" : "outline"}
        onClick={() => toggleSaved(props.lib.id, props.lib.saved)}
        aria-pressed={props.lib.saved ? "true" : "false"}
      >
        <StarIcon filled={props.lib.saved} />
        {props.lib.saved ? "In My toolbox" : "Add to My toolbox"}
      </Button>
    </div>

    <div class="flex flex-wrap gap-2">
      <Show when={props.lib.repo}>
        <ExternalLink url={props.lib.repo} label="Repository" />
      </Show>
      <Show when={props.lib.homepage}>
        <ExternalLink url={props.lib.homepage} label="Home page" />
      </Show>
      <Show
        when={props.lib.packagehubUrl}
        fallback={<span class="self-center text-sm text-muted-foreground">Not on PackageHub yet.</span>}
      >
        <ExternalLink url={props.lib.packagehubUrl} label="On PackageHub" />
      </Show>
    </div>

    <Show when={props.lib.description}>
      <p class="text-base leading-relaxed">{props.lib.description}</p>
    </Show>

    <Card>
      <CardHeader>
        <CardTitle>Install</CardTitle>
        <CardDescription>Copy a command and run it in your project. The toolbox never installs anything for you.</CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-4">
        <Show when={props.lib.registries.length > 0} fallback={<p class="text-muted-foreground">No registry is listed for this library.</p>}>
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

    <Show when={props.lib.screenshots.length > 0}>
      <Card>
        <CardHeader>
          <CardTitle>Screenshots</CardTitle>
        </CardHeader>
        <CardContent>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <For each={props.lib.screenshots}>
              {(shot) => (
                <figure class="flex flex-col gap-1">
                  <button
                    type="button"
                    class="overflow-hidden rounded-md border bg-muted"
                    onClick={() => api.openUrl(shot.url)}
                    title="Open the image in the browser"
                  >
                    <img src={shot.url} alt={shot.label || `Screenshot of ${props.lib.name}`} loading="lazy" class="h-auto w-full object-contain" />
                  </button>
                  <Show when={shot.label}>
                    <figcaption class="text-sm text-muted-foreground">{shot.label}</figcaption>
                  </Show>
                </figure>
              )}
            </For>
          </div>
        </CardContent>
      </Card>
    </Show>

    <Card>
      <CardHeader>
        <CardTitle>Demos and example sites</CardTitle>
      </CardHeader>
      <CardContent class="flex flex-col gap-2">
        <Show
          when={props.lib.demos.length + props.lib.examples.length > 0}
          fallback={
            <p class="text-muted-foreground">
              No demos or example sites are listed yet. Authors can register a library and its demos on PackageHub.
            </p>
          }
        >
          <Show when={props.lib.demos.length > 0}>
            <p class="text-sm font-medium">Demos</p>
            <div class="flex flex-wrap gap-2">
              <For each={props.lib.demos}>{(l) => <ExternalLink url={l.url} label={l.label || "Demo"} />}</For>
            </div>
          </Show>
          <Show when={props.lib.examples.length > 0}>
            <p class="text-sm font-medium">Example sites</p>
            <div class="flex flex-wrap gap-2">
              <For each={props.lib.examples}>{(l) => <ExternalLink url={l.url} label={l.label || "Example"} />}</For>
            </div>
          </Show>
        </Show>
      </CardContent>
    </Card>

    <DemoView lib={props.lib} />

    <Show when={props.lib.demoRun}>
      <DemoRunner lib={props.lib} />
    </Show>

    <Show when={props.lib.related.length > 0}>
      <Card>
        <CardHeader>
          <CardTitle>Related libraries</CardTitle>
        </CardHeader>
        <CardContent>
          <ul class="flex flex-col gap-3">
            <For each={props.lib.related}>
              {(r) => (
                <li class="flex flex-col gap-0.5">
                  <span>
                    <Badge variant="subtle" class="mr-2">{r.relation}</Badge>
                    <Show when={r.known} fallback={<span>{r.name}</span>}>
                      <Button variant="link" onClick={() => go({ kind: "library", id: r.id })}>{r.name}</Button>
                    </Show>
                  </span>
                  <Show when={r.note}>
                    <span class="text-sm text-muted-foreground">{r.note}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </CardContent>
      </Card>
    </Show>
  </div>
);

export const LibraryDetails: Component<{ id: string }> = (props) => {
  const lib = createMemo(() => libraryDetails()[props.id] ?? null);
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
        {(detail) => <Body lib={detail()} />}
      </Show>
    </div>
  );
};