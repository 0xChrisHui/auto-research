// 离线测试拦住真实网络：只放行本机回环地址和 unix 套接字。
import net from "node:net";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

type ConnectArgs = Parameters<net.Socket["connect"]>;

function targetHost(args: unknown[]): string | null {
  const first = args[0];
  if (Array.isArray(first)) return targetHost(first);
  if (typeof first === "object" && first !== null) {
    const options = first as { path?: string; host?: string };
    if (options.path) return null;
    return options.host ?? "localhost";
  }
  if (typeof first === "string") return null;
  return typeof args[1] === "string" ? args[1] : "localhost";
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: ConnectArgs) {
  const host = targetHost(args as unknown[]);
  if (host !== null && !LOOPBACK.has(host)) {
    const error = new Error(`离线测试里不许访问外部主机 ${host}。怎么改：用 Mock 适配器，或在本机起一个合成服务。`);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return Reflect.apply(realConnect, this, args) as net.Socket;
} as net.Socket["connect"];
