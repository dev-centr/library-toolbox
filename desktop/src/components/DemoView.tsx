import { createSignal, For, onSettled, Show } from "solid-js";
import type { Component } from "solid-js";

import {
  api,
  type DemoViewPlan,
  type DemoViewState,
  type LibraryDetail,
  type StyleFile,
  type ViewComponent,
} from "~/api";
import { StyleEditor } from "./StyleEditor";
import { Button } from "./ui/button";

const busy = (s: string) =>
  s === "fetching" || s === "installing" || s === "building" || s === "analyzing" || s === "starting";

const statusText: Record<string, string> = {
  idle: "not prepared",
  fetching: "fetching the source",
  installing: "installing and building",
  building: "installing and building",
  analyzing: "reading the source",
  starting: "starting",
  running: "running",
  failed: "failed",
  stopped: "stopped",
};

/**
 * In-app demo view. The skeleton is fixed: a toolbar with the theme dropdown, then the demo
 * render box with the style-file editor beside it. Web components render in a sandboxed
 * loopback iframe; DUI renders offscreen with Dew's software backend and is shown as an image.
 * Nothing is downloaded or built until the user reads the commands and confirms.
 */
export const DemoView: Component<{ lib: LibraryDetail }> = (props) => {
  const [plan, setPlan] = createSignal<DemoViewPlan | null>(null);
  const [state, setState] = createSignal<DemoViewState | null>(null);
  const [asking, setAsking] = createSignal(false);
  const [askingClean, setAskingClean] = createSignal(false);
  const [error, setError] = createSignal("");
  const [files, setFiles] = createSignal<StyleFile[]>([]);
  const [fileIdx, setFileIdx] = createSignal(0);
  const [draft, setDraft] = createSignal("");
  const [dirty, setDirty] = createSignal(false);
  const [image, setImage] = createSignal("");
  const [components, setComponents] = createSignal<ViewComponent[]>([]);
  const [manifest, setManifest] = createSignal("");
  const [showManifest, setShowManifest] = createSignal(false);
  const [frameKey, setFrameKey] = createSignal(0);
  let frame: HTMLIFrameElement | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let loadedFor = "";

  const id = () => props.lib.id;
  const status = () => state()?.status ?? "idle";
  const running = () => status() === "running";
  const isDui = () => state()?.ecosystem === "dui";
  const current = () => files()[fileIdx()] ?? null;

  const post = (msg: unknown) => frame?.contentWindow?.postMessage(msg, "*");

  // Solid 2 applies signal writes at the next flush, so callers that just set the state pass the
  // ecosystem they already hold instead of reading isDui() back.
  const loadRender = async (dui = isDui()) => {
    if (!dui) return;
    try {
      const r = await api.viewRender(id());
      setImage(r.png);
    } catch (e) {
      setError(String(e));
    }
  };

  const loadStyles = async (theme: string) => {
    try {
      const s = await api.viewStyles(id(), theme);
      setFiles(s.files);
      setFileIdx(0);
      setDraft(s.files[0]?.text ?? "");
      setDirty(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const loadManifest = async () => {
    try {
      const m = await api.viewManifest(id());
      setComponents(m.components);
      setManifest(m.kdl);
    } catch {
      setComponents([]);
    }
  };

  const onRunning = async (s: DemoViewState) => {
    const key = s.id + "@" + s.theme;
    if (loadedFor === key && files().length) {
      if (s.ecosystem === "dui") await loadRender(true);
      return;
    }
    loadedFor = key;
    await Promise.all([loadStyles(s.theme), loadManifest(), loadRender(s.ecosystem === "dui")]);
  };

  const refresh = async () => {
    try {
      const s = await api.viewStatus(id());
      setState(s);
      if (s.status === "running") await onRunning(s);
    } catch (e) {
      setError(String(e));
    }
  };

  let lastId = "";
  onSettled(() => {
    lastId = props.lib.id;
    void refresh();
    timer = setInterval(() => {
      if (props.lib.id !== lastId) {
        lastId = props.lib.id;
        setPlan(null);
        setAsking(false);
        setAskingClean(false);
        setError("");
        setFiles([]);
        setImage("");
        loadedFor = "";
        void refresh();
        return;
      }
      const s = state();
      if (s && busy(s.status)) void refresh();
    }, 1000);
    return () => timer && clearInterval(timer);
  });

  const review = async () => {
    setError("");
    try {
      setPlan(await api.viewPlan(id()));
      setAsking(true);
    } catch (e) {
      setError(String(e));
    }
  };

  const confirmStart = async () => {
    setAsking(false);
    setError("");
    loadedFor = "";
    try {
      setState(await api.viewStart(id()));
    } catch (e) {
      setError(String(e));
    }
  };

  const stop = async () => {
    try {
      setState(await api.viewStop(id()));
    } catch (e) {
      setError(String(e));
    }
  };

  const clean = async () => {
    setAskingClean(false);
    loadedFor = "";
    setFiles([]);
    setImage("");
    try {
      setState(await api.viewClean(id()));
    } catch (e) {
      setError(String(e));
    }
  };

  const chooseTheme = async (theme: string) => {
    setError("");
    try {
      const s = await api.viewTheme(id(), theme);
      setState(s);
      loadedFor = s.id + "@" + s.theme;
      await loadStyles(theme);
      if (s.ecosystem === "dui") await loadRender(true);
      else post({ type: "lt-theme", theme });
    } catch (e) {
      setError(String(e));
    }
  };

  const pickFile = (i: number) => {
    setFileIdx(i);
    setDraft(files()[i]?.text ?? "");
    setDirty(false);
  };

  const edit = (v: string) => {
    setDraft(v);
    setDirty(v !== (current()?.text ?? ""));
    // Web: preview the unsaved text live in the frame. DUI renders again when the file is saved.
    if (!isDui() && current()?.language !== "kdl") post({ type: "lt-style", css: v });
  };

  const save = async () => {
    const f = current();
    if (!f) return;
    setError("");
    try {
      const s = await api.viewStyle(id(), f.path, draft(), false);
      setState(s);
      await loadStyles(s.theme);
      const i = files().findIndex((x) => x.path === f.path);
      if (i >= 0) pickFile(i);
      if (s.ecosystem === "dui") await loadRender(true);
      else setFrameKey((k) => k + 1);
    } catch (e) {
      setError(String(e));
    }
  };

  const revert = async () => {
    const f = current();
    if (!f) return;
    setError("");
    try {
      const s = await api.viewStyle(id(), f.path, "", true);
      setState(s);
      await loadStyles(s.theme);
      const i = files().findIndex((x) => x.path === f.path);
      if (i >= 0) pickFile(i);
      if (s.ecosystem === "dui") await loadRender(true);
      else {
        post({ type: "lt-style", css: "" });
        setFrameKey((k) => k + 1);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const frameSrc = () => {
    const s = state();
    if (!s?.url) return "";
    return s.url + "?theme=" + encodeURIComponent(s.theme) + "&k=" + frameKey();
  };

  const themeLabel = (t: { name: string; source: string }) =>
    t.source === "fallback" && !t.name.includes("Library Toolbox") ? t.name : t.name;

  const themesFrom = () => {
    switch (state()?.themesFrom) {
      case "themes-file":
        return "listed in the library's themes file";
      case "detected":
        return "detected in the source";
      case "fallback":
        return "Library Toolbox light and dark, because the library ships no theme";
      default:
        return "";
    }
  };

  return (
    <section class="flex flex-col gap-3 rounded-lg border bg-card p-4" aria-labelledby="demo-view-title">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="demo-view-title" class="text-lg font-semibold">Demo</h2>
          <p class="text-sm text-muted-foreground">
            Runs inside Library Toolbox. The component list is derived from the library source, so a library
            that ships no demo still gets one.
          </p>
        </div>
        <Show when={state() && status() !== "idle"}>
          <span class="text-sm text-muted-foreground">
            {statusText[status()] ?? status()}
            <Show when={state()?.message}>: {state()?.message}</Show>
          </span>
        </Show>
      </div>

      <Show when={!props.lib.demoView}>
        <p class="text-muted-foreground">This library has no demo view recipe in the catalog yet.</p>
      </Show>
      <Show when={props.lib.demoView && !props.lib.demoView?.available}>
        <p class="text-muted-foreground">The demo view cannot be prepared here: {props.lib.demoView?.reason}.</p>
      </Show>

      <div class="flex flex-wrap gap-2">
        <Show when={props.lib.demoView?.available && !asking() && !running() && !busy(status())}>
          <Button onClick={review}>{state()?.fetched ? "Prepare the demo view..." : "Fetch and prepare the demo view..."}</Button>
        </Show>
        <Show when={running() || busy(status())}>
          <Button variant="outline" onClick={stop}>Stop</Button>
        </Show>
        <Show when={state()?.fetched && !busy(status()) && !running() && !askingClean()}>
          <Button variant="outline" onClick={() => setAskingClean(true)}>Remove demo files...</Button>
        </Show>
      </div>

      <Show when={asking() && plan()}>
        <div class="flex flex-col gap-2 rounded-md border p-3">
          <p class="text-sm font-medium">These commands will run, in order:</p>
          <ol class="flex flex-col gap-1 font-mono text-xs">
            <For each={plan()!.steps}>
              {(st) => (
                <li class="overflow-x-auto whitespace-nowrap">
                  <span class="text-muted-foreground">{st.cwd}&gt; </span>
                  {st.command}
                </li>
              )}
            </For>
          </ol>
          <p class="text-xs text-muted-foreground">Sandbox folder: {plan()!.sandbox}</p>
          <p class="text-xs text-muted-foreground">{plan()!.note}</p>
          <div class="flex gap-2">
            <Button onClick={confirmStart}>Confirm and prepare</Button>
            <Button variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </div>
      </Show>

      <Show when={askingClean()}>
        <div class="flex flex-col gap-2 rounded-md border p-3">
          <p class="text-sm">Stop the demo view and delete {state()?.sandbox}?</p>
          <div class="flex gap-2">
            <Button variant="secondary" onClick={clean}>Delete demo files</Button>
            <Button variant="outline" onClick={() => setAskingClean(false)}>Cancel</Button>
          </div>
        </div>
      </Show>

      <Show when={running()}>
        <div class="lt-demo-skeleton">
          <div class="lt-demo-toolbar">
            <label class="flex items-center gap-2 text-sm">
              Theme
              <select
                class="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={state()?.theme ?? ""}
                onChange={(e) => chooseTheme(e.currentTarget.value)}
              >
                <For each={state()?.themes ?? []}>
                  {(t) => <option value={t.id}>{themeLabel(t)}</option>}
                </For>
              </select>
            </label>
            <span class="text-xs text-muted-foreground">{themesFrom()}</span>
            <span class="ml-auto text-xs text-muted-foreground">
              {state()?.components} components from source
            </span>
            <Button variant="ghost" size="sm" onClick={() => setShowManifest((v) => !v)}>
              {showManifest() ? "Hide manifest" : "Manifest"}
            </Button>
          </div>

          <Show when={state()?.layoutNote}>
            <p class="px-3 pb-2 text-xs text-muted-foreground">{state()?.layoutNote}.</p>
          </Show>

          <div class="lt-demo-body">
            <div class="lt-demo-render" aria-label="Demo render">
              <Show
                when={isDui()}
                fallback={
                  <iframe
                    ref={frame}
                    class="lt-demo-frame"
                    title={props.lib.name + " demo"}
                    src={frameSrc()}
                    sandbox="allow-scripts"
                    onLoad={() => post({ type: "lt-theme", theme: state()?.theme })}
                  />
                }
              >
                <Show when={image()} fallback={<p class="p-4 text-sm text-muted-foreground">Rendering...</p>}>
                  <img class="lt-demo-image" src={image()} alt={props.lib.name + " components, theme " + (state()?.theme ?? "")} />
                </Show>
              </Show>
            </div>

            <div class="lt-demo-styles">
              <div class="flex flex-wrap items-center gap-1 border-b px-2 py-1">
                <For each={files()}>
                  {(f, i) => (
                    <button
                      type="button"
                      class={"rounded px-2 py-0.5 font-mono text-xs " + (i() === fileIdx() ? "bg-accent text-accent-foreground" : "hover:bg-muted")}
                      onClick={() => pickFile(i())}
                      title={f.path}
                    >
                      {f.path.split("/").pop()}
                      <Show when={f.edited}> *</Show>
                    </button>
                  )}
                </For>
              </div>
              <Show when={current()} fallback={<p class="p-3 text-sm text-muted-foreground">This theme has no style files.</p>}>
                <StyleEditor
                  value={draft()}
                  language={current()!.language}
                  label={"Style file " + current()!.path}
                  onInput={edit}
                />
                <div class="flex flex-wrap items-center gap-2 border-t px-2 py-1">
                  <Button size="sm" onClick={save} disabled={!dirty()}>Save</Button>
                  <Button size="sm" variant="outline" onClick={revert} disabled={!current()!.edited && !dirty()}>
                    Revert to original
                  </Button>
                  <span class="text-xs text-muted-foreground">
                    {isDui()
                      ? "Saving renders the components again."
                      : "Edits preview live; Save writes the sandbox copy."}
                  </span>
                </div>
              </Show>
            </div>
          </div>
        </div>
      </Show>

      <Show when={showManifest() && running()}>
        <pre class="max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{manifest()}</pre>
      </Show>

      <Show when={running() && components().length > 0}>
        <details class="text-sm">
          <summary class="cursor-pointer">Components in the manifest ({components().length})</summary>
          <ul class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-3">
            <For each={components()}>
              {(c) => (
                <li>
                  {c.tag || c.name} <span class="text-muted-foreground">{c.props} props</span>
                  <Show when={!c.renderable}> <span class="text-muted-foreground">(listed only)</span></Show>
                </li>
              )}
            </For>
          </ul>
        </details>
      </Show>

      <Show when={state() && state()!.log.length > 0 && (status() === "failed" || busy(status()))}>
        <pre class="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{state()!.log.join("\n")}</pre>
      </Show>
      <Show when={error()}>
        <p class="text-sm text-destructive">{error()}</p>
      </Show>
    </section>
  );
};
