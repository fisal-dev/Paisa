import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCompactINR, formatINR } from '@/lib/money';
import type {
  CategorySpendItem,
  MonthlyBarPoint,
  StackedMonthlyChartData,
} from './selectors';

let hasAnimatedYearBarsThisSession = false;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface MonthlyTooltipPayloadItem {
  dataKey?: string;
  value?: number;
  payload?: MonthlyBarPoint;
}

interface MonthlyTooltipProps {
  active?: boolean;
  payload?: readonly MonthlyTooltipPayloadItem[];
}

function MonthlyTooltip({ active, payload }: MonthlyTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const net = point.income - point.expense;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-bold text-ink-primary">{point.monthLabel}</p>
      <div className="mt-1.5 flex flex-col gap-0.5 font-mono tabular-money">
        <div className="flex items-center justify-between gap-4">
          <span className="text-income">Income</span>
          <span className="font-semibold text-ink-primary">{formatINR(point.income)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-expense">Spent</span>
          <span className="font-semibold text-ink-primary">{formatINR(point.expense)}</span>
        </div>
        <div className="mt-1 flex items-center justify-between gap-4 border-t border-border-subtle pt-1">
          <span className="text-ink-muted">Saved</span>
          <span
            className={
              net < 0 ? 'font-bold text-expense' : 'font-bold text-ink-primary'
            }
          >
            {formatINR(net)}
          </span>
        </div>
      </div>
    </div>
  );
}

export interface MonthlyBarChartProps {
  data: readonly MonthlyBarPoint[];
  onSelectMonth: (monthKey: string) => void;
}

export function MonthlyBarChart({ data, onSelectMonth }: MonthlyBarChartProps) {
  const chartData = data.map((d) => ({ ...d }));
  const [animateBars] = useState(() => !hasAnimatedYearBarsThisSession && !prefersReducedMotion());

  useEffect(() => {
    hasAnimatedYearBarsThisSession = true;
  }, []);

  const handleBarClick = (_entry: unknown, index: number) => {
    const point = data[index];
    if (point) {
      onSelectMonth(point.monthKey);
    }
  };

  return (
    <div className="h-[220px] w-full" data-testid="year-bar-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 8, right: 4, left: -16, bottom: 0 }}
          barCategoryGap="22%"
          barGap={2}
          onClick={(state) => {
            const idx = state?.activeTooltipIndex;
            if (typeof idx === 'number') {
              const point = data[idx];
              if (point) onSelectMonth(point.monthKey);
            }
          }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke="var(--border-subtle)"
          />
          <XAxis
            dataKey="monthLabel"
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--text-muted)', fontSize: 10, fontWeight: 600 }}
            minTickGap={4}
            interval="preserveStartEnd"
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
            tickFormatter={(v: number) => (v === 0 ? '0' : formatCompactINR(v))}
            width={56}
          />
          <Tooltip
            content={<MonthlyTooltip />}
            cursor={{ fill: 'var(--bg-surface-muted)', opacity: 0.6 }}
          />
          <Bar
            dataKey="income"
            name="Income"
            fill="#10b981"
            radius={[4, 4, 0, 0]}
            maxBarSize={12}
            isAnimationActive={animateBars}
            animationDuration={400}
            animationEasing="ease-out"
            className="cursor-pointer"
            onClick={handleBarClick}
          />
          <Bar
            dataKey="expense"
            name="Spent"
            fill="#f43f5e"
            radius={[4, 4, 0, 0]}
            maxBarSize={12}
            isAnimationActive={animateBars}
            animationDuration={400}
            animationEasing="ease-out"
            className="cursor-pointer"
            onClick={handleBarClick}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

interface DonutTooltipPayloadItem {
  payload?: CategorySpendItem;
}

interface DonutTooltipProps {
  active?: boolean;
  payload?: readonly DonutTooltipPayloadItem[];
}

function DonutTooltip({ active, payload }: DonutTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  const pctLabel = item.percent > 0 && item.percent < 0.5 ? '<1%' : `${Math.round(item.percent)}%`;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-bold text-ink-primary">
        {item.icon} {item.name}
      </p>
      <p className="mt-1 font-mono font-semibold text-ink-secondary tabular-money">
        {formatINR(item.amount)} · {pctLabel}
      </p>
    </div>
  );
}

export interface CategoryDonutChartProps {
  data: readonly CategorySpendItem[];
  totalSpent: number;
}

export function CategoryDonutChart({ data, totalSpent }: CategoryDonutChartProps) {
  const chartData = data.map((d) => ({ ...d }));

  return (
    <div className="relative mx-auto h-[200px] w-full max-w-[240px]" data-testid="year-donut-chart">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart accessibilityLayer={false}>
          <Pie
            data={chartData}
            dataKey="amount"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius="62%"
            outerRadius="88%"
            paddingAngle={chartData.length > 1 ? 2 : 0}
            stroke="none"
            isAnimationActive={false}
            rootTabIndex={-1}
          >
            {chartData.map((entry) => (
              <Cell key={entry.name} fill={entry.hex} />
            ))}
          </Pie>
          <Tooltip content={<DonutTooltip />} />
        </PieChart>
      </ResponsiveContainer>

      {/* Center Total Label */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
          Total Spent
        </span>
        <span className="mt-0.5 font-mono text-lg font-extrabold text-ink-primary tabular-money">
          {formatCompactINR(totalSpent)}
        </span>
      </div>
    </div>
  );
}

interface StackedTooltipProps {
  active?: boolean;
  label?: string;
  payload?: ReadonlyArray<{ name?: string; value?: number; color?: string }>;
}

function StackedTooltip({ active, label, payload }: StackedTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const nonZero = payload
    .filter((p) => typeof p.value === 'number' && p.value > 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  if (nonZero.length === 0) return null;
  const total = nonZero.reduce((sum, p) => sum + (p.value ?? 0), 0);

  return (
    <div className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-bold text-ink-primary">{label}</p>
      <div className="mt-1.5 flex flex-col gap-0.5 font-mono tabular-money">
        {nonZero.map((item) => (
          <div key={item.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 font-sans text-ink-secondary">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              {item.name}
            </span>
            <span className="font-semibold text-ink-primary">
              {formatINR(item.value ?? 0)}
            </span>
          </div>
        ))}
        <div className="mt-1 flex items-center justify-between gap-4 border-t border-border-subtle pt-1">
          <span className="font-sans text-ink-muted">Total</span>
          <span className="font-bold text-ink-primary">{formatINR(total)}</span>
        </div>
      </div>
    </div>
  );
}

export interface StackedMonthlyChartProps {
  data: StackedMonthlyChartData;
  highlightedCategory: string | null;
}

export function StackedMonthlyChart({
  data,
  highlightedCategory,
}: StackedMonthlyChartProps) {
  const [animateBars] = useState(() => !prefersReducedMotion());

  const chartData = data.points.map((pt) => ({
    monthKey: pt.monthKey,
    monthLabel: pt.monthLabel,
    ...pt.values,
  }));

  return (
    <div className="h-[220px] w-full" data-testid="year-stacked-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 8, right: 4, left: -16, bottom: 0 }}
          barCategoryGap="24%"
        >
          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke="var(--border-subtle)"
          />
          <XAxis
            dataKey="monthLabel"
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--text-muted)', fontSize: 10, fontWeight: 600 }}
            minTickGap={4}
            interval="preserveStartEnd"
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
            tickFormatter={(v: number) => (v === 0 ? '0' : formatCompactINR(v))}
            width={56}
          />
          <Tooltip
            content={<StackedTooltip />}
            cursor={{ fill: 'var(--bg-surface-muted)', opacity: 0.6 }}
          />
          {data.series.map((s, idx) => {
            const dimmed =
              highlightedCategory !== null && highlightedCategory !== s.name;
            const isTop = idx === data.series.length - 1;
            return (
              <Bar
                key={s.name}
                dataKey={s.name}
                name={s.name}
                stackId="spend"
                fill={s.hex}
                fillOpacity={dimmed ? 0.18 : 1}
                radius={isTop ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                maxBarSize={20}
                isAnimationActive={animateBars}
                animationDuration={320}
                animationEasing="ease-out"
              />
            );
          })}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
