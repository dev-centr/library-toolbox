import { createMemo, For, Loading, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type LibraryCard } from "~/api";
import { collection, ecosystem, go, query, version } from "~/store";
import { toggleSaved } from "~/store";
import { StarIcon } from "./Icons";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

const Tile: Component<{ name: string }> = (props) => (
  <span
    aria-hidden="true"
    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent text-lg font-semibold text-accent-foreground"
  >
    {props.name.slice(0, 1).toUpperCase()}
  </span>
);

export const LibraryTile: Component<{ lib: LibraryCard }> = (props) => (
  <Card class="flex flex-col transition-shadow hover:shadow-lift">
    <CardHeader class="flex-row items-start gap-3">
      <Tile name={props.lib.name} />
      <div class="min-w-0 flex-1">
        <CardTitle>
          <button
            type="button"
            class="rounded-sm text-left hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => go({ kind: "library", id: props.lib.id })}
          >
            {props.lib.name}
          </button>
        </CardTitle>
        <CardDescription class="mt-1 line-clamp-3">{props.lib.summary}</CardDescription>
      </div>
      <Button
        variant="quiet"
        size="icon"
        class="size-8"
        aria-label={props.lib.saved ? `Remove ${props.lib.name} from My toolbox` : `Add ${props.lib.name} to My toolbox`}
        aria-pressed={props.lib.saved ? "true" : "false"}
        onClick={() => toggleSaved(props.lib.id, props.lib.saved)}
      >
        <StarIcon filled={props.lib.saved} />
      </Button>
    </CardHeader>
    <CardContent class="mt-auto flex flex-wrap gap-1.5">
      <For each={props.lib.registries}>{(r) => <Badge variant="subtle">{r.registry}</Badge>}</For>
      <For each={props.lib.tags.slice(0, 3)}>{(t) => <Badge variant="outline">{t}</Badge>}</For>
    </CardContent>
  </Card>
);

/** The card grid for the chosen ecosystem and shelf, narrowed by the search box. */
export const Shelf: Component<{ savedOnly?: boolean }> = (props) => {
  const libs = createMemo(() => {
    version();
    return api.libraries({
      ecosystem: props.savedOnly ? "" : ecosystem(),
      collection: props.savedOnly ? "" : collection(),
      q: query(),
      saved: props.savedOnly,
    });
  });
  return (
    <Loading fallback={<p class="text-muted-foreground">Loading libraries...</p>}>
      <Show
        when={libs().libraries.length > 0}
        fallback={
          <p class="text-muted-foreground">
            {props.savedOnly
              ? "Nothing in My toolbox yet. Open a library and use the star to keep it here."
              : "No libraries match. Clear the search or pick another shelf."}
          </p>
        }
      >
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-4">
          <For each={libs().libraries}>{(lib) => <li class="flex flex-col"><LibraryTile lib={lib} /></li>}</For>
        </ul>
      </Show>
    </Loading>
  );
};