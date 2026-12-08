// Блочное программирование (Blockly) с живым переводом в Python. Загружается лениво.
import * as Blockly from "blockly/core";
import "blockly/blocks";
import { pythonGenerator, Order } from "blockly/python";
import * as Ru from "blockly/msg/ru";

// Русские подписи, как их называют уроки курса.
const RU_FIX = { VARIABLES_SET: "задать %1 = %2", MATH_CHANGE_TITLE: "изменить %1 на %2", TEXT_JOIN_TITLE_CREATEWITH: "соединить текст" };

// Подписи стандартных блоков на казахском (в Blockly нет kk) — поверх русских.
const KZ = {
  CONTROLS_REPEAT_TITLE: "%1 рет қайталау", CONTROLS_REPEAT_INPUT_DO: "орындау",
  CONTROLS_IF_MSG_IF: "егер", CONTROLS_IF_MSG_ELSEIF: "әйтпесе егер", CONTROLS_IF_MSG_ELSE: "әйтпесе", CONTROLS_IF_MSG_THEN: "онда",
  CONTROLS_WHILEUNTIL_OPERATOR_WHILE: "әзірге", CONTROLS_WHILEUNTIL_OPERATOR_UNTIL: "дейін қайталау", CONTROLS_WHILEUNTIL_INPUT_DO: "орындау",
  CONTROLS_FOR_TITLE: "%1 үшін %2-ден %3-ке дейін %4 қадаммен", CONTROLS_FOR_INPUT_DO: "орындау",
  CONTROLS_FLOW_STATEMENTS_OPERATOR_BREAK: "циклден шығу", CONTROLS_FLOW_STATEMENTS_OPERATOR_CONTINUE: "келесі қайталауға өту",
  LOGIC_OPERATION_AND: "және", LOGIC_OPERATION_OR: "немесе", LOGIC_NEGATE_TITLE: "%1 емес",
  LOGIC_BOOLEAN_TRUE: "ақиқат", LOGIC_BOOLEAN_FALSE: "жалған",
  MATH_RANDOM_INT_TITLE: "%1 мен %2 арасындағы кездейсоқ сан", MATH_CHANGE_TITLE: "%1 мәнін %2-ге өзгерту",
  MATH_MODULO_TITLE: "%1 ÷ %2 қалдығы",
  TEXT_JOIN_TITLE_CREATEWITH: "мәтінді біріктіру", TEXT_LENGTH_TITLE: "%1 ұзындығы",
  VARIABLES_SET: "%1 айнымалысына мән беру %2", VARIABLES_DEFAULT_NAME: "x",
  NEW_VARIABLE: "Айнымалы жасау…", NEW_VARIABLE_TITLE: "Жаңа айнымалының атауы:", RENAME_VARIABLE: "Атын өзгерту…",
  RENAME_VARIABLE_TITLE: "Барлық «%1» айнымалыларының жаңа атауы:", DELETE_VARIABLE: "«%1» айнымалысын жою",
  DELETE_BLOCK: "Блокты жою", DELETE_X_BLOCKS: "%1 блокты жою", DUPLICATE_BLOCK: "Көшірме жасау",
  ADD_COMMENT: "Түсініктеме қосу", REMOVE_COMMENT: "Түсініктемені жою", UNDO: "Болдырмау", REDO: "Қайталау",
  CLEAN_UP: "Блоктарды реттеу", COLLAPSE_BLOCK: "Блокты жию", EXPAND_BLOCK: "Блокты ашу", HELP: "Анықтама",
  PROCEDURES_DEFNORETURN_TITLE: "функция", PROCEDURES_DEFRETURN_TITLE: "функция", PROCEDURES_DEFRETURN_RETURN: "қайтару",
  PROCEDURES_DEFNORETURN_PROCEDURE: "бір_нәрсе_істеу", PROCEDURES_DEFRETURN_PROCEDURE: "бір_нәрсе_есептеу",
  PROCEDURES_CALLNORETURN_HELPURL: "", PROCEDURES_BEFORE_PARAMS: "параметрлер:",
};

const L = {
  ru: {
    print: "напечатать %1", askNum: "спросить число", askText: "спросить текст",
    fd: "вперёд на %1", bk: "назад на %1", lt: "налево на %1 °", rt: "направо на %1 °",
    pu: "поднять перо", pd: "опустить перо", color: "цвет пера %1", width: "толщина пера %1", circle: "круг радиуса %1",
    speed: "скорость %1",
    cats: { io: "Вывод и ввод", turtle: "Черепашка", loops: "Циклы", logic: "Условия", math: "Числа", text: "Текст", vars: "Переменные", funcs: "Функции" },
    colors: [["чёрный", "black"], ["красный", "red"], ["синий", "blue"], ["зелёный", "green"], ["оранжевый", "orange"], ["фиолетовый", "purple"], ["голубой", "deepskyblue"], ["жёлтый", "gold"]],
  },
  kz: {
    print: "басып шығару %1", askNum: "санды сұрау", askText: "мәтінді сұрау",
    fd: "алға %1", bk: "артқа %1", lt: "солға %1 °", rt: "оңға %1 °",
    pu: "қаламды көтеру", pd: "қаламды түсіру", color: "қалам түсі %1", width: "қалам жуандығы %1", circle: "радиусы %1 шеңбер",
    speed: "жылдамдық %1",
    cats: { io: "Шығару және енгізу", turtle: "Тасбақа", loops: "Циклдер", logic: "Шарттар", math: "Сандар", text: "Мәтін", vars: "Айнымалылар", funcs: "Функциялар" },
    colors: [["қара", "black"], ["қызыл", "red"], ["көк", "blue"], ["жасыл", "green"], ["қызғылт сары", "orange"], ["күлгін", "purple"], ["көгілдір", "deepskyblue"], ["сары", "gold"]],
  },
};

const HUE = { io: 200, turtle: 165, loops: 120, logic: 210, math: 230, text: 160, vars: 330, funcs: 290 };

function defineBlocks(lang) {
  const m = L[lang];
  const num = (name) => ({ type: "input_value", name, check: "Number" });
  const stmt = (type, message, args, colour) => ({ type, message0: message, args0: args, previousStatement: null, nextStatement: null, colour });
  Blockly.common.defineBlocksWithJsonArray([
    stmt("it_print", m.print, [{ type: "input_value", name: "X" }], HUE.io),
    { type: "it_ask_num", message0: m.askNum, output: "Number", colour: HUE.io },
    { type: "it_ask_text", message0: m.askText, output: "String", colour: HUE.io },
    stmt("t_fd", m.fd, [num("N")], HUE.turtle),
    stmt("t_bk", m.bk, [num("N")], HUE.turtle),
    stmt("t_lt", m.lt, [num("N")], HUE.turtle),
    stmt("t_rt", m.rt, [num("N")], HUE.turtle),
    stmt("t_pu", m.pu, [], HUE.turtle),
    stmt("t_pd", m.pd, [], HUE.turtle),
    stmt("t_color", m.color, [{ type: "field_dropdown", name: "C", options: m.colors }], HUE.turtle),
    stmt("t_width", m.width, [num("N")], HUE.turtle),
    stmt("t_circle", m.circle, [num("N")], HUE.turtle),
    stmt("t_speed", m.speed, [{ type: "field_dropdown", name: "S", options: [["1", "1"], ["3", "3"], ["6", "6"], ["10", "10"], ["0 ⚡", "0"]] }], HUE.turtle),
  ]);
  const G = pythonGenerator;
  const tur = (gen) => { gen.definitions_["import_turtle"] = "import turtle"; };
  const v = (b, gen, n) => gen.valueToCode(b, n, Order.NONE) || "0";
  G.forBlock.it_print = (b, gen) => `print(${gen.valueToCode(b, "X", Order.NONE) || "''"})\n`;
  G.forBlock.it_ask_num = () => ["int(input())", Order.FUNCTION_CALL];
  G.forBlock.it_ask_text = () => ["input()", Order.FUNCTION_CALL];
  G.forBlock.t_fd = (b, gen) => { tur(gen); return `turtle.forward(${v(b, gen, "N")})\n`; };
  G.forBlock.t_bk = (b, gen) => { tur(gen); return `turtle.backward(${v(b, gen, "N")})\n`; };
  G.forBlock.t_lt = (b, gen) => { tur(gen); return `turtle.left(${v(b, gen, "N")})\n`; };
  G.forBlock.t_rt = (b, gen) => { tur(gen); return `turtle.right(${v(b, gen, "N")})\n`; };
  G.forBlock.t_pu = (b, gen) => { tur(gen); return "turtle.penup()\n"; };
  G.forBlock.t_pd = (b, gen) => { tur(gen); return "turtle.pendown()\n"; };
  G.forBlock.t_color = (b, gen) => { tur(gen); return `turtle.pencolor('${b.getFieldValue("C")}')\n`; };
  G.forBlock.t_width = (b, gen) => { tur(gen); return `turtle.pensize(${v(b, gen, "N")})\n`; };
  G.forBlock.t_circle = (b, gen) => { tur(gen); return `turtle.circle(${v(b, gen, "N")})\n`; };
  G.forBlock.t_speed = (b, gen) => { tur(gen); return `turtle.speed(${b.getFieldValue("S")})\n`; };
  G.INDENT = "    ";
}

const sh = (type, field, value) => ({ kind: "block", type, inputs: { [field]: { shadow: { type: "math_number", fields: { NUM: value } } } } });

function toolbox(lang) {
  const c = L[lang].cats;
  return {
    kind: "categoryToolbox",
    contents: [
      { kind: "category", name: c.io, colour: HUE.io, contents: [
        { kind: "block", type: "it_print", inputs: { X: { shadow: { type: "text", fields: { TEXT: lang === "kz" ? "Сәлем!" : "Привет!" } } } } },
        { kind: "block", type: "it_ask_num" }, { kind: "block", type: "it_ask_text" }] },
      { kind: "category", name: c.turtle, colour: HUE.turtle, contents: [
        sh("t_fd", "N", 100), sh("t_bk", "N", 100), sh("t_lt", "N", 90), sh("t_rt", "N", 90),
        { kind: "block", type: "t_pu" }, { kind: "block", type: "t_pd" }, { kind: "block", type: "t_color" },
        sh("t_width", "N", 3), sh("t_circle", "N", 50), { kind: "block", type: "t_speed" }] },
      { kind: "category", name: c.loops, colour: HUE.loops, contents: [
        { kind: "block", type: "controls_repeat_ext", inputs: { TIMES: { shadow: { type: "math_number", fields: { NUM: 4 } } } } },
        { kind: "block", type: "controls_whileUntil" },
        { kind: "block", type: "controls_for", inputs: { FROM: { shadow: { type: "math_number", fields: { NUM: 1 } } }, TO: { shadow: { type: "math_number", fields: { NUM: 10 } } }, BY: { shadow: { type: "math_number", fields: { NUM: 1 } } } } },
        { kind: "block", type: "controls_flow_statements" }] },
      { kind: "category", name: c.logic, colour: HUE.logic, contents: [
        { kind: "block", type: "controls_if" }, { kind: "block", type: "controls_if", extraState: { hasElse: true } },
        { kind: "block", type: "logic_compare" }, { kind: "block", type: "logic_operation" },
        { kind: "block", type: "logic_negate" }, { kind: "block", type: "logic_boolean" }] },
      { kind: "category", name: c.math, colour: HUE.math, contents: [
        { kind: "block", type: "math_number" }, { kind: "block", type: "math_arithmetic" },
        { kind: "block", type: "math_modulo" },
        { kind: "block", type: "math_random_int", inputs: { FROM: { shadow: { type: "math_number", fields: { NUM: 1 } } }, TO: { shadow: { type: "math_number", fields: { NUM: 10 } } } } }] },
      { kind: "category", name: c.text, colour: HUE.text, contents: [
        { kind: "block", type: "text" }, { kind: "block", type: "text_join" }, { kind: "block", type: "text_length" }] },
      { kind: "category", name: c.vars, colour: HUE.vars, custom: "VARIABLE" },
      { kind: "category", name: c.funcs, colour: HUE.funcs, custom: "PROCEDURE" },
    ],
  };
}

function themes() {
  const base = Blockly.Themes.Classic;
  return {
    dark: Blockly.Theme.defineTheme("itlab-dark", { base, componentStyles: {
      workspaceBackgroundColour: "#12161b", toolboxBackgroundColour: "#0e1115", toolboxForegroundColour: "#cfd6de",
      flyoutBackgroundColour: "#171c22", flyoutForegroundColour: "#cfd6de", flyoutOpacity: 0.98,
      scrollbarColour: "#2b333d", scrollbarOpacity: 0.7, insertionMarkerColour: "#ffffff", insertionMarkerOpacity: 0.3,
      cursorColour: "#d0d6dd", markerColour: "#1ba6c9" },
      fontStyle: { family: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif', size: 11, weight: "600" } }),
    light: Blockly.Theme.defineTheme("itlab-light", { base, componentStyles: {
      workspaceBackgroundColour: "#fbfcfd", toolboxBackgroundColour: "#f2f4f7", toolboxForegroundColour: "#263038",
      flyoutBackgroundColour: "#eceff3", flyoutForegroundColour: "#263038", flyoutOpacity: 0.98,
      scrollbarColour: "#c3cad3", insertionMarkerColour: "#000000", insertionMarkerOpacity: 0.2 },
      fontStyle: { family: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif', size: 11, weight: "600" } }),
  };
}

let definedFor = null;

export function mountBlocks(host, { lang = "ru", theme = "dark", state = null, onChange } = {}) {
  Blockly.setLocale({ ...Ru, ...RU_FIX, ...(lang === "kz" ? KZ : {}) });
  if (definedFor !== lang) { defineBlocks(lang); definedFor = lang; }
  const th = themes();
  const ws = Blockly.inject(host, {
    toolbox: toolbox(lang), theme: theme === "light" ? th.light : th.dark, renderer: "zelos",
    grid: { spacing: 24, length: 2, colour: theme === "light" ? "#e3e7ec" : "#1c2229", snap: true },
    zoom: { controls: true, wheel: true, startScale: 0.85, maxScale: 2, minScale: 0.4 },
    media: new URL("blockly-media/", import.meta.url).href,
    trashcan: true, move: { scrollbars: true, drag: true, wheel: false }, sounds: false,
  });
  if (state) {
    try { Blockly.serialization.workspaces.load(state, ws); } catch (e) { console.warn("blocks state", e); }
  }
  const code = () => {
    try { return pythonGenerator.workspaceToCode(ws).replace(/\n{3,}/g, "\n\n").trim() + "\n"; } catch (_) { return ""; }
  };
  ws.addChangeListener((e) => {
    if (e.isUiEvent) return;
    if (onChange) onChange(code(), Blockly.serialization.workspaces.save(ws));
  });
  return {
    ws,
    code,
    state: () => Blockly.serialization.workspaces.save(ws),
    load(s) { ws.clear(); if (s) Blockly.serialization.workspaces.load(s, ws); },
    clear() { ws.clear(); },
    resize() { Blockly.svgResize(ws); },
    dispose() { ws.dispose(); },
    highlight(id) { ws.highlightBlock(id || null); },
  };
}
