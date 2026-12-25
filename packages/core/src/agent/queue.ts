/** A message written while the assistant works: it waits its turn, or with `now` goes in at the assistant's next step. */
export interface QueuedMessage {
  id: string;
  text: string;
  now?: boolean;
}

/** A message that went into running work, and how the assistant took it. */
export interface AddedMessage {
  id: string;
  text: string;
  /** Null until the assistant has read it. */
  when: "now" | "next" | null;
  reply: string;
}

export const MAX_QUEUED = 20;
export const newMessage = (text: string, now = false): QueuedMessage => ({
  id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  text: text.trim(),
  now,
});

/** Messages to go in now come first, in the order they were sent; the rest keep theirs. */
export const nowFirst = (list: QueuedMessage[]) => [...list.filter((m) => m.now), ...list.filter((m) => !m.now)];
