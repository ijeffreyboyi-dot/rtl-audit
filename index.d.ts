import type { Browser } from 'playwright-core';

export type Severity = 'error' | 'warning';
export type RuleId =
  | 'missing-dir'
  | 'horizontal-overflow'
  | 'letter-spacing-arabic'
  | 'rtl-field-in-ltr'
  | 'physical-text-align'
  | 'italic-arabic'
  | 'ltr-field-in-rtl'
  | 'unisolated-ltr'
  | 'unmirrored-icon';

export interface Viewport { name: string; width: number; height: number }

export interface Finding {
  rule: RuleId;
  severity: Severity;
  selector: string;
  message: string;
  detail?: string;
  snippet?: string;
  box: { x: number; y: number; width: number; height: number } | null;
  /** Names of the viewports where this finding appeared (merged results only). */
  viewports?: string[];
}

export interface AuditOptions {
  forceRtl?: boolean;
  viewports?: Array<'mobile' | 'tablet' | 'desktop' | `${number}x${number}` | Viewport>;
  ignore?: RuleId[];
  screenshots?: boolean;
  waitMs?: number;
  timeout?: number;
  maxPerRule?: number;
  browser?: Browser;
  executablePath?: string;
}

export interface AuditResult {
  target: string;
  url: string;
  forceRtl: boolean;
  meta: {
    url: string;
    lang: string;
    dir: string | null;
    computedDirection: string;
    rtlShare: number;
    viewportWidth: number;
    truncated: Record<string, number>;
  } | null;
  findings: Finding[];
  viewports: Array<Viewport & { count: number; findings: Finding[]; screenshot?: string }>;
  summary: { errors: number; warnings: number };
}

export function audit(target: string, options?: AuditOptions): Promise<AuditResult>;
export function launchBrowser(options?: { executablePath?: string }): Promise<Browser>;
export function parseViewport(v: string | Viewport): Viewport;
export function toUrl(target: string): string;
export const VIEWPORTS: Record<'mobile' | 'tablet' | 'desktop', Viewport>;
export function runChecks(options?: { ignore?: string[]; maxPerRule?: number }): { findings: Finding[]; meta: AuditResult['meta'] };
export const RULES: Record<RuleId, { severity: Severity; summary: string }>;
export function formatText(results: AuditResult[]): string;
export function formatJson(results: AuditResult[]): string;
export function formatHtml(results: AuditResult[]): string;
