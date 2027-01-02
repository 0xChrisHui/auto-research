// 订阅通道在应用这一侧的两条（CC-09、CC-15）：结果再校验一遍，正文按字节数限住。
import { describe, expect, it } from "vitest";
import { groupByBytes, matchesSchema, MAX_CALL_INPUT_BYTES } from "./output.ts";

const schema = { type: "object", properties: { relevant: { type: "boolean" }, url: { type: "string", format: "uri" } }, required: ["relevant"] };

describe("整理任务的输出和输入", () => {
  it("CC-09 结构化输出在应用里再校验一遍（含 format），不合格丢弃", () => {
    expect(matchesSchema(schema, { relevant: true, url: "https://example.com/a" })).toBe(true);
    expect(matchesSchema(schema, { relevant: "yes" })).toBe(false);
    expect(matchesSchema(schema, { relevant: true, url: "不是网址" })).toBe(false);
    expect(matchesSchema(schema, undefined)).toBe(false);
  });

  it("CC-15 发出前按字节数分组，单条超限的不发", () => {
    const text = (size: number) => "a".repeat(size);
    const items = [text(600_000), text(300_000), text(200_000), text(MAX_CALL_INPUT_BYTES + 1), text(10)];
    const { groups, tooLong } = groupByBytes(items, 20, (item) => item);
    expect(groups.map((group) => group.length)).toEqual([2, 2]);
    expect(tooLong).toHaveLength(1);
    expect(groupByBytes(items.slice(1, 3), 1, (item) => item).groups).toHaveLength(2);
  });
});
