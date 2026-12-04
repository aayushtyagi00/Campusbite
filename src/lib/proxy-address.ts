import { isIP } from "node:net";
import { address, trustedRanges } from "./trusted-proxy.mjs";

export function proxyAddressResolver(vercel: boolean, header = "", cidrs = "") {
  const selected = vercel ? "x-vercel-forwarded-for" : header.trim().toLowerCase();
  if (!vercel && selected !== "x-forwarded-for" && cidrs.trim()) return () => null;
  const ranges = selected === "x-forwarded-for" ? trustedRanges(cidrs) : null;
  return (headers: Pick<Headers, "get">): string | null => {
    if (vercel || selected === "cf-connecting-ip" || selected === "x-real-ip") return address(headers.get(selected));
    if (!ranges) return null;
    // The ingress appends its observed peer. Ignore everything to the left
    // once we reach the first address outside the configured proxy ranges.
    const hops = headers.get("x-forwarded-for")?.split(",") ?? [];
    for (let i = hops.length - 1; i >= 0; i--) {
      const ip = address(hops[i]);
      if (!ip) return null;
      if (!ranges.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6")) return ip;
    }
    return null;
  };
}
