// Phase 12b — call events from the user:{id} topic. UserRealtime owns the
// one subscription to that topic and forwards call events here, so the call
// manager doesn't open a second channel on the same topic.

export type CallEventName = "call:incoming" | "call:accepted" | "call:ended" | "call:signal" | "group-call:state";
export const CALL_EVENT_NAMES: CallEventName[] = ["call:incoming", "call:accepted", "call:ended", "call:signal", "group-call:state"];

type Listener = (event: CallEventName, payload: unknown) => void;
const listeners = new Set<Listener>();

export function onCallEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitCallEvent(event: CallEventName, payload: unknown): void {
  for (const listener of listeners) listener(event, payload);
}
