// With `getStaticProps`, Next.js reads this page from the incremental cache when it renders it for
// a page that is not found, and sets `x-nextjs-cache` a second time on the same response.
export async function getStaticProps() {
  return { props: {} };
}

export default function NotFound() {
  return <h1 data-testid="not-found">Custom 404</h1>;
}
