import Link from 'next/link'

// Rendered inside the dashboard layout (sidebar + navbar stay visible).
export default function DashboardNotFound() {
  return (
    <section className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 rounded-2xl border border-white/10 bg-background-3 px-6 py-12 text-center text-white shadow-md">
      <p className="m-0 text-xs font-semibold uppercase tracking-[0.25em] text-deep-gold">404</p>
      <h1 className="m-0 text-2xl font-bold sm:text-3xl">This page doesn&apos;t exist</h1>
      <p className="m-0 text-sm text-white/70 sm:text-base">
        The dashboard page you&apos;re looking for may have moved. Use the menu or head back to your dashboard.
      </p>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <Link href="/dashboard" className="hero-quick-link hero-quick-link-gold">Back to dashboard</Link>
        <Link href="/dashboard/upcoming" className="hero-quick-link !text-white/90 hover:!text-white">Upcoming meetings</Link>
      </div>
    </section>
  )
}
