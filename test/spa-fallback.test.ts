import { describe, expect, test } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";

// CloudFront Functions have no module system: evaluate the file and grab `handler`.
const source = fs.readFileSync(path.join(__dirname, "../lib/edge/spa-fallback.js"), "utf8");
const handler = new Function(`${source}; return handler;`)() as (event: {
  request: { uri: string };
}) => { uri: string };

const rewrite = (uri: string) => handler({ request: { uri } }).uri;

describe("spa-fallback CloudFront Function", () => {
  test.each(["/", "/event/abc", "/event/abc/wall", "/event/abc/upload/", "/event/a.b/wall"])(
    "serves the SPA shell for route %s",
    (uri) => {
      expect(rewrite(uri)).toBe("/index.html");
    },
  );

  test.each(["/assets/index-3f2a9c.js", "/assets/index-91bd.css", "/favicon.svg", "/index.html"])(
    "leaves static file %s untouched",
    (uri) => {
      expect(rewrite(uri)).toBe(uri);
    },
  );

  test("keeps the rest of the request intact", () => {
    const request = { uri: "/event/x", method: "GET", headers: { host: { value: "h" } } };
    expect(handler({ request })).toBe(request);
  });
});
