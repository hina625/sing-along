import DonateClient, { type DonatePageProps } from './DonateClient';

// Since Next 15 `searchParams` is a Promise. Resolve it here (server) and hand
// the plain object to the client page, which reads it during its first render.
export default async function DonatePage({
  searchParams,
}: {
  searchParams: Promise<DonatePageProps['searchParams']>;
}) {
  return <DonateClient searchParams={await searchParams} />;
}
