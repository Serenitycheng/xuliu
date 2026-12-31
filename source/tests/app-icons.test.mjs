import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import manifest from "../app/manifest.ts";

const file = (path) => readFile(new URL("../" + path, import.meta.url));
const checkPNG = (data, size) => {
  assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(data.readUInt32BE(16), size);
  assert.equal(data.readUInt32BE(20), size);
};

test("installed app keeps its launch identity and supplies regular and maskable icons", async () => {
  const app = manifest();
  assert.equal(app.id ?? app.start_url, "/");
  assert.equal(app.display, "standalone");
  assert.equal(app.launch_handler.client_mode, "focus-existing");
  assert.ok(app.protocol_handlers.some(({ protocol }) => protocol === "web+xuliu"));
  for (const [size, purpose] of [[192, "any"], [512, "any"], [512, "maskable"]]) {
    const icon = app.icons.find((item) => item.sizes === size + "x" + size && item.purpose === purpose);
    assert.equal(icon?.type, "image/png");
    checkPNG(await file("public" + icon.src), size);
  }
});

test("Apple touch icon and Windows favicon contain real images at the declared sizes", async () => {
  checkPNG(await file("app/apple-icon.png"), 180);
  const ico = await file("app/favicon.ico");
  assert.equal(ico.readUInt32LE(0), 0x00010000);
  const sizes = new Set();
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + i * 16;
    const size = ico[entry] || 256;
    assert.equal(ico[entry], ico[entry + 1]);
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.ok(offset + length <= ico.length);
    checkPNG(ico.subarray(offset, offset + length), size);
    sizes.add(size);
  }
  for (const size of [16, 32, 48, 256]) assert.ok(sizes.has(size));
});
