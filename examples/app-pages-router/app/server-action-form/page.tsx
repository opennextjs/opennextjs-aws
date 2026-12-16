// For: trailing.test.ts, a native form renders the id of its Server Action in the HTML
async function noop() {
  "use server";
}

export default function Page() {
  return (
    <form action={noop}>
      <button type="submit">Submit</button>
    </form>
  );
}
