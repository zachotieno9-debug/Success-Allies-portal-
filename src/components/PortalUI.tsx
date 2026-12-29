import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, type LucideIcon } from 'lucide-react';

export type StatusTone = 'emerald' | 'amber' | 'rose' | 'slate';

const STATUS_TONE_STYLES: Record<StatusTone, { dot: string; text: string }> = {
  emerald: {
    dot: 'bg-[#0E6B38] dark:bg-[#4FBF7A]',
    text: 'text-[#0E6B38] dark:text-[#6EE7A0]',
  },
  amber: {
    dot: 'bg-[#C88A14] dark:bg-[#FBBF24]',
    text: 'text-[#9A6304] dark:text-[#FCD34D]',
  },
  rose: {
    dot: 'bg-[#B91C1C] dark:bg-[#F87171]',
    text: 'text-[#991B1B] dark:text-[#FCA5A5]',
  },
  slate: {
    dot: 'bg-[#64746B] dark:bg-[#8FA396]',
    text: 'text-[#4B5E52] dark:text-[#9DB0A2]',
  },
};

export function StatusIndicator({
  tone,
  label,
  className = '',
}: {
  tone: StatusTone;
  label: string;
  className?: string;
}) {
  const style = STATUS_TONE_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${style.text} ${className}`}
    >
      <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
      <span>{label}</span>
    </span>
  );
}

export function CollapsibleSection({
  title,
  summary,
  badgeText,
  defaultOpen = false,
  headerActions,
  children,
  className = '',
}: {
  title: string;
  summary?: string;
  badgeText?: string;
  defaultOpen?: boolean;
  headerActions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section
      className={`portal-card overflow-hidden ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-4">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex-1 flex items-start sm:items-center justify-between gap-3 text-left min-h-[40px] cursor-pointer group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0E6B38] rounded-lg"
        >
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm sm:text-base font-bold text-[#14231B] dark:text-[#EAF2EC] group-hover:text-[#0E6B38] dark:group-hover:text-[#6EE7A0] transition-colors">
                {title}
              </h2>
              {badgeText && (
                <span className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                  · {badgeText}
                </span>
              )}
            </div>
            {summary && (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                {summary}
              </p>
            )}
          </div>
          <span
            aria-hidden="true"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#4B5E52] dark:text-[#9DB0A2] shrink-0 pt-0.5 sm:pt-0"
          >
            <span>{open ? 'Hide' : 'Show'}</span>
            {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>
        {headerActions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {headerActions}
          </div>
        )}
      </div>
      {open && (
        <div className="px-5 pb-5 pt-3 border-t border-[#DCE5DC]/80 dark:border-[#2A3D30]/80 space-y-4">
          {children}
        </div>
      )}
    </section>
  );
}

export function PortalEmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}: {
  icon?: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}) {
  return (
    <div
      className={`py-8 px-4 rounded-xl border border-dashed border-[#CBD8CD] dark:border-[#2D4334] bg-[#FAFAF8]/70 dark:bg-[#132018]/60 text-center space-y-2.5 ${className}`}
    >
      {Icon && (
        <div className="mx-auto w-9 h-9 rounded-lg bg-[#EEF4EF] dark:bg-[#1E3125] text-[#0E6B38] dark:text-[#6EE7A0] flex items-center justify-center">
          <Icon className="w-4 h-4" />
        </div>
      )}
      <div className="space-y-1 max-w-md mx-auto">
        <p className="font-display text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
          {title}
        </p>
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
          {description}
        </p>
      </div>
      {actionLabel && onAction && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onAction}
            className="portal-btn-primary"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function MobileRecordCard({
  title,
  subtitle,
  amount,
  status,
  meta,
  actions,
}: {
  title: string;
  subtitle?: string;
  amount?: string;
  status?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="py-3.5 px-1 space-y-2 border-b border-[#DCE5DC] dark:border-[#2A3D30] last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC] truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              {subtitle}
            </div>
          )}
        </div>
        {amount && (
          <div className="text-right shrink-0 space-y-0.5">
            <div className="font-mono-num text-sm font-bold text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
              {amount}
            </div>
            {status && <div className="flex justify-end">{status}</div>}
          </div>
        )}
      </div>
      {!amount && status && <div>{status}</div>}
      {meta && (
        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
          {meta}
        </div>
      )}
      {actions && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}
