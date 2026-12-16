"use client";

import { forwardRef, InputHTMLAttributes, TextareaHTMLAttributes, SelectHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const baseField =
  "w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground transition-shadow focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(baseField, "h-9", className)} {...props} />
);
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(baseField, "min-h-[80px] py-2", className)} {...props} />
);
Textarea.displayName = "Textarea";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select ref={ref} className={cn(baseField, "h-9 appearance-none bg-[length:16px] pr-8", className)}
      style={{
        backgroundImage:
          "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")",
        backgroundRepeat: "no-repeat",
        backgroundPosition: "right 10px center",
      }}
      {...props}
    >
      {children}
    </select>
  )
);
Select.displayName = "Select";

/** Compact pill for list filters. Highlighted while it narrows the list (a value is chosen) unless `active` says otherwise. */
export const FilterSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { active?: boolean }>(
  ({ className, active, ...props }, ref) => (
    <Select ref={ref} {...props}
      className={cn("h-8 w-auto max-w-[9.5rem] cursor-pointer truncate rounded-full pl-3 text-xs font-medium",
        active ?? Boolean(props.value) ? "border-foreground/50 !bg-accent font-semibold text-foreground" : "text-muted-foreground hover:border-ring/40", className)} />
  )
);
FilterSelect.displayName = "FilterSelect";

/** Pill search box with a magnifier, sized to sit in a filter row. */
export const SearchField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <div className={cn("relative", className)}>
    <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    <Input ref={ref} type="search" {...props} className="h-8 w-56 rounded-full pl-8 text-xs" />
  </div>
));
SearchField.displayName = "SearchField";

/** On/off pill for a yes/no list filter. */
export function FilterToggle({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => onChange(!on)}
      className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors",
        on ? "border-foreground/50 bg-accent font-semibold text-foreground" : "border-input bg-card text-muted-foreground hover:border-ring/40")}>
      {children}
    </button>
  );
}

/** "Clear" link shown next to filters once any is set. */
export function ClearFilters({ count, onClear }: { count: number; onClear: () => void }) {
  if (!count) return null;
  return (
    <button type="button" onClick={onClear} className="h-8 whitespace-nowrap px-1.5 text-xs font-medium text-primary hover:underline">
      Clear {count > 1 ? `${count} filters` : "filter"}
    </button>
  );
}

export function Label({ children, htmlFor, required }: { children: React.ReactNode; htmlFor?: string; required?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-muted-foreground">
      {children} {required && <span className="text-destructive">*</span>}
    </label>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />;
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("inline-block h-5 w-5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent", className)} aria-label="Loading" />;
}

export function EmptyState({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center">
      {icon && <div className="mb-3 text-muted-foreground [&_svg]:h-10 [&_svg]:w-10">{icon}</div>}
      <p className="text-sm font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
