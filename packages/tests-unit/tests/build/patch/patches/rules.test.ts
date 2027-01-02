/**
 * ast-grep 0.51.5 rejects a relational rule that combines `field` with a `stopBy` other than
 * `neighbor`. Earlier versions accept it, so the tests of the patches pass with such a rule until
 * ast-grep is upgraded. Nest the search under the `field` instead:
 *
 *   has: { field: condition, has: { stopBy: end, pattern: ... } }
 */
import * as patchBackgroundRevalidation from "@opennextjs/aws/build/patch/patches/patchBackgroundRevalidation.js";
import * as patchEnvVar from "@opennextjs/aws/build/patch/patches/patchEnvVar.js";
import * as patchFetchCacheISR from "@opennextjs/aws/build/patch/patches/patchFetchCacheISR.js";
import * as patchFetchCacheWaitUntil from "@opennextjs/aws/build/patch/patches/patchFetchCacheWaitUntil.js";
import * as patchForwardedActionPath from "@opennextjs/aws/build/patch/patches/patchForwardedActionPath.js";
import * as patchNextServer from "@opennextjs/aws/build/patch/patches/patchNextServer.js";
import * as patchNodeEnvironment from "@opennextjs/aws/build/patch/patches/patchNodeEnvironment.js";
import { describe, expect, it } from "vitest";
import yaml from "yaml";

const modules = {
  patchBackgroundRevalidation,
  patchEnvVar,
  patchFetchCacheISR,
  patchFetchCacheWaitUntil,
  patchForwardedActionPath,
  patchNextServer,
  patchNodeEnvironment,
};

const rules: [name: string, rule: string][] = [
  ...Object.entries(modules).flatMap(([file, exports]) =>
    Object.entries(exports)
      .filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string" && /^rule:/m.test(entry[1]),
      )
      .map(([name, rule]): [string, string] => [`${file}.${name}`, rule]),
  ),
  ["patchEnvVar.envVarRuleCreator", patchEnvVar.envVarRuleCreator("A", '"b"')],
  [
    "patchNextServer.createEmptyBodyRule",
    patchNextServer.createEmptyBodyRule("method"),
  ],
  [
    "patchForwardedActionPath.createRule",
    patchForwardedActionPath.createRule({ "/": "" }),
  ],
];

/** Returns the paths of the nodes combining `field` with a `stopBy` other than `neighbor` */
function findInvalidNodes(node: unknown, path = "$"): string[] {
  if (typeof node !== "object" || node === null) {
    return [];
  }
  const invalid =
    "field" in node && "stopBy" in node && node.stopBy !== "neighbor";
  return [
    ...(invalid ? [path] : []),
    ...Object.entries(node).flatMap(([key, value]) =>
      findInvalidNodes(value, `${path}.${key}`),
    ),
  ];
}

describe("ast-grep rules", () => {
  it.each(rules)(
    "%s should not combine `field` with `stopBy`",
    (_name, rule) => {
      expect(findInvalidNodes(yaml.parse(rule))).toEqual([]);
    },
  );
});
