import type { Category } from './types';

export interface CategoryColorStyle {
  dot: string;
  selectedBg: string;
  selectedBorder: string;
  selectedText: string;
  hex: string;
}

const COLOR_MAP: Record<string, CategoryColorStyle> = {
  emerald: {
    dot: 'bg-emerald-500',
    selectedBg: 'bg-emerald-500/15',
    selectedBorder: 'border-emerald-500',
    selectedText: 'text-emerald-700 dark:text-emerald-300',
    hex: '#10b981',
  },
  teal: {
    dot: 'bg-teal-500',
    selectedBg: 'bg-teal-500/15',
    selectedBorder: 'border-teal-500',
    selectedText: 'text-teal-700 dark:text-teal-300',
    hex: '#14b8a6',
  },
  green: {
    dot: 'bg-green-500',
    selectedBg: 'bg-green-500/15',
    selectedBorder: 'border-green-500',
    selectedText: 'text-green-700 dark:text-green-300',
    hex: '#22c55e',
  },
  orange: {
    dot: 'bg-orange-500',
    selectedBg: 'bg-orange-500/15',
    selectedBorder: 'border-orange-500',
    selectedText: 'text-orange-700 dark:text-orange-300',
    hex: '#f97316',
  },
  lime: {
    dot: 'bg-lime-500',
    selectedBg: 'bg-lime-500/15',
    selectedBorder: 'border-lime-500',
    selectedText: 'text-lime-700 dark:text-lime-300',
    hex: '#84cc16',
  },
  sky: {
    dot: 'bg-sky-500',
    selectedBg: 'bg-sky-500/15',
    selectedBorder: 'border-sky-500',
    selectedText: 'text-sky-700 dark:text-sky-300',
    hex: '#0ea5e9',
  },
  blue: {
    dot: 'bg-blue-500',
    selectedBg: 'bg-blue-500/15',
    selectedBorder: 'border-blue-500',
    selectedText: 'text-blue-700 dark:text-blue-300',
    hex: '#3b82f6',
  },
  pink: {
    dot: 'bg-pink-500',
    selectedBg: 'bg-pink-500/15',
    selectedBorder: 'border-pink-500',
    selectedText: 'text-pink-700 dark:text-pink-300',
    hex: '#ec4899',
  },
  amber: {
    dot: 'bg-amber-500',
    selectedBg: 'bg-amber-500/15',
    selectedBorder: 'border-amber-500',
    selectedText: 'text-amber-700 dark:text-amber-300',
    hex: '#f59e0b',
  },
  red: {
    dot: 'bg-red-500',
    selectedBg: 'bg-red-500/15',
    selectedBorder: 'border-red-500',
    selectedText: 'text-red-700 dark:text-red-300',
    hex: '#ef4444',
  },
  rose: {
    dot: 'bg-rose-500',
    selectedBg: 'bg-rose-500/15',
    selectedBorder: 'border-rose-500',
    selectedText: 'text-rose-700 dark:text-rose-300',
    hex: '#f43f5e',
  },
  purple: {
    dot: 'bg-purple-500',
    selectedBg: 'bg-purple-500/15',
    selectedBorder: 'border-purple-500',
    selectedText: 'text-purple-700 dark:text-purple-300',
    hex: '#a855f7',
  },
  fuchsia: {
    dot: 'bg-fuchsia-500',
    selectedBg: 'bg-fuchsia-500/15',
    selectedBorder: 'border-fuchsia-500',
    selectedText: 'text-fuchsia-700 dark:text-fuchsia-300',
    hex: '#d946ef',
  },
  cyan: {
    dot: 'bg-cyan-500',
    selectedBg: 'bg-cyan-500/15',
    selectedBorder: 'border-cyan-500',
    selectedText: 'text-cyan-700 dark:text-cyan-300',
    hex: '#06b6d4',
  },
  indigo: {
    dot: 'bg-indigo-500',
    selectedBg: 'bg-indigo-500/15',
    selectedBorder: 'border-indigo-500',
    selectedText: 'text-indigo-700 dark:text-indigo-300',
    hex: '#6366f1',
  },
  violet: {
    dot: 'bg-violet-500',
    selectedBg: 'bg-violet-500/15',
    selectedBorder: 'border-violet-500',
    selectedText: 'text-violet-700 dark:text-violet-300',
    hex: '#8b5cf6',
  },
  yellow: {
    dot: 'bg-yellow-500',
    selectedBg: 'bg-yellow-500/15',
    selectedBorder: 'border-yellow-500',
    selectedText: 'text-yellow-700 dark:text-yellow-300',
    hex: '#eab308',
  },
  slate: {
    dot: 'bg-slate-500',
    selectedBg: 'bg-slate-500/15',
    selectedBorder: 'border-slate-500',
    selectedText: 'text-slate-700 dark:text-slate-300',
    hex: '#64748b',
  },
};

const FALLBACK_STYLE: CategoryColorStyle = {
  dot: 'bg-brand',
  selectedBg: 'bg-brand-soft',
  selectedBorder: 'border-brand',
  selectedText: 'text-brand',
  hex: '#1f3864',
};

export const CATEGORY_COLOR_NAMES = [
  'emerald',
  'teal',
  'green',
  'orange',
  'lime',
  'sky',
  'blue',
  'pink',
  'amber',
  'red',
  'rose',
  'purple',
  'fuchsia',
  'cyan',
  'indigo',
  'violet',
  'yellow',
  'slate',
] as const;

export const CATEGORY_EMOJI_PRESETS = [
  '💰', '💻', '✨', '🍽️', '🛒', '🚗',
  '✈️', '🛍️', '🧾', '🏋️', '🧴', '🎬',
  '🎁', '🏠', '🤝', '🩺', '📈', '📦',
  '☕', '📱', '⚡', '🎓', '🐾', '🎵',
] as const;

export function getCategoryColorStyle(color: string): CategoryColorStyle {
  return COLOR_MAP[color.trim().toLowerCase()] ?? FALLBACK_STYLE;
}

/** Fallback seed list used only if Dexie has zero categories (e.g. offline before first pull). */
export const DEFAULT_CATEGORIES: readonly Category[] = [
  { name: 'Salary', type: 'income', icon: '💰', color: 'emerald', order: 1, archived: false },
  { name: 'Freelance', type: 'income', icon: '💻', color: 'teal', order: 2, archived: false },
  { name: 'Other Income', type: 'income', icon: '✨', color: 'green', order: 3, archived: false },
  { name: 'Food', type: 'expense', icon: '🍽️', color: 'orange', order: 4, archived: false },
  { name: 'Groceries', type: 'expense', icon: '🛒', color: 'lime', order: 5, archived: false },
  { name: 'Transport', type: 'expense', icon: '🚗', color: 'sky', order: 6, archived: false },
  { name: 'Travel', type: 'expense', icon: '✈️', color: 'blue', order: 7, archived: false },
  { name: 'Shopping', type: 'expense', icon: '🛍️', color: 'pink', order: 8, archived: false },
  { name: 'Bills Recharge & Fees', type: 'expense', icon: '🧾', color: 'amber', order: 9, archived: false },
  { name: 'Gym & Fitness', type: 'expense', icon: '🏋️', color: 'red', order: 10, archived: false },
  { name: 'Personal Care', type: 'expense', icon: '🧴', color: 'rose', order: 11, archived: false },
  { name: 'Entertainment', type: 'expense', icon: '🎬', color: 'purple', order: 12, archived: false },
  { name: 'Gifts & Family', type: 'expense', icon: '🎁', color: 'fuchsia', order: 13, archived: false },
  { name: 'Home & Setup', type: 'expense', icon: '🏠', color: 'cyan', order: 14, archived: false },
  { name: 'Loan / Kadam', type: 'expense', icon: '🤝', color: 'indigo', order: 15, archived: false },
  { name: 'Medical', type: 'expense', icon: '🩺', color: 'violet', order: 16, archived: false },
  { name: 'Savings / Investments', type: 'expense', icon: '📈', color: 'yellow', order: 17, archived: false },
  { name: 'Other', type: 'expense', icon: '📦', color: 'slate', order: 18, archived: false },
];
