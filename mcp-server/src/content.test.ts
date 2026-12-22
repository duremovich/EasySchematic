import { test } from "node:test";
import assert from "node:assert/strict";
import { toToolContent } from "./content.js";

test("plain results stay one JSON text block", () => {
  assert.deepEqual(toToolContent({ a: 1 }), [{ type: "text", text: JSON.stringify({ a: 1 }, null, 2) }]);
  assert.deepEqual(toToolContent("x"), [{ type: "text", text: '"x"' }]);
});

test("image results become an image block plus metadata text", () => {
  const out = toToolContent({ image: { mimeType: "image/png", data: "AAAA" }, width: 10, height: 5 });
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { type: "image", data: "AAAA", mimeType: "image/png" });
  assert.equal(out[1].type, "text");
  const meta = JSON.parse((out[1] as { text: string }).text);
  assert.deepEqual(meta, { width: 10, height: 5 });
});

test("non-image or malformed image fields are left as text", () => {
  for (const r of [{ image: "nope" }, { image: { data: 1, mimeType: "image/png" } }, { image: { data: "x", mimeType: "text/html" } }]) {
    const out = toToolContent(r);
    assert.equal(out.length, 1);
    assert.equal(out[0].type, "text");
  }
});
