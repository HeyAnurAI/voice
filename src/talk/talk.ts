/**
 * The talk page `serve` gives at `/`: a conversation with the server's engine and agent,
 * and what can be chosen of them, as a console. Everything it does goes through the
 * library: a page of your own can do the same.
 */
import {
  audioDevices,
  Conversation,
  FILLERS,
  remoteAgent,
  remoteEngine,
  type ConversationEvent,
  type EngineCall,
  type Models,
  type TurnNumbers,
  type Role,
  type RoleModels,
  type EngineStatus,
} from "../index.ts";
import {
  canTalk,
  downloading,
  failure,
  mb,
  meanwhile,
  PURPOSE,
  sampled,
  sentence,
  timeLeft,
  totals,
} from "../downloads.ts";
import { LOGO_HEIGHTS, logoDots } from "../logo.ts";

const post = async (to: string, body: unknown): Promise<unknown> => {
  const res = await fetch(to, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
};
const engine = remoteEngine(
  ((name: string, args: unknown) => post(`/engine/${name}`, args)) as EngineCall,
  // Its own among the tabs open on this server. Not randomUUID: a page over plain http has none.
  { microphone: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` },
);

/** What is kept between visits, on this browser. */
const kept = {
  get: (key: string) => localStorage.getItem(`voice.${key}`),
  set: (key: string, value: string) => {
    localStorage.setItem(`voice.${key}`, value);
  },
};
const fillerList = () =>
  (kept.get("fillers") ?? FILLERS.join(", "))
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => (/[.!?]$/.test(f) ? f : `${f}.`));

const turns: TurnNumbers[] = [];
const conversation = new Conversation({
  engine,
  agent: remoteAgent("/agent"),
  tapUrl: "/lib/tap.worklet.js",
  fillers: kept.get("fillersOn") === "0" ? false : fillerList(),
  muted: kept.get("muted") === "1",
  ...(kept.get("voice") ? { voice: kept.get("voice") ?? "" } : {}),
  ...(kept.get("microphone") ? { microphone: kept.get("microphone") ?? "" } : {}),
  ...(kept.get("speaker") ? { speaker: kept.get("speaker") ?? "" } : {}),
  onEvent: (e) => {
    if (e.kind === "turn") {
      turns.push(e);
      renderMetrics();
    }
    logEvent(e);
    toRunLog(e);
  },
});

// Each event goes to the server's log of this run too, a second's worth at a time: a turn that
// went wrong can be looked at afterwards.
let unsent: ConversationEvent[] = [];
function toRunLog(e: ConversationEvent): void {
  unsent.push(e);
  if (unsent.length > 1) return;
  setTimeout(() => {
    const events = unsent;
    unsent = [];
    void fetch("/log", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events }),
      keepalive: true,
    }).catch(() => undefined);
  }, 1000);
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the element it expects
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** An element with these properties and children. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}
$("where").textContent = location.host;

// --- The conversation ---------------------------------------------------------

const PHASES = { listening: "Listening", working: "Working", speaking: "Speaking" } as const;
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function render(): void {
  const s = conversation.get();
  const talk = $<HTMLButtonElement>("talk");
  talk.textContent = s.on ? "Stop" : "Talk";
  $("phase").textContent = !s.on ? "" : !s.micOn ? "Microphone off" : PHASES[s.phase];
  $("statMic").textContent = s.on && s.micOn ? "On" : "Off";
  $("mute").textContent = s.muted ? "Unmute" : "Mute";

  const log = $("log");
  const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 24;
  const rows: Node[] = s.messages.map((m) => {
    const who = el(
      "div",
      { className: "who" },
      el("b", {}, m.role === "user" ? "You" : "Agent"),
      clock(m.at),
    );
    if (m.ms !== undefined) who.append(el("span", { className: "chip" }, secs(m.ms)));
    if (m.interrupted) who.append(el("span", { className: "chip" }, "cut short"));
    const text = el("div", { className: "text" }, el("span", {}, m.text.slice(0, m.settled)));
    if (m.settled < m.text.length)
      text.append(el("span", { className: "rest" }, m.text.slice(m.settled)));
    return el("div", { className: `msg ${m.role}` }, who, text);
  });
  // Their words as they come, before the turn is theirs.
  const last = s.messages.at(-1);
  if (s.on && s.phase === "listening" && s.caption && last?.text !== s.caption)
    rows.push(
      el(
        "div",
        { className: "msg user hearing" },
        el("div", { className: "who" }, el("b", {}, "You"), "hearing…"),
        el("div", { className: "text" }, s.caption),
      ),
    );
  if (!rows.length)
    rows.push(el("div", { className: "empty" }, "Press Talk and say something, or type below."));
  log.replaceChildren(...rows);
  if (atEnd) log.scrollTop = log.scrollHeight;
  $("note").textContent =
    s.on && s.phase === "working"
      ? `Working${s.caption ? ` · ${s.caption}` : ""}`
      : s.on && s.phase === "speaking"
        ? "Talk over it to stop it"
        : "";
}
conversation.subscribe(render);
render();

// The orb is the logo, speaking: at rest it is the logo, and with sound its bars rise and
// fall with it. It and the two meters move straight on the page, never through a render.
const SVG = "http://www.w3.org/2000/svg";
const orb = document.createElementNS(SVG, "svg");
orb.setAttribute("viewBox", "0 0 64 64");
const disc = document.createElementNS(SVG, "circle");
for (const [k, v] of Object.entries({ cx: "32", cy: "32", r: "30" })) disc.setAttribute(k, v);
const orbDots = document.createElementNS(SVG, "g");
orb.append(disc, orbDots);
$("orb").append(orb);
const drawOrb = (heights: readonly number[]) => {
  orbDots.replaceChildren(
    ...logoDots(heights).map((d) => {
      const c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", String(d.cx));
      c.setAttribute("cy", String(d.cy));
      c.setAttribute("r", String(d.r));
      c.setAttribute("fill", d.fill);
      return c;
    }),
  );
};
drawOrb(LOGO_HEIGHTS);
let you = 0;
let agent = 0;
let drawing = false;
const waves = () => {
  if (drawing) return;
  drawing = true;
  requestAnimationFrame(() => {
    drawing = false;
    const level = Math.max(you, agent);
    const t = performance.now() / 1000;
    // Each bar its own way, so the sound looks like speech and not a pulse.
    drawOrb(
      LOGO_HEIGHTS.map(
        (h, c) => h * (1 + level * 0.9 * (0.55 + 0.45 * Math.sin(t * 7 + c * 1.9))) + level * 0.1,
      ),
    );
  });
};
conversation.onLevel((level) => {
  you = level;
  $("youMeter").style.width = `${String(Math.round(level * 100))}%`;
  waves();
});
conversation.onAgentLevel((level) => {
  agent = level;
  $("agentMeter").style.width = `${String(Math.round(level * 100))}%`;
  waves();
});

async function start(): Promise<boolean> {
  if (conversation.get().on) return true;
  try {
    await conversation.start();
    void listDevices();
    return true;
  } catch {
    $("status").textContent = "Allow the microphone to talk";
    return false;
  }
}

$("talk").addEventListener("click", () => {
  if (conversation.get().on) conversation.stop();
  else void start();
});
$("mute").addEventListener("click", () => {
  const muted = !conversation.get().muted;
  conversation.setMuted(muted);
  kept.set("muted", muted ? "1" : "0");
});
const type = $<HTMLInputElement>("type");
type.addEventListener("input", () => {
  conversation.setTyping(type.value.trim() !== "");
});
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const line = type.value.trim();
  if (!line) return;
  type.value = "";
  void start().then((on) => (on ? conversation.send(line) : undefined));
});

// --- Tabs, metrics and events -------------------------------------------------

const tabs = { tabTalk: "log", tabMetrics: "metrics" } as const;
for (const [tab, pane] of Object.entries(tabs))
  $(tab).addEventListener("click", () => {
    for (const [t, p] of Object.entries(tabs)) {
      $(t).setAttribute("aria-selected", String(t === tab));
      $(p).hidden = p !== pane;
    }
  });

function renderMetrics(): void {
  const cell = (ms?: number) => el("td", {}, ms === undefined ? "–" : secs(ms));
  const head = el(
    "tr",
    {},
    ...["Turn", "In all", "Pause", "Hearing", "Agent", "First words", "Voice"].map((h) =>
      el("th", {}, h),
    ),
  );
  const rows = turns.map((t, i) =>
    el(
      "tr",
      {},
      el("td", {}, String(i + 1)),
      cell(t.ms),
      cell(t.pauseMs),
      cell(t.hearMs),
      cell(t.agentMs),
      cell(t.firstWordsMs),
      cell(t.voiceMs),
    ),
  );
  $("metrics").replaceChildren(
    turns.length
      ? el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows))
      : el(
          "div",
          { className: "empty" },
          "Each turn's time shows here: from you going quiet to its first sound.",
        ),
  );
}
renderMetrics();

function logEvent(e: ConversationEvent): void {
  // The metrics tab has the timings; idle says nothing a reader needs.
  if (e.kind === "idle" || e.kind === "turn" || e.kind === "hearing") return;
  const time = new Date(e.at);
  const stamp = `${time.toLocaleTimeString([], { hour12: false })}.${String(time.getMilliseconds()).padStart(3, "0").slice(0, 2)}`;
  const what =
    e.kind === "heard" || e.kind === "speaking"
      ? `"${e.text}"`
      : e.kind === "step"
        ? e.text
        : e.kind === "error"
          ? e.message
          : e.kind === "words"
            ? `first words after ${secs(e.ms)}`
            : e.kind === "dropped"
              ? `"${e.caption || e.heard}": ${e.why === "no words" ? "no words heard in the turn" : "not a message"}, so not asked`
              : "";
  const events = $("events");
  events.querySelector(".quiet")?.remove();
  events.append(el("div", {}, el("span", {}, stamp), el("em", {}, e.kind), what));
  while (events.children.length > 200) events.firstElementChild?.remove();
  events.scrollTop = events.scrollHeight;
}

// --- Agent --------------------------------------------------------------------

type AgentInfo = {
  id: string;
  label: string;
  about?: string;
  models: { name: string; label?: string; about?: string; efforts: string[] }[];
  efforts: string[];
  model?: string;
  effort?: string;
};
type AgentList = { agents: AgentInfo[]; chosen: string };

const OWN = "Its own default";

/** The chosen agent's model and effort, where it offers them. */
function renderTune(a: AgentInfo | undefined): void {
  const efforts = a?.models.find((m) => m.name === a.model)?.efforts ?? a?.efforts ?? [];
  $("tune").hidden = !a || (!a.models.length && !efforts.length);
  if (!a) return;
  const model = $<HTMLSelectElement>("agentModel");
  model.replaceChildren(
    el("option", { value: "", selected: !a.model }, OWN),
    ...a.models.map((m) =>
      el(
        "option",
        { value: m.name, selected: m.name === a.model, title: m.about ?? "" },
        m.label ?? m.name,
      ),
    ),
  );
  model.disabled = !a.models.length;
  const effort = $<HTMLSelectElement>("agentEffort");
  effort.replaceChildren(
    el("option", { value: "", selected: !a.effort }, OWN),
    ...efforts.map((e) =>
      el("option", { value: e, selected: e === a.effort }, e.charAt(0).toUpperCase() + e.slice(1)),
    ),
  );
  effort.disabled = !efforts.length;
}

let agentList: AgentList | null = null;
const choose = (change: Record<string, string | null>) =>
  void post("/agents/choose", { id: agentList?.chosen, ...change })
    .then((l) => {
      renderAgents(l as AgentList);
    })
    .catch((e: unknown) => {
      $("status").textContent = e instanceof Error ? e.message : String(e);
    });
$<HTMLSelectElement>("agentModel").addEventListener("change", (e) => {
  choose({ model: (e.target as HTMLSelectElement).value || null });
});
$<HTMLSelectElement>("agentEffort").addEventListener("change", (e) => {
  choose({ effort: (e.target as HTMLSelectElement).value || null });
});

function renderAgents(list: AgentList): void {
  agentList = list;
  renderTune(list.agents.find((a) => a.id === list.chosen));
  $("agents").replaceChildren(
    ...list.agents.map((a) => {
      const radio = el("input", {
        type: "radio",
        name: "agent",
        value: a.id,
        checked: a.id === list.chosen,
      });
      radio.addEventListener("change", () => {
        void post("/agents/choose", { id: a.id }).then((l) => {
          renderAgents(l as AgentList);
        });
      });
      return el(
        "label",
        {},
        radio,
        el("span", {}, a.label, ...(a.about ? [el("small", {}, a.about)] : [])),
      );
    }),
  );
}
void post("/agents", {}).then((l) => {
  renderAgents(l as AgentList);
});

// --- Models -------------------------------------------------------------------

const ROLES: readonly Role[] = ["hear", "hearTurn", "speak", "detect"];
/** What an optional role's empty choice means. */
const NONE: Partial<Record<Role, string>> = {
  hearTurn: "Same as hearing · nothing to download",
  detect: "Loudness only · nothing to download",
};
/** What each picker last showed: one is rebuilt only when that changes. */
const shownModels = new Map<Role, string>();

function renderModels(models: Models, now: EngineStatus | null): void {
  for (const role of ROLES) {
    const r: RoleModels = models[role];
    const select = $<HTMLSelectElement>(`model-${role}`);
    const failed = now?.errors[role];
    const rows = r.options.map((o) => {
      const chosen = o.name === r.chosen;
      const where =
        chosen && r.state === "getting"
          ? `getting${now?.progress != null ? ` ${String(Math.round(now.progress * 100))}%` : ""}`
          : o.here === false
            ? "download"
            : chosen && r.state === "none"
              ? // Loading until it fails: only a failure is "not ready", and says why.
                failed
                ? "not ready"
                : "loading"
              : o.sendsTo
                ? "online"
                : "here";
      const text = [o.label, mb(o.bytes), where].filter(Boolean).join(" · ");
      const title = [
        chosen && r.state === "none" && failed,
        o.about,
        o.sendsTo && "Needs the internet",
        o.licence && `Licence: ${o.licence}`,
      ]
        .filter((t): t is string => !!t)
        .map((t) => t.replace(/\.+$/, ""))
        .join(". ");
      return { value: o.name, selected: chosen, title, text };
    });
    if (r.optional)
      rows.push({ value: "", selected: r.chosen === null, title: "", text: NONE[role] ?? "None" });
    const shown = JSON.stringify(rows);
    if (shownModels.get(role) === shown) continue;
    // The same choices: their words change in place. Options replaced under an open list leave
    // it stuck open, so they are swapped only when the choices themselves change, and not while
    // the list is in use.
    const same =
      select.options.length === rows.length &&
      rows.every((row, i) => select.options[i]?.value === row.value);
    if (same) {
      rows.forEach((row, i) => {
        const option = select.options[i];
        if (!option) return;
        if (option.text !== row.text) option.text = row.text;
        if (option.title !== row.title) option.title = row.title;
        if (row.selected && !option.selected) option.selected = true;
      });
    } else if (document.activeElement === select) continue;
    else select.replaceChildren(...rows.map(({ text, ...props }) => el("option", props, text)));
    shownModels.set(role, shown);
  }
  const chosen = ROLES.map((role) =>
    models[role].options.find((o) => o.name === models[role].chosen),
  ).filter((o) => o !== undefined);
  const here = chosen.filter((o) => o.here !== false).length;
  const bytes = chosen.reduce((sum, o) => sum + (o.bytes ?? 0), 0);
  $("statModels").textContent =
    `${String(here)} of ${String(chosen.length)} here · ${mb(bytes) || "0 MB"}`;
}

let models: Models | null = null;
for (const role of ROLES)
  $<HTMLSelectElement>(`model-${role}`).addEventListener("change", (e) => {
    const name = (e.target as HTMLSelectElement).value || null;
    void engine
      .choose(role, name)
      .then(async (m) => {
        if (m) models = m;
        if (role === "speak") await loadVoices();
        void refresh();
      })
      .catch((err: unknown) => {
        $("status").textContent = err instanceof Error ? err.message : String(err);
      });
  });

// --- Voice and fillers ----------------------------------------------------------

async function loadVoices(): Promise<void> {
  const voices = await engine.voices().catch(() => []);
  const select = $<HTMLSelectElement>("voice");
  const chosen = kept.get("voice");
  select.replaceChildren(
    ...voices.map((v) =>
      el(
        "option",
        { value: v.name, selected: v.name === chosen, disabled: !!v.error },
        v.error ? `${v.name} · can't speak` : v.about ? `${v.name} · ${v.about}` : v.name,
      ),
    ),
  );
  select.disabled = !voices.length;
  $<HTMLButtonElement>("sample").disabled = !voices.length;
}
$<HTMLSelectElement>("voice").addEventListener("change", (e) => {
  const voice = (e.target as HTMLSelectElement).value;
  kept.set("voice", voice);
  conversation.setVoice(voice);
});
$("sample").addEventListener("click", () => {
  const voice = $<HTMLSelectElement>("voice").value;
  void engine.speak(`Hi, I'm ${voice}. This is how I sound.`, { voice }).then((wav) => {
    if (wav) void new Audio(URL.createObjectURL(new Blob([wav], { type: "audio/wav" }))).play();
  });
});

const fillersOn = $<HTMLInputElement>("fillersOn");
const fillerWords = $<HTMLInputElement>("fillerWords");
fillersOn.checked = kept.get("fillersOn") !== "0";
fillerWords.value = fillerList()
  .map((f) => f.replace(/\.$/, ""))
  .join(", ");
fillerWords.disabled = !fillersOn.checked;
const applyFillers = () => {
  kept.set("fillersOn", fillersOn.checked ? "1" : "0");
  kept.set("fillers", fillerWords.value);
  fillerWords.disabled = !fillersOn.checked;
  conversation.setFillers(fillersOn.checked ? fillerList() : false);
};
fillersOn.addEventListener("change", applyFillers);
fillerWords.addEventListener("change", applyFillers);

// --- Devtools -------------------------------------------------------------------

/**
 * The devtools panel over the page (@heyanurai/voice/devtools), each turn and where its time
 * went: the Devtools button by Talk, or ?devtools in the address. Loaded only when it is on.
 */
const devtoolsOn = $<HTMLButtonElement>("devtoolsOn");
let devtools: { unmount: () => void } | null = null;
const devtoolsShown = () => devtoolsOn.getAttribute("aria-pressed") === "true";
const showDevtools = async (on: boolean) => {
  devtoolsOn.setAttribute("aria-pressed", String(on));
  kept.set("devtools", on ? "1" : "0");
  if (!on) {
    devtools?.unmount();
    devtools = null;
    return;
  }
  const { mountDevtools } = await import("../devtools/index.ts");
  // Switched off again while it loaded: it stays off.
  if (devtoolsShown() && !devtools) devtools = mountDevtools(conversation, { open: true });
};
devtoolsOn.addEventListener("click", () => void showDevtools(!devtoolsShown()));
if (kept.get("devtools") === "1" || new URLSearchParams(location.search).has("devtools"))
  void showDevtools(true);

// --- Devices ------------------------------------------------------------------

/** Names show only once the microphone may be used: listed again after Talk. */
async function listDevices(): Promise<void> {
  const { microphones, speakers } = await audioDevices().catch(() => ({
    microphones: [],
    speakers: [],
  }));
  const fill = (id: string, list: { id: string; label: string }[], chosen: string | null) => {
    $(id).replaceChildren(
      el("option", { value: "" }, "This computer's own"),
      ...list
        .filter((d) => d.id && d.id !== "default")
        .map((d, i) =>
          el(
            "option",
            { value: d.id, selected: d.id === chosen },
            d.label || `${id === "microphone" ? "Microphone" : "Speaker"} ${String(i + 1)}`,
          ),
        ),
    );
  };
  fill("microphone", microphones, kept.get("microphone"));
  fill("speaker", speakers, kept.get("speaker"));
  // Where the browser can't choose where sound goes, there is nothing to pick.
  $("speakerField").hidden = !("setSinkId" in AudioContext.prototype);
}
$<HTMLSelectElement>("microphone").addEventListener("change", (e) => {
  const id = (e.target as HTMLSelectElement).value;
  kept.set("microphone", id);
  void conversation.setMicrophone(id || undefined);
});
$<HTMLSelectElement>("speaker").addEventListener("change", (e) => {
  const id = (e.target as HTMLSelectElement).value;
  kept.set("speaker", id);
  void conversation.setSpeaker(id || undefined);
});
void listDevices();

// --- The models' download -------------------------------------------------------

let samples: { at: number; got: number }[] = [];
let drawnDir = "";

/** Each model's progress, what it's for, where the files go, and whether they can talk yet. */
function renderDownload(now: EngineStatus): void {
  const card = $("download");
  const show = downloading(now);
  card.hidden = !show;
  if (!show) {
    samples = [];
    return;
  }
  const { got, total } = totals(now.downloads);
  samples = sampled(samples, Date.now(), got);
  const left = timeLeft(samples, total - got);
  const bar = (part: number, here = false) =>
    el(
      "div",
      { className: `track${here ? " here" : ""}` },
      el("b", { style: `width:${String(Math.round(part * 100))}%` }),
    );
  const rows = now.downloads.map((d) => {
    const size =
      d.state === "here"
        ? el("span", { className: "size here" }, `${mb(d.total)} ✓`)
        : d.state === "failed"
          ? el("span", { className: "size failed" }, "failed")
          : d.state === "unavailable"
            ? el("span", { className: "size" }, "not available here")
            : el(
                "span",
                { className: "size" },
                d.state === "waiting"
                  ? `${mb(d.total)} · waiting`
                  : `${String(Math.round(d.got / 1e6))} / ${mb(d.total)}`,
              );
    const row = el(
      "div",
      { className: "m" },
      el("span", {}, el("b", {}, d.label), el("small", {}, PURPOSE[d.role])),
      size,
      bar(d.got / d.total, d.state === "here"),
    );
    if (d.state === "failed" || d.state === "unavailable")
      row.append(
        el(
          "span",
          { className: d.state === "failed" ? "why" : "why quiet" },
          [d.error ? sentence(failure(d.error)) : "", meanwhile(d)].filter(Boolean).join(" "),
        ),
      );
    return row;
  });
  const [talkNow, ...rest] = canTalk(now).split(". ");
  card.replaceChildren(
    el(
      "div",
      { className: "title" },
      el("b", {}, "Getting the voice models"),
      el("span", {}, [`${mb(got)} of ${mb(total)}`, left].filter(Boolean).join(" · ")),
    ),
    bar(total ? got / total : 0),
    el("div", { className: "models" }, ...rows),
    el(
      "p",
      { className: "hint" },
      el("b", {}, `${talkNow ?? ""}${rest.length ? "." : ""}`),
      rest.length ? ` ${rest.join(". ")}` : "",
    ),
    el("div", { className: "where" }, "Saved in", el("code", { title: now.dir }, now.dir), copy),
  );
  drawnDir = now.dir;
}

// One button, kept across redraws: a card rebuilt each second would lose a click and its "Copied".
const copy = el("button", { className: "btn small", type: "button" }, "Copy");
copy.addEventListener("click", () => {
  void navigator.clipboard.writeText(drawnDir).then(() => {
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
});

// --- Status -------------------------------------------------------------------

/** The engine's state, every second: the header's pill, and whether Talk can be pressed. */
async function refresh(): Promise<void> {
  const now = await engine.status().catch(() => null);
  $("statServer").textContent = now ? "Connected" : "Can't reach it";
  const dot = $("dot");
  if (!now) {
    dot.dataset.state = "";
    $("status").textContent = "Can't reach the server";
    return;
  }
  const { parts, errors } = now;
  // The card is extra: whatever goes wrong in it, Talk below is still enabled.
  try {
    renderDownload(now);
  } catch (e) {
    console.warn("The download card couldn't be drawn:", e);
  }
  const getting = Object.values(parts).includes("getting");
  const share = totals(now.downloads);
  $<HTMLButtonElement>("talk").disabled = parts.hear !== "ready";
  dot.dataset.state = getting ? "getting" : parts.hear === "ready" ? "ready" : "";
  // What isn't ready says why, where the engine knows.
  $("status").textContent = getting
    ? `Getting models${share.total ? ` · ${String(Math.floor((share.got / share.total) * 100))}%` : "…"}`
    : parts.hear !== "ready"
      ? `Hearing isn't ready${errors.hear ? `: ${errors.hear}` : ""}`
      : parts.speak !== "ready"
        ? `Replies shown, not said${errors.speak ? `: ${errors.speak}` : ""}`
        : "Models ready";
  // Asked again until every part is ready: one warming up (Phonon's first word) isn't "getting".
  // Then once more: what the pickers last showed may still say "loading".
  const settling = Object.values(parts).some((p) => p !== "ready");
  const stale =
    !models || ROLES.some((r) => models?.[r].chosen !== null && models?.[r].state !== "ready");
  if (settling || stale) models = await engine.models().catch(() => models);
  if (models) renderModels(models, now);
}
void loadVoices();
void refresh();
setInterval(() => void refresh(), 1000);
