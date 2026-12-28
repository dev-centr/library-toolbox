import { Errored, For, Match, onSettled, Show, Switch } from "solid-js";
import type { Component } from "solid-js";

import { CatalogLibraryView, LinkError } from "./components/CatalogLibrary";
import { LibraryDetails } from "./components/LibraryDetails";
import { MoonIcon, SunIcon } from "./components/Icons";
import { About, Help } from "./components/Pages";
import { Shelf } from "./components/Shelf";
import { Button } from "./components/ui/button";
import { TextField, TextFieldInput, TextFieldLabel } from "./components/ui/text-field";
import { startDeepLinks } from "./lib/deeplink";
import { theme, toggleTheme } from "./lib/theme";
import { cn } from "./lib/utils";
import {
  bootstrapping,
  catalogSource,
  collection,
  ecosystem,
  engineError,
  go,
  mergedEcosystems,
  query,
  refreshBootstrap,
  setCollection,
  setEcosystem,
  setPublisherFilter,
  setQuery,
  setTagFilter,
  snapshotSource,
  view,
} from "./store";

const NavButton: Component<{ active: boolean; onClick: () => void; children: string; count?: number }> = (props) => (
  <button
    type="button"
    aria-current={props.active ? "page" : undefined}
    class={cn(
      "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      props.active && "bg-accent font-medium text-accent-foreground",
    )}
    onClick={props.onClick}
  >
    <span>{props.children}</span>
    <Show when={props.count !== undefined}>
      <span class="text-xs text-muted-foreground">{props.count}</span>
    </Show>
  </button>
);

const Sidebar: Component = () => {
  const ecoList = () => mergedEcosystems();
  const activeEco = () => ecosystem() || ecoList()[0]?.id || "";
  return (
    <nav aria-label="Catalog" class="flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r p-3">
      <Show
        when={ecoList().length > 0}
        fallback={<p class="p-2 text-muted-foreground">{bootstrapping() ? "Loading..." : "No ecosystems loaded."}</p>}
      >
        <div class="flex flex-col gap-1">
          <p class="px-3 pb-1 text-xs font-medium text-muted-foreground">Ecosystems</p>
          <For each={ecoList()}>
            {(e) => (
              <div class="flex flex-col gap-0.5">
                <NavButton
                  active={view().kind === "shelf" && activeEco() === e.id && !collection()}
                  count={e.libraries}
                  onClick={() => {
                    setEcosystem(e.id);
                    setCollection("");
                    setTagFilter("");
                    setPublisherFilter("");
                    go({ kind: "shelf" });
                  }}
                >
                  {e.name}
                </NavButton>
                <Show when={activeEco() === e.id}>
                  <div class="ml-3 flex flex-col gap-0.5 border-l pl-2">
                    <For each={e.collections}>
                      {(c) => (
                        <NavButton
                          active={view().kind === "shelf" && collection() === c.id}
                          count={c.libraries}
                          onClick={() => {
                            setEcosystem(e.id);
                            setCollection(c.id);
                            setTagFilter("");
                            setPublisherFilter("");
                            go({ kind: "shelf" });
                          }}
                        >
                          {c.name}
                        </NavButton>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
      <div class="flex flex-col gap-1">
        <p class="px-3 pb-1 text-xs font-medium text-muted-foreground">Yours</p>
        <NavButton active={view().kind === "saved"} onClick={() => go({ kind: "saved" })}>
          My toolbox
        </NavButton>
      </div>
    </nav>
  );
};

const Header: Component = () => (
  <header class="flex items-center gap-4 border-b px-4 py-2">
    <button
      type="button"
      class="flex items-center gap-2 rounded-sm text-lg font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        setCollection("");
        setQuery("");
        setTagFilter("");
        setPublisherFilter("");
        go({ kind: "shelf" });
      }}
    >
      <img src="/icon.svg" alt="" class="size-6 shrink-0" aria-hidden="true" />
      <span>Library Toolbox</span>
    </button>
    <TextField class="max-w-md flex-1" value={query()} onChange={(v: string) => { setQuery(v); if (view().kind !== "saved") go({ kind: "shelf" }); }}>
      <TextFieldLabel class="sr-only">Search libraries</TextFieldLabel>
      <TextFieldInput type="search" placeholder="Search by name, word, or tag" />
    </TextField>
    <div class="ml-auto">
      <Button
        variant="ghost"
        size="icon"
        aria-label={theme() === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        onClick={toggleTheme}
      >
        <Show when={theme() === "dark"} fallback={<MoonIcon />}>
          <SunIcon />
        </Show>
      </Button>
    </div>
  </header>
);

const ShelfTitle: Component = () => {
  const current = () => {
    const list = mergedEcosystems();
    const e = list.find((x) => x.id === (ecosystem() || list[0]?.id));
    const c = e?.collections.find((x) => x.id === collection());
    return { e, c };
  };
  return (
    <Show when={current().e}>
      <div class="mb-4">
        <h1 class="text-2xl font-semibold tracking-tight">{current().c?.name ?? current().e?.name}</h1>
        <p class="mt-1 text-base text-muted-foreground">
          {current().c?.summary ?? current().e?.summary}
          {query() ? ` Searching for "${query()}".` : ""}
        </p>
        <Show when={!collection() && !query()}>
          <p class="mt-3 text-sm text-muted-foreground">
            Pick a shelf on the left, or open a card to see how to install the library and what relates to it.
          </p>
        </Show>
      </div>
    </Show>
  );
};

const Footer: Component = () => (
  <footer class="flex items-center gap-6 border-t px-4 py-2 text-sm text-muted-foreground">
    <span>
      {snapshotSource() === "live"
        ? "Local catalog + PackageHub snapshot"
        : snapshotSource() === "cache"
          ? "Local catalog + cached PackageHub snapshot"
          : "Built-in catalog (PackageHub offline)"}
    </span>
    <nav aria-label="Footer" class="ml-auto flex items-center gap-4 text-base">
      <button type="button" class="rounded-sm text-foreground hover:text-link hover:underline focus-visible:underline focus-visible:outline-none" onClick={() => go({ kind: "help" })}>
        Help
      </button>
      <button type="button" class="rounded-sm text-foreground hover:text-link hover:underline focus-visible:underline focus-visible:outline-none" onClick={() => go({ kind: "about" })}>
        About
      </button>
    </nav>
  </footer>
);

const EngineBanner: Component = () => (
  <Show when={engineError()}>
    <div class="mb-4 flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <span class="min-w-0 flex-1 text-muted-foreground">
        Engine connection unavailable ({engineError()}). Showing cached local catalog.
      </span>
      <Button size="sm" variant="outline" onClick={() => void refreshBootstrap({ ensure: true })}>
        Reconnect
      </Button>
    </div>
  </Show>
);

const Main: Component = () => (
  <div class="flex min-h-0 flex-1">
    <Sidebar />
    <main class="min-w-0 flex-1 overflow-y-auto p-6">
      <EngineBanner />
      <Switch>
        <Match when={view().kind === "shelf"}>
          <ShelfTitle />
          <Shelf />
        </Match>
        <Match when={view().kind === "saved"}>
          <h1 class="mb-4 text-2xl font-semibold tracking-tight">My toolbox</h1>
          <Shelf savedOnly />
        </Match>
        <Match when={view().kind === "library"}>
          <LibraryDetails id={(view() as { kind: "library"; id: string }).id} />
        </Match>
        <Match when={view().kind === "catalog"}>
          <CatalogLibraryView
            id={(view() as { kind: "catalog"; id: string }).id}
            ecosystem={(view() as { kind: "catalog"; ecosystem: string }).ecosystem}
            version={(view() as { kind: "catalog"; version?: string }).version}
          />
        </Match>
        <Match when={view().kind === "link-error"}>
          <LinkError
            url={(view() as { kind: "link-error"; url: string }).url}
            message={(view() as { kind: "link-error"; message: string }).message}
          />
        </Match>
        <Match when={view().kind === "help"}>
          <Help />
        </Match>
        <Match when={view().kind === "about"}>
          <About />
        </Match>
      </Switch>
    </main>
  </div>
);

const App: Component = () => {
  onSettled(() => {
    startDeepLinks().catch((e) => console.error("deep links unavailable", e));
    void refreshBootstrap({ ensure: true });
  });
  return (
    <div class="flex h-full flex-col">
      <Header />
      <Show
        when={catalogSource() !== "empty" || !engineError()}
        fallback={
          <div class="flex flex-1 items-center justify-center p-6">
            <Show when={engineError()} fallback={<p class="text-muted-foreground">Starting the engine...</p>}>
              <div class="max-w-md text-center">
                <p class="text-base font-medium">The engine did not start.</p>
                <p class="mt-2 text-muted-foreground">{engineError()}</p>
                <p class="mt-2 text-muted-foreground">
                  Run <code class="font-mono">library engine run</code> in a terminal to see why, then retry.
                </p>
                <Button class="mt-4" variant="outline" onClick={() => void refreshBootstrap({ ensure: true })}>
                  Reconnect
                </Button>
              </div>
            </Show>
          </div>
        }
      >
        <Show
          when={catalogSource() !== "empty"}
          fallback={
            <div class="flex flex-1 items-center justify-center p-6">
              <p class="text-muted-foreground">Starting the engine...</p>
            </div>
          }
        >
          <Errored
            fallback={(err, reset) => (
              <div class="flex flex-col gap-3 p-6">
                <p class="text-destructive">Something went wrong: {String(err())}</p>
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      reset();
                      void refreshBootstrap({ ensure: true });
                    }}
                  >
                    Try again
                  </Button>
                </div>
              </div>
            )}
          >
            <Main />
          </Errored>
        </Show>
      </Show>
      <Footer />
    </div>
  );
};

export default App;