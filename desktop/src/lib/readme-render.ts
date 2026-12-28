/**
 * Safe client-side Markdown & AsciiDoc README renderer for desktop apps.
 * Escapes all raw HTML first (zero XSS surface), generates slugged heading IDs for the
 * outline menu, supports GFM tables, fenced code blocks, task lists, GitHub Alerts,
 * AsciiDoc headings/blocks/admonitions, and resolves relative image/link URLs.
 */

export interface ReadmeHeading {
  level: number;
  id: string;
  text: string;
}

export interface RenderedReadme {
  html: string;
  headings: ReadmeHeading[];
}

export interface RenderReadmeOptions {
  repoUrl?: string;
  sourceUrl?: string;
  readmePath?: string;
  defaultBranch?: string;
}

function escHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/<[^>]+>/g, "")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 64) || "section"
  );
}

function makeBaseUrls(opts: RenderReadmeOptions): { rawBase: string; blobBase: string } {
  const repo = (opts.repoUrl ?? "").replace(/\.git$/, "").replace(/\/$/, "");
  const branch = opts.defaultBranch || "main";
  const dir = (opts.readmePath ?? "").includes("/")
    ? (opts.readmePath ?? "").split("/").slice(0, -1).join("/") + "/"
    : "";
  const gh = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)$/i.exec(repo);
  if (gh) {
    return {
      rawBase: `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${branch}/${dir}`,
      blobBase: `https://github.com/${gh[1]}/${gh[2]}/blob/${branch}/${dir}`,
    };
  }
  const gl = /^https?:\/\/gitlab\.com\/(.+)$/i.exec(repo);
  if (gl) {
    return {
      rawBase: `https://gitlab.com/${gl[1]}/-/raw/${branch}/${dir}`,
      blobBase: `https://gitlab.com/${gl[1]}/-/blob/${branch}/${dir}`,
    };
  }
  const cb = /^https?:\/\/codeberg\.org\/([^/]+)\/([^/]+)$/i.exec(repo);
  if (cb) {
    return {
      rawBase: `https://codeberg.org/${cb[1]}/${cb[2]}/raw/branch/${branch}/${dir}`,
      blobBase: `https://codeberg.org/${cb[1]}/${cb[2]}/src/branch/${branch}/${dir}`,
    };
  }
  return { rawBase: "", blobBase: repo ? `${repo}/` : "" };
}

function resolveUrl(href: string, isImage: boolean, bases: { rawBase: string; blobBase: string }): string {
  const u = href.trim();
  if (!u || u.startsWith("#")) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^(javascript|vbscript|data):/i.test(u)) return "";
  if (u.startsWith("//")) return `https:${u}`;
  const clean = u.replace(/^\.\//, "").replace(/^\/+/, "");
  const base = isImage ? bases.rawBase : bases.blobBase;
  return base ? `${base}${clean}` : u;
}

function renderInlineMd(raw: string, bases: { rawBase: string; blobBase: string }): string {
  // Extract inline code first so formatting rules do not run inside backticks.
  const codes: string[] = [];
  let s = raw.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = codes.push(`<code>${escHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  // Images: ![alt](url)
  const tokens: string[] = [];
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt: string, src: string) => {
    const resolved = resolveUrl(src, true, bases);
    if (!resolved) return "";
    const idx = tokens.push(`<img src="${escHtml(resolved)}" alt="${escHtml(alt)}" loading="lazy">`) - 1;
    return `\u0000TOK${idx}\u0000`;
  });

  // Links: [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, href: string) => {
    const resolved = resolveUrl(href, false, bases);
    const inner = renderInlineMd(label, bases);
    if (!resolved) return inner;
    const idx = tokens.push(`<a href="${escHtml(resolved)}">${inner}</a>`) - 1;
    return `\u0000TOK${idx}\u0000`;
  });

  s = escHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  s = s.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)] ?? "");
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codes[Number(i)] ?? "");
  return s;
}

function renderMarkdown(content: string, bases: { rawBase: string; blobBase: string }): RenderedReadme {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const headings: ReadmeHeading[] = [];
  const usedIds = new Map<string, number>();

  const nextId = (text: string) => {
    const base = slugify(text);
    const n = usedIds.get(base) ?? 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };

  let i = 0;
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];

  const flushCode = () => {
    const cls = codeLang ? ` class="language-${escHtml(codeLang)}"` : "";
    out.push(`<pre><code${cls}>${escHtml(codeBuf.join("\n"))}</code></pre>`);
    codeBuf = [];
    codeLang = "";
    inCode = false;
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks
    const fence = /^```([^\s`]*)/.exec(line.trim());
    if (fence) {
      if (inCode) {
        flushCode();
      } else {
        inCode = true;
        codeLang = fence[1] || "";
        codeBuf = [];
      }
      i++;
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      i++;
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // Headings
    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      const rawText = hm[2].replace(/\s+#+$/, "").trim();
      const id = nextId(rawText);
      headings.push({ level, id, text: rawText.replace(/`([^`]+)`/g, "$1") });
      out.push(`<h${level} id="${escHtml(id)}">${renderInlineMd(rawText, bases)}</h${level}>`);
      i++;
      continue;
    }

    // GitHub Alert / Blockquote
    if (line.trimStart().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith(">")) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(quoteLines[0]?.trim() ?? "");
      if (alertMatch) {
        const kind = alertMatch[1].toLowerCase();
        const label = alertMatch[1].charAt(0).toUpperCase() + alertMatch[1].slice(1).toLowerCase();
        const body = quoteLines
          .slice(1)
          .filter((l) => l.trim())
          .map((l) => `<p>${renderInlineMd(l, bases)}</p>`)
          .join("");
        out.push(`<div class="readme-alert readme-alert-${kind}"><p class="readme-alert-title">${label}</p>${body}</div>`);
      } else {
        out.push(`<blockquote>${quoteLines.map((l) => (l.trim() ? `<p>${renderInlineMd(l, bases)}</p>` : "")).join("")}</blockquote>`);
      }
      continue;
    }

    // GFM Table
    if (i + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      out.push(
        `<div class="readme-table-wrap"><table><thead><tr>${headers.map((h) => `<th>${renderInlineMd(h, bases)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInlineMd(r[ci] ?? "", bases)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }

    // Unordered or task list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*[-*+]\s+/, "");
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(`<li class="readme-task"><input type="checkbox" disabled${checked ? " checked" : ""}> ${renderInlineMd(task[2], bases)}</li>`);
        } else {
          items.push(`<li>${renderInlineMd(text, bases)}</li>`);
        }
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMd(lines[i].replace(/^\s*\d+\.\s+/, ""), bases)}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Skip raw HTML block wrapper lines cleanly (safe fallback so badges don't show noisy raw tags)
    if (/^\s*<\/?(div|picture|source|details|summary|p|br|a|img|h[1-6]|table|thead|tbody|tr|td|th|center)\b[^>]*>\s*$/i.test(line)) {
      const imgM = /<img\b[^>]*src="([^"]+)"[^>]*>/i.exec(line);
      if (imgM) {
        const altM = /alt="([^"]*)"/i.exec(line);
        const resolved = resolveUrl(imgM[1], true, bases);
        if (resolved) out.push(`<p><img src="${escHtml(resolved)}" alt="${escHtml(altM?.[1] ?? "")}" loading="lazy"></p>`);
      }
      i++;
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+\.\s|\s*>)/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i++;
    }
    if (para.length) {
      out.push(`<p>${renderInlineMd(para.join(" "), bases)}</p>`);
    } else {
      i++;
    }
  }

  if (inCode) flushCode();
  return { html: out.join("\n"), headings };
}

function renderInlineAdoc(raw: string, bases: { rawBase: string; blobBase: string }): string {
  const tokens: string[] = [];
  let s = raw.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = tokens.push(`<code>${escHtml(code)}</code>`) - 1;
    return `\u0000A${idx}\u0000`;
  });
  s = s.replace(/link:([^\s\[]+)\[([^\]]*)\]/g, (_, href: string, label: string) => {
    const resolved = resolveUrl(href, false, bases);
    const idx = tokens.push(resolved ? `<a href="${escHtml(resolved)}">${escHtml(label || href)}</a>` : escHtml(label || href)) - 1;
    return `\u0000A${idx}\u0000`;
  });
  s = s.replace(/(https?:\/\/[^\s\[]+)\[([^\]]*)\]/g, (_, href: string, label: string) => {
    const idx = tokens.push(`<a href="${escHtml(href)}">${escHtml(label || href)}</a>`) - 1;
    return `\u0000A${idx}\u0000`;
  });
  s = escHtml(s);
  s = s.replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>");
  s = s.replace(/\u0000A(\d+)\u0000/g, (_, i) => tokens[Number(i)] ?? "");
  return s;
}

function renderAsciiDoc(content: string, bases: { rawBase: string; blobBase: string }): RenderedReadme {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const headings: ReadmeHeading[] = [];
  const usedIds = new Map<string, number>();

  const nextId = (text: string) => {
    const base = slugify(text);
    const n = usedIds.get(base) ?? 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };

  let i = 0;
  let inListing = false;
  let listingBuf: string[] = [];
  let pendingLang = "";

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "----") {
      if (inListing) {
        const cls = pendingLang ? ` class="language-${escHtml(pendingLang)}"` : "";
        out.push(`<pre><code${cls}>${escHtml(listingBuf.join("\n"))}</code></pre>`);
        listingBuf = [];
        pendingLang = "";
        inListing = false;
      } else {
        inListing = true;
        listingBuf = [];
      }
      i++;
      continue;
    }
    if (inListing) {
      listingBuf.push(line);
      i++;
      continue;
    }
    const srcAttr = /^\[source(?:,([^\]]+))?\]/.exec(line.trim());
    if (srcAttr) {
      pendingLang = (srcAttr[1] ?? "").trim();
      i++;
      continue;
    }
    if (!line.trim() || /^:[\w-]+:/.test(line.trim()) || line.trim().startsWith("//")) {
      i++;
      continue;
    }
    const hm = /^(={1,6})\s+(.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      const text = hm[2].trim();
      const id = nextId(text);
      headings.push({ level, id, text });
      out.push(`<h${level} id="${escHtml(id)}">${renderInlineAdoc(text, bases)}</h${level}>`);
      i++;
      continue;
    }
    const imgM = /^image::([^\[]+)\[([^\]]*)\]/.exec(line.trim());
    if (imgM) {
      const resolved = resolveUrl(imgM[1], true, bases);
      const alt = imgM[2].split(",")[0]?.trim() ?? "";
      if (resolved) out.push(`<p><img src="${escHtml(resolved)}" alt="${escHtml(alt)}" loading="lazy"></p>`);
      i++;
      continue;
    }
    if (/^\s*\*+\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\*+\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineAdoc(lines[i].replace(/^\s*\*+\s+/, ""), bases)}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }
    const adm = /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):\s*(.*)$/.exec(line.trim());
    if (adm) {
      const kind = adm[1].toLowerCase();
      out.push(`<div class="readme-alert readme-alert-${kind}"><p class="readme-alert-title">${adm[1]}</p><p>${renderInlineAdoc(adm[2], bases)}</p></div>`);
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(={1,6}\s|----|\*+\s|\[source|image::)/.test(lines[i])) {
      para.push(lines[i].trim());
      i++;
    }
    if (para.length) out.push(`<p>${renderInlineAdoc(para.join(" "), bases)}</p>`);
    else i++;
  }
  return { html: out.join("\n"), headings };
}

export function renderReadmeDocument(content: string, format: string, opts: RenderReadmeOptions = {}): RenderedReadme {
  const bases = makeBaseUrls(opts);
  if (format === "asciidoc" || format === "adoc") return renderAsciiDoc(content, bases);
  if (format === "text") return { html: `<pre>${escHtml(content)}</pre>`, headings: [] };
  return renderMarkdown(content, bases);
}
