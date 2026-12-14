/**
 * A mailto: link that every mail app reads the same way. RFC 6068 puts the
 * main recipients in the address part (mailto:a@x,b@y) — Apple Mail and the
 * iPhone/Android mail apps leave To: empty for the ?to= form with encoded
 * commas. Each address is encoded on its own and joined with plain commas.
 */
function encodeAddress(address: string): string {
  return encodeURIComponent(address).replace(/%40/g, "@");
}

export function mailtoHref(to: readonly string[], cc: readonly string[] = []): string {
  const base = `mailto:${to.map(encodeAddress).join(",")}`;
  return cc.length > 0 ? `${base}?cc=${cc.map(encodeAddress).join(",")}` : base;
}
