import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import postcss from "postcss";
import { optimize } from "svgo";
import { compileSelectors } from "./security-fixtures/compile-selectors.mjs";

const require = createRequire(import.meta.url);
const csso = createRequire(require.resolve("astro-compress"))("csso");
for (const consumer of [
  "tailwindcss",
  "postcss-nested",
  "@tailwindcss/typography",
  "eslint-plugin-astro",
]) {
  const consumerRequire = createRequire(require.resolve(consumer));
  assert.equal(
    consumerRequire("postcss-selector-parser/package.json").version,
    "7.1.8",
    consumer,
  );
}
const expected = JSON.parse(
  await fs.readFile(
    new URL("security-fixtures/selectors-expected.json", import.meta.url),
    "utf8",
  ),
);
// v7 makes insertion during iteration safe. v6 lost these two variant rules;
// check their intended CSS explicitly, then compare every other rule to v6.
const actual = postcss.parse(await compileSelectors());
const restoredVariants = new Map([
  [
    ".group:hover .group-hover\\:underline",
    [["text-decoration-line", "underline"]],
  ],
  [".peer:checked ~ .peer-checked\\:block", [["display", "block"]]],
]);
actual.walkRules((rule) => {
  if (restoredVariants.has(rule.selector)) {
    assert.deepEqual(
      rule.nodes.map(({ prop, value }) => [prop, value]),
      restoredVariants.get(rule.selector),
    );
    restoredVariants.delete(rule.selector);
    rule.remove();
  }
});
assert.equal(
  restoredVariants.size,
  0,
  "Group and peer variants must retain their intended declarations",
);
assert.equal(
  csso.minify(actual.toString()).css,
  csso.minify(expected.css).css,
  "Nested, typography and Tailwind variant CSS must match the v6 baseline",
);
// Bound the regression probe so a vulnerable parser cannot hang the CI worker.
const probe = spawnSync(
  process.execPath,
  [
    "-e",
    `
  const assert = require('node:assert/strict');
  const parser = require('postcss-selector-parser');
  const selector = '.a'.repeat(100000);
  assert.equal(parser().processSync(selector), selector);
`,
  ],
  { timeout: 5000, encoding: "utf8" },
);
assert.ifError(probe.error);
assert.equal(probe.status, 0, probe.stderr);
console.log(
  "Parser consumers, CSS compatibility and flat-selector regression passed.",
);

// Exercise SVG style matching across the updated css-select/domutils chain.
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><style>.shape{fill:#f00}g > .shape{stroke:#00f}</style><g><path class="shape" d="M0 0h8v8H0z"/></g></svg>';
const optimizedSvg = optimize(svg, { multipass: true }).data;
assert.match(optimizedSvg, /<svg/);
assert.match(optimizedSvg, /<path/);
assert.match(optimizedSvg, /(?:#f00|red)/);
assert.match(optimizedSvg, /(?:#00f|blue)/);
console.log("SVG optimization and descendant selector compatibility passed.");
