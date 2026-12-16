import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Compartment, EditorState, type Extension, RangeSetBuilder, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightTrailingWhitespace,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { highlightSelectionMatches, openSearchPanel, closeSearchPanel, searchPanelOpen, search, searchKeymap } from "@codemirror/search";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { tags } from "@lezer/highlight";
import { Code2, Columns2, Copy, Download, Eye, Redo2, Save, Search, Undo2, WrapText } from "lucide-react";
import { downloadUrl, fsBase, isHtml, type FileEntry } from "@/lib/files";
import { useT } from "@/lib/i18n";
import { download } from "@/lib/download";
import { languageFor } from "@/lib/editorLang";
import { setUnsavedCheck } from "@/lib/unsaved";
import { Button, Spinner, cn } from "@/components/ui";

const MAX_BYTES = 5 * 1024 * 1024;
const PREFS_KEY = "intersphere.editor";

/** HTML files: source, rendered page, or both side by side (wide screens). */
export type HtmlView = "code" | "preview" | "split";
type Prefs = { wrap: boolean; dupes: boolean; htmlView: HtmlView };
const DEFAULT_PREFS: Prefs = { wrap: true, dupes: false, htmlView: "code" };
function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}
function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}

type Loaded = { text: string; crlf: boolean; bom: boolean } | { binary: true } | { tooBig: true };

async function loadFile(entry: FileEntry): Promise<Loaded> {
  if (entry.size > MAX_BYTES) return { tooBig: true };
  const r = await fetch(downloadUrl(entry.path, true, entry.drive));
  if (!r.ok) throw new Error(String(r.status));
  const bytes = new Uint8Array(await r.arrayBuffer());
  // NUL bytes in the first 8 KB: a binary file without a telling extension.
  if (bytes.subarray(0, 8192).includes(0)) return { binary: true };
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = new TextDecoder("utf-8").decode(bytes); // strips the BOM
  return { text, crlf: /\r\n/.test(text.slice(0, 65536)), bom };
}

// ---- Highlight duplicate lines ------------------------------------------------------

/** Lines that only hold brackets or are very short ("}", "fi", "---") repeat naturally – not worth marking. */
const dupKey = (line: string) => {
  const s = line.trim();
  return s.length >= 4 && /[\p{L}\p{N}]/u.test(s) ? s : null;
};

function countLines(doc: Text) {
  const counts = new Map<string, number>();
  for (let i = 1; i <= doc.lines; i++) {
    const k = dupKey(doc.line(i).text);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

const dupLine = Decoration.line({ class: "cm-dupLine" });

const duplicateLines = ViewPlugin.fromClass(
  class {
    counts: Map<string, number>;
    decorations: DecorationSet;
    total = 0;
    constructor(view: EditorView) {
      this.counts = countLines(view.state.doc);
      this.total = this.sum();
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) {
        this.counts = countLines(u.state.doc);
        this.total = this.sum();
      }
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    sum() {
      let n = 0;
      for (const c of this.counts.values()) if (c > 1) n += c;
      return n;
    }
    build(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to; ) {
          const line = view.state.doc.lineAt(pos);
          const k = dupKey(line.text);
          if (k && (this.counts.get(k) ?? 0) > 1) b.add(line.from, line.from, dupLine);
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---- Look ---------------------------------------------------------------------------

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "#0d1117", color: "#e6edf3" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.6" },
    ".cm-content": { caretColor: "#58a6ff", paddingBottom: "40vh" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#58a6ff", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "#264f78 !important" },
    ".cm-gutters": { backgroundColor: "#0d1117", color: "#6e7681", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#e6edf3" },
    ".cm-activeLine": { backgroundColor: "#ffffff08" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px" },
    ".cm-foldGutter .cm-gutterElement": { color: "#6e7681", padding: "0 4px" },
    ".cm-foldPlaceholder": { backgroundColor: "#30363d", border: "none", color: "#8b949e", padding: "0 6px" },
    ".cm-selectionMatch": { backgroundColor: "#3fb95040", borderRadius: "2px", outline: "1px solid #3fb95080" },
    ".cm-searchMatch": { backgroundColor: "#d2992240", outline: "1px solid #d29922" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#d29922aa" },
    "&.cm-focused .cm-matchingBracket": { backgroundColor: "#3fb95033", outline: "1px solid #3fb950" },
    ".cm-nonmatchingBracket": { color: "#f85149" },
    ".cm-trailingSpace": { backgroundColor: "#f8514933" },
    ".cm-dupLine": { backgroundColor: "#d2992214", boxShadow: "inset 3px 0 0 #d29922" },
    ".cm-specialChar": { color: "#f85149" },
    ".cm-panels": { backgroundColor: "#161b22", color: "#e6edf3" },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid #30363d" },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid #30363d" },
    ".cm-search": { padding: "8px 10px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", fontSize: "13px" },
    ".cm-search br": { flexBasis: "100%", height: 0 },
    ".cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", color: "#8b949e" },
    ".cm-textfield": {
      backgroundColor: "#0d1117",
      border: "1px solid #30363d",
      borderRadius: "8px",
      color: "#e6edf3",
      padding: "5px 8px",
      fontSize: "max(13px, var(--cm-input-size, 13px))",
      minWidth: "0",
      flex: "1 1 160px",
    },
    ".cm-textfield:focus": { outline: "none", borderColor: "#58a6ff" },
    ".cm-button": { backgroundImage: "none", backgroundColor: "#21262d", border: "1px solid #30363d", borderRadius: "8px", color: "#e6edf3", padding: "4px 10px", margin: 0 },
    ".cm-button:hover": { backgroundColor: "#30363d" },
    ".cm-panel button[name=close]": { color: "#8b949e", fontSize: "20px", right: "8px", top: "4px" },
    ".cm-tooltip": { backgroundColor: "#161b22", border: "1px solid #30363d", color: "#e6edf3" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword, tags.definitionKeyword], color: "#ff7b72" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "#a5d6ff" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "#79c0ff" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#8b949e", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#d2a8ff" },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "#ffa657" },
  { tag: [tags.propertyName, tags.attributeName], color: "#79c0ff" },
  { tag: [tags.definition(tags.variableName)], color: "#ffa657" },
  { tag: [tags.tagName, tags.angleBracket], color: "#7ee787" },
  { tag: [tags.meta, tags.processingInstruction], color: "#8b949e" },
  { tag: tags.heading1, color: "#79c0ff", fontWeight: "700", fontSize: "1.25em" },
  { tag: tags.heading2, color: "#79c0ff", fontWeight: "700", fontSize: "1.12em" },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], color: "#79c0ff", fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700", color: "#e6edf3" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "#58a6ff", textDecoration: "underline" },
  { tag: tags.monospace, color: "#a5d6ff" },
  { tag: tags.quote, color: "#8b949e" },
  { tag: [tags.list, tags.contentSeparator], color: "#ffa657" },
  { tag: tags.inserted, color: "#7ee787", backgroundColor: "#2ea04326" },
  { tag: tags.deleted, color: "#ffa198", backgroundColor: "#f8514926" },
  { tag: tags.changed, color: "#ffa657" },
  { tag: tags.invalid, color: "#f85149" },
]);

const GERMAN = {
  Find: "Suchen",
  Replace: "Ersetzen",
  next: "Weiter",
  previous: "Zurück",
  all: "Alle",
  "match case": "Groß/klein",
  regexp: "Regulärer Ausdruck",
  "by word": "Ganzes Wort",
  replace: "Ersetzen",
  "replace all": "Alle ersetzen",
  close: "Schließen",
  "current match": "Aktueller Treffer",
  "on line": "in Zeile",
  "replaced match on line $": "Treffer in Zeile $ ersetzt",
  "replaced $ matches": "$ Treffer ersetzt",
  "Go to line": "Gehe zu Zeile",
  go: "Los",
  "Folded lines": "Eingeklappte Zeilen",
  "Unfolded lines": "Ausgeklappte Zeilen",
  "Fold line": "Zeile einklappen",
  "Unfold line": "Zeile ausklappen",
  "folded code": "eingeklappter Code",
  unfold: "ausklappen",
};

// ---- Component ----------------------------------------------------------------------

export default function TextEditor({ entry, initialView }: { entry: FileEntry; initialView?: HtmlView }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    loadFile(entry).then(
      (l) => alive && setLoaded(l),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [entry]);

  if (failed) return <p className="text-white/70">{t("error.generic")}</p>;
  if (!loaded) return <Spinner className="text-white/60" />;
  if ("tooBig" in loaded || "binary" in loaded)
    return (
      <div className="flex flex-col items-center gap-4 px-6 text-center">
        <p className="text-[14px] text-white/70">{"tooBig" in loaded ? t("files.tooBigToShow") : t("files.noPreview")}</p>
        <Button icon={<Download className="size-4" />} onClick={() => download({ url: downloadUrl(entry.path, false, entry.drive), name: entry.name })}>
          {t("files.download")}
        </Button>
      </div>
    );
  return (
    <Editor
      entry={entry}
      file={loaded}
      german={locale === "de"}
      initialView={initialView}
      onSaved={() => void qc.invalidateQueries({ queryKey: ["files"] })}
    />
  );
}

function Editor({
  entry,
  file,
  german,
  initialView,
  onSaved,
}: {
  entry: FileEntry;
  file: { text: string; crlf: boolean; bom: boolean };
  german: boolean;
  initialView?: HtmlView;
  onSaved: () => void;
}) {
  const { t } = useT();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef<Text | null>(null);
  const etag = useRef(entry.etag);
  const saveRef = useRef<() => void>(() => undefined);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "error" | null>(null);
  const [pos, setPos] = useState({ line: 1, col: 1, sel: 0 });
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [dupes, setDupes] = useState(0);
  const [lang, setLang] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const comp = useRef({ wrap: new Compartment(), dupes: new Compartment(), lang: new Compartment() }).current;
  const html = isHtml(entry);
  const [htmlView, setHtmlView] = useState<HtmlView>(() => initialView ?? loadPrefs().htmlView);
  const [page, setPage] = useState(file.text);
  const pageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Create the editor once per file.
  useEffect(() => {
    const p = loadPrefs();
    const extensions: Extension[] = [
      lineNumbers(),
      foldGutter(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      highlightTrailingWhitespace(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      // Marks every other occurrence of the selected text – or of the word under the cursor.
      highlightSelectionMatches({ highlightWordAroundCursor: true, minSelectionLength: 2 }),
      search({ top: true }),
      syntaxHighlighting(highlight),
      theme,
      german ? EditorState.phrases.of(GERMAN) : [],
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: () => (saveRef.current(), true) },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        indentWithTab,
      ]),
      comp.wrap.of(p.wrap ? EditorView.lineWrapping : []),
      comp.dupes.of(p.dupes ? duplicateLines : []),
      comp.lang.of([]),
      EditorView.updateListener.of((u) => {
        const s = u.state;
        if (u.docChanged) {
          setDirty(!s.doc.eq(saved.current!));
          setStatus(null);
          // The page preview follows the source, a moment after typing stops.
          clearTimeout(pageTimer.current);
          pageTimer.current = setTimeout(() => setPage(s.doc.toString()), 300);
        }
        if (u.docChanged || u.selectionSet) {
          const head = s.selection.main.head;
          const line = s.doc.lineAt(head);
          const sel = s.selection.ranges.reduce((n, r) => n + r.to - r.from, 0);
          setPos({ line: line.number, col: head - line.from + 1, sel });
        }
        setHist({ undo: undoDepth(s), redo: redoDepth(s) });
        setSearching(searchPanelOpen(s));
        setDupes(u.view.plugin(duplicateLines)?.total ?? 0);
      }),
    ];
    const state = EditorState.create({ doc: file.text, extensions });
    saved.current = state.doc;
    const v = new EditorView({ state, parent: host.current! });
    view.current = v;
    setDupes(v.plugin(duplicateLines)?.total ?? 0);
    // Focus only with a keyboard: on phones the on-screen keyboard would cover half the file.
    if (matchMedia("(pointer: fine)").matches) v.focus();

    let alive = true;
    void languageFor(entry.name).then((l) => {
      if (!alive || !l) return;
      setLang(l.label);
      v.dispatch({ effects: comp.lang.reconfigure(l.ext) });
    });
    return () => {
      alive = false;
      clearTimeout(pageTimer.current);
      v.destroy();
      view.current = null;
    };
  }, [entry.name, file, german, comp]);

  // Unsaved changes: ask before closing the viewer or the tab.
  useEffect(() => {
    setUnsavedCheck(() => !!view.current && !!saved.current && !view.current.state.doc.eq(saved.current));
    const onUnload = (e: BeforeUnloadEvent) => {
      if (view.current && saved.current && !view.current.state.doc.eq(saved.current)) e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      setUnsavedCheck(null);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);

  const save = async (force = false) => {
    const v = view.current;
    if (!v || saving) return;
    const doc = v.state.doc;
    let text = doc.toString();
    if (file.crlf) text = text.replace(/\n/g, "\r\n");
    if (file.bom) text = "﻿" + text;
    setSaving(true);
    try {
      const q = new URLSearchParams({ path: entry.path, overwrite: "1" });
      // Nextcloud: refuse to overwrite a version changed elsewhere in the meantime.
      if (!entry.drive && etag.current && !force) q.set("ifMatch", etag.current);
      const r = await fetch(`/api${fsBase(entry.drive)}/upload?${q}`, {
        method: "PUT",
        headers: { "x-intersphere": "1", "content-type": "application/octet-stream" },
        body: new Blob([text]),
      });
      if (r.status === 409 && !force) {
        setSaving(false);
        if (confirm(t("textEditor.changedElsewhere"))) return save(true);
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const fresh = (await r.json()) as FileEntry;
      etag.current = fresh.etag;
      saved.current = doc;
      setDirty(!v.state.doc.eq(doc));
      setStatus("saved");
      onSaved();
    } catch {
      setStatus("error");
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = () => void save();

  const toggle = (key: keyof Prefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    savePrefs(next);
    const v = view.current;
    if (!v) return;
    if (key === "wrap") v.dispatch({ effects: comp.wrap.reconfigure(next.wrap ? EditorView.lineWrapping : []) });
    else {
      v.dispatch({ effects: comp.dupes.reconfigure(next.dupes ? duplicateLines : []) });
      setDupes(v.plugin(duplicateLines)?.total ?? 0);
    }
  };

  const chooseView = (next: HtmlView) => {
    setHtmlView(next);
    const p = { ...loadPrefs(), htmlView: next };
    setPrefs(p);
    savePrefs(p);
    if (next !== "preview") requestAnimationFrame(() => view.current?.requestMeasure());
  };
  const showCode = !html || htmlView !== "preview";
  const showPage = html && htmlView !== "code";

  const run = (cmd: (v: EditorView) => boolean) => {
    const v = view.current;
    if (!v) return;
    cmd(v);
    v.focus();
  };

  const tool = "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] text-white/80 hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-transparent";
  const on = "bg-white/15 text-white";

  return (
    <div className="absolute inset-0 flex flex-col bg-[#0d1117] pt-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]" onClick={(e) => e.stopPropagation()}>
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 px-2 py-1.5 [scrollbar-width:none]">
        <button
          className={cn(tool, dirty && "bg-accent text-white hover:bg-accent/90")}
          disabled={!dirty || saving}
          onClick={() => void save()}
          title={`${t("textEditor.save")} (⌘S)`}
        >
          {saving ? <Spinner className="size-4" /> : <Save className="size-4" />}
          <span>{t("textEditor.save")}</span>
        </button>
        <span className="mx-1 h-5 w-px shrink-0 bg-white/10" />
        <button className={tool} disabled={!hist.undo} onClick={() => run(undo)} aria-label={t("textEditor.undo")} title={t("textEditor.undo")}>
          <Undo2 className="size-4" />
        </button>
        <button className={tool} disabled={!hist.redo} onClick={() => run(redo)} aria-label={t("textEditor.redo")} title={t("textEditor.redo")}>
          <Redo2 className="size-4" />
        </button>
        <button
          className={cn(tool, searching && on)}
          onClick={() => run(searching ? closeSearchPanel : openSearchPanel)}
          title={`${t("textEditor.search")} (⌘F)`}
        >
          <Search className="size-4" />
          <span className="hidden sm:inline">{t("textEditor.search")}</span>
        </button>
        <button className={cn(tool, prefs.wrap && on)} onClick={() => toggle("wrap")} title={t("textEditor.wrap")} aria-pressed={prefs.wrap}>
          <WrapText className="size-4" />
          <span className="hidden sm:inline">{t("textEditor.wrap")}</span>
        </button>
        <button className={cn(tool, prefs.dupes && on)} onClick={() => toggle("dupes")} title={t("textEditor.dupesHint")} aria-pressed={prefs.dupes}>
          <Copy className="size-4" />
          <span className="hidden sm:inline">{t("textEditor.dupes")}</span>
        </button>
        {html && (
          <>
            <span className="mx-1 h-5 w-px shrink-0 bg-white/10" />
            <button className={cn(tool, htmlView === "code" && on)} onClick={() => chooseView("code")} aria-pressed={htmlView === "code"} title={t("textEditor.viewCode")}>
              <Code2 className="size-4" />
              <span className="hidden sm:inline">{t("textEditor.viewCode")}</span>
            </button>
            <button className={cn(tool, htmlView === "preview" && on)} onClick={() => chooseView("preview")} aria-pressed={htmlView === "preview"} title={t("textEditor.viewPage")}>
              <Eye className="size-4" />
              <span className="hidden sm:inline">{t("textEditor.viewPage")}</span>
            </button>
            <button className={cn(tool, "hidden lg:flex", htmlView === "split" && on)} onClick={() => chooseView("split")} aria-pressed={htmlView === "split"} title={t("textEditor.viewSplit")}>
              <Columns2 className="size-4" />
              <span>{t("textEditor.viewSplit")}</span>
            </button>
          </>
        )}
        <div className="ml-auto shrink-0 pl-2 text-[12px] whitespace-nowrap text-white/50">
          {saving ? t("textEditor.saving") : dirty ? t("textEditor.unsaved") : status === "saved" ? t("textEditor.saved") : status === "error" ? <span className="text-red-400">{t("textEditor.saveFailed")}</span> : null}
        </div>
      </div>

      {/* Editor, and for HTML the rendered page (no scripts, own origin: cannot reach the app) */}
      <div className="flex min-h-0 flex-1">
        <div ref={host} className={cn("min-h-0 min-w-0 flex-1 text-[16px] md:text-[13.5px]", !showCode && "hidden", showPage && "max-lg:hidden")} />
        {showPage && (
          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-white", showCode && "lg:border-l lg:border-white/10")}>
            <iframe
              title={entry.name}
              srcDoc={page}
              sandbox=""
              referrerPolicy="no-referrer"
              className="min-h-0 w-full flex-1 border-0 bg-white"
            />
          </div>
        )}
      </div>

      {/* Status bar */}
      <div className="flex shrink-0 items-center gap-3 border-t border-white/10 px-3 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-[11.5px] text-white/50">
        <span>{t("textEditor.position", { line: pos.line, col: pos.col })}</span>
        {pos.sel > 0 && <span>{t("textEditor.selected", { n: pos.sel })}</span>}
        {prefs.dupes && <span className={cn(dupes > 0 && "text-amber-400")}>{t("textEditor.dupeCount", { n: dupes })}</span>}
        {showPage && <span className="hidden sm:inline">{t("textEditor.pageHint")}</span>}
        <span className="ml-auto">{lang ?? t("textEditor.plainText")}</span>
        <span>{file.crlf ? "CRLF" : "LF"}</span>
        <span>UTF-8{file.bom ? " BOM" : ""}</span>
      </div>
    </div>
  );
}
