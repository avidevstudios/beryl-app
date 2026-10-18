// Phase 12b — one id per browser tab. The server addresses signaling to the
// tab that placed or answered a call, so the user's other tabs ignore it.

let deviceId: string | null = null;

export function callDeviceId(): string {
  if (!deviceId) {
    // randomUUID only exists in secure contexts (https, localhost); a plain-http
    // LAN address still has getRandomValues. Never Math.random: it is predictable.
    if (typeof crypto.randomUUID === "function") {
      deviceId = crypto.randomUUID();
    } else {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      deviceId = `tab-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return deviceId;
}
