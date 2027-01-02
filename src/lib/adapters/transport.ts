// 适配器的出站请求。真实模式走 fetch；Mock 模式换成进程内的应答（adapters/mock/transport.ts），一个字节都不出网。

export type HttpRequest = {
  method: "GET" | "POST" | "PUT" | "DELETE" | "HEAD";
  url: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  /** 响应体上限，超过就报错。 */
  maxBytes?: number;
};

export type HttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
};

export type Transport = (request: HttpRequest) => Promise<HttpResponse>;

export class TransportTimeout extends Error {
  constructor() {
    super("出站请求超时");
  }
}

export class ResponseTooLarge extends Error {
  constructor() {
    super("响应体超过上限");
  }
}

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

export const bodyText = (response: HttpResponse): string => new TextDecoder().decode(response.body);

export function bodyJson(response: HttpResponse): unknown {
  return JSON.parse(bodyText(response));
}

export function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers: { "content-type": "application/json", ...headers },
    body: new TextEncoder().encode(JSON.stringify(value)),
  };
}

export function textResponse(text: string, status = 200, headers: Record<string, string> = {}): HttpResponse {
  return { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers }, body: new TextEncoder().encode(text) };
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) {
        throw new ResponseTooLarge();
      }
      chunks.push(chunk);
    }
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}

/** 不跟跳转（调用方决定要不要跟、跟之前要重新检查地址）。 */
export const realTransport: Transport = async (request) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body as BodyInit | undefined,
      redirect: "manual",
      signal: controller.signal,
    });
    const body = await readLimited(response, request.maxBytes ?? DEFAULT_MAX_BYTES);
    return { status: response.status, headers: Object.fromEntries(response.headers.entries()), body };
  } catch (error) {
    if (controller.signal.aborted) throw new TransportTimeout();
    throw error;
  } finally {
    clearTimeout(timer);
  }
};
