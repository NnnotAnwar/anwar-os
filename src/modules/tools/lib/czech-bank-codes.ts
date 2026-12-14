// Czech bank codes (kódy platebního styku) from the Czech National Bank list:
// https://www.cnb.cz/cs/platebni-styk/ucty-kody-bank/ (CSV kody_bank_CR.csv).
// The list was last changed on 24 November 2026; copied here on 14 December 2026.
// Update it from the same CSV when banks join or leave.

export const BANK_LIST_DATE = "2026-11-24"

export type CzechBank = { name: string; bic: string | null }

export const CZECH_BANKS: Readonly<Record<string, CzechBank>> = {
  "0100": { name: "Komerční banka, a.s.", bic: "KOMBCZPP" },
  "0300": { name: "Československá obchodní banka, a. s.", bic: "CEKOCZPP" },
  "0600": { name: "MONETA Money Bank, a.s.", bic: "AGBACZPP" },
  "0710": { name: "ČESKÁ NÁRODNÍ BANKA", bic: "CNBACZPP" },
  "0800": { name: "Česká spořitelna, a.s.", bic: "GIBACZPX" },
  "2010": { name: "Fio banka, a.s.", bic: "FIOBCZPP" },
  "2060": { name: "Citfin, spořitelní družstvo", bic: "CITFCZPP" },
  "2070": { name: "TRINITY BANK a.s.", bic: "MPUBCZPP" },
  "2100": { name: "ČSOB Hypoteční banka, a.s.", bic: null },
  "2200": { name: "Peněžní dům, spořitelní družstvo", bic: null },
  "2220": { name: "Artesa, spořitelní družstvo", bic: "ARTTCZPP" },
  "2250": { name: "Banka CREDITAS a.s.", bic: "CTASCZ22" },
  "2600": { name: "Citibank Europe plc, organizační složka", bic: "CITICZPX" },
  "2700": { name: "UniCredit Bank Czech Republic and Slovakia, a.s.", bic: "BACXCZPP" },
  "3030": { name: "Air Bank a.s.", bic: "AIRACZPP" },
  "3060": { name: "PKO BP S.A., Czech Branch", bic: "BPKOCZPP" },
  "3500": { name: "ING Bank N.V.", bic: "INGBCZPP" },
  "4300": { name: "Národní rozvojová banka, a.s.", bic: "NROZCZPP" },
  "5500": { name: "Raiffeisenbank a.s.", bic: "RZBCCZPP" },
  "5800": { name: "J&T BANKA, a.s.", bic: "JTBPCZPP" },
  "6000": { name: "PPF banka a.s.", bic: "PMBPCZPP" },
  "6200": { name: "COMMERZBANK Aktiengesellschaft, pobočka Praha", bic: "COBACZPX" },
  "6210": { name: "mBank S.A., organizační složka", bic: "BREXCZPP" },
  "6300": { name: "BNP Paribas S.A., pobočka Česká republika", bic: "GEBACZPP" },
  "6363": { name: "Partners Banka, a.s.", bic: "PTBNCZPP" },
  "6600": { name: "Banking Circle S.A., Czech Republic", bic: null },
  "6700": { name: "Všeobecná úverová banka a.s., pobočka Praha", bic: "SUBACZPP" },
  "6800": { name: "Sberbank CZ, a.s. v likvidaci", bic: "VBOECZ2X" },
  "7101": { name: "Penta Bank, a. s., pobočka Česká republika", bic: "PNTBCZPP" },
  "7910": { name: "Deutsche Bank Aktiengesellschaft Filiale Prag, organizační složka", bic: "DEUTCZPX" },
  "7950": { name: "Raiffeisen stavební spořitelna a.s.", bic: null },
  "7960": { name: "ČSOB Stavební spořitelna, a.s.", bic: null },
  "7970": { name: "MONETA Stavební Spořitelna, a.s.", bic: null },
  "7990": { name: "Modrá pyramida stavební spořitelna, a.s.", bic: null },
  "8030": { name: "Volksbank Raiffeisenbank Nordoberpfalz eG pobočka Cheb", bic: "GENOCZ21" },
  "8040": { name: "Oberbank AG pobočka Česká republika", bic: "OBKLCZ2X" },
  "8060": { name: "Stavební spořitelna České spořitelny, a.s.", bic: null },
  "8090": { name: "Česká exportní banka, a.s.", bic: "CZEECZPP" },
  "8150": { name: "HSBC Continental Europe, Czech Republic", bic: "MIDLCZPP" },
  "8198": { name: "FAS finance company s.r.o.", bic: "FFCSCZP1" },
  "8220": { name: "Payment execution s.r.o.", bic: "PAERCZP1" },
  "8250": { name: "Bank of China (CEE) Ltd. Prague Branch", bic: "BKCHCZPP" },
  "8255": { name: "Bank of Communications Co., Ltd., Prague Branch odštěpný závod", bic: "COMMCZPP" },
  "8265": { name: "Industrial and Commercial Bank of China Limited, Prague Branch, odštěpný závod", bic: "ICBKCZPP" },
  "8500": { name: "Multitude Bank p.l.c.", bic: null },
  "8610": { name: "Devizová burza a.s.", bic: null },
  "8620": { name: "Comgate a.s.", bic: null },
  "8660": { name: "PAYMONT, UAB", bic: null },
}
