// Редактор кода (CodeMirror 6): Python, автодополнение, ошибки, строка текущего шага.
import { EditorState, StateField, StateEffect, Compartment, RangeSetBuilder } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
         Decoration, gutter, GutterMarker, highlightSpecialChars, rectangularSelection, dropCursor } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { indentOnInput, bracketMatching, foldGutter, syntaxHighlighting, HighlightStyle, indentUnit } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completeFromList } from "@codemirror/autocomplete";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { linter, setDiagnostics, lintGutter } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";

const hl = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--syn-kw)" },
  { tag: [t.string, t.special(t.string)], color: "var(--syn-str)" },
  { tag: [t.number, t.bool, t.null], color: "var(--syn-num)" },
  { tag: [t.comment, t.lineComment], color: "var(--syn-com)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--syn-fn)" },
  { tag: [t.definition(t.variableName), t.definition(t.function(t.variableName))], color: "var(--syn-def)" },
  { tag: [t.className, t.definition(t.className)], color: "var(--syn-cls)" },
  { tag: [t.propertyName], color: "var(--syn-prop)" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "var(--syn-op)" },
  { tag: [t.self, t.special(t.variableName)], color: "var(--syn-kw)", fontStyle: "italic" },
  { tag: t.variableName, color: "var(--syn-var)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--code-size)", backgroundColor: "var(--editor-bg)", color: "var(--syn-var)" },
  ".cm-scroller": { fontFamily: "var(--font-code)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--accent)", padding: "10px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--selection) !important" },
  ".cm-gutters": { backgroundColor: "var(--editor-bg)", color: "var(--gutter)", border: "none", paddingLeft: "6px" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text)" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 6px", minWidth: "32px" },
  ".cm-matchingBracket": { backgroundColor: "var(--bracket)", outline: "1px solid var(--border-strong)" },
  ".cm-selectionMatch": { backgroundColor: "var(--match)" },
  ".cm-tooltip": { backgroundColor: "var(--overlay)", border: "1px solid var(--border-strong)", borderRadius: "8px", boxShadow: "var(--shadow)", color: "var(--text)" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "3px 10px", fontFamily: "var(--font-code)" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--selection)", color: "var(--text-strong)" },
  ".cm-completionDetail": { color: "var(--muted)", fontStyle: "normal", marginLeft: "12px" },
  ".cm-step-line": { backgroundColor: "var(--step-line)", boxShadow: "inset 2px 0 0 var(--warning)" },
  ".cm-error-line": { backgroundColor: "var(--error-line)" },
  ".cm-diagnostic-error": { borderLeft: "3px solid var(--error)" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--error)", textUnderlineOffset: "3px" },
  ".cm-foldGutter .cm-gutterElement": { color: "var(--gutter)" },
  ".cm-panels": { backgroundColor: "var(--overlay)", color: "var(--text)" },
  ".cm-searchMatch": { backgroundColor: "var(--match)", outline: "1px solid var(--warning)" },
  ".cm-step-arrow": { color: "var(--warning)", paddingLeft: "2px" },
}, { dark: true });

// ── Подсветка строки текущего шага (отладчик) и строки ошибки ──
const setStep = StateEffect.define();
const setErrLine = StateEffect.define();
const stepField = StateField.define({
  create: () => ({ step: 0, err: 0 }),
  update(v, tr) {
    let { step, err } = v;
    for (const e of tr.effects) {
      if (e.is(setStep)) step = e.value;
      if (e.is(setErrLine)) err = e.value;
    }
    if (tr.docChanged) err = 0;
    return { step, err };
  },
  provide: (f) => EditorView.decorations.compute([f], (state) => {
    const { step, err } = state.field(f);
    const b = new RangeSetBuilder();
    const items = [];
    if (err > 0 && err <= state.doc.lines) items.push([state.doc.line(err).from, "cm-error-line"]);
    if (step > 0 && step <= state.doc.lines) items.push([state.doc.line(step).from, "cm-step-line"]);
    items.sort((a, b2) => a[0] - b2[0]);
    for (const [pos, cls] of items) b.add(pos, pos, Decoration.line({ class: cls }));
    return b.finish();
  }),
});

class ArrowMarker extends GutterMarker {
  toDOM() { const s = document.createElement("span"); s.className = "cm-step-arrow"; s.textContent = "▶"; return s; }
}
const arrow = new ArrowMarker();
const stepGutter = gutter({
  class: "cm-step-gutter",
  markers: (view) => {
    const { step } = view.state.field(stepField);
    const b = new RangeSetBuilder();
    if (step > 0 && step <= view.state.doc.lines) b.add(view.state.doc.line(step).from, view.state.doc.line(step).from, arrow);
    return b.finish();
  },
  initialSpacer: () => arrow,
});

// ── Автодополнение ──
const KW = "False None True and as assert break continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with".split(" ");
const BUILTINS = "print input int float str bool len range list dict set tuple abs min max sum round sorted reversed enumerate zip map filter type isinstance chr ord any all divmod pow".split(" ");
const TURTLE = "forward backward left right penup pendown goto setheading circle dot color pencolor fillcolor begin_fill end_fill pensize speed hideturtle showturtle write home bgcolor done Turtle Screen".split(" ");
const MODS = "turtle random math time itlab game ui randint choice shuffle sqrt pi".split(" ");
const GAME = ["game.run", "game.clear", "game.rect", "game.circle", "game.line", "game.text", "game.key", "game.mouse", "game.clicked", "game.collide", "game.size", "game.title", "game.stop", "game.frame",
              "ui.title", "ui.input", "ui.button", "ui.label", "ui.newline", "ui.get", "ui.set", "ui.run"];
const words = [
  ...KW.map((l) => ({ label: l, type: "keyword" })),
  ...BUILTINS.map((l) => ({ label: l, type: "function", apply: l })),
  ...TURTLE.map((l) => ({ label: l, type: "method", detail: "turtle" })),
  ...MODS.map((l) => ({ label: l, type: "namespace" })),
  ...GAME.map((l) => ({ label: l, type: "method", detail: "itlab" })),
];

function localNames(ctx) {
  const doc = ctx.state.doc.toString();
  const set = new Set();
  for (const m of doc.matchAll(/\b([A-Za-z_Ѐ-ӿ][\wЀ-ӿ]*)\s*=/g)) set.add(m[1]);
  for (const m of doc.matchAll(/\bdef\s+(\w+)/g)) set.add(m[1]);
  for (const m of doc.matchAll(/\bfor\s+(\w+)\s+in/g)) set.add(m[1]);
  return [...set].map((l) => ({ label: l, type: "variable" }));
}

function completer(ctx) {
  const w = ctx.matchBefore(/[\w.Ѐ-ӿ]+/);
  if (!w || (w.from === w.to && !ctx.explicit)) return null;
  const list = [...words, ...localNames(ctx)];
  return completeFromList(list)(ctx);
}

export function createEditor(parent, { doc = "", onChange, readOnly = false, onRun, onStep, onCheck, wrap = false } = {}) {
  const ro = new Compartment();
  const runKeys = keymap.of([
    { key: "F5", run: () => { onRun && onRun(); return true; } },
    { key: "F10", run: () => { onStep && onStep(); return true; } },
    { key: "Mod-Enter", run: () => { onCheck && onCheck(); return true; } },
  ]);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        runKeys,
        lineNumbers(), stepGutter, foldGutter(), lintGutter(),
        highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), dropCursor(),
        EditorState.allowMultipleSelections.of(true), indentOnInput(), indentUnit.of("    "),
        syntaxHighlighting(hl), bracketMatching(), closeBrackets(), rectangularSelection(),
        highlightActiveLine(), highlightSelectionMatches(),
        autocompletion({ override: [completer], icons: false, activateOnTyping: true }),
        python(), theme, stepField, ...(wrap ? [EditorView.lineWrapping] : []), linter(() => [], { delay: 1e9 }),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
        ro.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        EditorView.updateListener.of((u) => { if (u.docChanged && onChange) onChange(u.state.doc.toString()); }),
        EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off", "aria-label": "Python" }),
      ],
    }),
  });

  return {
    view,
    get: () => view.state.doc.toString(),
    set(code) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code || "" }, effects: [setStep.of(0), setErrLine.of(0)] });
      view.dispatch(setDiagnostics(view.state, []));
    },
    setReadOnly(b) { view.dispatch({ effects: ro.reconfigure([EditorState.readOnly.of(b), EditorView.editable.of(!b)]) }); },
    setStepLine(n) {
      const effects = [setStep.of(n || 0)];
      if (n > 0 && n <= view.state.doc.lines) {
        const line = view.state.doc.line(n);
        effects.push(EditorView.scrollIntoView(line.from, { y: "center" }));
      }
      view.dispatch({ effects });
    },
    setError(line, message) {
      const doc = view.state.doc;
      if (!line || line < 1 || line > doc.lines) { view.dispatch(setDiagnostics(view.state, [])); return; }
      const l = doc.line(line);
      view.dispatch({ effects: [setErrLine.of(line), EditorView.scrollIntoView(l.from, { y: "center" })] });
      view.dispatch(setDiagnostics(view.state, [{ from: l.from, to: Math.max(l.from, l.to), severity: "error", message }]));
    },
    clearMarks() {
      view.dispatch({ effects: [setStep.of(0), setErrLine.of(0)] });
      view.dispatch(setDiagnostics(view.state, []));
    },
    gotoLine(n) {
      const doc = view.state.doc;
      if (n < 1 || n > doc.lines) return;
      const l = doc.line(n);
      view.dispatch({ selection: { anchor: l.from, head: l.to }, effects: EditorView.scrollIntoView(l.from, { y: "center" }) });
      view.focus();
    },
    cursor() {
      const pos = view.state.selection.main.head;
      const line = view.state.doc.lineAt(pos);
      return { line: line.number, col: pos - line.from + 1 };
    },
    focus: () => view.focus(),
  };
}

// Подсветка кода в теории (статично, без редактора)
export function highlightStatic(code) {
  const KWset = new Set(KW);
  const BIset = new Set(BUILTINS);
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const re = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|f?"(?:\\.|[^"\\\n])*"|f?'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_Ѐ-ӿ][\wЀ-ӿ]*)|([\s\S])/g;
  let out = "";
  let m;
  while ((m = re.exec(code))) {
    if (m[1]) out += `<span class="s-com">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="s-str">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="s-num">${m[3]}</span>`;
    else if (m[4]) {
      const w = m[4];
      if (KWset.has(w)) out += `<span class="s-kw">${w}</span>`;
      else if (w === "True" || w === "False" || w === "None") out += `<span class="s-num">${w}</span>`;
      else if (BIset.has(w)) out += `<span class="s-fn">${w}</span>`;
      else out += esc(w);
    } else out += esc(m[5]);
  }
  return out;
}
