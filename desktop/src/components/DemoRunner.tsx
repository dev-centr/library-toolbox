import { createSignal, For, onSettled, Show } from "solid-js";
import type { Component } from "solid-js";

import { api, type DemoPlan, type DemoState, type LibraryDetail } from "~/api";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

const busy = (s: string) => s === "fetching" || s === "installing" || s === "starting";

/**
 * Local demo runner panel. Nothing is downloaded or run until the user opens the plan,
 * reads the exact commands, and presses the confirm button.
 */
export const DemoRunner: Component<{ lib: LibraryDetail }> = (props) => {
  const [plan, setPlan] = createSignal<DemoPlan | null>(null);
  const [state, setState] = createSignal<DemoState | null>(null);
  const [asking, setAsking] = createSignal(false);
  const [askingClean, setAskingClean] = createSignal(false);
  const [error, setError] = createSignal("");
  let timer: ReturnType<typeof setInterval> | undefined;

  const refresh = async () => {
    try {
      setState(await api.demoStatus(props.lib.id));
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
      setPlan(await api.demoPlan(props.lib.id));
      setAsking(true);
    } catch (e) {
      setError(String(e));
    }
  };

  const confirmRun = async () => {
    setAsking(false);
    setError("");
    try {
      setState(await api.demoStart(props.lib.id));
    } catch (e) {
      setError(String(e));
    }
  };

  const stop = async () => {
    try {
      setState(await api.demoStop(props.lib.id));
    } catch (e) {
      setError(String(e));
    }
  };

  const clean = async () => {
    setAskingClean(false);
    try {
      setState(await api.demoClean(props.lib.id));
    } catch (e) {
      setError(String(e));
    }
  };

  const status = () => state()?.status ?? "idle";
  const runnable = () => props.lib.demoRun?.runnable === true;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Run the demo locally</CardTitle>
        <CardDescription>
          Fetches this library's demo into a sandbox folder on this computer and runs it on 127.0.0.1 and shows it here, so you can
          check it yourself. Nothing is downloaded or run until you confirm.
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-3">
        <Show when={!props.lib.demoRun}>
          <p class="text-muted-foreground">This library has no runnable demo in the catalog yet.</p>
        </Show>
        <Show when={props.lib.demoRun && !runnable()}>
          <p class="text-muted-foreground">This demo cannot run here: {props.lib.demoRun?.reason}.</p>
        </Show>

        <Show when={state() && status() !== "idle"}>
          <p class="text-sm">
            Status: <span class="font-medium">{status()}</span>
            <Show when={state()?.message}> <span class="text-muted-foreground">{state()?.message}</span></Show>
          </p>
        </Show>

        <div class="flex flex-wrap gap-2">
          <Show when={runnable() && !asking() && status() !== "running" && !busy(status())}>
            <Button onClick={review}>Review commands...</Button>
          </Show>
          <Show when={status() === "running" || busy(status())}>
            <Button variant="outline" onClick={stop}>Stop</Button>
          </Show>
          <Show when={state()?.fetched && !busy(status()) && status() !== "running" && !askingClean()}>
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
              <Button onClick={confirmRun}>Confirm and run</Button>
              <Button variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
            </div>
          </div>
        </Show>

        <Show when={status() === "running" && state()?.url}>
          <div class="lt-demo-skeleton">
            <div class="lt-demo-toolbar">
              <span class="text-sm">Shipped demo, shown inside Library Toolbox</span>
              <span class="ml-auto font-mono text-xs text-muted-foreground">{state()!.url}</span>
            </div>
            <div class="lt-demo-render">
              <iframe
                class="lt-demo-frame"
                title={props.lib.name + " shipped demo"}
                src={state()!.url}
                sandbox="allow-scripts allow-same-origin allow-forms"
              />
            </div>
          </div>
        </Show>

        <Show when={askingClean()}>
          <div class="flex flex-col gap-2 rounded-md border p-3">
            <p class="text-sm">Stop the demo if it runs, and delete {state()?.sandbox}?</p>
            <div class="flex gap-2">
              <Button variant="secondary" onClick={clean}>Delete demo files</Button>
              <Button variant="outline" onClick={() => setAskingClean(false)}>Cancel</Button>
            </div>
          </div>
        </Show>

        <Show when={state() && state()!.log.length > 0 && status() !== "idle"}>
          <pre class="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{state()!.log.join("\n")}</pre>
        </Show>
        <Show when={error()}>
          <p class="text-sm text-destructive">{error()}</p>
        </Show>
      </CardContent>
    </Card>
  );
};
