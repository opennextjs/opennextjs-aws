---
"@opennextjs/aws": patch
---

fix: decode the percent-encoded unreserved characters of the pathname before routing

A pathname and the same pathname with a percent-encoded unreserved character (`A-Z a-z 0-9 - . _ ~`) are equivalent, e.g. `/docs/s%65cret` and `/docs/secret` (see [RFC 3986](https://datatracker.ietf.org/doc/html/rfc3986#section-6.2.2.2)). They were not handled as a single pathname:

- Next.js decodes the route params, so both select `/docs/[slug]` with the same slug, but the middleware and the `headers`, `redirects` and `rewrites` of `next.config` received two different pathnames,
- the rest of a route is matched as received, so `/d%6Fcs/secret` did not select `/docs/[slug]`.

These characters are now decoded before a request is routed: the middleware, the `next.config` routes and Next.js all receive `/docs/secret`.

Notes:

- The other escapes are not decoded (e.g. `%2F`, `%40`, `%20`, `%C3%A9`, `%25`), only uppercased (`%c3%a9` -> `%C3%A9`). A middleware that compares a pathname containing such characters should compare the decoded pathname. Check the route params instead when the pathname can contain an encoded `/`: `/files/private%2Fsalary.pdf` decodes to `/files/private/salary.pdf` but selects `/files/[...path]` with the single segment `private/salary.pdf`.
- A middleware check or a `next.config` rule written with lowercase escapes (e.g. `/caf%c3%a9`) must use uppercase escapes (`/caf%C3%A9`).
- The route params are already decoded: decoding them again turns `/docs/s%2565cret` into `secret`.
- A pathname with a `%` that does not start an escape (e.g. `/docs/%ZZ`) is routed as received.
- A route can now be reached through an encoded spelling of its static segments: `/%61bout` serves `/about`, it was a 404. Rules that compare the pathname in front of the app (e.g. a firewall or a proxy) should decode it first.
