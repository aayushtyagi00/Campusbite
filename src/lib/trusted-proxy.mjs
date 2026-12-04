import { BlockList, isIP } from "node:net";

/** @param {string | null} value */
export function address(value) {
  const ip = value?.trim() ?? "";
  const family = isIP(ip);
  if (!family || ip.includes("%")) return null;
  if (family === 4) return ip;
  const canonical = new URL("http://[" + ip + "]").hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/** @param {string} cidrs */
export function trustedRanges(cidrs) {
  const ranges = new BlockList();
  if (!cidrs.trim()) return ranges;
  for (const entry of cidrs.split(",")) {
    const match = /^([^/]+)\/(\d{1,3})$/.exec(entry.trim());
    if (!match) return null;
    const ip = address(match[1]);
    if (!ip) return null;
    const ipv4 = isIP(ip) === 4;
    const mapped = ipv4 && isIP(match[1].trim()) === 6;
    const prefix = Number(match[2]) - (mapped ? 96 : 0);
    if (prefix < 1 || prefix > (ipv4 ? 32 : 128)) return null;
    ranges.addSubnet(ip, prefix, ipv4 ? "ipv4" : "ipv6");
  }
  return ranges;
}
