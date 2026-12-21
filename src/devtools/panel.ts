/**
 * The panel: a `<voice-devtools>` element, drawn in its own shadow DOM, that follows a
 * conversation turn by turn. Rows like a network tab's, a waterfall per turn on one scale,
 * every event, and the conversation as JSON to copy, save and open again.
 */
import type { Conversation } from "../conversation.ts";
import type { ConversationEvent, ConversationState } from "../types.ts";
import type { LocalCommand } from "../local.ts";
import { logoSvg } from "../logo.ts";
import { STYLES } from "./styles.ts";
import {
  isRecording,
  summaryOf,
  Timeline,
  type DevtoolsRecording,
  type DevtoolsTurn,
} from "./timeline.ts";

/** What the panel needs of a conversation. */
export type Watched = Pick<Conversation, "get" | "subscribe" | "onEvent">;

export type DevtoolsOptions = {
  /** Open, or closed to its pill; what was last chosen on this page when left out (open at first). */
  open?: boolean;
  /** Which corner it sits in; "bottom-right" by default. */
  position?: "bottom-right" | "bottom-left";
  /** The element it is added to; the page's body when left out. Inside one, it sits in its corner. */
  container?: HTMLElement;
};

const COMMANDS: Record<LocalCommand, string> = {
  repeat: "say that again",
  quiet: "never mind",
  "mic-off": "stop listening",
  end: "goodbye",
};
const PHASES = { listening: "Listening", working: "Working", speaking: "Speaking" } as const;

/** Seconds, to hundredths. */
const s2 = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const bare = (ms: number) => (ms / 1000).toFixed(2);
const tone = (ms: number) => (ms < 1200 ? "good" : ms <= 2000 ? "slow" : "bad");

/** What the panel remembers on this page: open or not, and its size. */
const KEPT = "heyanurai-voice/devtools";
type Kept = { open?: boolean; width?: number; height?: number };
function kept(): Kept {
  try {
    return (JSON.parse(localStorage.getItem(KEPT) ?? "{}") ?? {}) as Kept;
  } catch {
    return {};
  }
}
function keep(more: Kept): void {
  try {
    localStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...more }));
  } catch {
    // Storage off: nothing is remembered.
  }
}

type Kid = Node | string | null | undefined | false;
/** An element with these properties (a `style` string, `data-…` attributes) and children. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "style" || k.startsWith("data-") || k.startsWith("aria-") || k === "role")
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- attributes are given as strings, numbers and true
      node.setAttribute(k, String(v));
    else Object.assign(node, { [k]: v });
  }
  for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) node.append(kid);
  return node;
}

function logo(): SVGElement {
  const t = document.createElement("template");
  t.innerHTML = logoSvg();
  const svg = t.content.firstElementChild as SVGElement;
  svg.setAttribute("class", "logo");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/** The turn's waterfall has its parts, not only its whole (a turn from before the panel came). */
const parted = (t: DevtoolsTurn) => t.numbers !== undefined && t.numbers.voiceMs !== undefined;
/** Still going: no time yet, and more to come. */
const live = (t: DevtoolsTurn, recorded: boolean) => !recorded && !t.done && !t.numbers;

/** What a waterfall is made of, in order, each from where the last ended. */
function partsOf(t: DevtoolsTurn): { name: string; cls: string; ms: number }[] {
  const n = t.numbers;
  if (!n) return [];
  const parts = [
    { name: "Pause", cls: "p-pause", ms: n.pauseMs ?? 0 },
    { name: "Hearing", cls: "p-hear", ms: n.hearMs ?? 0 },
  ];
  if (n.asked) {
    parts.push({ name: "To the agent", cls: "p-agent", ms: n.toAgentMs ?? 0 });
    parts.push({ name: "Agent", cls: "p-agent", ms: n.agentMs ?? 0 });
  } else parts.push({ name: "Answered at once", cls: "p-once", ms: n.agentMs ?? 0 });
  parts.push({ name: "Voice", cls: "p-voice", ms: n.voiceMs ?? 0 });
  return parts;
}

/** Where the ruler's marks fall: four or so, at round seconds. */
function marksFor(scale: number): number[] {
  const step = [250, 500, 1000, 2000, 5000, 10_000].find((s) => scale / s <= 5) ?? 20_000;
  const marks: number[] = [];
  for (let at = 0; at < scale - step * 0.35; at += step) marks.push(at);
  return marks;
}

function eventText(e: ConversationEvent): string {
  switch (e.kind) {
    case "heard":
      return `"${e.text}"${e.command ? ` · ${COMMANDS[e.command]}` : ""}`;
    case "speaking":
      return `"${e.text}"`;
    case "step":
      return e.text || "a step";
    case "words":
      return `first words after ${s2(e.ms)}`;
    case "hearing":
      return `${s2(e.ms)} for ${(e.audioMs / 1000).toFixed(1)} s of sound`;
    case "turn": {
      const parts = [
        e.pauseMs !== undefined && `pause ${bare(e.pauseMs)}`,
        e.hearMs !== undefined && `hearing ${bare(e.hearMs)}`,
        e.agentMs !== undefined &&
          `${e.asked ? "agent" : "at once"} ${bare(e.agentMs + (e.toAgentMs ?? 0))}`,
        e.voiceMs !== undefined && `voice ${bare(e.voiceMs)}`,
      ].filter(Boolean);
      return [s2(e.ms), ...parts].join(" · ");
    }
    case "ended":
      return `${String(Math.round(e.ms / 1000))} s, ${String(e.turns)} ${e.turns === 1 ? "reply" : "replies"}`;
    case "error":
      return e.message;
    default:
      return "";
  }
}

const stamp = (d: Date) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;

/** The element's class, made once and only in a browser: importing this file in Node is safe. */
let made: CustomElementConstructor | null = null;
export const TAG = "voice-devtools";

export type DevtoolsElement = HTMLElement & {
  attach(conversation: Watched, options: DevtoolsOptions): void;
  detach(): void;
  /** Shows a recording read from a file (`name`); anything else is said to be no recording. */
  open(name: string, recording: unknown): void;
  /** What's shown, as Copy gives it: so an agent driving the page can read it with `JSON.stringify`. */
  toJSON(): DevtoolsRecording;
  /** Whether it follows this conversation. */
  watches(conversation: Watched): boolean;
  readonly timeline: Timeline;
};

export function defineDevtools(): void {
  if (customElements.get(TAG)) return;
  made ??= class VoiceDevtools extends HTMLElement implements DevtoolsElement {
    readonly timeline = new Timeline();
    private conv: Watched | null = null;
    private stops: (() => void)[] = [];
    private readonly root = this.attachShadow({ mode: "open" });
    private isOpen = true;
    private tab: "turns" | "events" = "turns";
    private filter = "";
    /** A recording opened from a file, shown instead of the live conversation. */
    private opened: { name: string; rec: DevtoolsRecording } | null = null;
    private problem: string | null = null;
    /** Rows opened or closed by hand, by turn number; the newest is open unless closed. */
    private chosen = new Map<number, boolean>();
    private frame = 0;
    /** A draw waiting: drawn at most every 150 ms, and not while text in it is selected. */
    private later: ReturnType<typeof setTimeout> | null = null;
    private drawnAt = 0;
    /** The events last drawn, so an unchanged list isn't drawn again. */
    private eventsDrawn = "";
    /** The next draw keeps the scroll where it is. */
    private stay = false;
    private ticker: ReturnType<typeof setInterval> | null = null;
    private flashTimer: ReturnType<typeof setTimeout> | null = null;

    private readonly els = {
      panel: h("div", { className: "dt", role: "dialog", "aria-label": "Voice devtools" }),
      pill: h("button", { className: "pill", title: "Open the voice devtools" }),
      phase: h("span", { className: "phase" }),
      banner: h("div", { className: "banner", hidden: true }),
      sum: h("div", { className: "sum" }),
      turnsTab: h("button", { className: "tab", role: "tab", "data-tab": "turns" }, "Turns"),
      eventsTab: h("button", { className: "tab", role: "tab", "data-tab": "events" }, "Events"),
      legend: h(
        "span",
        { className: "legend" },
        ...[
          ["p-pause", "pause"],
          ["p-hear", "hearing"],
          ["p-agent", "agent"],
          ["p-voice", "voice"],
        ].map(([cls, name]) => h("span", {}, h("i", { className: cls }), name ?? "")),
      ),
      filter: h("input", { className: "filter", placeholder: "Filter", type: "search" }),
      turns: h("div", { className: "pane", role: "list" }),
      events: h("div", { className: "pane" }),
      copy: h("button", { className: "ibtn", title: "Copy the conversation as JSON" }, "Copy"),
      save: h(
        "button",
        { className: "ibtn", title: "Save the conversation as a JSON file" },
        "Save",
      ),
      open: h(
        "button",
        { className: "ibtn", title: "Open a conversation from a JSON file" },
        "Open",
      ),
      clear: h("button", { className: "ibtn icon", title: "Clear: forget what's here" }, "⊘"),
      close: h("button", { className: "ibtn icon", title: "Close (Esc)" }, "×"),
      file: h("input", { type: "file", accept: "application/json,.json", hidden: true }),
      grip: h("span", { className: "grip", title: "Drag to resize" }),
      bannerSays: h("span"),
      bannerName: h("b"),
      bannerButton: h("button", { className: "ibtn" }),
    };

    constructor() {
      super();
      const e = this.els;
      const style = h("style", {}, STYLES);
      e.panel.append(
        e.grip,
        h(
          "div",
          { className: "top" },
          h("span", { className: "name" }, logo(), "Voice"),
          e.phase,
          h("span", { className: "grow" }),
          e.copy,
          e.save,
          e.open,
          e.clear,
          e.close,
          e.file,
        ),
        h("div", {}, e.banner, e.sum),
        h(
          "div",
          { className: "tabs", role: "tablist" },
          e.turnsTab,
          e.eventsTab,
          e.legend,
          e.filter,
        ),
        e.turns,
        e.events,
      );
      this.root.append(style, e.panel, e.pill);

      e.pill.addEventListener("click", () => this.setOpen(true));
      e.close.addEventListener("click", () => this.setOpen(false));
      e.turnsTab.addEventListener("click", () => this.setTab("turns"));
      e.eventsTab.addEventListener("click", () => this.setTab("events"));
      e.filter.addEventListener("input", () => {
        this.filter = e.filter.value.toLowerCase();
        this.schedule();
      });
      e.copy.addEventListener("click", () => void this.copy());
      e.save.addEventListener("click", () => this.save());
      e.open.addEventListener("click", () => e.file.click());
      e.file.addEventListener("change", () => void this.load());
      e.clear.addEventListener("click", () => {
        this.chosen.clear();
        this.timeline.clear();
      });
      e.panel.addEventListener("keydown", (ev) => this.key(ev));
      e.banner.append(e.bannerSays, e.bannerName, h("span", { className: "grow" }), e.bannerButton);
      // OK puts a problem away; otherwise, back from a file to the conversation.
      e.bannerButton.addEventListener("click", () => {
        if (this.problem) this.problem = null;
        else {
          this.opened = null;
          this.chosen.clear();
        }
        this.render();
      });
      this.resizing();
      this.timeline.subscribe(() => this.schedule());
    }

    attach(conversation: Watched, options: DevtoolsOptions): void {
      this.detach();
      this.conv = conversation;
      this.dataset.position = options.position ?? "bottom-right";
      if (options.container && options.container !== document.body) this.dataset.inside = "";
      const k = kept();
      this.isOpen = options.open ?? k.open ?? true;
      if (k.width) this.els.panel.style.width = `${String(k.width)}px`;
      if (k.height) this.els.panel.style.height = `${String(k.height)}px`;
      this.timeline.seed(conversation.get().messages);
      if (this.isConnected) this.listen();
    }

    watches(conversation: Watched): boolean {
      return this.conv === conversation;
    }

    /** Follows the conversation while on the page: its messages, its events, and its phase. */
    private listen(): void {
      const conv = this.conv;
      if (!conv || this.stops.length) return;
      const phaseOf = (s: ConversationState) => `${String(s.on)}${String(s.micOn)}${s.phase}`;
      let phase = phaseOf(conv.get());
      this.timeline.setMessages(conv.get().messages);
      this.stops.push(
        conv.subscribe(() => {
          const s = conv.get();
          this.timeline.setMessages(s.messages);
          // The caption changes many times a second: only what the panel shows draws it again.
          if (phaseOf(s) !== phase) {
            phase = phaseOf(s);
            this.schedule();
          }
        }),
        conv.onEvent((ev) => this.timeline.add(ev)),
      );
      this.ticker = setInterval(() => {
        if (this.isOpen && !this.opened && this.timeline.turns.some((t) => live(t, false)))
          this.schedule();
      }, 250);
    }

    private unlisten(): void {
      for (const stop of this.stops.splice(0)) stop();
      if (this.ticker) clearInterval(this.ticker);
      this.ticker = null;
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      if (this.later) clearTimeout(this.later);
      this.later = null;
    }

    detach(): void {
      this.unlisten();
      this.conv = null;
    }

    connectedCallback(): void {
      this.listen();
      this.render();
    }

    /** Taken off the page, even without `unmount`: it stops following until it is back. */
    disconnectedCallback(): void {
      this.unlisten();
      if (this.flashTimer) clearTimeout(this.flashTimer);
    }

    private setOpen(open: boolean): void {
      this.isOpen = open;
      keep({ open });
      this.render();
      (open ? this.els.close : this.els.pill).focus();
    }

    private setTab(tab: "turns" | "events"): void {
      this.tab = tab;
      this.render();
    }

    private key(ev: KeyboardEvent): void {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        this.setOpen(false);
        return;
      }
      const target = this.root.activeElement;
      if (!(target instanceof HTMLButtonElement) || !target.classList.contains("row")) return;
      const rows = [...this.els.turns.querySelectorAll<HTMLButtonElement>("button.row")];
      const at = rows.indexOf(target);
      const to = ev.key === "ArrowDown" ? rows[at + 1] : ev.key === "ArrowUp" ? rows[at - 1] : null;
      if (to) {
        to.focus();
        ev.preventDefault();
      }
    }

    /** The top corner drags the panel bigger or smaller; the size is remembered. */
    private resizing(): void {
      const grip = this.els.grip;
      let from: { x: number; y: number; w: number; h: number } | null = null;
      grip.addEventListener("pointerdown", (ev) => {
        const box = this.els.panel.getBoundingClientRect();
        from = { x: ev.clientX, y: ev.clientY, w: box.width, h: box.height };
        grip.setPointerCapture(ev.pointerId);
        ev.preventDefault();
      });
      grip.addEventListener("pointermove", (ev) => {
        if (!from) return;
        const left = this.dataset.position === "bottom-left";
        const dx = ev.clientX - from.x;
        const w = Math.max(340, Math.min(innerWidth - 32, from.w + (left ? dx : -dx)));
        const hh = Math.max(300, Math.min(innerHeight - 32, from.h - (ev.clientY - from.y)));
        this.els.panel.style.width = `${String(Math.round(w))}px`;
        this.els.panel.style.height = `${String(Math.round(hh))}px`;
      });
      const done = () => {
        if (!from) return;
        from = null;
        const box = this.els.panel.getBoundingClientRect();
        keep({ width: Math.round(box.width), height: Math.round(box.height) });
      };
      grip.addEventListener("pointerup", done);
      grip.addEventListener("pointercancel", done);
    }

    /** What's shown: the opened file, or the conversation as it goes. */
    private shown(): DevtoolsRecording {
      return this.opened?.rec ?? this.timeline.toJSON();
    }

    toJSON(): DevtoolsRecording {
      return this.shown();
    }

    private json(): string {
      return JSON.stringify(this.shown(), null, 2);
    }

    private flash(button: HTMLButtonElement, text: string): void {
      const was = button.dataset.label ?? button.textContent;
      button.dataset.label = was;
      button.textContent = text;
      if (this.flashTimer) clearTimeout(this.flashTimer);
      this.flashTimer = setTimeout(() => {
        button.textContent = was;
      }, 1400);
    }

    private async copy(): Promise<void> {
      try {
        await navigator.clipboard.writeText(this.json());
        this.flash(this.els.copy, "Copied");
      } catch {
        this.flash(this.els.copy, "Couldn't copy");
      }
    }

    private save(): void {
      const url = URL.createObjectURL(new Blob([this.json()], { type: "application/json" }));
      const a = h("a", {
        href: url,
        download: `voice-${stamp(new Date(this.shown().savedAt))}.json`,
      });
      this.root.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    private async load(): Promise<void> {
      const file = this.els.file.files?.[0];
      this.els.file.value = "";
      if (!file) return;
      let rec: unknown = null;
      try {
        rec = JSON.parse(await file.text());
      } catch {
        // Not JSON: said below.
      }
      this.open(file.name, rec);
    }

    /** Shows a recording read from a file; anything else is said to be no recording. */
    open(name: string, rec: unknown): void {
      if (isRecording(rec)) {
        this.opened = { name, rec };
        this.problem = null;
      } else this.problem = `${name} isn't a conversation saved from here.`;
      this.chosen.clear();
      this.render();
    }

    private schedule(): void {
      if (this.frame || this.later || !this.isConnected) return;
      const wait = this.drawnAt + 150 - performance.now();
      if (wait > 0) {
        this.later = setTimeout(() => {
          this.later = null;
          this.schedule();
        }, wait);
        return;
      }
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        // Drawing again would take away text being selected: it waits.
        if (this.selecting()) {
          this.later = setTimeout(() => {
            this.later = null;
            this.schedule();
          }, 400);
          return;
        }
        this.render();
      });
    }

    private selecting(): boolean {
      const own = this.root as ShadowRoot & { getSelection?: () => Selection | null };
      const sel = own.getSelection?.() ?? document.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
      return sel.anchorNode === this || this.root.contains(sel.anchorNode);
    }

    /** Draws it all again, keeping where the reader was: the row in focus, and the scroll. */
    render(): void {
      this.drawnAt = performance.now();
      const e = this.els;
      const state = this.conv?.get() ?? null;
      const rec = this.opened?.rec;
      const turns = rec?.turns ?? this.timeline.turns;
      const summary = rec?.summary ?? summaryOf(turns);

      e.panel.hidden = !this.isOpen;
      e.pill.hidden = this.isOpen;
      this.drawPhase(e.phase, state);
      e.pill.replaceChildren(
        logo(),
        "Voice",
        this.drawPhase(h("span", { className: "phase" }), state),
        h("small", {}, `${String(turns.length)} ${turns.length === 1 ? "turn" : "turns"}`),
      );
      if (!this.isOpen) return;

      e.banner.hidden = !this.opened && !this.problem;
      e.banner.className = this.problem ? "banner bad" : "banner";
      e.bannerSays.textContent = this.problem ?? "Opened";
      e.bannerName.textContent = this.problem ? "" : (this.opened?.name ?? "");
      e.bannerName.title = e.bannerName.textContent;
      e.bannerButton.textContent = this.problem ? "OK" : "Back to live";
      e.clear.hidden = this.opened !== null;

      const cell = (label: string, value: string) =>
        h("div", {}, h("small", {}, label), h("b", {}, value));
      e.sum.replaceChildren(
        cell("Turns", String(summary.turns)),
        cell("Median", summary.medianMs === null ? "–" : s2(summary.medianMs)),
        cell("p95", summary.p95Ms === null ? "–" : s2(summary.p95Ms)),
        cell("Cut short", String(summary.interrupted)),
      );

      e.turnsTab.setAttribute("aria-selected", String(this.tab === "turns"));
      e.eventsTab.setAttribute("aria-selected", String(this.tab === "events"));
      e.legend.hidden = this.tab !== "turns";
      e.filter.hidden = this.tab !== "events";
      e.turns.hidden = this.tab !== "turns";
      e.events.hidden = this.tab !== "events";
      if (this.tab === "turns") this.drawTurns(turns, rec !== undefined);
      else this.drawEvents(rec?.events ?? this.timeline.log);
    }

    private drawPhase(el: HTMLElement, state: ConversationState | null): HTMLElement {
      const on = !this.opened && state?.on === true;
      const label = this.opened
        ? "Saved"
        : !state?.on
          ? "Off"
          : !state.micOn
            ? "Mic off"
            : PHASES[state.phase];
      el.className = on ? "phase on" : "phase";
      el.replaceChildren(h("i"), label);
      return el;
    }

    /** Keeps the pane at its end when it was there, and the focused row in focus. */
    private redraw(pane: HTMLElement, kids: Node[]): void {
      // A row opened by hand stays where it is; new turns keep the end in view.
      const atEnd = !this.stay && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 24;
      this.stay = false;
      const top = pane.scrollTop;
      const focused = this.root.activeElement;
      const key =
        focused instanceof HTMLElement && pane.contains(focused) ? focused.dataset.key : undefined;
      pane.replaceChildren(...kids);
      pane.scrollTop = atEnd ? pane.scrollHeight : top;
      if (key) pane.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
    }

    private drawTurns(turns: readonly DevtoolsTurn[], recorded: boolean): void {
      if (!turns.length) {
        this.redraw(this.els.turns, [
          h(
            "div",
            { className: "empty" },
            "Each turn shows here as it happens: what was heard, what the agent did, and where the time went.",
          ),
        ]);
        return;
      }
      const now = Date.now();
      const elapsed = (t: DevtoolsTurn) => Math.max(0, now - t.at);
      // One scale for every bar: the slowest timed turn's. A running turn's bar stops at its
      // end rather than squash the others while it waits.
      const scale = Math.max(1000, ...turns.map((t) => t.numbers?.ms ?? 0));
      const pct = (ms: number) => `${Math.min(100, (ms / scale) * 100).toFixed(2)}%`;
      const newest = turns.at(-1)?.n;
      const rows = turns.map((t) => {
        const open = this.chosen.get(t.n) ?? t.n === newest;
        const going = live(t, recorded);
        const chips: Kid[] = [
          t.interrupted && h("span", { className: "chip cut" }, "cut short"),
          t.command && h("span", { className: "chip cmd" }, COMMANDS[t.command]),
          t.error !== undefined && h("span", { className: "chip err" }, "error"),
          t.late && h("span", { className: "chip" }, "earlier"),
          parted(t) &&
            t.numbers?.pauseMs === undefined &&
            h("span", { className: "chip" }, "typed"),
        ];
        const bar = h("span", { className: "wf", "aria-hidden": "true" });
        if (going)
          bar.append(h("b", { className: "p-run", style: `left:0;width:${pct(elapsed(t))}` }));
        else if (t.numbers && !parted(t))
          bar.append(h("b", { className: "p-once", style: `left:0;width:${pct(t.numbers.ms)}` }));
        else {
          let at = 0;
          for (const p of partsOf(t)) {
            if (p.ms > 0)
              bar.append(h("b", { className: p.cls, style: `left:${pct(at)};width:${pct(p.ms)}` }));
            at += p.ms;
          }
        }
        const ms = going
          ? h("span", { className: "ms none" }, `${(elapsed(t) / 1000).toFixed(1)} s…`)
          : t.numbers
            ? h("span", { className: `ms ${tone(t.numbers.ms)}` }, s2(t.numbers.ms))
            : h("span", { className: "ms none" }, "–");
        const row = h(
          "button",
          { className: "row", "data-key": String(t.n), "aria-expanded": String(open) },
          h("span", { className: "n" }, String(t.n)),
          h("span", { className: "said" }, h("span", { title: t.heard }, t.heard), ...chips),
          bar,
          ms,
        );
        row.addEventListener("click", () => {
          this.chosen.set(t.n, !open);
          this.stay = true;
          this.render();
        });
        return h(
          "div",
          { className: open ? "turn open" : "turn", role: "listitem" },
          row,
          open && this.detail(t, going, pct, scale),
        );
      });
      this.redraw(this.els.turns, rows);
    }

    private detail(
      t: DevtoolsTurn,
      going: boolean,
      pct: (ms: number) => string,
      scale: number,
    ): HTMLElement {
      const line = (label: string, ...kids: Kid[]) =>
        h("div", { className: "line" }, h("small", {}, label), ...kids);
      const why = (text: string) => line("", h("span", { className: "why" }, text));
      const lines: Kid[] = [line("Heard", h("span", { className: "you" }, t.heard))];
      if (t.steps.length)
        lines.push(
          line(
            "Steps",
            h(
              "div",
              { className: "steps" },
              ...t.steps.map((s, i) =>
                h(
                  "div",
                  {},
                  h("span", {}, s.text || `Step ${String(i + 1)}`),
                  h("span", {}, `${s2(s.ms)} after asking`),
                ),
              ),
            ),
          ),
        );
      if (t.reply) {
        const cut = t.interrupted && t.said < t.reply.length;
        lines.push(
          line(
            "Reply",
            h(
              "span",
              {},
              cut ? t.reply.slice(0, t.said) : t.reply,
              cut && h("span", { className: "unsaid" }, t.reply.slice(t.said)),
            ),
          ),
        );
      } else if (going && t.asked)
        lines.push(line("Reply", h("span", { className: "writing" }, "Writing…")));
      if (t.error !== undefined)
        lines.push(line("Error", h("span", { className: "error" }, t.error)));
      if (t.talkedOver)
        lines.push(why(`Talked over ${s2(t.talkedOver.afterMs)} after its first sound.`));
      else if (t.interrupted) lines.push(why("Stopped before it was all said."));
      if (t.late) lines.push(why("From before the panel was open: no steps or waterfall."));
      else if (t.command && t.command !== "repeat")
        lines.push(why("Said to the conversation: nothing to say back, so no time."));
      else if (!going && !t.numbers && t.error === undefined)
        lines.push(why("No sound came (muted, or stopped), so no time."));
      if (parted(t)) lines.push(this.waterfall(t, pct, scale));
      return h("div", { className: "detail" }, ...lines);
    }

    /** Each stage of the turn on the shared ruler, with the agent's first words and steps. */
    private waterfall(t: DevtoolsTurn, pct: (ms: number) => string, scale: number): HTMLElement {
      const n = t.numbers;
      const rows: Kid[] = [];
      let at = 0;
      for (const p of partsOf(t)) {
        // A part too small to see (handing the line to the agent, a typed line's pause) isn't a row.
        const hidden =
          (p.name === "To the agent" && p.ms < 50) ||
          (p.name === "Pause" && n?.pauseMs === undefined);
        if (!hidden) {
          const ticks: Kid[] = [];
          if (p.name === "Agent") {
            if (n?.firstWordsMs !== undefined)
              ticks.push(
                h("i", {
                  className: "tick",
                  style: `left:${pct(at + n.firstWordsMs)}`,
                  title: "First words",
                }),
              );
            t.steps.forEach((s, i) => {
              if (s.ms <= p.ms)
                ticks.push(
                  h("i", {
                    className: "tick step",
                    style: `left:${pct(at + s.ms)}`,
                    title: s.text || `Step ${String(i + 1)}`,
                  }),
                );
            });
          }
          rows.push(
            h(
              "div",
              { className: "stage" },
              h("span", {}, p.name),
              h(
                "span",
                { className: "track" },
                h("b", { className: p.cls, style: `left:${pct(at)};width:${pct(p.ms)}` }),
                ...ticks,
              ),
              h("span", {}, s2(p.ms)),
            ),
          );
        }
        at += p.ms;
      }
      const marks = marksFor(scale).map((m) =>
        h("span", { style: `left:${pct(m)}` }, String(m / 1000)),
      );
      marks.push(h("span", { className: "end", style: "left:100%" }, s2(scale)));
      rows.push(
        h(
          "div",
          { className: "ruler", "aria-hidden": "true" },
          h("span"),
          h("span", { className: "marks" }, ...marks),
          h("span"),
        ),
        h(
          "div",
          { className: "total" },
          h("span", {}, "In all"),
          h("span"),
          h("span", {}, s2(n?.ms ?? 0)),
        ),
      );
      if (n?.asked)
        rows.push(
          h(
            "div",
            { className: "keys" },
            n.firstWordsMs !== undefined &&
              h(
                "span",
                {},
                h("i", { className: "tick" }),
                `first words, ${s2(n.firstWordsMs)} after asking`,
              ),
            t.steps.length > 0 && h("span", {}, h("i", { className: "tick step" }), "a step"),
          ),
        );
      return h("div", { className: "big" }, ...rows);
    }

    private drawEvents(events: readonly ConversationEvent[]): void {
      const last = events.at(-1);
      const drawn = `${String(events.length)}:${String(events[0]?.at)}:${String(last?.kind)}:${String(last?.at)}:${this.filter}`;
      if (drawn === this.eventsDrawn && this.els.events.firstChild) return;
      this.eventsDrawn = drawn;
      if (!events.length) {
        this.redraw(this.els.events, [
          h("div", { className: "empty" }, "Every event shows here as it happens."),
        ]);
        return;
      }
      const from = events[0]?.at ?? 0;
      const rows = events
        .map((ev) => ({ ev, text: eventText(ev) }))
        .filter(
          ({ ev, text }) =>
            !this.filter || `${ev.kind} ${text}`.toLowerCase().includes(this.filter),
        )
        .slice(-1000)
        .map(({ ev, text }) =>
          h(
            "div",
            {
              className:
                ev.kind === "turn"
                  ? "t"
                  : ev.kind === "idle"
                    ? "q"
                    : ev.kind === "error"
                      ? "bad"
                      : "",
            },
            h("span", {}, ((ev.at - from) / 1000).toFixed(2)),
            h("em", {}, ev.kind),
            text,
          ),
        );
      this.redraw(this.els.events, [h("div", { className: "events" }, ...rows)]);
    }
  };
  customElements.define(TAG, made);
}
