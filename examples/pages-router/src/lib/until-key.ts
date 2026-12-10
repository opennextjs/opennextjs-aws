/**
 * Returns whether the record of a key exists.
 *
 * An `until-<epoch ms>` key is not found before that time and found after it, so that the e2e tests
 * can make a not found page appear later without sharing state with the server.
 *
 * @param key The key of the record.
 * @return `true` for an `until-` key whose time has passed.
 */
export function isFoundKey(key: string): boolean {
  const until = /^until-(\d+)/.exec(key)?.[1];
  return until !== undefined && Date.now() >= Number(until);
}
