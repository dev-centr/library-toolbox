import type { ValidComponent } from "@solidjs/web";
import { merge, omit } from "solid-js";

import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import * as TextFieldPrimitive from "@kobalte/core/text-field";

import { cn } from "~/lib/utils";

type TextFieldRootProps<T extends ValidComponent = "div"> = TextFieldPrimitive.TextFieldRootProps<T> & {
  class?: string | undefined;
};

const TextField = <T extends ValidComponent = "div">(props: PolymorphicProps<T, TextFieldRootProps<T>>) => {
  const others = omit(props as TextFieldRootProps, "class");
  return <TextFieldPrimitive.Root class={cn("flex flex-col gap-1.5", props.class)} {...others} />;
};

type TextFieldInputProps<T extends ValidComponent = "input"> = TextFieldPrimitive.TextFieldInputProps<T> & {
  class?: string | undefined;
  type?: "text" | "search" | "number" | "url" | "email" | "password";
};

const TextFieldInput = <T extends ValidComponent = "input">(rawProps: PolymorphicProps<T, TextFieldInputProps<T>>) => {
  const props = merge({ type: "text" }, rawProps) as TextFieldInputProps;
  const others = omit(props, "type", "class");
  return (
    <TextFieldPrimitive.Input
      type={props.type}
      class={cn(
        "flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-base ring-offset-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm",
        props.class,
      )}
      {...others}
    />
  );
};

type TextFieldLabelProps<T extends ValidComponent = "label"> = TextFieldPrimitive.TextFieldLabelProps<T> & {
  class?: string | undefined;
};

const TextFieldLabel = <T extends ValidComponent = "label">(props: PolymorphicProps<T, TextFieldLabelProps<T>>) => {
  const others = omit(props as TextFieldLabelProps, "class");
  return <TextFieldPrimitive.Label class={cn("text-sm font-medium leading-none", props.class)} {...others} />;
};

export { TextField, TextFieldInput, TextFieldLabel };