import { createMemo } from "solid-js";
import type { Component } from "solid-js";

/**
 * A stripped-down file editor with syntax coloring only: a colored <pre> behind a transparent
 * <textarea>, with both layers scrolled together. No completion, linting, or folding.
 * Vibrato's editor is native DUI code, so it cannot run in this webview; this is the minimal
 * replacement until a shared editor exists.
 */

type Tok = { text: string; cls: string };

const cssRe =
  /(\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(@[\w-]+)|(#[0-9a-fA-F]{3,8}\b)|(-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b)|(--[\w-]+)|([\w-]+)(?=\s*:)|([{}:;,()])/g;

const kdlRe =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("""[\s\S]*?"""|"(?:[^"\\]|\\.)*")|(^[ \t]*[\w.\/-]+)|(\b(?:true|false|null)\b)|(#[0-9a-fA-F]{3,8}\b)|(-?\d+(?:\.\d+)?\b)|([\w-]+)(?==)|([{}=;()])/gm;

function tokenize(src: string, lang: string): Tok[] {
  const re = lang === "kdl" ? kdlRe : lang === "css" || lang === "scss" ? cssRe : null;
  if (!re) return [{ text: src, cls: "" }];
  const classes =
    lang === "kdl"
      ? ["tok-com", "tok-str", "tok-node", "tok-kw", "tok-num", "tok-num", "tok-prop", "tok-pun"]
      : ["tok-com", "tok-str", "tok-kw", "tok-num", "tok-num", "tok-prop", "tok-prop", "tok-pun"];
  const out: Tok[] = [];
  let last = 0;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push({ text: src.slice(last, m.index), cls: "" });
    let cls = "";
    for (let g = 1; g < m.length; g++) {
      if (m[g] !== undefined) {
        cls = classes[g - 1] ?? "";
        break;
      }
    }
    out.push({ text: m[0], cls });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < src.length) out.push({ text: src.slice(last), cls: "" });
  return out;
}

export const StyleEditor: Component<{
  value: string;
  language: string;
  label: string;
  onInput: (v: string) => void;
}> = (props) => {
  const toks = createMemo(() => tokenize(props.value, props.language));
  let pre: HTMLPreElement | undefined;
  let gutter: HTMLPreElement | undefined;
  const lines = createMemo(() => props.value.split("\n").length);
  const sync = (e: Event) => {
    const t = e.currentTarget as HTMLTextAreaElement;
    if (pre) {
      pre.scrollTop = t.scrollTop;
      pre.scrollLeft = t.scrollLeft;
    }
    if (gutter) gutter.scrollTop = t.scrollTop;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const t = e.currentTarget as HTMLTextAreaElement;
    const s = t.selectionStart;
    const v = t.value.slice(0, s) + "  " + t.value.slice(t.selectionEnd);
    props.onInput(v);
    queueMicrotask(() => t.setSelectionRange(s + 2, s + 2));
  };
  return (
    <div class="lt-editor">
      <pre class="lt-editor-gutter" ref={gutter} aria-hidden="true">
        {Array.from({ length: lines() }, (_, i) => i + 1).join("\n")}
      </pre>
      <div class="lt-editor-body">
        <pre class="lt-editor-pre" ref={pre} aria-hidden="true">
          {toks().map((t) => (t.cls ? <span class={t.cls}>{t.text}</span> : t.text))}
          {"\n"}
        </pre>
        <textarea
          class="lt-editor-ta"
          aria-label={props.label}
          spellcheck={false}
          autocapitalize="off"
          autocomplete="off"
          value={props.value}
          onInput={(e) => props.onInput(e.currentTarget.value)}
          onScroll={sync}
          onKeyDown={onKey}
        />
      </div>
    </div>
  );
};
