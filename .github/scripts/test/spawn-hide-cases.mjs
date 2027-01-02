// 后台跑脚本时不闪黑窗。SH-1 到 SH-4。
// Windows 上父进程没有控制台（AI 命令行在后台跑脚本时常见）的话，每起一个控制台程序就新开一个黑窗口，
// 所以 .ai/bin/、.github/scripts/（含 test/）、.claude/ 下脚本里的每个 child_process 调用都要带 windowsHide: true。
//
// 判定：调用的某个直接实参是对象字面量，里面直接写着 windowsHide: true；选项放在变量里的写 { ...opts, windowsHide: true }。
// 确实不能照此写的调用（打开给使用者看的窗口）登记在 ALLOW 里并写理由。
// 扫描器只做词法处理：先抹掉注释、字符串、正则里的内容，再找调用。认得改名导入、整包导入、别名（run = spawnSync、
// promisify(execFile)、const real = childProcess.execFileSync）、写在字符串里给测试用的假脚本；
// 认不出来的写法（把这些函数当值传出去、别的加载方式）一律报出来，不放过。
// 被测模板根见 helpers/shell-fixture.mjs 的 templateRoot()。
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { templateRoot } from "./helpers/shell-fixture.mjs";

const DIRS = [".ai/bin", ".github/scripts", ".claude"];
const SKIP_DIRS = new Set(["node_modules", "worktrees"]); // .claude/worktrees 里是整个仓库的副本
const SELF = ".github/scripts/test/spawn-hide-cases.mjs"; // 本文件的坏样本就写在字符串里
const FUNCTIONS = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]);

// file：相对模板根；call：调用开头的原文；reason：为什么可以不照常写。
const ALLOW = [
  {
    file: ".ai/bin/open-file.mjs",
    call: "spawn(cmd.command, cmd.args",
    reason: "打开要使用者看的文件，不能藏掉打开的窗口：windowsHide 只在 Windows 上起 cmd 这个中转时为真（start 不把隐藏标志传给打开的程序），直接起别的程序时为假",
  },
];

const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

// 把注释、字符串、模板串文字、正则里的内容换成空格（长度和换行不变，引号留着）。literals 记下每个字符串、模板串内容的起止。
function mask(source) {
  const out = source.split("");
  const literals = [];
  const blank = (from, to) => {
    for (let k = from; k < to && k < out.length; k += 1) if (out[k] !== "\n") out[k] = " ";
  };
  const braces = []; // 每个没闭合的花括号：普通的记 "{"，模板里 ${ 开的记模板内容的起点
  let regexOk = true; // 这里的 / 是正则开头（真）还是除号（假）
  let i = 0;

  // 从 from 起读模板串文字，直到反引号或 ${ 为止；返回下一个要读的位置。
  const template = (from, start) => {
    let j = from;
    while (j < source.length && source[j] !== "`" && !source.startsWith("${", j)) j += source[j] === "\\" ? 2 : 1;
    blank(from, j);
    if (source[j] === "`") {
      literals.push([start, j]);
      regexOk = false;
      return j + 1;
    }
    braces.push(start);
    regexOk = true;
    return j + 2;
  };

  if (source.startsWith("#!")) {
    i = source.indexOf("\n");
    i = i < 0 ? source.length : i;
    blank(0, i);
  }
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && (next === "/" || next === "*")) {
      const end = next === "/" ? source.indexOf("\n", i) : source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + (next === "/" ? 0 : 2);
      blank(i, stop);
      i = stop;
    } else if (c === "'" || c === "\"" || (c === "/" && regexOk)) {
      let inClass = false;
      let j = i + 1;
      while (j < source.length && source[j] !== "\n" && (inClass || source[j] !== c)) {
        if (source[j] === "\\") j += 1;
        else if (c === "/" && source[j] === "[") inClass = true;
        else if (c === "/" && source[j] === "]") inClass = false;
        j += 1;
      }
      blank(i + 1, j);
      if (c !== "/") literals.push([i + 1, j]);
      regexOk = false;
      i = j + 1;
    } else if (c === "`") {
      i = template(i + 1, i + 1);
    } else if (c === "{") {
      braces.push("{");
      regexOk = true;
      i += 1;
    } else if (c === "}") {
      const open = braces.pop();
      regexOk = true;
      i = typeof open === "number" ? template(i + 1, open) : i + 1;
    } else if (/[\w$]/.test(c)) {
      let j = i + 1;
      while (j < source.length && /[\w$]/.test(source[j])) j += 1;
      regexOk = REGEX_AFTER_WORD.has(source.slice(i, j));
      i = j;
    } else {
      if (!/\s/.test(c)) regexOk = c !== ")" && c !== "]";
      i += 1;
    }
  }
  return { code: out.join(""), literals };
}

// 从左括号起找到配对的右括号；hidden：某个直接实参是对象字面量，且直接写着 windowsHide: true（嵌套调用里的不算）。
function readCall(code, open) {
  const stack = ["("];
  let hidden = false;
  let k = open + 1;
  for (; k < code.length && stack.length > 0; k += 1) {
    const c = code[k];
    if (c === "(" || c === "[" || c === "{") stack.push(c);
    else if (c === ")" || c === "]" || c === "}") stack.pop();
    else if (stack.length === 2 && stack[1] === "{" && /[{,\s]/.test(code[k - 1]) && /^windowsHide\s*:\s*true\s*[,}]/.test(code.slice(k, k + 60))) hidden = true;
  }
  return { end: k, hidden };
}

// 扫一段源码。返回 { calls, problems }：problems 每项是 { index, call, why }，index 是源码里的位置。
export function scanSource(source, { nested = false } = {}) {
  const { code, literals } = mask(source);
  const named = new Set(); // 直接导入的函数的本地名
  const spaces = new Set(); // 整包导入的本地名
  const bindingRanges = [];
  const problems = [];
  let calls = 0;
  const report = (index, end, why) => {
    problems.push({ index, call: source.slice(index, Math.min(end, index + 200)).replace(/\s+/g, " "), why });
  };
  const addName = (part, separator) => {
    const [imported, local = imported] = part.trim().split(separator).map((s) => s.trim());
    if (imported === "default") spaces.add(local);
    else if (FUNCTIONS.has(imported)) named.add(local);
  };

  for (const m of source.matchAll(/(["'])(?:node:)?child_process\1/g)) {
    if (code[m.index] !== m[1] || code[m.index + 1] !== " ") continue; // 注释、别的字符串里提到的
    const before = code.slice(0, m.index);
    let found;
    if ((found = /\bimport\s+([^;"'()]*?)\s*\bfrom\s*$/.exec(before))) {
      const clause = found[1].replace(/^type\s+/, "");
      const list = /\{([^}]*)\}/.exec(clause);
      if (list) for (const part of list[1].split(",")) addName(part, /\s+as\s+/);
      const whole = clause.replace(/\{[^}]*\}/, "").replace(/\*\s*as\s+/, "").replace(/,/g, " ").trim();
      if (whole) spaces.add(whole);
    } else if ((found = /\b(?:const|let|var)\s+(\{[^{}]*\}|[\w$]+)\s*=\s*(?:await\s+)?(?:import|require)\s*\(\s*$/.exec(before))) {
      if (found[1].startsWith("{")) for (const part of found[1].slice(1, -1).split(",")) addName(part, ":");
      else spaces.add(found[1]);
    } else {
      if (!nested && /(\bfrom|\bimport\s*\(|\brequire\s*\(|\bgetBuiltinModule\s*\()\s*$/.test(before)) {
        report(m.index, m.index + m[0].length, "认不出的 child_process 加载方式：用 import { … } from 或 const { … } = await import");
      }
      continue;
    }
    bindingRanges.push([found.index, m.index]);
  }

  const aliases = new Set();
  const check = (pattern, direct) => {
    for (const m of code.matchAll(pattern)) {
      const start = m.index;
      const end = start + m[0].length;
      if (bindingRanges.some(([from, to]) => start >= from && start < to)) continue;
      const before = code.slice(0, start);
      const after = code.slice(end);
      let found;
      if (/\bfunction\s*\*?\s*$/.test(before)) continue; // 同名的本地函数声明
      if ((found = /^\s*(?:\?\.\s*|\.\s*(?:call|apply)\s*)?\(/.exec(after))) {
        const open = end + found[0].length - 1;
        const { end: stop, hidden } = readCall(code, open);
        if (/^\s*this\s*,\s*arguments\s*$/.test(code.slice(open + 1, stop - 1))) continue; // 原样转交调用方的实参
        if (/(?:[{},;]|\basync|\*)\s*$/.test(before) && /^\s*\{/.test(code.slice(stop))) continue; // 同名的方法定义：spawn(…) { … }
        calls += 1;
        if (!hidden) report(start, stop, "调用没带 windowsHide: true");
        continue;
      }
      if (!direct) continue; // 别名只查它的调用
      if (/^\s*=(?![=>])/.test(after)) continue; // 给它赋值（测试里换掉真函数）
      if (/[{,]\s*$/.test(before) && /^\s*:/.test(after)) continue; // 对象的键名
      const alias = /(?<![\w$.])([\w$]+)\s*=\s*(?:promisify\s*\(\s*)?$/.exec(before);
      if (alias && /^[ \t]*(?:[,;)}\]\r\n]|$)/.test(after)) {
        aliases.add(alias[1]);
        continue;
      }
      report(start, end + 40, "把起子进程的函数当值传出去，扫不到最后怎么调：直接调用它，或写成带 windowsHide: true 的小函数");
    }
  };
  const word = (name) => "(?<![\\w$.])" + name.replace(/\$/g, "\\$");
  for (const name of named) check(new RegExp(word(name) + "(?![\\w$])", "g"), true);
  for (const name of spaces) {
    check(new RegExp(word(name) + "\\s*\\??\\.\\s*(?:" + [...FUNCTIONS].join("|") + ")(?![\\w$])", "g"), true);
    for (const m of code.matchAll(new RegExp(word(name) + "(?![\\w$]|\\s*[?.:\\[])", "g"))) {
      if (!bindingRanges.some(([from, to]) => m.index >= from && m.index < to)) report(m.index, m.index + 40, "把整个 child_process 当值传出去，扫不到最后怎么调：用 名字.函数(…) 直接调用");
    }
  }
  for (const name of aliases) if (!named.has(name)) check(new RegExp(word(name) + "(?![\\w$])", "g"), false);

  // 写在字符串里、之后落盘运行的假脚本，一样要查。
  for (const [from, to] of literals) {
    const text = source.slice(from, to).replace(/\\([`$'"])/g, "$1");
    if (!/(\bfrom\s*|\b(?:import|require)\s*\(\s*)["'](?:node:)?child_process["']/.test(text)) continue;
    const inner = scanSource(text, { nested: true });
    calls += inner.calls;
    for (const problem of inner.problems) problems.push({ ...problem, index: from + problem.index });
  }
  return { calls, problems: problems.sort((a, b) => a.index - b.index) };
}

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

function scriptFiles(root) {
  const files = [];
  const walk = (dir) => {
    if (!existsSync(join(root, dir))) return;
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const file = dir + "/" + entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(file);
      } else if (/\.[cm]?[jt]s$/.test(entry.name) && file !== SELF) files.push(file);
    }
  };
  DIRS.forEach(walk);
  return files.sort();
}

function scanTree(root) {
  const files = scriptFiles(root);
  let calls = 0;
  const problems = [];
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    const result = scanSource(source);
    calls += result.calls;
    for (const problem of result.problems) problems.push({ ...problem, file, line: lineOf(source, problem.index) });
  }
  return { files, calls, problems };
}

const allows = (entry, problem) => problem.file === entry.file && problem.call.startsWith(entry.call);

describe("扫描器", () => {
  const load = (names) => `import { ${names} } from "node:child_process";\n`;

  test("SH-1 漏带的写法认得出来：跨多行、注释和字符串里的不算、嵌套的不算、假值、别名、当值传递、整包导入、假脚本", () => {
    const multiline = load("execFileSync") + "execFileSync(\n  \"git\",\n  [\"status\"], // windowsHide: true\n  { encoding: \"utf8\" },\n);\n";
    const found = scanSource(multiline).problems;
    assert.equal(found.length, 1);
    assert.equal(lineOf(multiline, found[0].index), 2);
    const bad = {
      "只在字符串里": load("spawnSync") + "spawnSync(\"echo\", [\"{ windowsHide: true }\"]);",
      "只在嵌套调用里": load("execSync") + "execSync(\"a\", { cwd: execSync(\"b\", { windowsHide: true }) });",
      "写成 false": load("spawn") + "spawn(\"a\", [], { windowsHide: false });",
      "默认参数别名": load("spawnSync") + "export function f({ run = spawnSync } = {}) { return run(\"git\", [], { encoding: \"utf8\" }); }",
      "promisify": load("execFile") + "const run = promisify(execFile);\nawait run(\"node\", [], { encoding: \"utf8\" });",
      "当值传递": load("spawnSync") + "const io = { spawn: spawnSync };",
      "整包导入": "import childProcess from \"node:child_process\";\nchildProcess.execSync(\"x\");",
      "整包当值传递": "import * as cp from \"node:child_process\";\nconst { execSync } = cp;",
      "改名导入": load("spawn as start") + "start(\"x\");",
      "动态导入": "const { fork } = await import(\"node:child_process\");\nfork(\"x.mjs\");",
      "认不出的加载": "import(\"node:child_process\").then((cp) => cp.execSync(\"x\"));",
      "字符串里的假脚本": "const FAKE = `" + load("execFileSync") + "execFileSync(\"git\", []);`;",
      "模板里的表达式之后": load("execSync") + "execSync(`git -C ${join(a, \")\")} log`, { stdio: \"pipe\" });",
    };
    for (const [name, source] of Object.entries(bad)) assert.equal(scanSource(source).problems.length, 1, name);
  });

  test("SH-2 合格的写法不误报", () => {
    const good = {
      "跨多行加展开": load("spawnSync") + "spawnSync(cmd, args, {\n  ...opts,\n  windowsHide: true,\n});",
      "正则、除号、模板": load("execSync") + "const re = /['\"`(]/;\nexecSync(`a ${b(\")\")} c`, { windowsHide: true });\nconst x = n / 2 / m;",
      "原样转交": "import childProcess from \"node:child_process\";\nconst real = childProcess.execFileSync;\nchildProcess.execFileSync = function (file) { return real.apply(this, arguments); };",
      "别处的同名方法": load("spawnSync") + "const io = { exec: \"x\", spawn: (c) => spawnSync(c, [], { windowsHide: true }) };\nio.spawn(\"a\");\ndb.exec(\"sql\");\n/a/.exec(line); // execSync(\"y\")",
      "同名的方法定义": load("spawn") + "const io = {\n  cwd,\n  spawn(c, a, { env } = {}) { return spawn(c, a, { env, windowsHide: true }); },\n};",
    };
    for (const [name, source] of Object.entries(good)) assert.deepEqual(scanSource(source).problems, [], name);
  });
});

describe("脚本目录", () => {
  const root = templateRoot();
  const tree = scanTree(root);

  test("SH-3 每个 child_process 调用都带 windowsHide: true，或登记在放行名单里", () => {
    assert.ok(tree.files.includes(".ai/bin/open-file.mjs") && tree.calls > 0, "没扫到脚本：" + root);
    const left = tree.problems.filter((problem) => !ALLOW.some((entry) => allows(entry, problem)));
    assert.equal(left.length, 0, "\n" + left.map((p) => `${p.file}:${p.line} ${p.why}\n    ${p.call}`).join("\n"));
  });

  test("SH-4 放行名单每条有理由，且正好对得上一个调用", () => {
    for (const entry of ALLOW) {
      assert.ok(entry.reason?.trim(), entry.file + " 没写理由");
      if (existsSync(join(root, entry.file))) assert.equal(tree.problems.filter((p) => allows(entry, p)).length, 1, entry.file + "：" + entry.call);
    }
  });
});
