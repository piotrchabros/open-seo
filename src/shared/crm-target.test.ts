import { describe, expect, it } from "vitest";
import { parseCrmTargetUrl } from "./crm-target";

const ORIGIN = "https://crm.example.com";
const ID = "f4dfeedc-0ef4-4d26-832d-f871d9f90b5b";

describe("parseCrmTargetUrl", () => {
  it.each([
    ["pipeline", "deal", `/pipeline/${ID}`],
    ["leads", "lead", `/leads/${ID}/`],
    ["contacts", "contact", `/contacts/${ID}?tab=x`],
    ["accounts", "account", `/accounts/${ID}#y`],
  ])("accepts %s links", (segment, entityType, path) => {
    expect(parseCrmTargetUrl(` ${ORIGIN}${path} `, ORIGIN)).toEqual({
      url: `${ORIGIN}/${segment}/${ID}`,
      entityType,
      entityId: ID,
    });
  });

  it.each([
    ["http", `http://crm.example.com/pipeline/${ID}`],
    ["other host", `https://evil.example.com/pipeline/${ID}`],
    ["extra path segment", `${ORIGIN}/pipeline/${ID}/documents`],
    ["short id", `${ORIGIN}/pipeline/${ID.slice(1)}`],
    ["userinfo", `https://user:pw@crm.example.com/pipeline/${ID}`],
    ["garbage", "not a link"],
  ])("rejects %s", (_name, input) => {
    expect(parseCrmTargetUrl(input, ORIGIN)).toBeNull();
  });
});
