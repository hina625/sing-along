import CheckoutClient, { type CheckoutPageProps } from './CheckoutClient';

// Since Next 15 `searchParams` is a Promise. Resolve it here (server) and hand
// the plain object to the client page, which reads it during its first render.
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<CheckoutPageProps['searchParams']>;
}) {
  return <CheckoutClient searchParams={await searchParams} />;
}
