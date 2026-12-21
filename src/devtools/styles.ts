/** The panel's look: the talk console's, inside its shadow DOM so the app's styles never reach it. */
export const STYLES = `
:host {
  all: initial;
  color-scheme: light dark;
  --bg: #f5f5f7; --ink: #1d1d1f; --soft: #6e6e73; --faint: #a1a1a6;
  --line: #e5e5ea; --accent: #2f6fed; --accent-soft: #e8efff; --ok: #1f9d55; --warn: #c27c0e; --bad: #d1372e;
  --agent: #7b5cf0; --raised: #ffffff; --edge: #e5e5ea; --pause: #c7c7cc;
  position: fixed; z-index: 2147483000; bottom: 16px; right: 16px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 12.5px; line-height: normal; color: var(--ink);
}
:host([data-position="bottom-left"]) { right: auto; left: 16px; }
:host([data-inside]) { position: absolute; }
@media (prefers-color-scheme: dark) {
  :host { --bg: #111113; --ink: #f2f2f7; --soft: #a1a1a6; --faint: #6e6e73;
    --line: #2c2c2e; --accent: #5b8cff; --accent-soft: #1e2a4a; --ok: #3fbf74; --warn: #e3a23b; --bad: #ff6b5e;
    --agent: #a08bff; --raised: #232326; --edge: #3a3a3c; --pause: #5a5a5f; }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, input { font: inherit; color: inherit; }
svg.logo { width: 16px; height: 16px; flex: none; display: block; }

.dt { position: relative; width: 460px; height: 620px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px);
  background: var(--raised); border: 1px solid var(--edge); border-radius: 12px;
  box-shadow: 0 18px 50px rgba(0,0,0,.22), 0 2px 6px rgba(0,0,0,.08);
  display: grid; grid-template-rows: auto auto auto 1fr; overflow: hidden; }
.grip { position: absolute; left: 0; top: 0; width: 16px; height: 16px; cursor: nwse-resize; z-index: 1; touch-action: none; }
.grip::before { content: ""; position: absolute; left: 4px; top: 4px; width: 6px; height: 6px;
  border-left: 1.5px solid var(--faint); border-top: 1.5px solid var(--faint); border-radius: 2px 0 0 0; opacity: .7; }
:host([data-position="bottom-left"]) .grip { left: auto; right: 0; cursor: nesw-resize; }
:host([data-position="bottom-left"]) .grip::before { left: auto; right: 4px; border-left: none;
  border-right: 1.5px solid var(--faint); border-radius: 0 2px 0 0; }

.top { display: flex; align-items: center; gap: 6px; padding: 9px 8px 9px 16px; border-bottom: 1px solid var(--line); }
.name { display: flex; align-items: center; gap: 7px; font-weight: 650; margin-right: 4px; }
.grow { flex: 1; }
.ibtn { font-size: 12px; border: 1px solid transparent; background: none; color: var(--soft); border-radius: 6px; padding: 3px 7px; cursor: pointer; }
.ibtn:hover, .ibtn:focus-visible { border-color: var(--line); color: var(--ink); background: var(--bg); outline: none; }
.ibtn.icon { font-size: 14px; line-height: 1; padding: 3px 6px; }
.phase { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border-radius: 99px; background: var(--bg); color: var(--soft); font-size: 11.5px; white-space: nowrap; }
.phase i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.phase.on i { background: var(--ok); animation: pulse 1.6s infinite; }
@keyframes pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ok) 50%, transparent); } 100% { box-shadow: 0 0 0 7px transparent; } }
@media (prefers-reduced-motion: reduce) { .phase.on i { animation: none; } }

.banner { display: flex; gap: 8px; align-items: center; padding: 7px 10px 7px 16px; background: var(--accent-soft); color: var(--accent);
  border-bottom: 1px solid var(--line); font-size: 12px; white-space: nowrap; min-width: 0; }
.banner b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.banner .ibtn { color: var(--accent); }
.banner.bad { background: color-mix(in srgb, var(--bad) 12%, transparent); color: var(--bad); }

.sum { display: grid; grid-template-columns: repeat(4, 1fr); border-bottom: 1px solid var(--line); }
.sum div { padding: 9px 16px; display: grid; gap: 1px; min-width: 0; }
.sum div + div { border-left: 1px solid var(--line); }
.sum small { color: var(--faint); font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; }
.sum b { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }

.tabs { display: flex; gap: 16px; padding: 0 16px; border-bottom: 1px solid var(--line); align-items: center; min-height: 35px; }
.tab { background: none; border: none; color: var(--faint); padding: 9px 0; font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; cursor: pointer; }
.tab[aria-selected="true"] { color: var(--ink); box-shadow: inset 0 -2px 0 var(--ink); }
.tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.legend { margin-left: auto; display: flex; gap: 10px; color: var(--faint); font-size: 10.5px; }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.legend i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.filter { margin-left: auto; font-size: 12px; width: 150px; padding: 4px 9px; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); }
.filter:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }

.pane { overflow: auto; min-height: 0; }
.empty { color: var(--faint); text-align: center; padding: 60px 30px; line-height: 1.5; }

.turn { border-bottom: 1px solid var(--line); }
.row { width: 100%; text-align: left; background: none; border: none;
  display: grid; grid-template-columns: 18px minmax(0, 1fr) 100px 52px; gap: 8px; align-items: center; padding: 8px 16px; cursor: pointer; }
.row:hover, .row:focus-visible { background: var(--bg); outline: none; }
.row:focus-visible { box-shadow: inset 2px 0 0 var(--accent); }
.turn.open > .row { background: var(--bg); }
.n { color: var(--faint); font-variant-numeric: tabular-nums; }
.said { display: flex; gap: 6px; align-items: center; min-width: 0; }
.said > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.said .chip { flex: none; }
.ms { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
.ms.good { color: var(--ok); } .ms.slow { color: var(--warn); } .ms.bad { color: var(--bad); } .ms.none { color: var(--faint); font-weight: 500; }

.wf { position: relative; height: 8px; }
.wf b { position: absolute; top: 0; bottom: 0; }
.wf b:first-child { border-radius: 3px 0 0 3px; }
.wf b:last-child { border-radius: 0 3px 3px 0; }
.wf b:only-child { border-radius: 3px; }
.p-pause { background: var(--pause); }
.p-hear { background: var(--accent); }
.p-agent { background: var(--agent); }
.p-once { background: var(--faint); }
.p-voice { background: var(--ok); }
.p-run { background: repeating-linear-gradient(90deg, var(--agent) 0 4px, transparent 4px 7px); opacity: .75; }

.chip { font-size: 10.5px; padding: 1px 7px; border-radius: 99px; background: var(--bg); color: var(--soft); font-weight: 500; white-space: nowrap; }
.turn.open .chip { background: var(--raised); }
.chip.cut { background: color-mix(in srgb, var(--warn) 16%, transparent) !important; color: var(--warn); }
.chip.cmd { background: var(--accent-soft) !important; color: var(--accent); }
.chip.err { background: color-mix(in srgb, var(--bad) 14%, transparent) !important; color: var(--bad); }

.detail { padding: 6px 16px 14px 42px; display: grid; gap: 10px; }
.line { display: grid; grid-template-columns: 46px 1fr; gap: 8px; line-height: 1.45; }
.line > small { color: var(--faint); padding-top: 1px; }
.you { color: var(--soft); }
.steps { display: grid; gap: 3px; }
.steps div { display: flex; gap: 8px; }
.steps div span:last-child { margin-left: auto; color: var(--faint); font-variant-numeric: tabular-nums; white-space: nowrap; }
.unsaid { color: var(--faint); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--faint) 60%, transparent); }
.why { color: var(--faint); font-size: 11.5px; }
.writing { color: var(--faint); font-style: italic; }
.error { color: var(--bad); }

.big { display: grid; gap: 5px; margin-top: 2px; }
.stage { display: grid; grid-template-columns: 96px 1fr 46px; gap: 8px; align-items: center; font-size: 11.5px; }
.stage > span:first-child { color: var(--soft); }
.stage > span:last-child { text-align: right; font-variant-numeric: tabular-nums; color: var(--soft); }
.track { position: relative; height: 10px; }
.track b { position: absolute; top: 1px; bottom: 1px; border-radius: 2px; min-width: 2px; }
.tick { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; border-radius: 1px; background: var(--ink); }
.tick.step { background: var(--raised); border: 2px solid var(--agent); width: 9px; height: 9px; top: .5px; bottom: auto; transform: rotate(45deg); border-radius: 2px; margin-left: -4px; }
.ruler { display: grid; grid-template-columns: 96px 1fr 46px; gap: 8px; font-size: 10px; color: var(--faint); font-variant-numeric: tabular-nums; }
.marks { position: relative; border-top: 1px solid var(--line); height: 14px; }
.marks span { position: absolute; top: 2px; transform: translateX(-50%); white-space: nowrap; }
.marks span:first-child { transform: none; }
.marks span.end { transform: translateX(-100%); }
.total { display: grid; grid-template-columns: 96px 1fr 46px; gap: 8px; font-size: 11.5px; font-weight: 600; }
.total span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
.keys { color: var(--faint); font-size: 11px; display: flex; gap: 12px; }
.keys span { display: inline-flex; gap: 5px; align-items: center; }
.keys .tick { position: static; display: inline-block; height: 10px; margin: 0; }
.keys .tick.step { height: 9px; margin: 0 2px; }

.events { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 8px 16px; display: grid; gap: 3px; color: var(--soft); }
.events div { display: grid; grid-template-columns: 50px 82px 1fr; gap: 6px; overflow-wrap: anywhere; }
.events span { color: var(--faint); text-align: right; padding-right: 6px; font-variant-numeric: tabular-nums; }
.events em { font-style: normal; color: var(--accent); }
.events .t { color: var(--ink); }
.events .q { opacity: .55; }
.events .bad em { color: var(--bad); }

.pill { display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px 7px 9px; border-radius: 99px;
  background: var(--raised); border: 1px solid var(--edge); box-shadow: 0 8px 24px rgba(0,0,0,.16); cursor: pointer; font-weight: 600; }
.pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pill small { color: var(--faint); font-weight: 500; }
.pill .phase { padding: 1px 8px; }
.pill svg.logo { width: 18px; height: 18px; }
`;
