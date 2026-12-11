import { useState } from 'react'
import { ArrowUpRight, Check, X } from 'lucide-react'

export default function BillingScreen() {
  const [annual, setAnnual] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [upgraded, setUpgraded] = useState(false)
  const price = annual ? 24 : 30

  return (
    <main className="min-h-screen bg-stone-100 p-6 font-sans text-stone-900 sm:p-10">
      <header className="mb-8 flex items-center justify-between border-b border-stone-300 pb-4">
        <strong className="text-xl tracking-tight">Fieldwork</strong>
        <span className="text-sm text-stone-600">Workspace settings</span>
      </header>
      <h1 className="text-4xl font-semibold tracking-tight">Billing</h1>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <section className="rounded-2xl bg-white p-6">
          <h2 className="text-sm text-stone-600">Your plan</h2>
          <p className="mt-3 text-3xl font-semibold">{upgraded ? 'Studio' : 'Starter'}</p>
          <p className="mt-3 text-sm text-stone-600">
            {upgraded ? 'Unlimited projects and shared libraries.' : 'Three projects and two editors.'}
          </p>
        </section>
        <section className="rounded-2xl bg-brand p-6 text-white">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Studio</h2>
            <ArrowUpRight size={20} />
          </div>
          <p className="mt-3">
            <strong className="text-4xl">${price}</strong> / seat / mo
          </p>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={annual} onChange={(e) => setAnnual(e.target.checked)} /> Bill annually
          </label>
          <button
            className="mt-5 w-full rounded-lg bg-white py-2 font-semibold text-stone-900"
            onClick={() => setDialog(true)}
          >
            {upgraded ? 'Review plan' : 'Review upgrade'}
          </button>
        </section>
      </div>
      {dialog && (
        <div className="fixed inset-0 grid place-items-center bg-black/40 p-5">
          <section
            role="dialog"
            aria-label="Studio plan"
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Studio plan</h2>
              <button aria-label="Close" onClick={() => setDialog(false)}>
                <X size={20} />
              </button>
            </div>
            <p className="my-4 text-stone-600">
              ${price} per seat per month, billed {annual ? 'annually' : 'monthly'}.
            </p>
            <button
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand py-2 font-semibold text-white"
              onClick={() => {
                setUpgraded(true)
                setDialog(false)
              }}
            >
              <Check size={18} /> {upgraded ? 'Done' : 'Confirm upgrade'}
            </button>
          </section>
        </div>
      )}
    </main>
  )
}
