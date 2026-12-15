import { createMemo, createSignal, Errored, For, Loading, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type CatalogLibrary } from "~/api";
import { back } from "~/store";
import { ArrowLeftIcon, CopyIcon, ExternalIcon } from "./Icons";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

const Snippet: Component<{ manager: string; command: string }> = (props) => {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    await navigator.clipboard.writeText(props.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div class="flex flex-col gap-1">
      <p class="text-sm font-medium text-muted-foreground">{props.manager}</p>
      <div class="flex items-start gap-2 rounded-md border bg-muted p-2 font-mono text-sm">
        <pre class="min-w-0 flex-1 overflow-x-auto whitespace-pre">{props.command}</pre>
        <Button variant="outline" size="xs" onClick={copy}>
          <CopyIcon />
          {copied() ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
};

const Body: Component<{ lib: CatalogLibrary; linkEcosystem: string; version?: string }> = (props) => {
  const chosen = () => props.lib.versions.find((v) => v.version === props.version);
  const download = () => chosen()?.download ?? props.lib.download?.url ?? "";
  const downloadLabel = () => (chosen() ? `Download ${chosen()!.version}` : props.lib.download?.label ?? "Download");
  return (
    <div class="flex max-w-4xl flex-col gap-6">
      <div class="min-w-0">
        <p class="text-sm text-muted-foreground">From the PackageHub Library Store</p>
        <h1 class="text-2xl font-semibold tracking-tight">{props.lib.name}</h1>
        <p class="mt-1 text-base text-muted-foreground">{props.lib.summary}</p>
        <div class="mt-3 flex flex-wrap gap-1.5">
          <Badge variant="outline">{props.lib.ecosystem}</Badge>
          <Show when={props.lib.latestVersion}>
            <Badge variant="outline">v{props.lib.latestVersion}</Badge>
          </Show>
          <Show when={props.lib.license}>
            <Badge variant="subtle">{props.lib.license}</Badge>
          </Show>
          <For each={props.lib.tags}>{(t) => <Badge variant="outline">{t}</Badge>}</For>
        </div>
        <Show when={props.linkEcosystem && props.linkEcosystem !== props.lib.ecosystem}>
          <p class="mt-2 text-sm text-muted-foreground" role="status">
            The link named the {props.linkEcosystem} ecosystem; PackageHub lists this library under {props.lib.ecosystem}.
          </p>
        </Show>
        <Show when={props.version && !chosen()}>
          <p class="mt-2 text-sm text-muted-foreground" role="status">
            Version {props.version} is not in PackageHub's recent versions, so the latest is offered instead.
          </p>
        </Show>
      </div>

      <div class="flex flex-wrap gap-2">
        <Show when={download()}>
          <Button onClick={() => api.openUrl(download())}>{downloadLabel()}</Button>
        </Show>
        <Button variant="outline" onClick={() => api.openUrl(props.lib.packagehubUrl)}>
          On PackageHub
          <ExternalIcon />
        </Button>
        <Show when={props.lib.repo}>
          <Button variant="outline" onClick={() => api.openUrl(props.lib.repo)}>
            Repository
            <ExternalIcon />
          </Button>
        </Show>
      </div>

      <Show when={props.lib.description}>
        <p class="text-base leading-relaxed">{props.lib.description}</p>
      </Show>

      <Show when={props.lib.install.length > 0}>
        <Card>
          <CardHeader>
            <CardTitle>Install</CardTitle>
            <CardDescription>Copy a command and run it in your project. The toolbox never installs anything for you.</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-3">
            <For each={props.lib.install}>{(s) => <Snippet manager={s.manager} command={s.command} />}</For>
          </CardContent>
        </Card>
      </Show>

      <Show when={props.lib.versions.length > 0}>
        <Card>
          <CardHeader>
            <CardTitle>Versions</CardTitle>
            <CardDescription>Downloads come straight from {props.lib.registries[0]?.registry ?? "the repository"}.</CardDescription>
          </CardHeader>
          <CardContent>
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="border-b text-muted-foreground">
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
                      <td class="py-2 pr-4">{v.publishedAt ? v.publishedAt.slice(0, 10) : "—"}</td>
                      <td class="py-2">
                        <Show when={v.download} fallback={"—"}>
                          <Button variant="link" onClick={() => api.openUrl(v.download!)}>Download</Button>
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

      <Show when={props.lib.facts?.fetchedAt}>
        <p class="text-sm text-muted-foreground">
          Facts read {props.lib.facts.fetchedAt!.slice(0, 10)} from {(props.lib.facts.sources ?? []).join(", ")}.
        </p>
      </Show>
    </div>
  );
};

/** A library opened from a libtoolbox:// link, read from the PackageHub catalog API. */
export const CatalogLibraryView: Component<{ id: string; ecosystem: string; version?: string }> = (props) => {
  const lib = createMemo(() => api.catalogLibrary(props.id));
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
