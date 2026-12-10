---
"@opennextjs/aws": patch
---

fix: render the app's 404 page for Pages Router `notFound: true` results regardless of the working directory

When a Pages Router `getServerSideProps` or `getStaticProps` returned `{ notFound: true }` in runtimes where the working directory differs from the server directory, Next.js served a bare `This page could not be found` response instead of the app's 404 page, and `nxtP`-prefixed query parameters could override dynamic route parameters. The router server context is now also registered under the build-time project directory so both behave as expected.
