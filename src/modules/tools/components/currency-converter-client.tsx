"use client"

import { useId, useState } from "react"
import { ArrowsLeftRight } from "@/components/icons"
import { cn } from "@/lib/utils"
import {
  COMMON_CODES,
  convert,
  CZK,
  findCurrency,
  formatAmount,
  formatIsoDay,
  formatIsoMonth,
  formatRate,
  quote,
  rateBasis,
  type FxCurrency,
  type FxRates,
} from "../lib/currency"
import { formatNumber, parseNumberInput } from "../lib/format"
import { NumberField, ResultPanel, SectionLabel } from "./fields"

const CNB_FIXING_PAGE =
  "https://www.cnb.cz/en/financial-markets/foreign-exchange-market/central-bank-exchange-rate-fixing/central-bank-exchange-rate-fixing/"

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 text-sm tabular outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:text-base"

/** Converts in the browser with the rates the server loaded; nothing is fetched here. */
export function CurrencyConverterClient({ rates }: { rates: FxRates }) {
  const [amountText, setAmountText] = useState("100")
  const [fromCode, setFromCode] = useState(findCurrency(rates, "EUR") ? "EUR" : (rates.currencies[1]?.code ?? "CZK"))
  const [toCode, setToCode] = useState("CZK")

  const from = findCurrency(rates, fromCode) ?? CZK
  const to = findCurrency(rates, toCode) ?? CZK
  const amount = parseNumberInput(amountText)
  const valid = Number.isFinite(amount) && amount >= 0
  const error = amountText.trim() && !valid ? (Number.isFinite(amount) ? "Use a positive amount" : "Enter a number") : undefined
  const result = valid ? convert(amount, from, to) : Number.NaN

  const swap = () => {
    setFromCode(to.code)
    setToCode(from.code)
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="grid content-start gap-4">
        <NumberField label="Amount" value={amountText} onChange={setAmountText} unit={from.code} error={error} />
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
          <CurrencySelect label="From" value={from.code} onChange={setFromCode} rates={rates} />
          <button
            type="button"
            onClick={swap}
            aria-label={`Swap: convert ${to.code} to ${from.code}`}
            title="Swap currencies"
            className="flex size-11 items-center justify-center rounded-lg border border-field-border bg-field text-muted-foreground outline-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:size-10"
          >
            <ArrowsLeftRight className="size-4" />
          </button>
          <CurrencySelect label="To" value={to.code} onChange={setToCode} rates={rates} />
        </div>
        <p className="text-xs text-muted-foreground">
          {rates.currencies.length - 1} currencies, quoted by the Czech National Bank.
          {rates.monthlyMonth ? " The daily fixing comes first; the rest have a monthly rate." : ""}
        </p>
      </div>

      <ResultPanel label="Conversion">
        <Result amount={valid ? amount : Number.NaN} result={result} from={from} to={to} rates={rates} />
        <CommonTable amount={valid ? amount : Number.NaN} from={from} rates={rates} />
        <p className="text-xs text-muted-foreground">
          Official ČNB rates, not a bank&apos;s buy/sell price: banks and exchange offices add their own margin. Daily
          fixing of {formatIsoDay(rates.dailyDate)}; ČNB publishes a new one on working days around 14:30 Prague time.
          {rates.monthlyMonth && <> Other currencies: ČNB&apos;s monthly rates for {formatIsoMonth(rates.monthlyMonth)}.</>}{" "}
          <a
            href={CNB_FIXING_PAGE}
            target="_blank"
            rel="noopener noreferrer"
            className="text-text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Source: cnb.cz
          </a>
        </p>
      </ResultPanel>
    </div>
  )
}

function CurrencySelect({
  label,
  value,
  onChange,
  rates,
}: {
  label: string
  value: string
  onChange: (code: string) => void
  rates: FxRates
}) {
  const id = useId()
  const daily = rates.currencies.filter((c) => c.source === "daily")
  const monthly = rates.currencies.filter((c) => c.source === "monthly")
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        <option value={CZK.code}>{optionLabel(CZK)}</option>
        <optgroup label="Daily fixing">
          {daily.map((c) => (
            <option key={c.code} value={c.code}>
              {optionLabel(c)}
            </option>
          ))}
        </optgroup>
        {monthly.length > 0 && (
          <optgroup label="Monthly rates">
            {monthly.map((c) => (
              <option key={c.code} value={c.code}>
                {optionLabel(c)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  )
}

const optionLabel = (c: FxCurrency) => `${c.code} · ${c.name}`

function Result({
  amount,
  result,
  from,
  to,
  rates,
}: {
  amount: number
  result: number
  from: FxCurrency
  to: FxCurrency
  rates: FxRates
}) {
  const forward = quote(from, to)
  const back = quote(to, from)
  const value = formatAmount(result)
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-sm text-muted-foreground tabular">
        {Number.isFinite(amount) ? formatNumber(amount, 6) : "—"} {from.code} ({from.name}) =
      </p>
      <output
        aria-live="polite"
        className={cn("font-medium tracking-tight break-words tabular", value.length > 14 ? "text-2xl" : "text-3xl")}
      >
        {value} <span className="text-lg text-muted-foreground">{to.code}</span>
      </output>
      <div className="grid gap-0.5 text-xs text-muted-foreground tabular">
        <p>
          <span className="text-foreground">
            {formatNumber(forward.quantity, 0)} {from.code} = {formatRate(forward.value)} {to.code}
          </span>{" "}
          · {rateBasis(from, to, rates)}
        </p>
        {from.code !== to.code && (
          <p>
            {formatNumber(back.quantity, 0)} {to.code} = {formatRate(back.value)} {from.code}
          </p>
        )}
      </div>
    </div>
  )
}

function CommonTable({ amount, from, rates }: { amount: number; from: FxCurrency; rates: FxRates }) {
  const rows = COMMON_CODES.filter((code) => code !== from.code)
    .map((code) => findCurrency(rates, code))
    .filter((c): c is FxCurrency => c !== undefined)
  if (rows.length === 0) return null
  const amountLabel = Number.isFinite(amount) ? `${formatNumber(amount, 6)} ${from.code}` : from.code
  return (
    <section className="grid gap-2" aria-labelledby="fx-common-heading">
      <SectionLabel id="fx-common-heading">Common currencies</SectionLabel>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular">
          <caption className="sr-only">
            {amountLabel} in common currencies, with each currency&apos;s ČNB rate in koruna
          </caption>
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-1.5 pr-2 text-left font-normal">
                Currency
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-normal">
                {amountLabel} is
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right font-normal">
                Rate in CZK
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((c) => {
              const czk = quote(c, CZK)
              return (
                <tr key={c.code}>
                  <th scope="row" className="py-2 pr-2 text-left font-normal">
                    <span className="font-medium">{c.code}</span>
                    <span className="ml-1.5 text-xs text-muted-foreground max-sm:hidden">{c.name}</span>
                    {c.source === "monthly" && <span className="block text-xs text-muted-foreground">monthly rate</span>}
                  </th>
                  <td className="px-2 py-2 text-right">{formatAmount(convert(amount, from, c))}</td>
                  <td className="py-2 pl-2 text-right text-muted-foreground">
                    {c.source === "base" ? (
                      "—"
                    ) : (
                      <>
                        {formatRate(czk.value)}
                        {c.units > 1 && <span className="block text-xs">per {formatNumber(c.units, 0)}</span>}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
