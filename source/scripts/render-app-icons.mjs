// Run from source with node scripts/render-app-icons.mjs after editing xuliu.svg.
// The generated files are committed. No rendering or font lookup is needed at runtime.
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const asset = (path) => new URL("../" + path, import.meta.url);
const master = await readFile(asset("public/icons/xuliu.svg"), "utf8");
const square = master.replace(/<path id="tile" [^>]+\/>/, '<path id="tile" d="M-4-4H260V260H-4Z"/>');
const maskable = square.replace('<g id="mark"', '<g id="mark" transform="translate(128 128) scale(.77) translate(-128 -128)"');
// Pixel-aligned strokes keep the three horizontal strokes apart at 16 px.
const small = master.replace(/<g id="mark"[^]*?<\/g>/, '<path fill="white" d="M105 29Q144 29 144 56H122ZM64 64H208V80H82V113Q82 183 33 213L28 207Q64 166 64 107ZM96 96H192V107L153 130L161 146L144 151L111 117L141 120L157 111H96ZM88 144H216V154L178 185L191 160H160V189Q160 236 92 198L93 193Q139 204 139 184V160H88Z"/>');
if (master === square || square === maskable || master === small) throw new Error("Missing tile or mark in xuliu.svg");

const png = (svg, size) => sharp(Buffer.from(svg), { density: 144 })
  .resize(size, size)
  .ensureAlpha()
  .png({ compressionLevel: 9 })
  .toBuffer();

// Chrome compares the URLs in the manifest. Bump v1 there and here when replacing the art.
for (const size of [192, 512]) {
  await writeFile(asset("public/icons/xuliu-v1-" + size + ".png"), await png(master, size));
}
await writeFile(asset("public/icons/xuliu-v1-maskable.png"), await png(maskable, 512));
await writeFile(asset("app/apple-icon.png"), await png(square, 180));

// ICO directory followed by one PNG per size. The byte value 0 means 256 px.
const sizes = [16, 24, 32, 48, 64, 128, 256];
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
const frames = [];
let offset = directory.length;
for (const [index, size] of sizes.entries()) {
  const frame = await png(size === 16 ? small : master, size);
  const entry = 6 + 16 * index;
  directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(frame.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  frames.push(frame);
  offset += frame.length;
}
await writeFile(asset("app/favicon.ico"), Buffer.concat([directory, ...frames]));
