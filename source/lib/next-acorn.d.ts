declare module "next/dist/compiled/acorn/acorn.js" {
  const acorn: { parse(source: string, options: { ecmaVersion: "latest"; sourceType: "module" }): unknown };
  export default acorn;
}
