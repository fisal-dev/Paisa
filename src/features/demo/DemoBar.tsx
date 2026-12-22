import { exitDemo } from '@/lib/demo';

export function DemoBar() {
  return (
    <div
      data-testid="demo-bar"
      className="flex items-center justify-between gap-3 border-b border-border-subtle bg-brand-soft pl-4 pr-1"
    >
      <p className="py-1.5 text-xs font-semibold text-ink-primary">
        Demo with sample numbers. Resets on reload.
      </p>
      <button
        type="button"
        onClick={exitDemo}
        className="min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-bold text-brand paisa-press cursor-pointer"
      >
        Exit demo
      </button>
    </div>
  );
}
