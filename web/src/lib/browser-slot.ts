// Bind writes to the login that rendered this tab. Other tabs may have switched.
export function slotHeaders(): Record<string, string> {
  const slot = document.querySelector<HTMLMetaElement>(
    'meta[name="browser-slot"]',
  )?.content;
  return slot ? { "X-1LB-Slot": slot } : {};
}
export function checkSlot(response: Response) {
  if (response.status === 409 && slotHeaders()["X-1LB-Slot"])
    window.location.replace("/");
}
