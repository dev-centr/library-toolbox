import type { Component } from "solid-js";
import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";

import { cn } from "~/lib/utils";

const Card: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={cn("rounded-lg border bg-card text-card-foreground shadow-tile", props.class)} {...others} />;
};

const CardHeader: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={cn("flex flex-col gap-1.5 p-4", props.class)} {...others} />;
};

const CardTitle: Component<ComponentProps<"h3">> = (props) => {
  const others = omit(props, "class");
  return <h3 class={cn("text-base font-semibold leading-tight tracking-tight", props.class)} {...others} />;
};

const CardDescription: Component<ComponentProps<"p">> = (props) => {
  const others = omit(props, "class");
  return <p class={cn("text-sm text-muted-foreground", props.class)} {...others} />;
};

const CardContent: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={cn("p-4 pt-0", props.class)} {...others} />;
};

const CardFooter: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={cn("flex items-center p-4 pt-0", props.class)} {...others} />;
};

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };