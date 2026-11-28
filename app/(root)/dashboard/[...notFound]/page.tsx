import { notFound } from 'next/navigation'

// Unknown /dashboard/* URLs would otherwise fall through to the root 404 and
// lose the dashboard chrome; this routes them to dashboard/not-found.tsx.
export default function DashboardCatchAll() {
  notFound()
}
