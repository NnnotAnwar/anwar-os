"use client"

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { toast } from "sonner"
import {
  CircleCheckIcon,
  Copy,
  ExternalLink,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  Search,
  TriangleAlertIcon,
} from "@/components/icons"
import { scrollBehavior } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { aresDetailUrl, lookupAres, type AresCompany } from "../lib/ares"
import { BANK_LIST_DATE } from "../lib/czech-bank-codes"
import {
  checkAccountOrIban,
  checkBirthNumber,
  checkDic,
  checkIco,
  formatYmd,
  groupIban,
  type AccountCheck,
  type BirthNumberCheck,
  type Ymd,
} from "../lib/czech-ids"
import { ResultPanel, ResultRow, SectionLabel } from "./fields"

type Tab = "ico" | "birth" | "bank"

const TABS: Array<{ value: Tab; label: string }> = [
  { value: "ico", label: "IČO & DIČ" },
  { value: "birth", label: "Rodné číslo" },
  { value: "bank", label: "Bank account" },
]

// Every field: 16px on phones so iOS doesn't zoom, 48px tall, no autofill or autocorrect.
const fieldClass = "h-12 font-mono text-lg tracking-wide tabular max-md:h-12 md:text-lg"
const fieldProps = {
  type: "text",
  autoComplete: "off",
  autoCorrect: "off",
  spellCheck: false,
  "data-1p-ignore": true,
  "data-lpignore": "true",
} as const

const layoutClass =
  "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start"
const resultClass = "min-w-0 grid-cols-1 lg:col-start-2 lg:row-span-2 lg:row-start-1"

// Today, only in the browser: the server snapshot is null, so nothing
// date-based is rendered on the server (no hydration mismatch).
const noSubscribe = () => () => {}
let todayCache: { key: string; value: Ymd } | null = null
function readToday(): Ymd {
  const now = new Date()
  const key = now.toDateString()
  if (todayCache?.key !== key) todayCache = { key, value: { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() } }
  return todayCache.value
}
const serverNull = () => null

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

function isoToText(iso: string | null): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? formatYmd({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }) : iso
}

export function CzechIdChecker() {
  const id = useId()
  const [tab, setTab] = useState<Tab>("ico")
  // Kept here so switching tabs doesn't lose what was typed (memory only, never stored).
  const [ico, setIco] = useState("")
  const [dic, setDic] = useState("")
  const [birth, setBirth] = useState("")
  const [account, setAccount] = useState("")

  return (
    <div className="grid min-w-0 gap-6">
      <div className="segmented grid w-full grid-cols-3 sm:w-auto sm:max-w-md" role="tablist" aria-label="What to check">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            id={`${id}-tab-${t.value}`}
            aria-selected={tab === t.value}
            aria-controls={`${id}-panel`}
            onClick={() => setTab(t.value)}
            className={cn(
              "text-small flex h-8 min-w-0 items-center justify-center rounded-lg px-2 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11",
              tab === t.value && "segment-active text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="min-w-0">
        {tab === "ico" && <IcoSection ico={ico} setIco={setIco} dic={dic} setDic={setDic} />}
        {tab === "birth" && <BirthSection value={birth} setValue={setBirth} />}
        {tab === "bank" && <BankSection value={account} setValue={setAccount} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared bits

function Status({ kind, children, id, live }: { kind: "ok" | "bad" | "warn"; children: ReactNode; id?: string; live?: boolean }) {
  const Icon = kind === "ok" ? CircleCheckIcon : kind === "bad" ? OctagonXIcon : TriangleAlertIcon
  return (
    <p
      id={id}
      aria-live={live ? "polite" : undefined}
      className={cn(
        "flex items-start gap-1.5 text-sm break-words",
        kind === "ok" && "text-emerald-700 dark:text-emerald-300",
        kind === "bad" && "text-destructive",
        kind === "warn" && "text-warning-text",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  )
}

function ExampleButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 items-center justify-self-start rounded-lg text-xs text-muted-foreground underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:pointer-fine:min-h-6"
    >
      {children}
    </button>
  )
}

function CopyButton({ text, what }: { text: string; what: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => copy(text, what)}
      aria-label={`Copy ${what}`}
      className="size-11 shrink-0 text-muted-foreground md:size-9"
    >
      <Copy />
    </Button>
  )
}

function Notes({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="grid min-w-0 content-start gap-2" aria-labelledby={id}>
      <SectionLabel id={id}>{title}</SectionLabel>
      <ul className="grid list-disc gap-1.5 pl-4 text-sm text-muted-foreground marker:text-muted-foreground/60">
        {children}
      </ul>
    </section>
  )
}

// ---------------------------------------------------------------------------
// IČO, ARES and DIČ

type Lookup =
  | { state: "idle" }
  | { state: "loading"; ico: string }
  | { state: "done"; ico: string; company: AresCompany }
  | { state: "error"; ico: string; error: string; notFound: boolean }

function IcoSection({
  ico,
  setIco,
  dic,
  setDic,
}: {
  ico: string
  setIco: (v: string) => void
  dic: string
  setDic: (v: string) => void
}) {
  const id = useId()
  const today = useSyncExternalStore(noSubscribe, readToday, serverNull)
  const check = useMemo(() => checkIco(ico), [ico])
  const dicCheck = useMemo(() => checkDic(dic, today), [dic, today])
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" })
  const abort = useRef<AbortController | null>(null)
  const resultRef = useRef<HTMLElement>(null)

  useEffect(() => () => abort.current?.abort(), [])

  const validIco = check.status === "valid" ? check.ico : null
  // A result for another IČO than the one in the field is stale: hide it.
  const shown = lookup.state !== "idle" && lookup.ico === validIco ? lookup : null

  async function runLookup(target: string) {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setLookup({ state: "loading", ico: target })
    try {
      const result = await lookupAres(target, controller.signal)
      if (controller.signal.aborted) return
      setLookup(
        result.ok
          ? { state: "done", ico: target, company: result.company }
          : { state: "error", ico: target, error: result.error, notFound: result.notFound },
      )
      // On phones the result sits below; bring it into view.
      if (window.matchMedia("(max-width: 1023px)").matches) {
        requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" }))
      }
    } catch {
      // Aborted by a newer lookup or by leaving the tab.
    }
  }

  return (
    <div className={layoutClass}>
      <div className="grid min-w-0 grid-cols-1 content-start gap-3">
        <label htmlFor={`${id}-ico`} className="text-sm font-medium">
          IČO <span className="font-normal text-muted-foreground">(company ID)</span>
        </label>
        <Input
          id={`${id}-ico`}
          {...fieldProps}
          inputMode="numeric"
          enterKeyHint="search"
          value={ico}
          onChange={(e) => setIco(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && validIco) {
              e.preventDefault()
              void runLookup(validIco)
            }
          }}
          placeholder="45274649"
          maxLength={16}
          aria-invalid={check.status === "invalid" || undefined}
          aria-describedby={`${id}-ico-status`}
          className={fieldClass}
        />
        {check.status === "empty" ? (
          <p id={`${id}-ico-status`} className="text-xs text-muted-foreground">
            8 digits. Older IČOs written with 6 or 7 digits get leading zeros.
          </p>
        ) : check.status === "valid" ? (
          <Status kind="ok" id={`${id}-ico-status`} live>
            Valid IČO{check.padded ? <>, written in full as <span className="font-mono">{check.ico}</span></> : null}. The
            checksum works; ARES says whether it belongs to anyone.
          </Status>
        ) : (
          <Status kind="bad" id={`${id}-ico-status`} live>
            {check.reason}
          </Status>
        )}

        <Button
          type="button"
          size="lg"
          disabled={!validIco || shown?.state === "loading"}
          onClick={() => validIco && runLookup(validIco)}
          className="w-full max-md:h-11 max-md:text-base sm:w-auto sm:justify-self-start"
        >
          {shown?.state === "loading" ? <Loader2Icon className="animate-spin" /> : <Search />}
          Look up in ARES
        </Button>
        <p className="text-xs text-muted-foreground">This sends the IČO to ARES, the Czech business register.</p>
        {check.status === "empty" && (
          <ExampleButton onClick={() => setIco("45274649")}>Try an example: 45274649 (ČEZ)</ExampleButton>
        )}
      </div>

      <ResultPanel label="ARES record" className={resultClass}>
        <section
          ref={resultRef}
          className="grid min-w-0 scroll-mt-4 gap-4"
          aria-live="polite"
          aria-busy={shown?.state === "loading"}
        >
          {!shown ? (
            <p className="text-sm text-muted-foreground">
              {validIco
                ? "Look the IČO up to see the company’s name, address, status and VAT registration."
                : "Enter a valid IČO, then look it up in ARES."}
            </p>
          ) : shown.state === "loading" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              Asking ARES…
            </p>
          ) : shown.state === "error" ? (
            <div className="grid gap-3">
              <Status kind={shown.notFound ? "warn" : "bad"}>{shown.error}</Status>
              {!shown.notFound && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runLookup(shown.ico)}
                  className="justify-self-start max-md:h-11 max-md:text-base"
                >
                  Try again
                </Button>
              )}
            </div>
          ) : (
            <CompanyCard company={shown.company} />
          )}
        </section>
      </ResultPanel>

      <div className="grid min-w-0 grid-cols-1 content-start gap-6">
        <section className="grid min-w-0 content-start gap-3" aria-labelledby={`${id}-dic-heading`}>
          <SectionLabel id={`${id}-dic-heading`}>DIČ (tax ID)</SectionLabel>
          <label htmlFor={`${id}-dic`} className="sr-only">
            DIČ
          </label>
          <Input
            id={`${id}-dic`}
            {...fieldProps}
            inputMode="text"
            autoCapitalize="characters"
            enterKeyHint="done"
            value={dic}
            onChange={(e) => setDic(e.target.value)}
            placeholder="CZ45274649"
            maxLength={20}
            aria-invalid={dicCheck.status === "invalid" || undefined}
            aria-describedby={`${id}-dic-status`}
            className={fieldClass}
          />
          <div id={`${id}-dic-status`} className="grid gap-2">
            {dicCheck.status === "empty" ? (
              <p className="text-xs text-muted-foreground">CZ and 8 to 10 digits.</p>
            ) : dicCheck.status === "invalid" ? (
              <Status kind="bad">{dicCheck.reason}</Status>
            ) : (
              <>
                <Status kind="ok">
                  Valid format: <span className="font-mono">{dicCheck.dic}</span>
                  {dicCheck.addedPrefix ? " (CZ added)" : ""}. {dicCheck.note}
                </Status>
                {dicCheck.ico && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setIco(dicCheck.ico!)
                      void runLookup(dicCheck.ico!)
                    }}
                    className="justify-self-start max-md:h-11 max-md:text-base"
                  >
                    <Search />
                    Look up IČO {dicCheck.ico} in ARES
                  </Button>
                )}
              </>
            )}
          </div>
        </section>

        <Notes title="Good to know">
          <li>The IČO identifies a company or a self-employed person. Its last digit is a check digit (mod 11).</li>
          <li>
            The DIČ is the tax ID: CZ + the IČO for companies, CZ + the rodné číslo for most self-employed people, or
            CZ699… from the tax office for people without one.
          </li>
          <li>Having a DIČ doesn’t mean paying VAT. ARES shows whether the company is a registered VAT payer.</li>
        </Notes>
      </div>
    </div>
  )
}

function CompanyCard({ company }: { company: AresCompany }) {
  const status =
    company.status === "ceased"
      ? { kind: "bad" as const, text: company.ceased ? `Ceased on ${isoToText(company.ceased)}` : "Ceased" }
      : company.status === "liquidation"
        ? { kind: "warn" as const, text: "In liquidation (being wound up)" }
        : { kind: "ok" as const, text: "Active" }
  const form = company.legalForm
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-2">
        <SectionLabel>Company</SectionLabel>
        <p className="text-lg font-medium text-balance [overflow-wrap:anywhere] sm:text-xl">
          {company.name}
        </p>
        <Status kind={status.kind}>{status.text}</Status>
        {company.insolvency && <Status kind="warn">Listed in the insolvency register.</Status>}
      </div>
      <dl className="divide-y border-y">
        <ResultRow label="IČO" value={<span className="font-mono">{company.ico}</span>} />
        {form && (
          <ResultRow
            label="Legal form"
            value={
              <span className="block [overflow-wrap:anywhere]">
                {form.en ?? form.cs ?? `Code ${form.code}`}
                {form.en && form.cs && <span className="block text-xs text-muted-foreground">{form.cs}</span>}
              </span>
            }
          />
        )}
        {company.address && (
          <ResultRow label="Address" value={<span className="block [overflow-wrap:anywhere]">{company.address}</span>} />
        )}
        <ResultRow
          label="DIČ"
          value={
            <span className="block">
              <span className="font-mono">{company.dic ?? "None listed"}</span>
              <span className="block text-xs text-muted-foreground">
                {company.vatPayer ? "Registered VAT payer" : "Not a registered VAT payer"}
              </span>
            </span>
          }
        />
        {company.established && <ResultRow label="Established" value={isoToText(company.established)} />}
        {company.ceased && <ResultRow label="Ceased" value={isoToText(company.ceased)} />}
      </dl>
      <a
        href={aresDetailUrl(company.ico)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1.5 justify-self-start text-sm font-medium text-text-accent underline-offset-4 hover:underline md:pointer-fine:min-h-8"
      >
        Open the full record in ARES
        <ExternalLink className="size-4" aria-hidden />
      </a>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Rodné číslo

function BirthSection({ value, setValue }: { value: string; setValue: (v: string) => void }) {
  const id = useId()
  const today = useSyncExternalStore(noSubscribe, readToday, serverNull)
  const check: BirthNumberCheck = useMemo(() => checkBirthNumber(value, today), [value, today])

  return (
    <div className={layoutClass}>
      <div className="grid min-w-0 grid-cols-1 content-start gap-3">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">
          Rodné číslo <span className="font-normal text-muted-foreground">(birth number)</span>
        </label>
        <Input
          id={`${id}-input`}
          {...fieldProps}
          inputMode="numeric"
          enterKeyHint="done"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="YYMMDD/XXXX"
          maxLength={16}
          aria-invalid={check.status === "invalid" || undefined}
          aria-describedby={`${id}-status ${id}-privacy`}
          className={fieldClass}
        />
        {check.status === "empty" ? (
          <p id={`${id}-status`} className="text-xs text-muted-foreground">
            10 digits, the slash is optional (9 digits if born before 1954).
          </p>
        ) : check.status === "valid" ? (
          <Status kind="ok" id={`${id}-status`} live>
            Valid rodné číslo: <span className="font-mono">{check.formatted}</span>
          </Status>
        ) : (
          <Status kind="bad" id={`${id}-status`} live>
            {check.reason}
          </Status>
        )}
        <p id={`${id}-privacy`} className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <InfoIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          Checked on this device only. Nothing is sent, saved or put in the address bar.
        </p>
        {check.status === "empty" && (
          <ExampleButton onClick={() => setValue("926105/4561")}>Try a made-up example: 926105/4561</ExampleButton>
        )}
      </div>

      <ResultPanel label="What the number says" className={resultClass}>
        {check.status === "valid" ? (
          <div className="grid min-w-0 gap-4">
            <dl className="divide-y border-y">
              <ResultRow label="Birth date" value={formatYmd(check.birthDate)} />
              <ResultRow label="Age" value={check.age === null ? "…" : `${check.age} ${check.age === 1 ? "year" : "years"}`} />
              <ResultRow label="Sex" value={check.sex === "female" ? "Female" : "Male"} hint={check.sex === "female" ? "Month + 50" : undefined} />
              <ResultRow
                label="Format"
                value={check.digits === 10 ? "10 digits, check digit OK" : "9 digits, no check digit"}
              />
            </dl>
            {(check.extraOffset || check.checksumException || check.digits === 9) && (
              <ul className="grid gap-1.5 text-sm text-muted-foreground">
                {check.digits === 9 && <li>Numbers issued before 1954 have 9 digits and no check digit, so only the date is checked.</li>}
                {check.extraOffset && (
                  <li>
                    The month has an extra +20. Since 2004 it’s used when all the numbers for a day have been given out.
                  </li>
                )}
                {check.checksumException && (
                  <li>
                    The first 9 digits leave remainder 10 when divided by 11, so the check digit is 0. A rare exception,
                    valid for numbers issued until 1985.
                  </li>
                )}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {check.status === "empty"
              ? "The birth date, age and sex appear as you type."
              : "Fix the number to see what it says."}
          </p>
        )}
      </ResultPanel>

      <Notes title="How a rodné číslo works">
        <li>
          <span className="font-mono">YYMMDD/XXXX</span>: the birth date, then a serial number. The last digit makes the
          whole number divisible by 11.
        </li>
        <li>Women’s month has +50: 51 is January, 62 is December.</li>
        <li>Since 2004, when a day’s numbers run out, the month gets +20 (or +70 for women).</li>
        <li>Before 1954 numbers had 9 digits and no check digit.</li>
        <li>Until 1985, if the first 9 digits left remainder 10 when divided by 11, the check digit was 0.</li>
      </Notes>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Bank account ⇄ IBAN

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" })
  } catch {
    return null
  }
})()

function BankSection({ value, setValue }: { value: string; setValue: (v: string) => void }) {
  const id = useId()
  const check: AccountCheck = useMemo(() => checkAccountOrIban(value), [value])
  const listDate = isoToText(BANK_LIST_DATE)

  return (
    <div className={layoutClass}>
      <div className="grid min-w-0 grid-cols-1 content-start gap-3">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">
          Account number or IBAN
        </label>
        <Input
          id={`${id}-input`}
          {...fieldProps}
          inputMode="text"
          autoCapitalize="characters"
          enterKeyHint="done"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="19-2000145399/0800"
          maxLength={48}
          aria-invalid={check.status === "invalid" || undefined}
          aria-describedby={`${id}-status`}
          className={fieldClass}
        />
        {check.status === "empty" ? (
          <p id={`${id}-status`} className="text-xs text-muted-foreground">
            A Czech account as prefix-number/bank code (the prefix is optional), or an IBAN.
          </p>
        ) : check.status === "valid" ? (
          <Status kind="ok" id={`${id}-status`} live>
            {check.from === "account" ? "Valid account number. Its IBAN is below." : "Valid Czech IBAN. The account number is below."}
          </Status>
        ) : check.status === "foreign" ? (
          <Status kind="ok" id={`${id}-status`} live>
            Valid IBAN from {regionNames?.of(check.country) ?? check.country}. Only Czech IBANs turn into an account number
            here.
          </Status>
        ) : (
          <Status kind="bad" id={`${id}-status`} live>
            {check.reason}
          </Status>
        )}
        {check.status === "empty" && (
          <ExampleButton onClick={() => setValue("19-2000145399/0800")}>Try an example: 19-2000145399/0800</ExampleButton>
        )}
      </div>

      <ResultPanel label="Account and IBAN" className={resultClass}>
        {check.status === "valid" ? (
          <div className="grid min-w-0 gap-5">
            <IbanBlock iban={check.iban} />
            <div className="grid gap-1">
              <SectionLabel>Czech account number</SectionLabel>
              <div className="flex min-w-0 items-center gap-2">
                <p className="min-w-0 flex-1 font-mono text-lg tabular [overflow-wrap:anywhere]">{check.formatted}</p>
                <CopyButton text={check.formatted} what="account number" />
              </div>
            </div>
            <dl className="divide-y border-y">
              <ResultRow
                label="Bank"
                value={
                  <span className="block [overflow-wrap:anywhere]">
                    {check.bank?.name ?? "Not on the ČNB list"}
                    <span className="block text-xs text-muted-foreground tabular">Code {check.bankCode}</span>
                  </span>
                }
              />
              {check.bank?.bic && (
                <ResultRow
                  label="BIC (SWIFT)"
                  value={
                    <span className="inline-flex items-center gap-1">
                      <span className="font-mono">{check.bank.bic}</span>
                      <CopyButton text={check.bank.bic} what="BIC" />
                    </span>
                  }
                />
              )}
              {check.prefix && <ResultRow label="Prefix" value={<span className="font-mono">{check.prefix}</span>} />}
              <ResultRow label="Number" value={<span className="font-mono">{check.number}</span>} />
            </dl>
            {check.bank ? (
              <p className="text-xs text-muted-foreground">Bank names from the Czech National Bank list of {listDate}.</p>
            ) : (
              <Status kind="warn">
                Bank code {check.bankCode} isn’t on the Czech National Bank list of {listDate}. Check it with whoever gave
                you the number before sending money.
              </Status>
            )}
          </div>
        ) : check.status === "foreign" ? (
          <IbanBlock iban={check.iban} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {check.status === "empty"
              ? "The IBAN, account number and bank appear as you type."
              : "Fix the number to see the IBAN and the bank."}
          </p>
        )}
      </ResultPanel>

      <Notes title="How Czech account numbers work">
        <li>
          <span className="font-mono">prefix-number/bank code</span>: an optional prefix of up to 6 digits, a number of
          up to 10 digits and a 4-digit bank code.
        </li>
        <li>Prefix and number each pass a weighted mod 11 check, so most typos show up.</li>
        <li>
          The IBAN is <span className="font-mono">CZ</span>, two check digits, the bank code, the prefix padded to 6
          digits and the number padded to 10.
        </li>
        <li>For payments from abroad you need the IBAN and often the BIC (SWIFT code).</li>
      </Notes>
    </div>
  )
}

function IbanBlock({ iban }: { iban: string }) {
  return (
    <div className="grid gap-1">
      {/* The copy button sits by the label so the grouped IBAN gets the full width and stays on one line on a phone. */}
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>IBAN</SectionLabel>
        <CopyButton text={iban} what="IBAN" />
      </div>
      <p className="min-w-0 font-mono text-base font-medium tabular [overflow-wrap:anywhere] min-[400px]:text-lg sm:text-xl">
        {groupIban(iban)}
      </p>
      <p className="text-xs text-muted-foreground">The copy button copies it without spaces.</p>
    </div>
  )
}
