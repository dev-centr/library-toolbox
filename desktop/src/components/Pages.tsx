import { createMemo, For, Loading, Show } from "solid-js";
import type { Component } from "solid-js";

import { api } from "~/api";
import { syncCatalog } from "~/store";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

export const Help: Component = () => (
  <div class="flex max-w-2xl flex-col gap-4">
    <h1 class="text-2xl font-semibold tracking-tight">How Library Toolbox works</h1>
    <p class="text-base">
      Library Toolbox is a catalog of the libraries developers reach for, grouped by what you are building.
    </p>
    <ol class="flex list-decimal flex-col gap-2 pl-5">
      <li>Pick an <strong>ecosystem</strong> on the left, such as Web (JS/TS). It is the kind of project you work on.</li>
      <li>Pick a <strong>shelf</strong> inside it, such as Scrollytelling. A shelf collects libraries that solve the same problem.</li>
      <li>Open a <strong>card</strong> to see how to install the library, where its repository and demos are, and which libraries relate to it.</li>
      <li>Use the star to keep a library in <strong>My toolbox</strong>, your own short list.</li>
    </ol>
    <p>
      The catalog comes from PackageHub. A small set is built in, so the app works offline. Closing this window stops
      nothing: a background engine owns the catalog and your list, and the <code>libtoolbox</code> command talks to the same engine.
    </p>
  </div>
);

export const About: Component = () => {
  const info = createMemo(() => Promise.all([api.appInfo(), api.engine(), api.checkUpdate()]));
  return (
    <div class="flex max-w-2xl flex-col gap-4">
      <h1 class="text-2xl font-semibold tracking-tight">About Library Toolbox</h1>
      <Loading fallback={<p class="text-muted-foreground">Loading...</p>}>
        <Card>
          <CardHeader>
            <CardTitle>Version {info()[0].version}</CardTitle>
            <CardDescription>Build {info()[0].buildId}</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-2 text-sm">
            <p>
              Engine {info()[1].version}, process {info()[1].pid}, on 127.0.0.1:{info()[1].port}.
            </p>
            <p>
              Catalog: {info()[1].libraries} libraries from{" "}
              <For each={info()[1].providers}>{(p, i) => <span>{i() > 0 ? ", " : ""}{p.id} ({p.libraries})</span>}</For>.
            </p>
            <p>State folder: <code class="font-mono">{info()[1].stateDir}</code></p>
            <p>{info()[2].message}</p>
            <Show when={info()[2].updateAvailable && info()[2].notesUrl}>
              <div>
                <Button variant="outline" size="sm" onClick={() => api.openUrl(info()[2].notesUrl!)}>
                  See what is new in {info()[2].latestVersion}
                </Button>
              </div>
            </Show>
            <div>
              <Button variant="outline" size="sm" onClick={() => syncCatalog()}>
                Reload the catalog
              </Button>
            </div>
          </CardContent>
        </Card>
      </Loading>
    </div>
  );
};