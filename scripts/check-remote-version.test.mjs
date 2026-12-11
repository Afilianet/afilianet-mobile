import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNextVersion } from "./check-remote-version.mjs";

test("1.0.0: EAS at 26 (Play's highest, confirmed by Andrés 2026-12-01) gives the production build 27", () => {
  assert.deepEqual(checkNextVersion("26", 27), []);
});

test("stops when another build of com.afilianet.mobile already took 27, or the counter went back", () => {
  assert.match(checkNextVersion("27", 27)[0], /recibiría 28, no 27.*ya usó el número reservado/);
  assert.match(checkNextVersion("25", 27)[0], /por debajo/);
});

test("stops on anything that is not a number", () => {
  assert.equal(checkNextVersion(undefined, 27).length, 1);
  assert.equal(checkNextVersion("26", undefined).length, 1);
});
