// Phase 12b — one id per browser tab. The server addresses signaling to the
// tab that placed or answered a call, so the user's other tabs ignore it.

let deviceId: string | null = null;

export function callDeviceId(): string {
  if (!deviceId) {
    deviceId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  }
  return deviceId;
}
