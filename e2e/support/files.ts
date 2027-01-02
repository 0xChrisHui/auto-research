import { createHash, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

// 现场生成指定字节数的合法 PNG（64×64，用私有辅助块补足大小），不在仓库里放大文件。
function chunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, "latin1");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0);
  return Buffer.concat([length, name, data, crc]);
}

export function makePng(totalBytes: number, seed: string = randomUUID()): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64, 0);
  header.writeUInt32BE(64, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, 0x66)]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: 64 }, () => line)));
  const parts = [signature, chunk("IHDR", header), chunk("IDAT", pixels)];
  const end = chunk("IEND", Buffer.alloc(0));
  const padding = totalBytes - parts.reduce((sum, part) => sum + part.length, 0) - end.length - 12;
  if (padding < 0) throw new Error("目标字节数太小");
  const filler = Buffer.alloc(padding);
  const pattern = createHash("sha256").update(seed).digest();
  for (let offset = 0; offset < padding; offset += pattern.length) pattern.copy(filler, offset);
  return Buffer.concat([...parts, chunk("paDd", filler), end]);
}

export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");
