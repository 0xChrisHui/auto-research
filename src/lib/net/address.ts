// 出站准入的地址规则（计划 1.15）：投喂时查格式，访问时查解析结果和每一次跳转。
import { BlockList, isIP } from "node:net";

export class AddressNotAllowed extends Error {
  readonly category: string;
  constructor(category: string) {
    super(`地址不允许：${category}`);
    this.category = category;
  }
}

const rules: [string, number, "ipv4" | "ipv6", string][] = [
  ["0.0.0.0", 8, "ipv4", "本网地址"],
  ["10.0.0.0", 8, "ipv4", "私网"],
  ["100.64.0.0", 10, "ipv4", "私网"],
  ["127.0.0.0", 8, "ipv4", "回环"],
  ["169.254.0.0", 16, "ipv4", "链路本地或云元数据"],
  ["172.16.0.0", 12, "ipv4", "私网"],
  ["192.0.0.0", 24, "ipv4", "保留地址"],
  ["192.0.2.0", 24, "ipv4", "保留地址"],
  ["192.168.0.0", 16, "ipv4", "私网"],
  ["198.18.0.0", 15, "ipv4", "保留地址"],
  ["198.51.100.0", 24, "ipv4", "保留地址"],
  ["203.0.113.0", 24, "ipv4", "保留地址"],
  ["224.0.0.0", 4, "ipv4", "组播"],
  ["240.0.0.0", 4, "ipv4", "保留地址"],
  ["::", 128, "ipv6", "本网地址"],
  ["::1", 128, "ipv6", "回环"],
  ["fc00::", 7, "ipv6", "私网"],
  ["fe80::", 10, "ipv6", "链路本地"],
  ["ff00::", 8, "ipv6", "组播"],
  ["2001:db8::", 32, "ipv6", "保留地址"],
];

const lists = rules.map(([address, prefix, family, category]) => {
  const list = new BlockList();
  list.addSubnet(address, prefix, family);
  return { list, family, category };
});

/** IPv4 映射、NAT64 的 IPv6 地址按里面的 IPv4 查。 */
function embeddedV4(address: string): string | null {
  const mapped = new BlockList();
  mapped.addSubnet("::ffff:0:0", 96, "ipv6");
  mapped.addSubnet("64:ff9b::", 96, "ipv6");
  if (!mapped.check(address, "ipv6")) return null;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (dotted) return dotted[1]!;
  const groups = address.split(":");
  const high = Number.parseInt(groups.at(-2) || "0", 16);
  const low = Number.parseInt(groups.at(-1) || "0", 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

/** 返回拒绝类别；公网地址返回 null。 */
export function blockedCategory(address: string): string | null {
  const family = isIP(address);
  if (family === 0) return "解析结果无效";
  if (family === 6) {
    const inner = embeddedV4(address);
    if (inner) return blockedCategory(inner);
  }
  const type = family === 4 ? "ipv4" : "ipv6";
  return lists.find((rule) => rule.family === type && rule.list.check(address, type))?.category ?? null;
}

const INTERNAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)\.?$/i;

/** 投喂时就能查的部分：协议、端口、主机名和地址字面量。 */
export function checkUrlShape(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AddressNotAllowed("不是网址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new AddressNotAllowed("协议");
  if (url.port !== "" && url.port !== "80" && url.port !== "443") throw new AddressNotAllowed("端口");
  if (url.username !== "" || url.password !== "") throw new AddressNotAllowed("带账号口令");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    const category = blockedCategory(host);
    if (category) throw new AddressNotAllowed(category);
  } else if (INTERNAL_NAME.test(host) || !host.includes(".")) {
    throw new AddressNotAllowed("内部主机名");
  }
  return url;
}
