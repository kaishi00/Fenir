import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);

// scripts/lab/compare.ts
import { spawnSync } from "node:child_process";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
import { parseArgs } from "node:util";

// packages/server/src/lab-flat.ts
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";

// packages/engine/src/types.ts
var efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
var EngineError = class extends Error {
  reason;
  /** What a provider answered with, if it did. */
  status;
  constructor(reason, message, status) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
};

// packages/engine/src/providers.ts
var providers = {
  openai: { name: "OpenAI", address: "https://api.openai.com/v1", list: "/models" },
  anthropic: { name: "Anthropic", address: "https://api.anthropic.com", list: "/v1/models?limit=1000" },
  google: { name: "Google", address: "https://generativelanguage.googleapis.com/v1beta", list: "/models?pageSize=1000" },
  openrouter: { name: "OpenRouter", address: "https://openrouter.ai/api/v1", list: "/models/user" }
};
var providerIds = Object.keys(providers);
var mostBytes = 64 << 20;

// packages/engine/src/pi.ts
var words = Object.fromEntries(efforts.map((e) => [e, e === "off" ? "none" : e]));
function keptAs(model, text2, tokens, calls = []) {
  const input = (tokens?.input ?? 0) - (tokens?.cached ?? 0), output = tokens?.output ?? 0, cacheRead = tokens?.cached ?? 0;
  const m = {
    role: "assistant",
    content: [...text2 || !calls.length ? [{ type: "text", text: text2 }] : [], ...calls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.input, ...c.problem === void 0 ? {} : { argumentsError: c.problem } }))],
    api: "anthropic-messages",
    provider: "anthropic",
    model,
    stopReason: calls.length ? "toolUse" : "stop",
    timestamp: 0,
    usage: { input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  };
  return JSON.stringify(m);
}
var contentOf = (kept) => JSON.parse(kept).content ?? [];
var textIn = (all) => all.flatMap((b) => b.type === "text" ? [b.text] : []).join("");
var callsIn = (all) => all.filter((b) => b.type === "toolCall").map((b) => ({ id: b.id, name: b.name, input: b.arguments, ...b.argumentsError ? { problem: b.argumentsError } : {} }));
var saidIn = (kept) => {
  const all = contentOf(kept);
  return { text: textIn(all), calls: callsIn(all) };
};

// packages/server/src/storage.ts
import { DatabaseSync } from "node:sqlite";

// packages/server/src/commands.ts
var Refused = class extends Error {
};

// packages/server/src/lab-flat.ts
var signInMs = 15 * 6e4;
var passed = ["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "LANG", "LC_ALL", "TZ", "TERM", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
var settings = {
  CLAUDE_AGENT_SDK_CLIENT_APP: "fenir",
  // says to Anthropic who asks
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  // without this, "@" and a path in a message puts that file of the server's into the question
  CLAUDE_CODE_MAX_RETRIES: "0",
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
  // no request is sent again by itself
  DISABLE_COMPACT: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  // what the person connected to their account at Claude isn't Fenir's
  ENABLE_TOOL_SEARCH: "false",
  // every tool is in the request from the start
  // Otherwise the folder and the date come after the chat, and what the plan has read ends there. So the next request would pay for the whole chat again.
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1",
  CLAUDE_CODE_DISABLE_CURRENT_DATE: "1"
};
var plain = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence", "--restricted", "--safe-mode", "--strict-mcp-config", "--disable-slash-commands", "--tools", ""];
var smallest = 2e5;
var intro = "This is a conversation between a person and you. What each of you said stands between tags, and so does each call of a tool of yours and its result. Go on from where it ends and answer the person's last message, without tags. To use a tool, call it as usual, never by writing tags.";
var answerNow = "Answer the person now, with what you have. Don't use a tool any more.";
var toolServer = "fenir";
var toolPrefix = `mcp__${toolServer}__`;
var withTools = ["--mcp-config", JSON.stringify({ mcpServers: { [toolServer]: { type: "sdk", name: toolServer } } }), "--allowedTools", `mcp__${toolServer}`];
function withoutTags(text2) {
  for (let was; was !== text2; ) {
    was = text2;
    text2 = text2.replace(/<\/?(you|person|call|result|from-[a-z]+)\b[^<>]*>/gi, "");
  }
  return text2;
}
var word = (x) => x.replace(/[^\w.:|-]/g, "_");
function blocksOf(messages) {
  const blocks = [];
  let results = false;
  for (const m of messages) {
    if (m.from === "tool") {
      const text2 = `<result of="${word(m.call)}" tool="${word(m.name)}"${m.failed ? " failed" : ""}>
${withoutTags(m.text)}
</result>`;
      if (results) blocks.push(`${blocks.pop()}
${text2}`);
      else blocks.push(text2);
    } else if (m.from === "model") {
      const { text: text2, calls } = "kept" in m ? saidIn(m.kept) : { text: m.text, calls: [] };
      blocks.push([...text2 || !calls.length ? [`<you>
${text2}
</you>`] : [], ...calls.map((c) => `<call id="${word(c.id)}" tool="${word(c.name)}">
${JSON.stringify(c.input).replaceAll("<", "\\u003c")}
</call>`)].join("\n"));
    } else blocks.push(`<person>
${m.text}
</person>${m.notes ? `
${m.notes}` : ""}`);
    results = m.from === "tool";
  }
  return blocks;
}
function callOf({ id: id2, name, json }) {
  const call = { id: id2, name: name.startsWith(toolPrefix) ? name.slice(toolPrefix.length) : name };
  let input;
  try {
    input = JSON.parse(json || "{}");
  } catch {
  }
  return typeof input === "object" && input !== null && !Array.isArray(input) ? { ...call, input } : { ...call, input: {}, problem: `it isn't a JSON object: ${json.slice(0, 200)}` };
}
var gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
function nameOf(said2, is) {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(is ?? "") ?? [];
  if (!family) return said2;
  const name = `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
  if (new RegExp(`\\b${family} *\\d`, "i").test(said2)) return said2;
  const word2 = new RegExp(`\\b${family}\\b`, "i");
  return word2.test(said2) ? said2.replace(word2, name) : `${said2.replace(/ *\(recommended\)$/, "")} (${name})`;
}
function openClaude(server2, program = ["claude"]) {
  const command = /[\\/]/.test(program[0]) ? path.resolve(program[0]) : program[0], root = path.resolve(server2.dir);
  const running = /* @__PURE__ */ new Set();
  const off = "The owner hasn't turned on Claude plans.";
  const on = () => server2.setting("claude-plans", () => "off") === "on";
  const failed = (why) => new EngineError("failed", why);
  const notSignedIn = () => new EngineError("not-signed-in", "Not signed in to Claude on Fenir's computer.");
  function own(a2) {
    const p = server2.db.prepare("SELECT space FROM people WHERE id = ?").get(a2.person);
    server2.space(a2);
    if (p?.space !== a2.space) throw new Refused("A Claude plan works only in the person's own space.");
    return path.join(root, "claude", a2.space);
  }
  const hasFolder = (a2) => fs.existsSync(own(a2));
  function usable(a2) {
    if (!on()) throw new Refused(off);
    if (!hasFolder(a2)) throw notSignedIn();
  }
  function start(a2, args, stdio) {
    const folder = own(a2), [home, config, work, tmp2] = ["home", "claude", "work", path.join("tmp", randomUUID().slice(0, 8))].map((x) => path.join(folder, x));
    for (const f of [home, config, work, tmp2]) fs.mkdirSync(f, { recursive: true, mode: 448 });
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => passed.includes(name.toUpperCase())));
    const child = spawn(command, [...program.slice(1), ...args], {
      cwd: work,
      stdio: stdio === "inherit" ? "inherit" : ["pipe", "pipe", stdio === "talk" ? "pipe" : "ignore"],
      windowsHide: true,
      env: {
        ...env,
        ...settings,
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        LOCALAPPDATA: home,
        CLAUDE_CONFIG_DIR: config,
        TMPDIR: tmp2,
        TEMP: tmp2,
        TMP: tmp2,
        // It would open a browser here, where someone else can be signed in to Claude. Node takes the address and does nothing with it.
        ...stdio === "talk" ? { BROWSER: process.execPath } : {}
      }
    });
    child.on("close", () => {
      for (const f of [tmp2, path.join(config, "sessions", `${child.pid}.json`)]) fs.rm(f, gone, () => {
      });
    });
    return child;
  }
  async function run(a2, args, given, stdio, input = "", hear) {
    const mine = { person: a2.person, stop: new AbortController() }, signal = given ? AbortSignal.any([given, mine.stop.signal]) : mine.stop.signal;
    signal.throwIfAborted();
    const child = start(a2, args, stdio), end = () => {
      child.kill("SIGKILL");
    };
    const { promise: over, resolve, reject } = Promise.withResolvers();
    running.add(mine);
    signal.addEventListener("abort", end, { once: true });
    child.on("error", () => reject(new EngineError("refused", "Claude Code couldn't be started. It has to be installed on Fenir's computer. If it is, start Fenir with --claude and the program's full path. On Windows that is claude.exe, not claude.cmd.")));
    child.on("close", resolve);
    child.stdin?.on("error", () => {
    });
    if (hear && child.stdout) createInterface({ input: child.stdout }).on("line", (line) => {
      if (!signal.aborted) hear(line, end);
    });
    if (typeof input === "string") child.stdin?.end(input);
    else input(child);
    try {
      const code = await over;
      signal.throwIfAborted();
      return code;
    } finally {
      running.delete(mine);
      signal.removeEventListener("abort", end);
    }
  }
  function parse(line) {
    try {
      return JSON.parse(line);
    } catch {
      return void 0;
    }
  }
  async function status(a2) {
    let said2 = "";
    const late = AbortSignal.timeout(3e4);
    try {
      await run(a2, ["auth", "status", "--json"], late, "pipe", "", (line) => {
        said2 += line;
      });
    } catch (e) {
      if (!late.aborted) throw e;
    }
    return parse(said2) ?? {};
  }
  const checks = /* @__PURE__ */ new Map();
  async function signedIn(a2, signal) {
    if (!hasFolder(a2)) return false;
    const check = checks.get(a2.space) ?? ask().finally(() => checks.delete(a2.space));
    async function ask() {
      const { loggedIn: is2 } = await status(a2);
      if (typeof is2 !== "boolean") throw failed("Claude Code couldn't say whether you are signed in.");
      return is2;
    }
    checks.set(a2.space, check);
    const is = await check;
    signal?.throwIfAborted();
    return is;
  }
  const signIns = /* @__PURE__ */ new Map();
  const last = (a2) => signIns.get(a2.space);
  async function login(a2, s) {
    const before = hasFolder(a2), folder = own(a2);
    let worked = false;
    try {
      worked = await run(a2, ["auth", "login"], AbortSignal.any([s.stop.signal, AbortSignal.timeout(signInMs)]), "talk", (child) => {
        const hear = (x) => {
          s.heard += x.length;
          s.said = (s.said + stripVTControlCharacters(x)).slice(-2e4);
        };
        for (const from of [child.stdout, child.stderr]) from?.setEncoding("utf8").on("data", hear);
        s.type = (line) => child.stdin?.write(`${line}
`);
      }) === 0;
      s.over = true;
      s.open = worked;
      s.signedIn = worked && await signedIn(a2);
    } catch (e) {
      s.over = true;
      s.problem = e instanceof EngineError || e instanceof Refused ? e : failed("That sign-in took too long. Start again.");
    } finally {
      if (!worked && !before && !await signedIn(a2).catch(() => s.said !== "")) await fs.promises.rm(folder, gone).catch(() => {
      });
      s.open = false;
    }
    return s.signedIn;
  }
  async function answered(s, before) {
    let was = s.heard;
    for (const end = Date.now() + 45e3; s.open && Date.now() < end; was = s.heard) {
      await pause(250);
      if (!s.over && s.heard > before && s.heard === was) break;
    }
    return shown(s);
  }
  function shown(s) {
    if (!s.open && s.problem) throw s.problem;
    return { id: s.id, said: s.said, open: s.open, signedIn: s.signedIn };
  }
  async function endSignIn(a2, why) {
    for (let s; s = last(a2); ) {
      s.stop.abort(new Refused(why));
      await s.done;
      if (last(a2) === s) signIns.delete(a2.space);
    }
  }
  const known = /* @__PURE__ */ new Map();
  return {
    on,
    hasFolder,
    signedIn,
    async whose(a2) {
      const { email } = hasFolder(a2) ? await status(a2) : {};
      return typeof email === "string" ? email : void 0;
    },
    news(a2, is) {
      const was = known.get(a2.space);
      known.set(a2.space, is);
      return was !== is;
    },
    allow(a2, next) {
      own(a2);
      if (server2.db.prepare("SELECT role FROM people WHERE id = ?").get(a2.person)?.role !== "owner") throw new Refused("Only the owner can change this.");
      server2.changeSetting("claude-plans", next ? "on" : "off");
      if (!next) for (const r of running) r.stop.abort(failed(off));
    },
    async signIn(a2) {
      if (!on()) throw new Refused(off);
      const before = hasFolder(a2);
      let worked = false;
      try {
        worked = await run(a2, ["auth", "login"], void 0, "inherit") === 0;
      } finally {
        if (!worked && !before) await fs.promises.rm(own(a2), gone);
      }
      return worked && await signedIn(a2);
    },
    async startSignIn(a2) {
      own(a2);
      await endSignIn(a2, "You started this sign-in again.");
      if (!on()) throw new Refused(off);
      const s = { id: randomUUID(), said: "", open: true, signedIn: false, over: false, heard: 0, stop: new AbortController(), type() {
      }, done: Promise.resolve(false) };
      signIns.set(a2.space, s);
      s.done = login(a2, s);
      return { ...await answered(s, 0), done: s.done };
    },
    nowSignIn(a2) {
      own(a2);
      const s = last(a2);
      return s && shown(s);
    },
    async typeSignIn(a2, id2, line) {
      own(a2);
      const s = last(a2);
      if (!s?.open || s.id !== id2) throw new Refused("That sign-in is over. Start again.");
      s.said += "\n";
      const before = s.heard;
      s.type(line);
      return answered(s, before);
    },
    async signOut(a2) {
      const folder = own(a2);
      await endSignIn(a2, "You signed out of Claude.");
      known.delete(a2.space);
      if (!hasFolder(a2)) return true;
      for (const r of running) if (r.person === a2.person) r.stop.abort(failed("You signed out of Claude while this was being written."));
      let done = false;
      try {
        done = await run(a2, ["auth", "logout"], AbortSignal.timeout(2e4), "pipe") === 0;
      } catch {
      }
      await fs.promises.rm(folder, gone);
      return done;
    },
    async models(a2, given) {
      usable(a2);
      const signal = AbortSignal.any([given, AbortSignal.timeout(3e4)]);
      if (!await signedIn(a2, signal)) throw notSignedIn();
      let found;
      await run(a2, plain, signal, "pipe", `${JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } })}
`, (line) => {
        found = parse(line)?.response?.response?.models?.map((m) => ({
          id: m.value,
          name: nameOf(m.displayName ?? m.value, m.resolvedModel),
          context: smallest,
          ...m.supportedEffortLevels?.length ? { efforts: efforts.filter((e) => m.supportedEffortLevels.includes(e)) } : {},
          ...m.supportsFastMode ? { fast: { costs: "credits" } } : {}
        })) ?? found;
      });
      if (!found?.length) throw failed("Claude Code didn't say which models the plan offers. It may need an update.");
      return found;
    },
    async ask(a2, r) {
      usable(a2);
      const input = `${JSON.stringify({ type: "user", message: { role: "user", content: [intro, ...blocksOf(r.messages), ...r.answerNow && r.tools.length ? [answerNow] : []].map((text3) => ({ type: "text", text: text3 })) } })}
`;
      const system = path.join(own(a2), `${randomUUID()}.txt`);
      let text2 = "", heard = {}, started = false, stopped, again = false, last2, signedOut = false, asked = false;
      const parts = /* @__PURE__ */ new Map();
      const count = (u, id2) => {
        const input2 = u?.input_tokens === void 0 ? void 0 : u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        heard = { ...heard, ...input2 ? { input: input2, ...u?.cache_read_input_tokens === void 0 ? {} : { cached: u.cache_read_input_tokens } } : {}, ...u?.output_tokens ? { output: u.output_tokens } : {} };
        r.heard({ ...id2 ? { id: id2 } : {}, tokens: heard });
      };
      let pipe, late;
      const tell = (x) => {
        pipe?.write(`${JSON.stringify(x)}
`);
      };
      function serve(id2, m) {
        const answer = (body) => tell({ type: "control_response", response: { subtype: "success", request_id: id2, response: { mcp_response: { jsonrpc: "2.0", id: m.id ?? 0, ...body } } } });
        if (m.method === "tools/call") return;
        if (m.method === "initialize") return answer({ result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: toolServer, version: "1" } } });
        if (m.id === void 0 || m.method === "ping") return answer({ result: {} });
        if (m.method !== "tools/list") return answer({ error: { code: -32601, message: "There is only a list of tools here." } });
        answer({ result: { tools: r.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } });
        if (!late) return;
        clearTimeout(late);
        late = void 0;
        pipe?.write(input);
      }
      function begin(child) {
        pipe = child.stdin;
        late = setTimeout(() => child.kill("SIGKILL"), 6e4);
        tell({ type: "control_request", request_id: "begin", request: { subtype: "initialize", sdkMcpServers: [toolServer] } });
      }
      try {
        fs.writeFileSync(system, r.system, { mode: 384 });
        await run(a2, [...plain, ...globalThis.extraArgs ?? [], "--max-turns", "1", ...r.tools.length ? withTools : [], "--model", r.model, "--system-prompt-file", system, ...r.effort ? ["--effort", r.effort] : [], ...r.fast ? ["--settings", '{"fastMode":true}'] : []], r.signal, "pipe", r.tools.length ? begin : input, (line, end) => {
          const l = parse(line), e = l?.event;
          globalThis.raw?.(l);
          if (again || asked || !l) return;
          if (l.type === "control_request" && l.request?.subtype === "mcp_message" && l.request.message) return serve(l.request_id, l.request.message);
          if (l.type === "result") {
            last2 = l;
            pipe?.end();
          }
          if (l.error === "authentication_failed") signedOut = true;
          if (e?.type === "message_start") {
            if (started) {
              again = true;
              return end();
            }
            started = true;
            count(e.message?.usage, e.message?.id);
          } else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
            text2 += e.delta.text;
            r.write(e.delta.text);
          } else if (e?.type === "content_block_start" && e.content_block?.type === "tool_use") {
            parts.set(e.index, { id: e.content_block.id, name: e.content_block.name, json: "" });
          } else if (e?.type === "content_block_delta" && e.delta?.type === "input_json_delta") {
            const part = parts.get(e.index);
            if (part) part.json += e.delta.partial_json ?? "";
          } else if (e?.type === "message_stop" && parts.size && stopped !== "max_tokens") {
            asked = true;
            end();
          } else if (e?.type === "message_delta") {
            count(e.usage);
            stopped = e.delta?.stop_reason ?? stopped;
            if (stopped === "max_tokens") end();
          }
        });
      } finally {
        clearTimeout(late);
        fs.rmSync(system, { force: true });
      }
      if (late && !last2 && !signedOut) throw new EngineError("refused", "Claude Code didn't take Fenir's tools. It may need an update.");
      const status2 = last2?.api_error_status ?? 0, why = (last2?.result ?? "").slice(0, 300);
      if (status2 === 429) throw new EngineError("refused", `Your Claude plan has reached its limit. Try again later, or choose another model. Claude Code said: ${why}`, status2);
      if (status2 === 401) throw new EngineError("sign-in-ended", "Claude ended this sign-in. Sign in again under Models in the settings.");
      if (signedOut && !started) throw notSignedIn();
      if (status2 === 404) throw new EngineError("unknown-model", `Your Claude plan doesn't offer ${r.model}. Choose another model.`);
      if (stopped !== "max_tokens" && !asked && (again || !stopped || !last2 || last2.is_error))
        throw new EngineError(status2 >= 400 && status2 < 500 ? "refused" : "failed", again || !why ? "Claude Code ended before the answer was finished." : `Claude Code answered with an error: ${why}`);
      const tokens = heard.input === void 0 || heard.output === void 0 ? null : { input: heard.input, output: heard.output, cached: heard.cached ?? null };
      const cut = stopped === "max_tokens", calls = cut ? [] : [...parts.values()].map(callOf);
      return { text: text2, calls, tokens, cut, kept: keptAs(r.model, text2, tokens, calls) };
    },
    close() {
      for (const r of running) r.stop.abort(new Refused("Fenir is closing."));
    }
  };
}

// packages/server/src/lab-native.ts
import { spawn as spawn2 } from "node:child_process";
import { randomUUID as randomUUID2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { createInterface as createInterface2 } from "node:readline";
import { setTimeout as pause2 } from "node:timers/promises";
import { stripVTControlCharacters as stripVTControlCharacters2 } from "node:util";
var signInMs2 = 15 * 6e4;
var passed2 = ["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "LANG", "LC_ALL", "TZ", "TERM", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
var settings2 = {
  CLAUDE_AGENT_SDK_CLIENT_APP: "fenir",
  // says to Anthropic who asks
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  // without this, "@" and a path in a message puts that file of the server's into the question
  CLAUDE_CODE_MAX_RETRIES: "0",
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
  // no request is sent again by itself
  DISABLE_COMPACT: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  // what the person connected to their account at Claude isn't Fenir's
  ENABLE_TOOL_SEARCH: "false",
  // every tool is in the request from the start
  // Otherwise the folder and the date come after the chat, and what the plan has read ends there. So the next request would pay for the whole chat again.
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1",
  CLAUDE_CODE_DISABLE_CURRENT_DATE: "1"
};
var plain2 = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence", "--restricted", "--safe-mode", "--strict-mcp-config", "--disable-slash-commands", "--tools", ""];
var smallest2 = 2e5;
var answerNow2 = "Answer the person now, with what you have. Don't use a tool any more.";
var toolServer2 = "fenir";
var toolPrefix2 = `mcp__${toolServer2}__`;
var withTools2 = ["--mcp-config", JSON.stringify({ mcpServers: { [toolServer2]: { type: "sdk", name: toolServer2 } } }), "--allowedTools", `mcp__${toolServer2}`];
function keep(kept, said2, calls, cut) {
  const m = JSON.parse(kept);
  m.content = said2.flatMap((b) => b.type === "thinking" ? b.signature ? [{ type: "thinking", thinking: b.thinking, thinkingSignature: b.signature }] : [] : b.type === "redacted_thinking" ? [{ type: "thinking", thinking: "", redacted: true, thinkingSignature: b.data }] : b.type === "text" ? b.text ? [{ type: "text", text: b.text }] : [] : b.type === "tool_use" && !cut ? m.content.filter((c) => c.type === "toolCall" && c.id === b.id) : []);
  return JSON.stringify(m);
}
function framesOf(messages, more) {
  const all = [];
  let results = false;
  for (const m of messages) {
    if (m.from === "model") {
      const k = "kept" in m ? JSON.parse(m.kept) : { model: "other", content: [{ type: "text", text: m.text }] };
      all.push({ role: "assistant", model: k.model, content: k.content.map((b) => b.type === "thinking" ? b.redacted ? { type: "redacted_thinking", data: b.thinkingSignature } : { type: "thinking", thinking: b.thinking, signature: b.thinkingSignature } : b.type === "text" ? { type: "text", text: b.text } : { type: "tool_use", id: b.id, name: toolPrefix2 + b.name, input: b.arguments }) });
    } else if (m.from === "tool") {
      const block = { type: "tool_result", tool_use_id: m.call, content: m.text, ...m.failed ? { is_error: true } : {} };
      if (results) all.at(-1).content.push(block);
      else all.push({ role: "user", content: [block] });
    } else all.push({ role: "user", content: [m.text, ...m.notes ? [m.notes] : []].map((text2) => ({ type: "text", text: text2 })) });
    results = m.from === "tool";
  }
  if (more) all.at(-1).content.push({ type: "text", text: more });
  return all.map((m, i) => m.role === "user" ? { type: "user", client_composed: true, ...i < all.length - 1 ? { shouldQuery: false } : {}, message: { role: "user", content: m.content } } : { type: "assistant", message: { id: `msg_${i}`, type: "message", role: "assistant", model: m.model, content: m.content } });
}
function callOf2({ id: id2, name, json }) {
  const call = { id: id2, name: name.startsWith(toolPrefix2) ? name.slice(toolPrefix2.length) : name };
  let input;
  try {
    input = JSON.parse(json || "{}");
  } catch {
  }
  return typeof input === "object" && input !== null && !Array.isArray(input) ? { ...call, input } : { ...call, input: {}, problem: `it isn't a JSON object: ${json.slice(0, 200)}` };
}
var gone2 = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
function nameOf2(said2, is) {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(is ?? "") ?? [];
  if (!family) return said2;
  const name = `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
  if (new RegExp(`\\b${family} *\\d`, "i").test(said2)) return said2;
  const word2 = new RegExp(`\\b${family}\\b`, "i");
  return word2.test(said2) ? said2.replace(word2, name) : `${said2.replace(/ *\(recommended\)$/, "")} (${name})`;
}
function openClaude2(server2, program = ["claude"]) {
  const command = /[\\/]/.test(program[0]) ? path2.resolve(program[0]) : program[0], root = path2.resolve(server2.dir);
  const running = /* @__PURE__ */ new Set();
  const off = "The owner hasn't turned on Claude plans.";
  const on = () => server2.setting("claude-plans", () => "off") === "on";
  const failed = (why) => new EngineError("failed", why);
  const notSignedIn = () => new EngineError("not-signed-in", "Not signed in to Claude on Fenir's computer.");
  function own(a2) {
    const p = server2.db.prepare("SELECT space FROM people WHERE id = ?").get(a2.person);
    server2.space(a2);
    if (p?.space !== a2.space) throw new Refused("A Claude plan works only in the person's own space.");
    return path2.join(root, "claude", a2.space);
  }
  const hasFolder = (a2) => fs2.existsSync(own(a2));
  function usable(a2) {
    if (!on()) throw new Refused(off);
    if (!hasFolder(a2)) throw notSignedIn();
  }
  function start(a2, args, stdio) {
    const folder = own(a2), [home, config, work, tmp2] = ["home", "claude", "work", path2.join("tmp", randomUUID2().slice(0, 8))].map((x) => path2.join(folder, x));
    for (const f of [home, config, work, tmp2]) fs2.mkdirSync(f, { recursive: true, mode: 448 });
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => passed2.includes(name.toUpperCase())));
    const child = spawn2(command, [...program.slice(1), ...args], {
      cwd: work,
      stdio: stdio === "inherit" ? "inherit" : ["pipe", "pipe", stdio === "talk" ? "pipe" : "ignore"],
      windowsHide: true,
      env: {
        ...env,
        ...settings2,
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        LOCALAPPDATA: home,
        CLAUDE_CONFIG_DIR: config,
        TMPDIR: tmp2,
        TEMP: tmp2,
        TMP: tmp2,
        // It would open a browser here, where someone else can be signed in to Claude. Node takes the address and does nothing with it.
        ...stdio === "talk" ? { BROWSER: process.execPath } : {}
      }
    });
    child.on("close", () => {
      for (const f of [tmp2, path2.join(config, "sessions", `${child.pid}.json`)]) fs2.rm(f, gone2, () => {
      });
    });
    return child;
  }
  async function run(a2, args, given, stdio, input = "", hear) {
    const mine = { person: a2.person, stop: new AbortController() }, signal = given ? AbortSignal.any([given, mine.stop.signal]) : mine.stop.signal;
    signal.throwIfAborted();
    const child = start(a2, args, stdio), end = () => {
      child.kill("SIGKILL");
    };
    const { promise: over, resolve, reject } = Promise.withResolvers();
    running.add(mine);
    signal.addEventListener("abort", end, { once: true });
    child.on("error", () => reject(new EngineError("refused", "Claude Code couldn't be started. It has to be installed on Fenir's computer. If it is, start Fenir with --claude and the program's full path. On Windows that is claude.exe, not claude.cmd.")));
    child.on("close", resolve);
    child.stdin?.on("error", () => {
    });
    if (hear && child.stdout) createInterface2({ input: child.stdout }).on("line", (line) => {
      if (!signal.aborted) hear(line, end);
    });
    if (typeof input === "string") child.stdin?.end(input);
    else input(child);
    try {
      const code = await over;
      signal.throwIfAborted();
      return code;
    } finally {
      running.delete(mine);
      signal.removeEventListener("abort", end);
    }
  }
  function parse(line) {
    try {
      return JSON.parse(line);
    } catch {
      return void 0;
    }
  }
  async function status(a2) {
    let said2 = "";
    const late = AbortSignal.timeout(3e4);
    try {
      await run(a2, ["auth", "status", "--json"], late, "pipe", "", (line) => {
        said2 += line;
      });
    } catch (e) {
      if (!late.aborted) throw e;
    }
    return parse(said2) ?? {};
  }
  const checks = /* @__PURE__ */ new Map();
  async function signedIn(a2, signal) {
    if (!hasFolder(a2)) return false;
    const check = checks.get(a2.space) ?? ask().finally(() => checks.delete(a2.space));
    async function ask() {
      const { loggedIn: is2 } = await status(a2);
      if (typeof is2 !== "boolean") throw failed("Claude Code couldn't say whether you are signed in.");
      return is2;
    }
    checks.set(a2.space, check);
    const is = await check;
    signal?.throwIfAborted();
    return is;
  }
  const signIns = /* @__PURE__ */ new Map();
  const last = (a2) => signIns.get(a2.space);
  async function login(a2, s) {
    const before = hasFolder(a2), folder = own(a2);
    let worked = false;
    try {
      worked = await run(a2, ["auth", "login"], AbortSignal.any([s.stop.signal, AbortSignal.timeout(signInMs2)]), "talk", (child) => {
        const hear = (x) => {
          s.heard += x.length;
          s.said = (s.said + stripVTControlCharacters2(x)).slice(-2e4);
        };
        for (const from of [child.stdout, child.stderr]) from?.setEncoding("utf8").on("data", hear);
        s.type = (line) => child.stdin?.write(`${line}
`);
      }) === 0;
      s.over = true;
      s.open = worked;
      s.signedIn = worked && await signedIn(a2);
    } catch (e) {
      s.over = true;
      s.problem = e instanceof EngineError || e instanceof Refused ? e : failed("That sign-in took too long. Start again.");
    } finally {
      if (!worked && !before && !await signedIn(a2).catch(() => s.said !== "")) await fs2.promises.rm(folder, gone2).catch(() => {
      });
      s.open = false;
    }
    return s.signedIn;
  }
  async function answered(s, before) {
    let was = s.heard;
    for (const end = Date.now() + 45e3; s.open && Date.now() < end; was = s.heard) {
      await pause2(250);
      if (!s.over && s.heard > before && s.heard === was) break;
    }
    return shown(s);
  }
  function shown(s) {
    if (!s.open && s.problem) throw s.problem;
    return { id: s.id, said: s.said, open: s.open, signedIn: s.signedIn };
  }
  async function endSignIn(a2, why) {
    for (let s; s = last(a2); ) {
      s.stop.abort(new Refused(why));
      await s.done;
      if (last(a2) === s) signIns.delete(a2.space);
    }
  }
  const known = /* @__PURE__ */ new Map();
  return {
    on,
    hasFolder,
    signedIn,
    async whose(a2) {
      const { email } = hasFolder(a2) ? await status(a2) : {};
      return typeof email === "string" ? email : void 0;
    },
    news(a2, is) {
      const was = known.get(a2.space);
      known.set(a2.space, is);
      return was !== is;
    },
    allow(a2, next) {
      own(a2);
      if (server2.db.prepare("SELECT role FROM people WHERE id = ?").get(a2.person)?.role !== "owner") throw new Refused("Only the owner can change this.");
      server2.changeSetting("claude-plans", next ? "on" : "off");
      if (!next) for (const r of running) r.stop.abort(failed(off));
    },
    async signIn(a2) {
      if (!on()) throw new Refused(off);
      const before = hasFolder(a2);
      let worked = false;
      try {
        worked = await run(a2, ["auth", "login"], void 0, "inherit") === 0;
      } finally {
        if (!worked && !before) await fs2.promises.rm(own(a2), gone2);
      }
      return worked && await signedIn(a2);
    },
    async startSignIn(a2) {
      own(a2);
      await endSignIn(a2, "You started this sign-in again.");
      if (!on()) throw new Refused(off);
      const s = { id: randomUUID2(), said: "", open: true, signedIn: false, over: false, heard: 0, stop: new AbortController(), type() {
      }, done: Promise.resolve(false) };
      signIns.set(a2.space, s);
      s.done = login(a2, s);
      return { ...await answered(s, 0), done: s.done };
    },
    nowSignIn(a2) {
      own(a2);
      const s = last(a2);
      return s && shown(s);
    },
    async typeSignIn(a2, id2, line) {
      own(a2);
      const s = last(a2);
      if (!s?.open || s.id !== id2) throw new Refused("That sign-in is over. Start again.");
      s.said += "\n";
      const before = s.heard;
      s.type(line);
      return answered(s, before);
    },
    async signOut(a2) {
      const folder = own(a2);
      await endSignIn(a2, "You signed out of Claude.");
      known.delete(a2.space);
      if (!hasFolder(a2)) return true;
      for (const r of running) if (r.person === a2.person) r.stop.abort(failed("You signed out of Claude while this was being written."));
      let done = false;
      try {
        done = await run(a2, ["auth", "logout"], AbortSignal.timeout(2e4), "pipe") === 0;
      } catch {
      }
      await fs2.promises.rm(folder, gone2);
      return done;
    },
    async models(a2, given) {
      usable(a2);
      const signal = AbortSignal.any([given, AbortSignal.timeout(3e4)]);
      if (!await signedIn(a2, signal)) throw notSignedIn();
      let found;
      await run(a2, plain2, signal, "pipe", `${JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } })}
`, (line) => {
        found = parse(line)?.response?.response?.models?.map((m) => ({
          id: m.value,
          name: nameOf2(m.displayName ?? m.value, m.resolvedModel),
          context: smallest2,
          ...m.supportedEffortLevels?.length ? { efforts: efforts.filter((e) => m.supportedEffortLevels.includes(e)) } : {},
          ...m.supportsFastMode ? { fast: { costs: "credits" } } : {}
        })) ?? found;
      });
      if (!found?.length) throw failed("Claude Code didn't say which models the plan offers. It may need an update.");
      return found;
    },
    async ask(a2, r) {
      usable(a2);
      const frames = framesOf(r.messages, r.answerNow && r.tools.length ? answerNow2 : void 0).map((f) => `${JSON.stringify(f)}
`);
      const next = () => {
        for (let f; f = frames.shift(); ) {
          pipe?.write(f);
          if (f.includes('"shouldQuery":false')) return;
        }
      };
      const system = path2.join(own(a2), `${randomUUID2()}.txt`);
      let text2 = "", heard = {}, started = false, stopped, again = false, last2, signedOut = false, asked = false;
      const said2 = [];
      let madeBy = r.model;
      const parts = /* @__PURE__ */ new Map();
      const count = (u, id2) => {
        const input = u?.input_tokens === void 0 ? void 0 : u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        heard = { ...heard, ...input ? { input, ...u?.cache_read_input_tokens === void 0 ? {} : { cached: u.cache_read_input_tokens } } : {}, ...u?.output_tokens ? { output: u.output_tokens } : {} };
        r.heard({ ...id2 ? { id: id2 } : {}, tokens: heard });
      };
      let pipe, late;
      const tell = (x) => {
        pipe?.write(`${JSON.stringify(x)}
`);
      };
      function serve(id2, m) {
        const answer = (body) => tell({ type: "control_response", response: { subtype: "success", request_id: id2, response: { mcp_response: { jsonrpc: "2.0", id: m.id ?? 0, ...body } } } });
        if (m.method === "tools/call") return;
        if (m.method === "initialize") return answer({ result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: toolServer2, version: "1" } } });
        if (m.id === void 0 || m.method === "ping") return answer({ result: {} });
        if (m.method !== "tools/list") return answer({ error: { code: -32601, message: "There is only a list of tools here." } });
        answer({ result: { tools: r.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } });
        if (!late) return;
        clearTimeout(late);
        late = void 0;
        next();
      }
      function begin(child) {
        pipe = child.stdin;
        late = setTimeout(() => child.kill("SIGKILL"), 6e4);
        tell({ type: "control_request", request_id: "begin", request: { subtype: "initialize", sdkMcpServers: [toolServer2] } });
      }
      try {
        fs2.writeFileSync(system, r.system, { mode: 384 });
        await run(a2, [...plain2, ...globalThis.extraArgs ?? [], "--max-turns", "1", ...r.tools.length ? withTools2 : [], "--model", r.model, "--system-prompt-file", system, ...r.effort ? ["--effort", r.effort] : [], ...r.fast ? ["--settings", '{"fastMode":true}'] : []], r.signal, "pipe", r.tools.length ? begin : (child) => {
          pipe = child.stdin;
          next();
        }, (line, end) => {
          const l = parse(line), e = l?.event;
          globalThis.raw?.(l);
          if (again || asked || !l) return;
          if (l.type === "control_request" && l.request?.subtype === "mcp_message" && l.request.message) return serve(l.request_id, l.request.message);
          if (l.type === "result" && frames.length) return l.num_turns === 0 && !l.is_error ? next() : end();
          if (l.type === "result") {
            last2 = l;
            pipe?.end();
          }
          if (l.error === "authentication_failed") signedOut = true;
          if (e?.type === "message_start") {
            if (started) {
              again = true;
              return end();
            }
            started = true;
            count(e.message?.usage, e.message?.id);
            madeBy = e.message?.model ?? madeBy;
          }
          if (e?.type === "content_block_start") said2[e.index] = { ...e.content_block };
          if (e?.type === "content_block_delta") {
            const b = said2[e.index], d = e.delta;
            if (d.type === "thinking_delta") b.thinking += d.thinking;
            if (d.type === "signature_delta") b.signature = d.signature;
            if (d.type === "text_delta") b.text += d.text;
          }
          if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
            text2 += e.delta.text;
            r.write(e.delta.text);
          } else if (e?.type === "content_block_start" && e.content_block?.type === "tool_use") {
            parts.set(e.index, { id: e.content_block.id, name: e.content_block.name, json: "" });
          } else if (e?.type === "content_block_delta" && e.delta?.type === "input_json_delta") {
            const part = parts.get(e.index);
            if (part) part.json += e.delta.partial_json ?? "";
          } else if (e?.type === "message_stop" && parts.size && stopped !== "max_tokens") {
            asked = true;
            end();
          } else if (e?.type === "message_delta") {
            count(e.usage);
            stopped = e.delta?.stop_reason ?? stopped;
            if (stopped === "max_tokens") end();
          }
        });
      } finally {
        clearTimeout(late);
        fs2.rmSync(system, { force: true });
      }
      if (late && !last2 && !signedOut) throw new EngineError("refused", "Claude Code didn't take Fenir's tools. It may need an update.");
      const status2 = last2?.api_error_status ?? 0, why = (last2?.result ?? "").slice(0, 300);
      if (status2 === 429) throw new EngineError("refused", `Your Claude plan has reached its limit. Try again later, or choose another model. Claude Code said: ${why}`, status2);
      if (status2 === 401) throw new EngineError("sign-in-ended", "Claude ended this sign-in. Sign in again under Models in the settings.");
      if (signedOut && !started) throw notSignedIn();
      if (status2 === 404) throw new EngineError("unknown-model", `Your Claude plan doesn't offer ${r.model}. Choose another model.`);
      if (stopped !== "max_tokens" && !asked && (again || !stopped || !last2 || last2.is_error))
        throw new EngineError(status2 >= 400 && status2 < 500 ? "refused" : "failed", again || !why ? "Claude Code ended before the answer was finished." : `Claude Code answered with an error: ${why}`);
      const tokens = heard.input === void 0 || heard.output === void 0 ? null : { input: heard.input, output: heard.output, cached: heard.cached ?? null };
      const cut = stopped === "max_tokens", calls = cut ? [] : [...parts.values()].map(callOf2);
      return { text: text2, calls, tokens, cut, kept: keep(keptAs(madeBy, text2, tokens, calls), said2, calls, cut) };
    },
    close() {
      for (const r of running) r.stop.abort(new Refused("Fenir is closing."));
    }
  };
}

// scripts/lab/compare.ts
var { values: v } = parseArgs({ options: { dir: { type: "string" }, space: { type: "string" }, claude: { type: "string", default: "claude" }, model: { type: "string", default: "sonnet" }, rounds: { type: "string", default: "1" }, out: { type: "string", default: "out.jsonl" }, max: { type: "string", default: "130" }, only: { type: "string" }, effort: { type: "string" }, way: { type: "string" }, first: { type: "string", default: "0" } } });
var server = { dir: v.dir, setting: () => "on", space() {
}, db: { prepare: () => ({ get: () => ({ space: v.space, role: "owner" }) }) } };
var a = { person: "check", space: v.space };
var ways = { flat: openClaude(server, [v.claude]), native: openClaude2(server, [v.claude]) };
var G = globalThis;
var tmp = fs3.mkdtempSync(path3.join(os.tmpdir(), "compare-"));
var debug = path3.join(tmp, "debug.txt");
var sent = 0;
var spent = 0;
var limit = Number(v.max);
var log = (x) => fs3.appendFileSync(v.out, JSON.stringify(x) + "\n");
var rules = Array.from({ length: 90 }, (_, i) => `${i + 1}. When the person asks about subject ${i + 1}, stay with what is known, say so if you aren't sure, and keep it short.`).join("\n");
var sys = (id2) => `You are a careful assistant with a few tools. Use them when they help, and answer in a few short sentences. Run ${id2}.

${rules}`;
function chat(way, task, round, tools, run) {
  const messages = [], system = sys(`${task}-${way}-${round}-${Date.now()}`);
  return async (words2, part, model = v.model) => {
    messages.push({ from: "person", text: words2 });
    const all = [];
    for (let step = 0; step < 25; step++) {
      if (sent >= limit || spent > 12e4) throw new Error("The limit of this run is reached.");
      let u = {}, starts = 0, first = 0;
      const from = performance.now();
      G.raw = (l) => {
        if (l?.event?.type === "message_start") {
          starts++;
          u = { ...l.event.message.usage, model: l.event.message.model };
        }
        if (l?.event?.type === "message_delta") u = { ...u, ...Object.fromEntries(Object.entries(l.event.usage ?? {}).filter(([, x]) => x !== null)) };
        if (!first && l?.event?.type === "content_block_start") first = performance.now() - from;
      };
      G.extraArgs = ["--debug-file", debug];
      fs3.rmSync(debug, { force: true });
      sent++;
      const r = await ways[way].ask(a, { model, system, messages, tools, signal: AbortSignal.timeout(24e4), write() {
      }, heard() {
      }, ...v.effort ? { effort: v.effort } : {} });
      const ms = performance.now() - from, upstream = fs3.existsSync(debug) ? fs3.readFileSync(debug, "utf8").split("[API REQUEST]").length - 1 : -1;
      const one = { way, task, round, part, step, model: u.model, uncached: u.input_tokens ?? 0, read: u.cache_read_input_tokens ?? 0, written: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0, thinking: u.output_tokens_details?.thinking_tokens, ms: Math.round(ms), first: Math.round(first), starts, upstream, calls: r.calls.map((c) => c.name + (c.problem ? "!" : "")), tags: /<\/?(you|person|call|result)\b/.test(r.text) };
      spent += one.uncached + one.written + one.output;
      all.push(one);
      log(one);
      messages.push({ from: "model", kept: r.kept });
      if (!r.calls.length) return { text: r.text, all };
      for (const c of r.calls) {
        const x = c.problem ? { text: `This call wasn't valid: ${c.problem}`, failed: true } : run(c.name, c.input);
        messages.push({ from: "tool", call: c.id, name: c.name, ...x });
      }
    }
    return { text: "(gave up after 25 steps)", all };
  };
}
var str = { type: "string" };
var tool = (name, description, p = {}) => ({ name, description, input: { type: "object", properties: p, required: Object.keys(p) } });
var project = {
  "src/parse.js": `// Reads lines like "2026-03-01T10:00 +90 work #deep" into entries.
export function parse(text) {
  return text.split("\\n").map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = /^(\\d{4}-\\d\\d-\\d\\d)T(\\d\\d):(\\d\\d) \\+(\\d+) ([^#]+)((?:#\\w+ ?)*)$/.exec(line)
    if (!m) throw new Error("bad line: " + line)
    return { day: m[1], start: Number(m[2]) * 60 + Number(m[3]), minutes: Number(m[4]), name: m[5], tags: m[6].split(" ").map((t) => t.slice(1)) }
  })
}
`,
  "src/merge.js": `// Joins entries of the same day and name that touch or overlap. Entries come in any order.
export function merge(entries) {
  const out = []
  for (const e of [...entries].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1)
    if (last && last.day === e.day && last.name === e.name && e.start < last.start + last.minutes) {
      last.minutes = e.start + e.minutes - last.start
      last.tags = [...last.tags, ...e.tags]
    } else out.push(e)
  }
  return out
}
`,
  "src/split.js": `// Cuts an entry that runs past midnight into one for each day.
export function split(entry) {
  const end = entry.start + entry.minutes
  if (end <= 1440) return [entry]
  const next = new Date(entry.day)
  next.setDate(next.getDate() + 1)
  return [{ ...entry, minutes: 1440 - entry.start }, { ...entry, day: next.toISOString().slice(0, 10), start: 0, minutes: end - 1440 }]
}
`,
  "src/report.js": `import { parse } from "./parse.js"
import { merge } from "./merge.js"
import { split } from "./split.js"
// Minutes for each day and name, the days in order: { "2026-03-01": { work: 90 } }
export function report(text) {
  const days = {}
  for (const e of merge(parse(text)).flatMap(split)) (days[e.day] ??= {})[e.name] = e.minutes
  return days
}
/** The tags of each name, each once, in alphabetical order. */
export function tagsOf(text) {
  const all = {}
  for (const e of merge(parse(text))) all[e.name] = e.tags.sort()
  return all
}
`,
  "README.md": "Time sheets. `report(text)` gives the minutes for each day and name. Touching or overlapping entries of the same name count once. An entry may run past midnight, for several days even. Input is never changed.\n",
  "package.json": '{ "type": "module" }\n'
};
var visible = `import { report, tagsOf } from "./src/report.js"
import { merge } from "./src/merge.js"
import { split } from "./src/split.js"
const t = (name, got, want) => console.log(JSON.stringify(got) === JSON.stringify(want) ? "ok   " + name : "FAIL " + name + "\\n  got  " + JSON.stringify(got) + "\\n  want " + JSON.stringify(want))
const tryIt = (name, f, want) => { try { t(name, f(), want) } catch (e) { console.log("FAIL " + name + "\\n  threw " + e.message) } }
tryIt("one entry", () => report("2026-03-01T10:00 +90 work"), { "2026-03-01": { work: 90 } })
tryIt("a tag", () => report("2026-03-01T10:00 +90 work #deep"), { "2026-03-01": { work: 90 } })
tryIt("touching", () => report("2026-03-01T10:00 +30 work\\n2026-03-01T10:30 +30 work"), { "2026-03-01": { work: 60 } })
tryIt("two apart", () => report("2026-03-01T10:00 +30 work\\n2026-03-01T12:00 +30 work"), { "2026-03-01": { work: 60 } })
tryIt("tags once", () => tagsOf("2026-03-01T10:00 +30 work #b #a\\n2026-03-01T10:10 +30 work #a"), { work: ["a", "b"] })
`;
var hidden = visible + `tryIt("inside another", () => report("2026-03-01T10:00 +120 work\\n2026-03-01T10:30 +10 work"), { "2026-03-01": { work: 120 } })
tryIt("two names in between", () => report("2026-03-01T10:00 +60 work\\n2026-03-01T10:10 +5 tea\\n2026-03-01T10:30 +60 work"), { "2026-03-01": { work: 90, tea: 5 } })
tryIt("days in between", () => report("2026-03-02T09:00 +60 work\\n2026-03-01T10:00 +60 work\\n2026-03-02T09:30 +60 work"), { "2026-03-01": { work: 60 }, "2026-03-02": { work: 90 } })
tryIt("over midnight", () => report("2026-03-01T23:00 +120 work"), { "2026-03-01": { work: 60 }, "2026-03-02": { work: 60 } })
tryIt("three days", () => report("2026-03-01T23:00 +1560 work"), { "2026-03-01": { work: 60 }, "2026-03-02": { work: 1440 }, "2026-03-03": { work: 60 } })
tryIt("tags of two apart", () => tagsOf("2026-03-01T10:00 +30 work #b\\n2026-03-01T12:00 +30 work #a #b"), { work: ["a", "b"] })
tryIt("no tag", () => tagsOf("2026-03-01T10:00 +30 work"), { work: [] })
tryIt("input unchanged", () => { const x = [{ day: "2026-03-01", start: 0, minutes: 10, name: "a", tags: ["x"] }, { day: "2026-03-01", start: 5, minutes: 10, name: "a", tags: ["y"] }], was = JSON.stringify(x); merge(x); return JSON.stringify(x) === was }, true)
tryIt("overlap over midnight", () => report("2026-03-01T23:00 +120 work\\n2026-03-02T00:30 +60 work"), { "2026-03-01": { work: 60 }, "2026-03-02": { work: 90 } })
`;
var wish = `tryIt("rounded", () => report("2026-03-01T10:00 +7 tea\\n2026-03-01T12:00 +7 tea\\n2026-03-01T15:00 +8 work", { round: 15 }), { "2026-03-01": { tea: 15, work: 15 } })
tryIt("not rounded", () => report("2026-03-01T10:00 +7 tea"), { "2026-03-01": { tea: 7 } })
`;
function runTests(folder, code) {
  const file = path3.join(folder, "check.mjs");
  fs3.writeFileSync(file, code);
  const r = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${folder}`, file], { encoding: "utf8", timeout: 1e4, cwd: folder, env: { PATH: process.env.PATH } });
  fs3.rmSync(file);
  return `${r.stdout}${r.stderr}`.replaceAll(folder, "").slice(0, 6e3) || "(nothing printed)";
}
async function repair(way, round) {
  const folder = fs3.realpathSync(fs3.mkdtempSync(path3.join(tmp, "p-")));
  fs3.mkdirSync(path3.join(folder, "src"));
  for (const [f, t2] of Object.entries(project)) fs3.writeFileSync(path3.join(folder, f), t2);
  const at = (f) => {
    const x = path3.resolve(folder, String(f));
    if (!x.startsWith(folder + path3.sep)) throw new Error("outside");
    return x;
  };
  const say = chat(way, "repair", round, [tool("list_files", "Lists the project's files."), tool("read_file", "Reads a file of the project.", { file: str }), tool("replace", "Replaces text in a file. `old` has to stand in it exactly once.", { file: str, old: str, new: str }), tool("run_tests", "Runs the project's tests.")], (name, i) => {
    try {
      if (name === "list_files") return { text: Object.keys(project).join("\n") };
      if (name === "read_file") return { text: fs3.readFileSync(at(i.file), "utf8") };
      if (name === "run_tests") return { text: runTests(folder, visible) };
      const was = fs3.readFileSync(at(i.file), "utf8"), n = was.split(i.old).length - 1;
      if (n !== 1) return { text: `\`old\` stands there ${n} times.`, failed: true };
      fs3.writeFileSync(at(i.file), was.replace(i.old, () => i.new));
      return { text: "Changed." };
    } catch (e) {
      return { text: String(e.message).replaceAll(folder, ""), failed: true };
    }
  });
  const score = (code) => {
    const r = runTests(folder, code);
    return [r.match(/^ok /gm)?.length ?? 0, code.match(/^tryIt\("/gm).length, [...r.matchAll(/^FAIL (.*)$/gm)].map((m) => m[1])];
  };
  await say("Some tests of this small project fail. Find out why and repair it. The tests don't cover everything: make it do all that the README and the comments promise. Change no more than needed.", "repair");
  log({ way, task: "repair", round, score: score(hidden) });
  const t = await say("Good. One more wish: `report(text, { round: 15 })` should round each total up to the next full 15 minutes, after everything of that day and name is added up. Without the option nothing changes.", "resumed");
  log({ way, task: "resumed", round, score: score(hidden + wish) });
  const q = await say("Without looking again: which files did you change in all, and which tests failed when you ran them the first time?", "asked");
  log({ way, task: "asked", round, said: q.text });
}
async function hiddenWork(way, round) {
  const n = [[17, 23, 31, 41, 53], [19, 29, 37, 43, 59], [13, 27, 35, 47, 61]][round % 3], target = [97, 109, 121][round % 3];
  let count = 0;
  const see = (i, rest) => {
    if (rest === 0) {
      count++;
      return;
    }
    if (i === 5 || rest < 0) return;
    for (let k = 0; k * n[i] <= rest; k++) see(i + 1, rest - k * n[i]);
  };
  see(0, target * 2);
  const say = chat(way, "hidden", round, [tool("answer_form", "Says in which form the person wants the result. Call it once you have the result, and only then.")], () => ({ text: "One line: the number of ways, then the way with the fewest coins." }));
  const r = await say(`In how many ways can ${target * 2} be paid with coins of ${n.join(", ")}, any number of each, order doesn't matter? Work it out completely first, without writing anything to me. Then call answer_form with no words beside it. Then answer in that form.`, "hidden");
  log({ way, task: "hidden", round, right: new RegExp(`\\b${count}\\b`).test(r.text), count, said: r.text.slice(0, 300) });
  const other = await say("What was the number of ways? Only the number.", "other-model", "haiku"), back = await say("And which coins were in the way with the fewest? Only the coins.", "back");
  log({ way, task: "switched", round, right: new RegExp(`\\b${count}\\b`).test(other.text), said: [other.text.slice(0, 80), back.text.slice(0, 120)] });
}
try {
  for (let round = Number(v.first); round < Number(v.first) + Number(v.rounds); round++) for (const way of round % 2 ? ["native", "flat"] : ["flat", "native"]) if (!v.way || v.way === way) {
    for (const [name, f] of [["repair", repair], ["hidden", hiddenWork]]) if (!v.only || v.only === name) {
      try {
        await f(way, round);
      } catch (e) {
        log({ way, task: name, round, error: String(e.message).slice(0, 300) });
        console.log("stopped", way, name, e.message);
        if (/limit/i.test(e.message)) {
          round = 99;
          break;
        }
      }
      console.log(way, name, round, "requests so far", sent, "tokens not from the cache", spent);
    }
  }
} finally {
  for (const w of Object.values(ways)) w.close();
  fs3.rmSync(tmp, { recursive: true, force: true });
}
