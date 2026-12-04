// token-radar-01 model "radar-2": peer-anchored implied valuation.
//
// The question the board answers: what would this protocol's token be worth if its record stayed as it
// is? The answer is anchored in the market's own pricing of comparable tokens: every live-token protocol
// in the snapshot carries both a market cap and a TVL, so the ratio mcap/tvl is the market's revealed
// price of a dollar of locked value in that kind of business. A pre-token protocol's implied value is
// its TVL priced at the ratio of its own category's trading peers, adjusted for momentum and maturity:
//
//   ratio(category) = shrinkage blend of the category's median mcap/tvl with the global median,
//                     weighted by how many of the category's tokens trade (thin categories borrow
//                     most of their price from the whole market's evidence, deep ones speak alone)
//   base            = tvl_usd x ratio
//   growthMult      = 1 + clamp(change_7d, -50, 100)/100 x GROWTH_WEIGHT
//   maturityMult    = 0.7 + min(age_days, 1095)/1095 x 0.6     (range 0.7..1.3)
//   implied         = max(1, round(base x growthMult x maturityMult))
//
// Why each term: TVL is the record of capital entrusted; the peer ratio is what the market pays for
// that record in a token that trades today; the seven-day change is capital voting with its feet, so
// inflows raise and outflows lower what a buyer would pay; maturity counts the days a protocol has run
// with no token, and a longer record means a larger user base any launch would have to reward, so the
// implied network value of the operation runs higher. No protocol name is ever special-cased: the same
// function scores every row, and every input is a figure the snapshot itself carries.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  min_peers: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.6,
  maturity_days: 1095,
  unknown_age_days: 365,
  min_peers: 3,
};

export const MODEL_VERSION = 'radar-3';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 30;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_ratio: number;
    peer_count: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  peer_ratio: number;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * The market's revealed mcap/tvl ratios: per category over live-token protocols, plus the global
 * median. Broken microcaps poison a ratio — a token whose price is mostly noise can show a market
 * cap many times its TVL, or nearly none — so ratios outside [0.005, 3] are excluded from the peer
 * pool before any median is taken.
 */
export function peerRatios(protocols: SnapshotProtocol[]): { byCategory: Map<string, number>; counts: Map<string, number>; global: number } {
  const perCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r <= 0 || r > 3 || r < 0.005) continue;
    all.push(r);
    const cat = p.category ?? '(uncategorized)';
    if (!perCat.has(cat)) perCat.set(cat, []);
    perCat.get(cat)!.push(r);
  }
  const global = median(all);
  const byCategory = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const [cat, rs] of perCat) {
    counts.set(cat, rs.length);
    byCategory.set(cat, median(rs));
  }
  return { byCategory, counts, global };
}

/**
 * The ratio one protocol is priced at: a shrinkage blend of its category's median with the global
 * median, weighted by the evidence behind each. A category whose tokens trade in numbers speaks for
 * itself; one or two thin outliers pull the estimate only slightly away from what the market pays
 * across the whole snapshot, and a category with no trading peers at all falls back to the global
 * median exactly. Formally, with PRIOR_STRENGTH as the weight of the global evidence:
 *
 *   ratio = (categoryMedian x peers + global x PRIOR_STRENGTH) / (peers + PRIOR_STRENGTH)
 */
export const PRIOR_STRENGTH = 6;

export function ratioFor(p: SnapshotProtocol, ratios: { byCategory: Map<string, number>; counts: Map<string, number>; global: number }, model: ModelConstants): { ratio: number; peers: number } {
  const cat = p.category ?? '(uncategorized)';
  const peers = ratios.counts.get(cat) ?? 0;
  if (peers === 0) return { ratio: ratios.global, peers };
  const catMedian = ratios.byCategory.get(cat)!;
  const ratio = (catMedian * peers + ratios.global * PRIOR_STRENGTH) / (peers + PRIOR_STRENGTH);
  return { ratio, peers };
}

export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  ratios: { byCategory: Map<string, number>; counts: Map<string, number>; global: number },
  model: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; ratio: number; peers: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const { ratio, peers } = ratioFor(protocol, ratios, model);
  const base = protocol.tvl_usd * ratio;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age, ratio, peers };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const ratios = peerRatios(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, ratios, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      peer_ratio: round4(s.ratio),
      peer_count: s.peers,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A realistic gas cost for one transaction on the protocol's first chain. */
function gasOf(p: SnapshotProtocol): string {
  const c = chainOf(p).toLowerCase();
  if (c.includes('solana') || c.includes('sui') || c.includes('aptos')) return 'under $0.10';
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('ink') || c.includes('unichain') || c.includes('linea') || c.includes('scroll') || c.includes('zksync') || c.includes('starknet')) return 'under $1';
  if (c.includes('polygon') || c.includes('avalanche') || c.includes('binance') || c.includes('bsc') || c.includes('gnosis') || c.includes('celo') || c.includes('monad') || c.includes('flare') || c.includes('katana')) return 'under $0.50';
  if (c.includes('ethereum')) return '$3-15';
  if (c.includes('bitcoin') || c.includes('btc')) return '$2-8';
  return '$1-10';
}

function capitalFor(p: SnapshotProtocol): number {
  // Position sizing: meaningful enough to matter in any points program, small against the pool so the
  // farmer's own capital is not the dilution. Roughly 0.05% of TVL, bounded $250..$25,000.
  return Math.min(25_000, Math.max(250, Math.round((p.tvl_usd * 0.0005) / 100) * 100));
}

/**
 * How the position reads against the pool it joins: in a billion-dollar vault a few thousand dollars
 * is one small fish among whales, and in a ten-million-dollar pool the same money is a visible share.
 * The advice that follows changes with it.
 */
function scaleNote(p: SnapshotProtocol, cap: number): string {
  const share = (cap / p.tvl_usd) * 100;
  if (p.tvl_usd >= 1e9) {
    return `In a pool this size your ${usd(cap)} is about ${share.toFixed(4)}% of the book — invisible as a share, so what counts is continuous presence and breadth of use rather than depth in one position.`;
  }
  if (p.tvl_usd >= 1e8) {
    return `Your ${usd(cap)} is roughly ${share.toFixed(3)}% of the pool here — small but not dust, the size tier where consistent weekly interaction visibly separates an account from one-time pass-through capital.`;
  }
  return `Your ${usd(cap)} is about ${share.toFixed(2)}% of the whole protocol — a genuinely visible position, so even one continuous deposit puts the account in the meaningful percentiles of any usage-weighted distribution.`;
}

const usd = (n: number): string => `$${n.toLocaleString('en-US')}`;

/**
 * The farm plan: concrete steps, each with its cost and its time, shaped by the protocol's category.
 * Every step is something a reader can do this week with the snapshot's own figures in mind; none of it
 * is a slogan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const cap = capitalFor(p);
  const cat = p.category ?? '';
  const gas = gasOf(p);
  const steps: FarmStep[] = [];

  steps.push({
    text: `Open the protocol's own app and confirm it matches this snapshot's record: ${usd(p.tvl_usd)} of TVL on ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'} (${p.chains.slice(0, 3).join(', ') || chain}). Read its docs or points page for a live airdrop, points or incentive program before committing anything; a program that exists in writing is worth ten rumoured ones. ${scaleNote(p, cap)}`,
    cost: 'zero beyond an hour of reading',
    time: '30-60 minutes once',
  });

  if (cat === 'Risk Curators' || cat === 'Onchain Capital Allocator') {
    steps.push({
      text: `Deposit ${usd(cap)} into one of the curator's vaults through the underlying lending market it allocates into (the vault's own page names it). Pick the vault with the longest running record rather than the highest quoted APY: incentive weight usually follows the share of vault TVL you carry, not the rate.`,
      cost: `${usd(cap)} of principal, plus gas ${gas} on ${chain}`,
      time: '20 minutes to enter; capital stays locked in position',
    });
    steps.push({
      text: `Add a second, smaller deposit (about ${usd(Math.max(100, Math.round(cap / 4)))}) into a different vault of the same curator two weeks later. Curators typically weight unique-vault participation in any distribution, and two positions across two vaults read as two independent uses of the product.`,
      cost: `${usd(Math.max(100, Math.round(cap / 4)))} more principal, gas ${gas}`,
      time: '15 minutes, once, a fortnight after the first deposit',
    });
  } else if (cat === 'RWA') {
    steps.push({
      text: `Complete the protocol's KYC or accreditation step first, before moving capital: most real-world-asset issuers gate the product behind it, and the account itself is often the farming unit. Register with the wallet you intend to hold the position in.`,
      cost: 'zero; identity documents',
      time: '30-90 minutes plus up to a few days of review',
    });
    steps.push({
      text: `Subscribe for or buy ${usd(cap)} of the protocol's product (its vault share, note or yield token) on ${chain} and hold it in your own wallet, not on any exchange. Where the product offers a choice between a receipt token and a plain balance, take the receipt token: composable positions historically count double in retroactive distributions because they can also be used elsewhere.`,
      cost: `${usd(cap)} principal, gas ${gas}, any management spread in the product's own terms`,
      time: '30 minutes to enter',
    });
  } else if (cat === 'Lending' || cat === 'CDP' || cat === 'Collateral Markets') {
    steps.push({
      text: `Supply ${usd(cap)} of a major asset (ETH, a liquid staking token or a stablecoin the market lists) on ${chain}, then borrow a smaller amount — about a third of the supply — against it. Both sides of the market usually count, and a two-sided position roughly doubles usage for the same locked capital at safe collateral ratios.`,
      cost: `${usd(cap)} principal, gas ${gas}, borrow interest a few per cent a year on the smaller leg`,
      time: '25 minutes to open both sides',
    });
    steps.push({
      text: `Set a health-factor alert above 1.6 and keep the position open continuously rather than entering and exiting. Snapshot-style distributions reward time-weighted balances; a position that never closes accrues every day, and one liquidation erases months of careful farming.`,
      cost: 'attention only; top up collateral if the alert fires',
      time: '5 minutes a week of monitoring',
    });
  } else if (cat === 'Dexs' || cat === 'Basis Trading') {
    steps.push({
      text: `Provide ${usd(cap)} of liquidity in the protocol's highest-TVL pair on ${chain}, in the fee tier or vault the majority of existing liquidity sits in. Splitting across many pools dilutes a small account to nothing; one deep position in the dominant pool maximizes recorded share.`,
      cost: `${usd(cap)} principal in both legs of the pair, gas ${gas}, impermanent-loss risk while open`,
      time: '30 minutes to enter',
    });
    steps.push({
      text: `Route your ordinary swaps through the protocol for the following month rather than an aggregator's default, a few hundred dollars at a time. Volume is a separate axis from liquidity in most retroactive distributions, and real swaps cost little beyond the spread you were paying anyway.`,
      cost: 'spread and gas you would have paid elsewhere, under $30 for the month',
      time: 'a few minutes per swap, several times a month',
    });
  } else if (cat === 'Chain') {
    steps.push({
      text: `Bridge ${usd(cap)} to the chain with its official bridge rather than a third-party one, even if the fee is higher: official-bridge usage is the one action every new chain can measure unambiguously, and it has historically been the core criterion in network distributions.`,
      cost: `${usd(cap)} principal moved, bridge fees and gas ${gas}`,
      time: '30-60 minutes including finality',
    });
    steps.push({
      text: `Use two or three of the chain's own native applications with that capital over the following weeks — its main exchange, its main money market — keeping the balance on-chain rather than withdrawing. Sustained on-chain presence, not the bridge event alone, is what separates a farmer from a passer-by in most allocations.`,
      cost: 'gas ${gas} a week across the weeks',
      time: 'an hour or two spread over a month',
    });
  } else {
    steps.push({
      text: `Take the protocol's core action with ${usd(cap)} on ${chain}: the deposit, mint, stake or purchase that its TVL actually measures. If the product offers several variants, choose the one with the most existing capital rather than the best advertised return — recorded share of the main pool is what a distribution can measure.`,
      cost: `${usd(cap)} principal, gas ${gas}`,
      time: '20-30 minutes once',
    });
    steps.push({
      text: `Repeat a smaller interaction — about ${usd(Math.max(100, Math.round(cap / 5)))} — once a week for a month rather than one large single use. Retroactive programs consistently weight distinct weeks of activity; four small weeks read as a real user, one large day reads as capital passing through.`,
      cost: `${usd(Math.max(100, Math.round(cap / 5)))} per week plus gas`,
      time: '10 minutes a week for four weeks',
    });
  }

  steps.push({
    text: `Cap total exposure to this protocol at money you can lose outright. The position carries smart-contract risk for as long as it is open${cat === 'RWA' ? ', plus issuer and legal-structure risk no audit covers' : ''}, and the token itself may never exist: nothing in this snapshot says one is planned. Size so that a total loss is an acceptable cost of the possibility, not a financial event.`,
    cost: 'nothing, but it decides every other number above',
    time: 'once, before committing capital',
  });

  if (age !== null && age > 540) {
    steps.push({
      text: `Do not taper off early: this protocol has run ${Math.round(age / 30)} months with no token recorded, and long-running pre-token operations are exactly the ones whose eventual distributions reward the whole history of use. Keep the position and the weekly habit in place; the cost of being early is mostly patience.`,
      cost: 'the position already open',
      time: 'continuing',
    });
  }
  return steps.slice(0, 8);
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    peer_ratio: row.model.peer_ratio,
    peer_count: row.model.peer_count,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchSet = new Set(snapshot.watchlist);
  const earlySize = board.filter((r) => !watchSet.has(r.slug)).length;
  return {
    board,
    radar: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      model,
      model_version: MODEL_VERSION,
      watchlist_size: snapshot.watchlist.length,
      board_size: board.length,
      early_size: earlySize,
      live_size: live.length,
      rows: board.map(radarRow),
      live,
    },
  };
}

export function parseSnapshot(text: string): Snapshot {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  if (typeof doc !== 'object' || doc === null) throw new SnapshotError('snapshot is not an object');
  const d = doc as Record<string, unknown>;
  if (typeof d.as_of !== 'string' || typeof d.floor_usd !== 'number') throw new SnapshotError('snapshot is missing as_of or floor_usd');
  if (!Array.isArray(d.protocols) || !Array.isArray(d.watchlist)) throw new SnapshotError('snapshot is missing protocols or watchlist');
  const protocols: SnapshotProtocol[] = (d.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? ''),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: finite(p.tvl_usd, 0),
    change_7d: typeof p.change_7d === 'number' ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: d.as_of,
    source: typeof d.source === 'string' ? d.source : '',
    floor_usd: d.floor_usd,
    protocols,
    watchlist: (d.watchlist as unknown[]).map(String),
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, the gate wants 100..4000`;
  const seen = new Set<string>();
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) {
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!slugs.has(row.slug)) return `slug ${row.slug} is not one of the snapshot's protocols`;
    if (row.rank < 1 || !Number.isInteger(row.rank)) return `row ${row.slug} rank ${row.rank} is not a positive whole number`;
    if (row.implied_value_usd < 1) return `row ${row.slug} implied value is not positive`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} farm steps out of count`;
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${row.slug} holds a farm step of ${t.length} characters`;
    }
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `ranks are not exactly 1..${ranks.length}`;
  const byRank = new Map(board.map((r) => [r.rank, r]));
  for (let i = 1; i < board.length; i++) {
    const prev = byRank.get(i)!;
    const cur = byRank.get(i + 1)!;
    if (cur.implied_value_usd > prev.implied_value_usd) return 'implied value rises as rank ascends';
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is not on the board`;
  if (board.length >= 2 && board.every((r) => r.implied_value_usd === board[0]!.implied_value_usd)) return 'every implied value is the same';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `// written by main.ts: the dashboard's data, the board and the model, as of ${radar.as_of}\nwindow.RADAR = ${JSON.stringify(radar)};\n`;
}
