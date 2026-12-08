import { Show } from "solid-js";
import type { Component } from "solid-js";

import { api } from "~/api";
import { syncCatalog } from "~/store";
import { UpdatesDiagnosticsBox } from "./UpdatesDiagnosticsBox";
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
  </div>
);

export const About: Component = () => {
  return (
    <div class="flex max-w-3xl flex-col gap-4">
      <div class="flex items-center justify-between gap-2">
        <h1 class="text-2xl font-semibold tracking-tight">Settings — Updates &amp; Diagnostics</h1>
        <Button variant="outline" size="sm" onClick={() => syncCatalog()}>
          Reload catalog
        </Button>
      </div>
      <UpdatesDiagnosticsBox />
    </div>
  );
};
