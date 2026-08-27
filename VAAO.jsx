import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  LineChart, Line, ScatterChart, Scatter, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, ReferenceLine
} from "recharts";
import {
  Shield, Swords, AlertTriangle, CircleHelp, Plus, Upload, Download,
  ChevronLeft, X, TrendingDown, Skull, HeartCrack, Target, Compass,
  FlaskConical, CheckCircle2, XCircle, Info
} from "lucide-react";

/* ============================================================
   VAAO — Viking Adaptive Attack Optimizer
   Decision-support analytics for Castel's Viking battles.
   Local-first, manual-entry, rule-engine + robust statistics.
   No gameplay automation of any kind.
   ============================================================ */

/* ---------------- Fonts ---------------- */
function useFonts() {
  useEffect(() => {
    const id = "vaao-fonts";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap";
    document.head.appendChild(link);
  }, []);
}

/* ---------------- Baseline powers (versioned config) ---------------- */
const BASELINE_VERSION = "v1";
const VIKING_BASELINES = {
  1: 6080, 2: 7840, 3: 10240, 4: 13200, 5: 17180, 6: 22360, 7: 29000,
  8: 37760, 9: 49100, 10: 63780, 11: 82930, 12: 107650, 13: 140030,
  14: 182220, 15: 236360, 16: 307330, 17: 399970, 18: 519120, 19: 675080,
  20: 877680, 21: 1140000, 22: 1480000, 23: 1930000, 24: 2510000, 25: 3260000,
};
const LEVELS = Array.from({ length: 25 }, (_, i) => i + 1);

/* ---------------- Safety policy defaults (configurable) ---------------- */
const DEFAULT_POLICY = {
  minWinProbability: 0.90,
  minDeathsSafeProbability: 0.95, // P(deaths <= 1)
  targetMaxDeaths: 1,
  explorationStepPct: 0.05, // 5% step for lower exploration
  minExplorationStep: 10,
  optimalZoneBandPct: 0.15, // within 15% of min expected wounded
};

/* ---------------- Storage helpers ---------------- */
const BATTLES_KEY = "vaao:battles:v1";
const SETTINGS_KEY = "vaao:settings:v1";

async function loadBattles() {
  try {
    const r = await window.storage.get(BATTLES_KEY, false);
    return r ? JSON.parse(r.value) : [];
  } catch {
    return [];
  }
}
async function saveBattles(battles) {
  try {
    await window.storage.set(BATTLES_KEY, JSON.stringify(battles), false);
    return true;
  } catch {
    return false;
  }
}
async function loadSettings() {
  try {
    const r = await window.storage.get(SETTINGS_KEY, false);
    return r ? { ...DEFAULT_POLICY, ...JSON.parse(r.value) } : { ...DEFAULT_POLICY };
  } catch {
    return { ...DEFAULT_POLICY };
  }
}
async function saveSettings(s) {
  try {
    await window.storage.set(SETTINGS_KEY, JSON.stringify(s), false);
    return true;
  } catch {
    return false;
  }
}

/* ---------------- Utility stats ---------------- */
function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function quantile(arr, q) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return s[base + 1] !== undefined ? s[base] + rest * (s[base + 1] - s[base]) : s[base];
}
function mad(arr) {
  if (!arr.length) return null;
  const m = median(arr);
  return median(arr.map((x) => Math.abs(x - m)));
}
function uid() {
  return "b_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}
function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n).toLocaleString();
}
function fmtPct(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return (n * 100).toFixed(1) + "%";
}
function fmtPower(p) {
  if (p === null || p === undefined) return "—";
  if (p >= 1e6) return (p / 1e6).toFixed(2) + "M";
  if (p >= 1e3) return (p / 1e3).toFixed(2) + "K";
  return String(p);
}

/* ---------------- Validation ---------------- */
function validateBattle(rec) {
  const errors = [];
  if (rec.viking_level < 1 || rec.viking_level > 25) errors.push("viking_level out of range 1-25");
  if (rec.troops_sent === null || rec.troops_sent === undefined || rec.troops_sent <= 0) errors.push("troops_sent must be > 0");
  for (const f of ["deaths", "wounded", "injured", "survivors"]) {
    if (rec[f] !== null && rec[f] !== undefined && rec[f] < 0) errors.push(`${f} cannot be negative`);
  }
  const parts = ["deaths", "wounded", "injured", "survivors"];
  if (parts.every((f) => rec[f] !== null && rec[f] !== undefined)) {
    const sum = rec.deaths + rec.wounded + rec.injured + rec.survivors;
    if (rec.troops_sent && sum !== rec.troops_sent) {
      errors.push(`deaths+wounded+injured+survivors (${sum}) != troops_sent (${rec.troops_sent})`);
    }
  }
  if (typeof rec.victory !== "boolean") errors.push("victory must be true/false");
  return errors;
}

function dataQualityScore(rec, errors) {
  let score = 100;
  score -= errors.length * 25;
  if (rec.actual_enemy_power == null) score -= 5;
  if (rec.enemy_category == null) score -= 5;
  if (rec.notes == null) score -= 0; // optional, no penalty
  if (rec.deaths == null || rec.wounded == null) score -= 20;
  return Math.max(0, Math.min(100, score));
}

/* ---------------- Enemy fingerprinting ---------------- */
function fingerprintOf(rec) {
  const parts = [`L${rec.viking_level}`];
  if (rec.enemy_category) parts.push(`cat:${rec.enemy_category}`);
  if (rec.enemy_composition) parts.push(`comp:${rec.enemy_composition}`);
  if (rec.actual_enemy_power && rec.actual_enemy_troops) {
    const ratio = rec.actual_enemy_power / rec.actual_enemy_troops;
    const bucket = Math.round(ratio / 5) * 5; // cluster into buckets of 5
    parts.push(`ptr:${bucket}`);
  }
  return parts.length > 1 ? parts.join("|") : `L${rec.viking_level}|unknown`;
}

/* ---------------- Recommendation engine ----------------
   Hierarchical: GLOBAL PRIOR -> LEVEL PRIOR -> FINGERPRINT -> CURRENT OBS
   Rule engine + robust stats + adaptive search, no black-box ML.
=================================================================*/
function computeLevelModel(level, allBattles, policy) {
  const current = allBattles.filter((b) => b.viking_level === level && b.source === "current");
  const historical = allBattles.filter((b) => b.viking_level === level && b.source === "historical");

  // group current-server battles by troops_sent (exact tested counts)
  const byTroops = new Map();
  for (const b of current) {
    const key = b.troops_sent;
    if (!byTroops.has(key)) byTroops.set(key, []);
    byTroops.get(key).push(b);
  }

  const candidates = [];
  for (const [troops, recs] of byTroops.entries()) {
    const n = recs.length;
    const wins = recs.filter((r) => r.victory).length;
    const deathsArr = recs.map((r) => r.deaths ?? 0);
    const woundedArr = recs.filter((r) => r.wounded != null).map((r) => r.wounded);
    const qualityAvg = mean(recs.map((r) => r.data_quality_score ?? 100));
    const deathsSafeCount = recs.filter((r) => (r.deaths ?? 0) <= policy.targetMaxDeaths).length;

    // Laplace-smoothed probabilities (avoid false certainty at low n)
    const pWin = (wins + 1) / (n + 2);
    const pDeathsSafe = (deathsSafeCount + 1) / (n + 2);
    const expectedDeaths = mean(deathsArr);
    const expectedWounded = woundedArr.length ? median(woundedArr) : null;
    const woundedLow = woundedArr.length ? quantile(woundedArr, 0.25) : null;
    const woundedHigh = woundedArr.length ? quantile(woundedArr, 0.75) : null;
    const variance = woundedArr.length > 1 ? mad(woundedArr) : 0;

    // confidence: sample-size factor * quality factor * consistency factor
    const sampleFactor = Math.min(1, n / 8);
    const qualityFactor = (qualityAvg ?? 100) / 100;
    const varianceFactor = woundedArr.length > 1 && expectedWounded
      ? Math.max(0.4, 1 - (variance / (expectedWounded || 1)) * 0.5)
      : 0.6;
    const confidence = Math.max(0.05, Math.min(0.99, sampleFactor * 0.55 + qualityFactor * 0.2 + varianceFactor * 0.25));

    const anyDefeat = recs.some((r) => !r.victory);
    const anyHighDeaths = recs.some((r) => (r.deaths ?? 0) > policy.targetMaxDeaths);

    const eligible = pWin >= policy.minWinProbability && pDeathsSafe >= policy.minDeathsSafeProbability;

    let status;
    if (anyDefeat || (anyHighDeaths && pDeathsSafe < policy.minDeathsSafeProbability)) status = "UNSAFE";
    else if (n < 3 || confidence < 0.55) status = "EXPERIMENTAL";
    else if (eligible) status = "RECOMMENDED";
    else status = "UNSAFE";

    candidates.push({
      troops, n, wins, pWin, pDeathsSafe, expectedDeaths, expectedWounded,
      woundedLow, woundedHigh, variance, confidence, eligible, status,
      anyDefeat, anyHighDeaths, qualityAvg,
    });
  }
  candidates.sort((a, b) => a.troops - b.troops);

  // eligible candidates ranked lexicographically: deaths, wounded, troops
  const eligibleCandidates = candidates.filter((c) => c.eligible && c.status !== "UNSAFE");
  const ranked = [...eligibleCandidates].sort((a, b) => {
    if (a.expectedDeaths !== b.expectedDeaths) return (a.expectedDeaths ?? 99) - (b.expectedDeaths ?? 99);
    if (a.expectedWounded !== b.expectedWounded) return (a.expectedWounded ?? Infinity) - (b.expectedWounded ?? Infinity);
    return a.troops - b.troops;
  });

  const bestKnown = ranked[0] || null;
  const safeThreshold = eligibleCandidates.length
    ? Math.min(...eligibleCandidates.map((c) => c.troops))
    : null;
  const minWoundedEligible = eligibleCandidates.length
    ? Math.min(...eligibleCandidates.filter((c) => c.expectedWounded != null).map((c) => c.expectedWounded))
    : null;
  const optimalZone = minWoundedEligible != null
    ? eligibleCandidates.filter((c) => c.expectedWounded != null && c.expectedWounded <= minWoundedEligible * (1 + policy.optimalZoneBandPct))
    : [];

  const maxUnsafeTroops = candidates.filter((c) => c.status === "UNSAFE").length
    ? Math.max(...candidates.filter((c) => c.status === "UNSAFE").map((c) => c.troops))
    : null;

  // ---- Next recommendation logic (adaptive search) ----
  let recommendation = null;

  if (candidates.length === 0) {
    // No current-server data at all for this level.
    const scaled = estimateFromNeighborLevel(level, allBattles, policy);
    recommendation = scaled
      ? {
          troops: scaled.troops, status: "EXPERIMENTAL", source: "cross-level-heuristic",
          reason: `No current-server battles at Viking ${level} yet. Estimated by scaling ${scaled.fromLevel}'s best known troop count (${fmtNum(scaled.baseTroops)}) by the baseline power ratio (${fmtPower(VIKING_BASELINES[level])} / ${fmtPower(VIKING_BASELINES[scaled.fromLevel])}). This is an unverified starting point, not a prediction.`,
          confidence: 0.15,
        }
      : {
          troops: null, status: "INSUFFICIENT DATA", source: "none",
          reason: `No current-server battles at Viking ${level} and no nearby level to scale from. Enter an initial exploratory attack to begin learning. Baseline declared power is ${fmtPower(VIKING_BASELINES[level])} (reference only, not ground truth).`,
          confidence: 0,
        };
  } else if (bestKnown) {
    // We have a safe eligible candidate. Decide: recommend it, or push exploration lower.
    const step = Math.max(policy.minExplorationStep, Math.round(bestKnown.troops * policy.explorationStepPct));
    const lowerBound = maxUnsafeTroops ? maxUnsafeTroops + 1 : 1;
    const exploreTarget = Math.max(lowerBound, bestKnown.troops - step);
    const alreadyTestedLower = candidates.some((c) => c.troops === exploreTarget);
    const roomToExplore = exploreTarget < bestKnown.troops && !alreadyTestedLower && bestKnown.confidence >= 0.5;

    recommendation = {
      troops: bestKnown.troops,
      status: bestKnown.status,
      source: "current-server",
      reason: `${fmtNum(bestKnown.troops)} troops is the best known safe attack: P(win)=${fmtPct(bestKnown.pWin)}, P(deaths≤${policy.targetMaxDeaths})=${fmtPct(bestKnown.pDeathsSafe)}, median wounded ${fmtNum(bestKnown.expectedWounded)} across ${bestKnown.n} observation${bestKnown.n === 1 ? "" : "s"}.${safeThreshold != null && safeThreshold < bestKnown.troops ? ` Safety threshold is ${fmtNum(safeThreshold)}; this attack sits above it to minimize wounded.` : ""}`,
      confidence: bestKnown.confidence,
      nextExploration: roomToExplore
        ? { troops: exploreTarget, reason: `Explore ${fmtNum(exploreTarget)} to test whether wounded can drop further while staying above the unsafe boundary${maxUnsafeTroops ? ` (${fmtNum(maxUnsafeTroops)})` : ""}.` }
        : null,
    };
  } else {
    // Tested, but nothing eligible yet — everything failed safety. Search upward.
    const maxTested = Math.max(...candidates.map((c) => c.troops));
    const step = Math.max(policy.minExplorationStep, Math.round(maxTested * policy.explorationStepPct * 2));
    recommendation = {
      troops: maxTested + step,
      status: "EXPERIMENTAL",
      source: "upward-search",
      reason: `All ${candidates.length} tested troop count${candidates.length === 1 ? "" : "s"} at Viking ${level} failed the safety policy (P(deaths≤${policy.targetMaxDeaths})≥${fmtPct(policy.minDeathsSafeProbability)} or P(win)≥${fmtPct(policy.minWinProbability)}). Raising the search boundary above the highest tested count (${fmtNum(maxTested)}).`,
      confidence: 0.2,
    };
  }

  return {
    level, current, historical, candidates, eligibleCandidates, bestKnown,
    safeThreshold, optimalZone, maxUnsafeTroops, recommendation,
    currentEstimatedPower: estimateCurrentPower(level, allBattles),
  };
}

function estimateFromNeighborLevel(level, allBattles, policy) {
  for (let d = 1; d <= 24; d++) {
    for (const cand of [level - d, level + d]) {
      if (cand < 1 || cand > 25) continue;
      const model = computeLevelModelLite(cand, allBattles, policy);
      if (model && model.bestTroops) {
        return {
          fromLevel: cand,
          baseTroops: model.bestTroops,
          troops: Math.round(model.bestTroops * (VIKING_BASELINES[level] / VIKING_BASELINES[cand])),
        };
      }
    }
  }
  return null;
}
// lightweight recursive-safe helper (avoids full recompute/recursion loops)
function computeLevelModelLite(level, allBattles, policy) {
  const current = allBattles.filter((b) => b.viking_level === level && b.source === "current");
  if (!current.length) return null;
  const byTroops = new Map();
  for (const b of current) {
    if (!byTroops.has(b.troops_sent)) byTroops.set(b.troops_sent, []);
    byTroops.get(b.troops_sent).push(b);
  }
  let best = null;
  for (const [troops, recs] of byTroops.entries()) {
    const n = recs.length;
    const wins = recs.filter((r) => r.victory).length;
    const pWin = (wins + 1) / (n + 2);
    const deathsSafe = recs.filter((r) => (r.deaths ?? 0) <= policy.targetMaxDeaths).length;
    const pDeathsSafe = (deathsSafe + 1) / (n + 2);
    if (pWin >= policy.minWinProbability && pDeathsSafe >= policy.minDeathsSafeProbability && !recs.some(r => !r.victory)) {
      if (!best || troops < best) best = troops;
    }
  }
  return best ? { bestTroops: best } : null;
}

function estimateCurrentPower(level, allBattles) {
  const withPower = allBattles.filter((b) => b.viking_level === level && b.source === "current" && b.actual_enemy_power != null);
  if (!withPower.length) return null;
  return median(withPower.map((b) => b.actual_enemy_power));
}

/* ---------------- Overall status badge ---------------- */
function statusColor(status) {
  switch (status) {
    case "RECOMMENDED": return { bg: "bg-emerald-900/40", text: "text-emerald-300", ring: "ring-emerald-600/40", dot: "bg-emerald-400" };
    case "EXPERIMENTAL": return { bg: "bg-amber-900/40", text: "text-amber-300", ring: "ring-amber-600/40", dot: "bg-amber-400" };
    case "UNSAFE": return { bg: "bg-rose-900/40", text: "text-rose-300", ring: "ring-rose-600/40", dot: "bg-rose-400" };
    default: return { bg: "bg-slate-800/60", text: "text-slate-400", ring: "ring-slate-600/40", dot: "bg-slate-500" };
  }
}
function StatusBadge({ status }) {
  const c = statusColor(status);
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[11px] font-semibold tracking-wide uppercase ${c.bg} ${c.text} ring-1 ${c.ring}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
      {status === "INSUFFICIENT DATA" ? "No Data" : status}
    </span>
  );
}

/* ============================================================
   ROOT APP
   ============================================================ */
export default function VAAO() {
  useFonts();
  const [battles, setBattles] = useState([]);
  const [policy, setPolicy] = useState(DEFAULT_POLICY);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState({ name: "overview" }); // overview | level | import
  const [toast, setToast] = useState(null);

  useEffect(() => {
    (async () => {
      const [b, s] = await Promise.all([loadBattles(), loadSettings()]);
      setBattles(b);
      setPolicy(s);
      setLoading(false);
    })();
  }, []);

  const showToast = useCallback((msg, kind = "info") => {
    setToast({ msg, kind, id: Date.now() });
    setTimeout(() => setToast((t) => (t && t.msg === msg ? null : t)), 3200);
  }, []);

  const persistBattles = useCallback(async (next) => {
    setBattles(next);
    const ok = await saveBattles(next);
    if (!ok) showToast("Storage error — changes may not persist.", "error");
  }, [showToast]);

  const addBattle = useCallback(async (rec) => {
    const errors = validateBattle(rec);
    const withMeta = {
      ...rec,
      id: uid(),
      data_quality_score: dataQualityScore(rec, errors),
      validation_errors: errors,
      is_anomaly: errors.length > 0,
      enemy_fingerprint: fingerprintOf(rec),
      model_version: BASELINE_VERSION,
    };
    const next = [...battles, withMeta];
    await persistBattles(next);
    showToast(errors.length ? `Battle saved with ${errors.length} flagged issue(s).` : "Battle saved.", errors.length ? "warn" : "success");
    return withMeta;
  }, [battles, persistBattles, showToast]);

  const importBattles = useCallback(async (records, source) => {
    const prepared = records.map((r) => {
      const rec = { ...r, source: source || r.source || "historical", server_id: r.server_id || "imported" };
      const errors = validateBattle(rec);
      return {
        ...rec,
        id: rec.id || uid(),
        timestamp: rec.timestamp || new Date().toISOString(),
        data_quality_score: dataQualityScore(rec, errors),
        validation_errors: errors,
        is_anomaly: errors.length > 0,
        enemy_fingerprint: fingerprintOf(rec),
        model_version: BASELINE_VERSION,
      };
    });
    const existingIds = new Set(battles.map((b) => b.id));
    const deduped = prepared.filter((p) => !existingIds.has(p.id));
    const next = [...battles, ...deduped];
    await persistBattles(next);
    showToast(`Imported ${deduped.length} record(s)${prepared.length - deduped.length ? `, skipped ${prepared.length - deduped.length} duplicate ID(s)` : ""}.`, "success");
  }, [battles, persistBattles, showToast]);

  const levelModels = useMemo(() => {
    const map = {};
    for (const lvl of LEVELS) map[lvl] = computeLevelModel(lvl, battles, policy);
    return map;
  }, [battles, policy]);

  const totalCurrent = battles.filter((b) => b.source === "current").length;

  if (loading) {
    return (
      <div className="min-h-screen bg-[#10141C] flex items-center justify-center">
        <div className="text-slate-400 font-mono text-sm tracking-widest animate-pulse">LOADING VAAO…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#10141C] text-[#E8E6E0]" style={{ fontFamily: "Inter, sans-serif" }}>
      <style>{`
        .font-display { font-family: 'Bebas Neue', sans-serif; letter-spacing: 0.04em; }
        .font-mono { font-family: 'JetBrains Mono', monospace; }
        ::-webkit-scrollbar { width: 8px; height: 8px; }
        ::-webkit-scrollbar-track { background: #10141C; }
        ::-webkit-scrollbar-thumb { background: #2A3242; border-radius: 4px; }
        @media (prefers-reduced-motion: reduce) { * { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; } }
      `}</style>

      <Header
        totalCurrent={totalCurrent}
        view={view}
        setView={setView}
      />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pb-24 pt-6">
        {totalCurrent === 0 && view.name === "overview" && (
          <FirstRunBanner />
        )}

        {view.name === "overview" && (
          <Overview levelModels={levelModels} onOpenLevel={(lvl) => setView({ name: "level", level: lvl })} />
        )}

        {view.name === "level" && (
          <LevelDetail
            level={view.level}
            model={levelModels[view.level]}
            policy={policy}
            onBack={() => setView({ name: "overview" })}
            onAddBattle={addBattle}
            allBattles={battles.filter((b) => b.viking_level === view.level)}
          />
        )}

        {view.name === "import" && (
          <ImportExportView
            battles={battles}
            onImport={importBattles}
            onBack={() => setView({ name: "overview" })}
          />
        )}

        {view.name === "settings" && (
          <SettingsView
            policy={policy}
            onSave={async (p) => { setPolicy(p); await saveSettings(p); showToast("Safety policy updated."); }}
            onBack={() => setView({ name: "overview" })}
          />
        )}
      </main>

      {toast && (
        <div className={`fixed bottom-5 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-md text-sm font-medium shadow-lg ring-1
          ${toast.kind === "error" ? "bg-rose-950 text-rose-200 ring-rose-700" :
            toast.kind === "warn" ? "bg-amber-950 text-amber-200 ring-amber-700" :
            "bg-[#1B2130] text-slate-200 ring-[#3A4356]"}`}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}

/* ---------------- Header ---------------- */
function Header({ totalCurrent, view, setView }) {
  return (
    <header className="sticky top-0 z-20 bg-[#10141C]/95 backdrop-blur border-b border-[#232B3A]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
        <button onClick={() => setView({ name: "overview" })} className="flex items-center gap-2.5 group">
          <div className="w-8 h-8 rounded-sm bg-gradient-to-br from-[#C6923C] to-[#8a5f22] flex items-center justify-center shadow-inner">
            <Compass size={17} className="text-[#10141C]" strokeWidth={2.5} />
          </div>
          <div className="text-left">
            <div className="font-display text-xl leading-none tracking-wider">VAAO</div>
            <div className="text-[10px] text-slate-500 font-mono leading-none mt-0.5">VIKING ADAPTIVE ATTACK OPTIMIZER</div>
          </div>
        </button>
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 font-mono mr-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            {totalCurrent} current-server battle{totalCurrent === 1 ? "" : "s"}
          </div>
          <NavButton active={view.name === "import"} onClick={() => setView({ name: "import" })} icon={Upload} label="Import/Export" />
          <NavButton active={view.name === "settings"} onClick={() => setView({ name: "settings" })} icon={Shield} label="Policy" />
        </div>
      </div>
    </header>
  );
}
function NavButton({ active, onClick, icon: Icon, label }) {
  return (
    <button onClick={onClick} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm text-xs font-medium transition-colors
      ${active ? "bg-[#232B3A] text-[#C6923C]" : "text-slate-400 hover:text-slate-200 hover:bg-[#1B2130]"}`}>
      <Icon size={14} />
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

function FirstRunBanner() {
  return (
    <div className="mb-6 rounded-md border border-[#3A4356] bg-[#161B26] px-5 py-4 flex items-start gap-3">
      <Info size={18} className="text-[#C6923C] mt-0.5 shrink-0" />
      <div className="text-sm text-slate-300 leading-relaxed">
        <span className="font-semibold text-slate-100">VAAO is ready.</span> Viking 1–25 configured. Current-server battles: 0.
        Enter your first Viking report to begin learning — open any level tile below and log a battle.
      </div>
    </div>
  );
}

/* ============================================================
   OVERVIEW — Viking 1–25 grid
   ============================================================ */
function Overview({ levelModels, onOpenLevel }) {
  return (
    <div>
      <div className="mb-5 flex items-baseline justify-between">
        <h1 className="font-display text-3xl tracking-wide text-slate-100">The Longhall</h1>
        <div className="text-xs text-slate-500 font-mono">25 levels · baseline set {BASELINE_VERSION}</div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {LEVELS.map((lvl) => (
          <LevelTile key={lvl} level={lvl} model={levelModels[lvl]} onOpen={() => onOpenLevel(lvl)} />
        ))}
      </div>
    </div>
  );
}

function LevelTile({ level, model, onOpen }) {
  const status = model.recommendation?.status || "INSUFFICIENT DATA";
  const c = statusColor(status);
  const samples = model.current.length;
  return (
    <button onClick={onOpen} className={`text-left rounded-md bg-[#161B26] border border-[#232B3A] hover:border-[#3A4356] p-3.5 transition-colors relative overflow-hidden group`}>
      <div className="absolute -right-3 -top-3 font-display text-[64px] leading-none text-[#1D2432] group-hover:text-[#212940] transition-colors select-none">{level}</div>
      <div className="relative">
        <div className="flex items-center justify-between mb-2">
          <span className="font-display text-2xl text-slate-100">V{level}</span>
          <span className={`w-2 h-2 rounded-full ${c.dot}`} />
        </div>
        <div className="text-[11px] font-mono text-slate-500 mb-2">{fmtPower(VIKING_BASELINES[level])} baseline</div>
        <div className="text-[11px] text-slate-400 mb-1">{samples} sample{samples === 1 ? "" : "s"}</div>
        {model.recommendation?.troops != null ? (
          <div className="font-mono text-sm text-slate-200">{fmtNum(model.recommendation.troops)} <span className="text-slate-500 text-[10px]">troops</span></div>
        ) : (
          <div className="text-[11px] text-slate-600 italic">no recommendation</div>
        )}
      </div>
    </button>
  );
}

/* ============================================================
   LEVEL DETAIL
   ============================================================ */
function LevelDetail({ level, model, policy, onBack, onAddBattle, allBattles }) {
  const [tab, setTab] = useState("recommend"); // recommend | entry | history | charts
  const rec = model.recommendation;
  const status = rec?.status || "INSUFFICIENT DATA";

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1 text-sm text-slate-400 hover:text-slate-200 mb-4">
        <ChevronLeft size={16} /> All levels
      </button>

      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <div className="font-display text-4xl text-slate-100 leading-none">Viking {level}</div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            baseline {fmtPower(VIKING_BASELINES[level])}
            {model.currentEstimatedPower != null && <> · current-server est. {fmtPower(model.currentEstimatedPower)}</>}
          </div>
        </div>
        <StatusBadge status={status} />
      </div>

      <div className="flex gap-1 mb-5 border-b border-[#232B3A]">
        {[
          ["recommend", "Recommendation", Target],
          ["entry", "Log Battle", Plus],
          ["history", "History", Swords],
          ["charts", "Charts", TrendingDown],
        ].map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors
              ${tab === key ? "border-[#C6923C] text-slate-100" : "border-transparent text-slate-500 hover:text-slate-300"}`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {tab === "recommend" && <RecommendationPanel level={level} model={model} policy={policy} />}
      {tab === "entry" && <BattleEntryForm level={level} model={model} onSubmit={onAddBattle} onDone={() => setTab("history")} />}
      {tab === "history" && <HistoryTable battles={allBattles} />}
      {tab === "charts" && <ChartsPanel battles={allBattles.filter((b) => b.source === "current")} />}
    </div>
  );
}

/* ---------------- Recommendation panel + signature gauge ---------------- */
function RecommendationPanel({ level, model, policy }) {
  const rec = model.recommendation;
  const c = statusColor(rec?.status);

  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 space-y-4">
        <div className={`rounded-md border p-5 bg-[#161B26] ${rec?.status === "UNSAFE" ? "border-rose-900/60" : "border-[#232B3A]"}`}>
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-500 font-mono mb-1">
            {rec?.source === "cross-level-heuristic" || rec?.source === "upward-search" ? <FlaskConical size={13} /> : <Target size={13} />}
            Recommended Attack
          </div>
          <div className="flex items-baseline gap-3 mb-3">
            <div className="font-display text-6xl text-slate-100 leading-none">
              {rec?.troops != null ? fmtNum(rec.troops) : "—"}
            </div>
            <div className="text-sm text-slate-500">troops</div>
            <StatusBadge status={rec?.status || "INSUFFICIENT DATA"} />
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">{rec?.reason}</p>
          {rec?.confidence != null && rec.troops != null && (
            <div className="mt-3 flex items-center gap-2">
              <div className="text-xs text-slate-500 font-mono">confidence</div>
              <div className="flex-1 max-w-[160px] h-1.5 rounded-full bg-[#232B3A] overflow-hidden">
                <div className="h-full bg-[#C6923C]" style={{ width: `${Math.round(rec.confidence * 100)}%` }} />
              </div>
              <div className="text-xs font-mono text-slate-400">{fmtPct(rec.confidence)}</div>
            </div>
          )}
          {rec?.nextExploration && (
            <div className="mt-4 pt-4 border-t border-[#232B3A] flex items-start gap-2.5">
              <FlaskConical size={16} className="text-amber-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-amber-300 uppercase tracking-wide">Next exploration: {fmtNum(rec.nextExploration.troops)}</div>
                <div className="text-xs text-slate-500 mt-0.5">{rec.nextExploration.reason}</div>
              </div>
            </div>
          )}
        </div>

        <TroopGauge model={model} policy={policy} />

        {model.candidates.length > 0 && (
          <div className="rounded-md border border-[#232B3A] bg-[#161B26] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#232B3A] text-xs uppercase tracking-wide text-slate-500 font-mono">Tested troop counts</div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase text-slate-500 font-mono">
                    <th className="px-4 py-2">Troops</th>
                    <th className="px-4 py-2">n</th>
                    <th className="px-4 py-2">P(win)</th>
                    <th className="px-4 py-2">P(deaths≤{policy.targetMaxDeaths})</th>
                    <th className="px-4 py-2">Wounded (med)</th>
                    <th className="px-4 py-2">Confidence</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {model.candidates.map((cand) => (
                    <tr key={cand.troops} className="border-t border-[#1D2432]">
                      <td className="px-4 py-2 font-mono text-slate-200">{fmtNum(cand.troops)}</td>
                      <td className="px-4 py-2 font-mono text-slate-500">{cand.n}</td>
                      <td className="px-4 py-2 font-mono text-slate-400">{fmtPct(cand.pWin)}</td>
                      <td className="px-4 py-2 font-mono text-slate-400">{fmtPct(cand.pDeathsSafe)}</td>
                      <td className="px-4 py-2 font-mono text-slate-400">{fmtNum(cand.expectedWounded)}</td>
                      <td className="px-4 py-2 font-mono text-slate-400">{fmtPct(cand.confidence)}</td>
                      <td className="px-4 py-2"><StatusBadge status={cand.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <InfoCard label="Safe Threshold" value={model.safeThreshold != null ? fmtNum(model.safeThreshold) : "—"}
          sub="Lowest troop count meeting the safety policy" icon={Shield} />
        <InfoCard label="Optimal Zone" value={model.optimalZone.length ? `${fmtNum(Math.min(...model.optimalZone.map(c=>c.troops)))}–${fmtNum(Math.max(...model.optimalZone.map(c=>c.troops)))}` : "—"}
          sub="Region minimizing wounded within safety" icon={Target} />
        <InfoCard label="Best Known" value={model.bestKnown ? fmtNum(model.bestKnown.troops) : "—"}
          sub={model.bestKnown ? `${fmtNum(model.bestKnown.expectedWounded)} median wounded` : "No eligible observation yet"} icon={CheckCircle2} />
        <InfoCard label="Samples" value={String(model.current.length)}
          sub={`${model.historical.length} historical (priors only)`} icon={Swords} />
      </div>
    </div>
  );
}

function InfoCard({ label, value, sub, icon: Icon }) {
  return (
    <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-500 font-mono mb-1.5">
        <Icon size={12} /> {label}
      </div>
      <div className="font-mono text-2xl text-slate-100">{value}</div>
      <div className="text-xs text-slate-500 mt-0.5">{sub}</div>
    </div>
  );
}

/* Signature element: the Longship Gauge — a horizontal rigging-tension bar
   showing unsafe / safe-threshold / optimal-zone / best-known troop ranges. */
function TroopGauge({ model, policy }) {
  const tested = model.candidates;
  if (!tested.length) {
    return (
      <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-5">
        <div className="text-[11px] uppercase tracking-wide text-slate-500 font-mono mb-3">Attack Range Gauge</div>
        <div className="text-sm text-slate-600 italic">No tested troop counts yet — the gauge fills in as battles are logged.</div>
      </div>
    );
  }
  const min = Math.min(...tested.map((c) => c.troops));
  const max = Math.max(...tested.map((c) => c.troops));
  const span = Math.max(1, max - min);
  const pad = Math.max(10, Math.round(span * 0.1));
  const lo = Math.max(1, min - pad);
  const hi = max + pad;
  const pctOf = (t) => ((t - lo) / (hi - lo)) * 100;

  return (
    <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-5">
      <div className="text-[11px] uppercase tracking-wide text-slate-500 font-mono mb-4">Attack Range Gauge</div>
      <div className="relative h-10 rounded-sm bg-[#0D1017] overflow-hidden">
        {model.optimalZone.length > 0 && (
          <div className="absolute top-0 bottom-0 bg-[#C6923C]/25 border-x border-[#C6923C]/50"
            style={{
              left: `${pctOf(Math.min(...model.optimalZone.map(c => c.troops)))}%`,
              width: `${pctOf(Math.max(...model.optimalZone.map(c => c.troops))) - pctOf(Math.min(...model.optimalZone.map(c => c.troops)))}%`,
            }} />
        )}
        {tested.map((cand) => {
          const c = statusColor(cand.status);
          return (
            <div key={cand.troops} title={`${cand.troops} troops · ${cand.status}`}
              className={`absolute top-1.5 bottom-1.5 w-1 rounded-full ${c.dot}`}
              style={{ left: `calc(${pctOf(cand.troops)}% - 2px)` }} />
          );
        })}
        {model.safeThreshold != null && (
          <div className="absolute top-0 bottom-0 w-px bg-emerald-400/70" style={{ left: `${pctOf(model.safeThreshold)}%` }} />
        )}
        {model.bestKnown && (
          <div className="absolute -top-1 w-2 h-2 rotate-45 bg-[#C6923C]" style={{ left: `calc(${pctOf(model.bestKnown.troops)}% - 4px)` }} />
        )}
      </div>
      <div className="flex justify-between text-[10px] font-mono text-slate-600 mt-1.5">
        <span>{fmtNum(lo)}</span>
        <span>{fmtNum(hi)}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[11px] text-slate-500">
        <Legend dot="bg-rose-400" label="Unsafe" />
        <Legend dot="bg-amber-400" label="Experimental" />
        <Legend dot="bg-emerald-400" label="Recommended" />
        <span className="flex items-center gap-1.5"><span className="w-2 h-2 rotate-45 bg-[#C6923C] inline-block" /> Best known</span>
        <span className="flex items-center gap-1.5"><span className="w-px h-3 bg-emerald-400/70 inline-block" /> Safe threshold</span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-[#C6923C]/25 border border-[#C6923C]/50 inline-block" /> Optimal zone</span>
      </div>
    </div>
  );
}
function Legend({ dot, label }) {
  return <span className="flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${dot} inline-block`} /> {label}</span>;
}

/* ============================================================
   BATTLE ENTRY FORM
   ============================================================ */
const EMPTY_FORM = {
  troops_sent: "", deaths: "", wounded: "", injured: "", survivors: "",
  victory: "", actual_enemy_power: "", actual_enemy_troops: "",
  enemy_category: "", enemy_composition: "", enemy_order: "",
  troop_type: "", own_power: "", notes: "",
};

function BattleEntryForm({ level, model, onSubmit, onDone }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState([]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const num = (v) => (v === "" ? null : Number(v));
    const rec = {
      timestamp: new Date().toISOString(),
      source: "current",
      server_id: "primary",
      viking_level: level,
      troops_sent: num(form.troops_sent),
      deaths: num(form.deaths),
      wounded: num(form.wounded),
      injured: num(form.injured),
      survivors: num(form.survivors),
      victory: form.victory === "true",
      actual_enemy_power: num(form.actual_enemy_power),
      actual_enemy_troops: num(form.actual_enemy_troops),
      enemy_category: form.enemy_category || null,
      enemy_composition: form.enemy_composition || null,
      enemy_order: form.enemy_order || null,
      troop_type: form.troop_type || null,
      own_power: num(form.own_power),
      notes: form.notes || null,
      game_declared_power: VIKING_BASELINES[level],
      predicted_troops: model.recommendation?.troops ?? null,
      predicted_win_probability: model.bestKnown?.pWin ?? null,
      predicted_death_risk: model.bestKnown ? 1 - model.bestKnown.pDeathsSafe : null,
      predicted_wounded_low: model.bestKnown?.woundedLow ?? null,
      predicted_wounded_expected: model.bestKnown?.expectedWounded ?? null,
      predicted_wounded_high: model.bestKnown?.woundedHigh ?? null,
      prediction_confidence: model.recommendation?.confidence ?? null,
      recommendation_version: BASELINE_VERSION,
    };
    const errs = validateBattle(rec);
    setErrors(errs);
    await onSubmit(rec);
    setForm(EMPTY_FORM);
    onDone();
  };

  return (
    <form onSubmit={submit} className="max-w-2xl">
      {model.recommendation?.troops != null && (
        <div className="mb-4 text-xs text-slate-500 bg-[#161B26] border border-[#232B3A] rounded-md px-3.5 py-2.5">
          Current recommendation: <span className="font-mono text-slate-300">{fmtNum(model.recommendation.troops)} troops</span> — this snapshot will be attached to the record you save.
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3.5">
        <Field label="Troops sent *" required>
          <input type="number" min="1" required value={form.troops_sent} onChange={set("troops_sent")} className={inputCls} />
        </Field>
        <Field label="Result *" required>
          <select required value={form.victory} onChange={set("victory")} className={inputCls}>
            <option value="" disabled>Select…</option>
            <option value="true">Victory</option>
            <option value="false">Defeat</option>
          </select>
        </Field>
        <Field label="Deaths"><input type="number" min="0" value={form.deaths} onChange={set("deaths")} className={inputCls} /></Field>
        <Field label="Wounded"><input type="number" min="0" value={form.wounded} onChange={set("wounded")} className={inputCls} /></Field>
        <Field label="Injured"><input type="number" min="0" value={form.injured} onChange={set("injured")} className={inputCls} /></Field>
        <Field label="Survivors"><input type="number" min="0" value={form.survivors} onChange={set("survivors")} className={inputCls} /></Field>
        <Field label="Enemy power"><input type="number" min="0" value={form.actual_enemy_power} onChange={set("actual_enemy_power")} className={inputCls} /></Field>
        <Field label="Enemy troops"><input type="number" min="0" value={form.actual_enemy_troops} onChange={set("actual_enemy_troops")} className={inputCls} /></Field>
        <Field label="Enemy category"><input value={form.enemy_category} onChange={set("enemy_category")} className={inputCls} placeholder="e.g. archer camp" /></Field>
        <Field label="Composition / preset"><input value={form.enemy_composition} onChange={set("enemy_composition")} className={inputCls} placeholder="e.g. preset B" /></Field>
        <Field label="Troop type sent"><input value={form.troop_type} onChange={set("troop_type")} className={inputCls} /></Field>
        <Field label="Own power"><input type="number" min="0" value={form.own_power} onChange={set("own_power")} className={inputCls} /></Field>
      </div>
      <Field label="Notes" className="mt-3.5">
        <textarea value={form.notes} onChange={set("notes")} className={inputCls + " min-h-[70px]"} placeholder="Anything unusual about this battle…" />
      </Field>
      {errors.length > 0 && (
        <div className="mt-3.5 text-xs text-amber-300 bg-amber-950/40 border border-amber-800/50 rounded-md px-3.5 py-2.5">
          <div className="font-semibold mb-1 flex items-center gap-1.5"><AlertTriangle size={13} /> Flagged (record will still be saved):</div>
          <ul className="list-disc list-inside space-y-0.5">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      <button type="submit" className="mt-5 px-5 py-2.5 rounded-sm bg-[#C6923C] hover:bg-[#d9a441] text-[#10141C] font-semibold text-sm transition-colors">
        Save Battle Record
      </button>
    </form>
  );
}
const inputCls = "w-full bg-[#0D1017] border border-[#2A3242] rounded-sm px-3 py-2 text-sm text-slate-200 focus:outline-none focus:ring-1 focus:ring-[#C6923C] focus:border-[#C6923C] placeholder:text-slate-600";
function Field({ label, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <div className="text-[11px] text-slate-500 mb-1">{label}</div>
      {children}
    </label>
  );
}

/* ============================================================
   HISTORY TABLE
   ============================================================ */
function HistoryTable({ battles }) {
  const sorted = [...battles].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  if (!sorted.length) return <div className="text-sm text-slate-600 italic">No battles logged for this level yet.</div>;
  return (
    <div className="rounded-md border border-[#232B3A] bg-[#161B26] overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase text-slate-500 font-mono">
            <th className="px-4 py-2.5">Date</th>
            <th className="px-4 py-2.5">Source</th>
            <th className="px-4 py-2.5">Fingerprint</th>
            <th className="px-4 py-2.5">Troops</th>
            <th className="px-4 py-2.5">Result</th>
            <th className="px-4 py-2.5">Deaths</th>
            <th className="px-4 py-2.5">Wounded</th>
            <th className="px-4 py-2.5">Predicted</th>
            <th className="px-4 py-2.5">Quality</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((b) => (
            <tr key={b.id} className={`border-t border-[#1D2432] ${b.is_anomaly ? "bg-amber-950/10" : ""}`}>
              <td className="px-4 py-2.5 font-mono text-slate-400 text-xs">{new Date(b.timestamp).toLocaleDateString()}</td>
              <td className="px-4 py-2.5 text-xs">
                <span className={`px-1.5 py-0.5 rounded-sm ${b.source === "current" ? "bg-[#232B3A] text-slate-300" : "bg-[#1D2432] text-slate-500"}`}>{b.source}</span>
              </td>
              <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{b.enemy_fingerprint}</td>
              <td className="px-4 py-2.5 font-mono text-slate-200">{fmtNum(b.troops_sent)}</td>
              <td className="px-4 py-2.5">
                {b.victory ? <span className="text-emerald-400 flex items-center gap-1"><CheckCircle2 size={13}/> Win</span> : <span className="text-rose-400 flex items-center gap-1"><XCircle size={13}/> Loss</span>}
              </td>
              <td className="px-4 py-2.5 font-mono text-slate-400">{b.deaths ?? "—"}</td>
              <td className="px-4 py-2.5 font-mono text-slate-400">{b.wounded ?? "—"}</td>
              <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                {b.predicted_wounded_expected != null ? `${fmtNum(b.predicted_wounded_low)}–${fmtNum(b.predicted_wounded_high)}` : "—"}
              </td>
              <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{b.data_quality_score}{b.is_anomaly && <AlertTriangle size={11} className="inline ml-1 text-amber-400" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================
   CHARTS
   ============================================================ */
function ChartsPanel({ battles }) {
  if (!battles.length) return <div className="text-sm text-slate-600 italic">No current-server battles to chart yet.</div>;
  const woundedData = battles.filter((b) => b.wounded != null).map((b) => ({ troops: b.troops_sent, wounded: b.wounded, victory: b.victory }));
  const deathsData = battles.filter((b) => b.deaths != null).map((b) => ({ troops: b.troops_sent, deaths: b.deaths, victory: b.victory }));

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <ChartCard title="Wounded vs Troops Sent">
        <ResponsiveContainer width="100%" height={240}>
          <ScatterChart margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
            <CartesianGrid stroke="#1D2432" />
            <XAxis dataKey="troops" type="number" name="Troops" tick={{ fill: "#64748B", fontSize: 11 }} />
            <YAxis dataKey="wounded" type="number" name="Wounded" tick={{ fill: "#64748B", fontSize: 11 }} />
            <Tooltip contentStyle={{ background: "#161B26", border: "1px solid #2A3242", fontSize: 12 }} />
            <Scatter data={woundedData}>
              {woundedData.map((d, i) => <Cell key={i} fill={d.victory ? "#C6923C" : "#E11D48"} />)}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </ChartCard>
      <ChartCard title="Deaths vs Troops Sent">
        <ResponsiveContainer width="100%" height={240}>
          <ScatterChart margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
            <CartesianGrid stroke="#1D2432" />
            <XAxis dataKey="troops" type="number" name="Troops" tick={{ fill: "#64748B", fontSize: 11 }} />
            <YAxis dataKey="deaths" type="number" name="Deaths" tick={{ fill: "#64748B", fontSize: 11 }} />
            <ReferenceLine y={1} stroke="#475569" strokeDasharray="3 3" />
            <Tooltip contentStyle={{ background: "#161B26", border: "1px solid #2A3242", fontSize: 12 }} />
            <Scatter data={deathsData}>
              {deathsData.map((d, i) => <Cell key={i} fill={d.deaths > 1 ? "#E11D48" : "#34D399"} />)}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
function ChartCard({ title, children }) {
  return (
    <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-4">
      <div className="text-[11px] uppercase tracking-wide text-slate-500 font-mono mb-2">{title}</div>
      {children}
    </div>
  );
}

/* ============================================================
   IMPORT / EXPORT
   ============================================================ */
function ImportExportView({ battles, onImport, onBack }) {
  const [text, setText] = useState("");
  const [format, setFormat] = useState("json");
  const [source, setSource] = useState("historical");
  const [error, setError] = useState("");

  const handleImport = () => {
    setError("");
    try {
      let records = [];
      if (format === "json") {
        const parsed = JSON.parse(text);
        records = Array.isArray(parsed) ? parsed : [parsed];
      } else {
        records = parseCSV(text);
      }
      onImport(records, source);
      setText("");
    } catch (e) {
      setError("Could not parse input: " + e.message);
    }
  };

  const exportJSON = () => downloadFile(JSON.stringify(battles, null, 2), "vaao_battles.json", "application/json");
  const exportCSV = () => downloadFile(toCSV(battles), "vaao_battles.csv", "text/csv");

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1 text-sm text-slate-400 hover:text-slate-200 mb-4">
        <ChevronLeft size={16} /> All levels
      </button>
      <h1 className="font-display text-3xl text-slate-100 mb-5">Import / Export</h1>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-5">
          <div className="text-sm font-semibold text-slate-200 mb-3">Import battle records</div>
          <div className="flex gap-2 mb-3">
            <select value={format} onChange={(e) => setFormat(e.target.value)} className={inputCls + " w-auto"}>
              <option value="json">JSON</option>
              <option value="csv">CSV</option>
            </select>
            <select value={source} onChange={(e) => setSource(e.target.value)} className={inputCls + " w-auto"}>
              <option value="historical">Label as: historical</option>
              <option value="current">Label as: current-server</option>
            </select>
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} className={inputCls + " min-h-[180px] font-mono text-xs"}
            placeholder={format === "json"
              ? '[\n  { "viking_level": 5, "troops_sent": 1200, "deaths": 0, "wounded": 40, "victory": true, "timestamp": "2026-01-01T00:00:00Z" }\n]'
              : "viking_level,troops_sent,deaths,wounded,victory,timestamp\n5,1200,0,40,true,2026-01-01T00:00:00Z"} />
          {error && <div className="text-xs text-rose-400 mt-2">{error}</div>}
          <button onClick={handleImport} disabled={!text.trim()} className="mt-3 px-4 py-2 rounded-sm bg-[#C6923C] hover:bg-[#d9a441] disabled:opacity-40 disabled:cursor-not-allowed text-[#10141C] font-semibold text-sm">
            Import Records
          </button>
          <div className="text-[11px] text-slate-600 mt-3 leading-relaxed">
            Historical data is treated as a prior only — current-server observations always dominate recommendations once available. Duplicate IDs are skipped automatically.
          </div>
        </div>

        <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-5">
          <div className="text-sm font-semibold text-slate-200 mb-3">Export all records</div>
          <div className="text-xs text-slate-500 mb-4">{battles.length} total record(s) — {battles.filter(b=>b.source==="current").length} current-server, {battles.filter(b=>b.source==="historical").length} historical.</div>
          <div className="flex gap-2">
            <button onClick={exportJSON} className="flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#232B3A] hover:bg-[#2A3242] text-slate-200 text-sm">
              <Download size={14} /> Export JSON
            </button>
            <button onClick={exportCSV} className="flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#232B3A] hover:bg-[#2A3242] text-slate-200 text-sm">
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function parseCSV(text) {
  const lines = text.trim().split("\n");
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).filter(Boolean).map((line) => {
    const vals = line.split(",");
    const rec = {};
    headers.forEach((h, i) => {
      let v = (vals[i] ?? "").trim();
      if (v === "") { rec[h] = null; return; }
      if (v === "true" || v === "false") { rec[h] = v === "true"; return; }
      const n = Number(v);
      rec[h] = Number.isNaN(n) ? v : n;
    });
    return rec;
  });
}
function toCSV(battles) {
  if (!battles.length) return "";
  const headers = Array.from(battles.reduce((set, b) => { Object.keys(b).forEach((k) => set.add(k)); return set; }, new Set()));
  const rows = battles.map((b) => headers.map((h) => {
    const v = b[h];
    if (v == null) return "";
    if (Array.isArray(v)) return `"${v.join(";")}"`;
    if (typeof v === "string" && v.includes(",")) return `"${v}"`;
    return String(v);
  }).join(","));
  return [headers.join(","), ...rows].join("\n");
}
function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/* ============================================================
   SETTINGS / SAFETY POLICY
   ============================================================ */
function SettingsView({ policy, onSave, onBack }) {
  const [form, setForm] = useState(policy);
  return (
    <div className="max-w-lg">
      <button onClick={onBack} className="flex items-center gap-1 text-sm text-slate-400 hover:text-slate-200 mb-4">
        <ChevronLeft size={16} /> All levels
      </button>
      <h1 className="font-display text-3xl text-slate-100 mb-1">Safety Policy</h1>
      <p className="text-xs text-slate-500 mb-5">These thresholds govern which candidates are eligible for recommendation.</p>
      <div className="rounded-md border border-[#232B3A] bg-[#161B26] p-5 space-y-4">
        <PolicyField label="Minimum win probability" value={form.minWinProbability} onChange={(v) => setForm({ ...form, minWinProbability: v })} step={0.01} />
        <PolicyField label="Minimum P(deaths ≤ target)" value={form.minDeathsSafeProbability} onChange={(v) => setForm({ ...form, minDeathsSafeProbability: v })} step={0.01} />
        <PolicyField label="Target max deaths" value={form.targetMaxDeaths} onChange={(v) => setForm({ ...form, targetMaxDeaths: v })} step={1} />
        <PolicyField label="Exploration step (%)" value={form.explorationStepPct} onChange={(v) => setForm({ ...form, explorationStepPct: v })} step={0.01} />
        <PolicyField label="Minimum exploration step (troops)" value={form.minExplorationStep} onChange={(v) => setForm({ ...form, minExplorationStep: v })} step={1} />
        <PolicyField label="Optimal zone band (%)" value={form.optimalZoneBandPct} onChange={(v) => setForm({ ...form, optimalZoneBandPct: v })} step={0.01} />
        <button onClick={() => onSave(form)} className="px-5 py-2.5 rounded-sm bg-[#C6923C] hover:bg-[#d9a441] text-[#10141C] font-semibold text-sm">
          Save Policy
        </button>
      </div>
    </div>
  );
}
function PolicyField({ label, value, onChange, step }) {
  return (
    <label className="block">
      <div className="text-xs text-slate-400 mb-1">{label}</div>
      <input type="number" step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className={inputCls} />
    </label>
  );
}
