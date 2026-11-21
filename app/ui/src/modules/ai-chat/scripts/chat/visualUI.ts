/** Validated declarative visual blocks: data only, never executable model code. */
import { parseNativePage, type NativePage } from '../../../../../components/basics/visual-response/spec.ts';
export type VisualScalar = string | number | boolean | null;
export type VisualMetric = { type: 'metric'; label: string; value: string | number; change?: string; trend?: 'up' | 'down' | 'neutral'; note?: string };
export type VisualBarChart = { type: 'bar-chart'; title: string; labelKey: string; valueKey: string; data: { label: string; value: number }[]; valueLabel: string; valuePrefix?: string; valueSuffix?: string };
export type VisualTable = { type: 'table'; title?: string; columns: { key: string; label: string; align: 'left' | 'center' | 'right' }[]; rows: Record<string, VisualScalar>[] };
export type VisualProgress = { type: 'progress'; title: string; label?: string; value: number; max: number; note?: string };
export type VisualComponent = VisualMetric | VisualBarChart | VisualTable | VisualProgress;
export type VisualDocument = { version: 1; title?: string; description?: string; components: VisualComponent[] };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown, max = 140): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const safeKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9 _./#-]{0,49}$/.test(v);
const safeNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const scalar = (v: unknown): v is VisualScalar => v === null || (typeof v === 'string' && v.length <= 300) || typeof v === 'boolean' || safeNumber(v);
const optionalText = (v: unknown, max: number) => v === undefined ? undefined : isText(v, max) ? v.trim() : null;

function metricOf(raw: Record<string, unknown>): VisualMetric | null {
  if (!isText(raw.label, 90) || !(isText(raw.value, 100) || safeNumber(raw.value))) return null;
  const change = optionalText(raw.change, 48), note = optionalText(raw.note, 140), trend = raw.trend;
  if (change === null || note === null || (trend !== undefined && !['up', 'down', 'neutral'].includes(String(trend)))) return null;
  return { type: 'metric', label: raw.label.trim(), value: raw.value, ...(change && { change }), ...(trend && { trend: trend as VisualMetric['trend'] }), ...(note && { note }) };
}

function chartOf(raw: Record<string, unknown>): VisualBarChart | null {
  if (!isText(raw.title, 100) || !safeKey(raw.labelKey) || !safeKey(raw.valueKey) || !Array.isArray(raw.data) || raw.data.length < 1 || raw.data.length > 20) return null;
  const valueLabel = raw.valueLabel === undefined ? raw.title : raw.valueLabel;
  const prefix = optionalText(raw.valuePrefix, 12), suffix = optionalText(raw.valueSuffix, 12);
  if (!isText(valueLabel, 70) || prefix === null || suffix === null) return null;
  const data: VisualBarChart['data'] = [];
  for (const entry of raw.data) {
    if (!isRecord(entry)) return null;
    const label = entry[raw.labelKey], value = entry[raw.valueKey];
    if (!(isText(label, 80) || safeNumber(label)) || !safeNumber(value) || value < 0) return null;
    data.push({ label: String(label).slice(0, 80), value });
  }
  return { type: 'bar-chart', title: raw.title.trim(), labelKey: raw.labelKey, valueKey: raw.valueKey, data, valueLabel: valueLabel.trim(), ...(prefix && { valuePrefix: prefix }), ...(suffix && { valueSuffix: suffix }) };
}

function tableOf(raw: Record<string, unknown>): VisualTable | null {
  const title = optionalText(raw.title, 100);
  if (title === null || !Array.isArray(raw.columns) || raw.columns.length < 1 || raw.columns.length > 8 || !Array.isArray(raw.rows) || raw.rows.length > 30) return null;
  const columns: VisualTable['columns'] = [], seen = new Set<string>();
  for (const col of raw.columns) {
    if (!isRecord(col) || !safeKey(col.key) || !isText(col.label, 80) || seen.has(col.key)) return null;
    const align = col.align === undefined ? 'left' : col.align;
    if (!['left', 'center', 'right'].includes(String(align))) return null;
    seen.add(col.key); columns.push({ key: col.key, label: col.label.trim(), align: align as 'left' | 'center' | 'right' });
  }
  const rows: VisualTable['rows'] = [];
  for (const row of raw.rows) {
    if (!isRecord(row)) return null;
    const clean: Record<string, VisualScalar> = {};
    for (const col of columns) { const v = row[col.key]; if (v !== undefined && !scalar(v)) return null; clean[col.key] = v === undefined ? '' : v as VisualScalar; }
    rows.push(clean);
  }
  return { type: 'table', ...(title && { title }), columns, rows };
}

function progressOf(raw: Record<string, unknown>): VisualProgress | null {
  if (!isText(raw.title, 100) || !safeNumber(raw.value)) return null;
  const max = raw.max === undefined ? 100 : raw.max;
  if (!safeNumber(max) || max <= 0 || max > 1_000_000 || raw.value < 0 || raw.value > max) return null;
  const label = optionalText(raw.label, 80), note = optionalText(raw.note, 140);
  if (label === null || note === null) return null;
  return { type: 'progress', title: raw.title.trim(), value: raw.value, max, ...(label && { label }), ...(note && { note }) };
}

/** Malformed or unsupported visual data returns null and stays a code block. */
export function parseVisualUI(text: string): VisualDocument | NativePage | null {
  if (text.length > 64_000) return null;
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (isRecord(raw) && raw.version === 2) return parseNativePage(raw);
  if (text.length > 32_000) return null;
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.components) || raw.components.length < 1 || raw.components.length > 10) return null;
  const title = optionalText(raw.title, 100), description = optionalText(raw.description, 220);
  if (title === null || description === null) return null;
  const components: VisualComponent[] = [];
  for (const entry of raw.components) {
    if (!isRecord(entry) || typeof entry.type !== 'string') return null;
    const item = entry.type === 'metric' ? metricOf(entry) : entry.type === 'bar-chart' ? chartOf(entry) : entry.type === 'table' ? tableOf(entry) : entry.type === 'progress' ? progressOf(entry) : null;
    if (!item) return null;
    components.push(item);
  }
  return { version: 1, ...(title && { title }), ...(description && { description }), components };
}
