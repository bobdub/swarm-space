import { describe, expect, it } from "vitest";
import { parseWebLink } from "../webLink";

describe("parseWebLink", () => {
  it.each([
    ["example.com", "https://example.com/", "example.com"],
    [" http://example.com/a?b=1 ", "http://example.com/a?b=1", "example.com"],
    ["example.com:8080/x", "https://example.com:8080/x", "example.com"],
  ])("opens %s", (value, href, hostname) => expect(parseWebLink(value)).toEqual({ href, hostname }));

  it.each(["", "   ", "hello", "not a site", "javascript:alert(1)", "data:text/html,x", "https://", "me@example.com", undefined, 7])(
    "refuses %s", (value) => expect(parseWebLink(value)).toBeNull());
});
