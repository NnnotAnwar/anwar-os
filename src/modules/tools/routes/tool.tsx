import type { ComponentType } from "react"
import Link from "next/link"
import { ArrowLeft } from "@/components/icons"
import { NAV_BACK, Page } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { toolInfo, type ToolSlug } from "../catalog"
import { BasicCalculator } from "../components/basic-calculator"
import { CurrencyConverter } from "../components/currency-converter"
import { NetSalaryCalculator } from "../components/net-salary-calculator"
import { StatisticsCalculator } from "../components/statistics-calculator"
import { TipsSplitter } from "../components/tips-splitter"
import { PasswordGenerator } from "../components/password-generator"
import { CronExplainer } from "../components/cron-explainer"
import { CitationFormatter } from "../components/citation-formatter"
import { PdfTools } from "../components/pdf-tools"
import { ImageConverter } from "../components/image-converter"
import { VacationPlanner } from "../components/vacation-planner"
import { OcrTool } from "../components/ocr-tool"
import { CzechIdChecker } from "../components/czech-id-checker"
import { UuidHash } from "../components/uuid-hash"
import { SqlFormatter } from "../components/sql-formatter"
import { ColorContrast } from "../components/color-contrast"
import { SvgOptimizer } from "../components/svg-optimizer"
import { UnitConverter } from "../components/unit-converter"
import { BackgroundRemover } from "../components/background-remover"
import type { ToolsBase } from "./index"

const CALCULATORS: Record<ToolSlug, ComponentType> = {
  calculator: BasicCalculator,
  statistics: StatisticsCalculator,
  "czech-net-salary": NetSalaryCalculator,
  "currency-converter": CurrencyConverter,
  tips: TipsSplitter,
  "password-generator": PasswordGenerator,
  "cron": CronExplainer,
  "citation": CitationFormatter,
  "pdf": PdfTools,
  "image-converter": ImageConverter,
  "vacation-planner": VacationPlanner,
  "ocr": OcrTool,
  "czech-ids": CzechIdChecker,
  "uuid-hash": UuidHash,
  "sql-formatter": SqlFormatter,
  "color-contrast": ColorContrast,
  "svg-optimizer": SvgOptimizer,
  "unit-converter": UnitConverter,
  "background-remover": BackgroundRemover,
}

/** One calculator page. The calculator itself is a client component; the frame is static. */
export function ToolPage({ slug, base }: { slug: ToolSlug; base: ToolsBase }) {
  const { title, description } = toolInfo(slug)
  const Calculator = CALCULATORS[slug]
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-5xl gap-6 md:gap-8">
        <div className="grid gap-3">
          <Link
            href={base}
            transitionTypes={NAV_BACK}
            className="text-meta -ml-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-lg px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            All tools
          </Link>
          <PageHeader title={title} description={description} />
        </div>
        <Calculator />
      </div>
    </Page>
  )
}
