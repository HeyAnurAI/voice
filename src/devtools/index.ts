/**
 * A panel any app can mount in development: the conversation turn by turn, where each turn's
 * time went, and the conversation as JSON. Load it only in development:
 *
 *   if (import.meta.env.DEV) {
 *     const { mountDevtools } = await import("@heyanurai/voice/devtools");
 *     mountDevtools(conversation);
 *   }
 */
import type { Conversation } from "../conversation.ts";
import { defineDevtools, TAG, type DevtoolsElement, type DevtoolsOptions } from "./panel.ts";
import type { DevtoolsRecording } from "./timeline.ts";

export type { DevtoolsOptions } from "./panel.ts";
export type { DevtoolsRecording, DevtoolsSummary, DevtoolsTurn } from "./timeline.ts";

export type Devtools = {
  /** Takes the panel away and stops following the conversation. */
  unmount: () => void;
  /** The conversation so far, as Copy and Save give it. */
  toJSON: () => DevtoolsRecording;
};

/**
 * Adds the panel to the page and follows `conversation` from now on; what was said before is
 * shown from its messages, without the waterfall. Its styles stay inside it. Mounted again for
 * the same conversation, it replaces the panel already there.
 */
export function mountDevtools(conversation: Conversation, options: DevtoolsOptions = {}): Devtools {
  defineDevtools();
  const container = options.container ?? document.body;
  // Mounted again (a page reloading its modules): the new panel takes the old one's place.
  for (const old of container.querySelectorAll<DevtoolsElement>(TAG))
    if (old.watches(conversation)) {
      old.detach();
      old.remove();
    }
  const panel = document.createElement(TAG) as DevtoolsElement;
  panel.attach(conversation, options);
  container.append(panel);
  return {
    unmount: () => {
      panel.detach();
      panel.remove();
    },
    toJSON: () => panel.timeline.toJSON(),
  };
}
