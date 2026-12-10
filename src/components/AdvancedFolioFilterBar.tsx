import React from 'react';
import { DocumentFolio } from '../types.ts';

export interface FolioFilterCriteria {
  dateFrom: string;
  dateTo: string;
  notarialType: string;
}

export const INITIAL_FOLIO_FILTER: FolioFilterCriteria = {
  dateFrom: '',
  dateTo: '',
  notarialType: 'Todos',
};

const STANDARD_NOTARIAL_TYPES = [
  'Oficio Notarial',
  'Oficio Externo',
  'Oficio Soberano',
  'Decreto',
  'Decreto Regional',
  'Decreto Ejecutivo',
  'Providencia Administrativa',
  'Memorándum',
  'Memorándum Interno',
  'Punto de Cuenta',
  'Punto de Cuenta al Gobernador',
  'Resolución Notarial',
  'Memorial Notarial',
  'Solicitud Ciudadana',
  'Informe Técnico',
  'Expediente Jurídico',
];

export function matchesAdvancedFolioFilter(
  doc: DocumentFolio,
  filters: FolioFilterCriteria
): boolean {
  // 1. Notarial procedure type filter
  if (filters.notarialType && filters.notarialType !== 'Todos') {
    const target = filters.notarialType.trim().toLowerCase();
    const actual = (doc.documentType || '').trim().toLowerCase();
    if (actual !== target && !actual.includes(target)) {
      return false;
    }
  }

  // 2. Date range filter (inclusive YYYY-MM-DD comparison)
  if (filters.dateFrom || filters.dateTo) {
    const rawDate = doc.createdAt ? new Date(doc.createdAt) : null;
    if (!rawDate || Number.isNaN(rawDate.getTime())) {
      return false;
    }

    const yyyy = rawDate.getFullYear();
    const mm = String(rawDate.getMonth() + 1).padStart(2, '0');
    const dd = String(rawDate.getDate()).padStart(2, '0');
    const docYmd = `${yyyy}-${mm}-${dd}`;

    if (filters.dateFrom && docYmd < filters.dateFrom) {
      return false;
    }
    if (filters.dateTo && docYmd > filters.dateTo) {
      return false;
    }
  }

  return true;
}

function toLocalYmd(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

interface AdvancedFolioFilterBarProps {
  documents: DocumentFolio[];
  filters: FolioFilterCriteria;
  onChange: (next: FolioFilterCriteria) => void;
  matchedCount: number;
  totalCount: number;
  compact?: boolean;
}

export const AdvancedFolioFilterBar: React.FC<AdvancedFolioFilterBarProps> = ({
  documents,
  filters,
  onChange,
  matchedCount,
  totalCount,
  compact = false,
}) => {
  // Combine existing document types from live folios with standard catalog types
  const availableTypes = React.useMemo(() => {
    const set = new Set<string>();
    documents.forEach((d) => {
      if (d.documentType && d.documentType.trim()) {
        set.add(d.documentType.trim());
      }
    });
    STANDARD_NOTARIAL_TYPES.forEach((t) => set.add(t));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [documents]);

  const hasActiveFilters =
    Boolean(filters.dateFrom) ||
    Boolean(filters.dateTo) ||
    (filters.notarialType && filters.notarialType !== 'Todos');

  const applyPreset = (preset: 'today' | '7d' | '30d' | 'year' | 'all') => {
    const now = new Date();
    const todayStr = toLocalYmd(now);

    if (preset === 'all') {
      onChange({ ...filters, dateFrom: '', dateTo: '' });
      return;
    }
    if (preset === 'today') {
      onChange({ ...filters, dateFrom: todayStr, dateTo: todayStr });
      return;
    }
    if (preset === '7d') {
      const start = new Date(now);
      start.setDate(start.getDate() - 7);
      onChange({ ...filters, dateFrom: toLocalYmd(start), dateTo: todayStr });
      return;
    }
    if (preset === '30d') {
      const start = new Date(now);
      start.setDate(start.getDate() - 30);
      onChange({ ...filters, dateFrom: toLocalYmd(start), dateTo: todayStr });
      return;
    }
    if (preset === 'year') {
      onChange({ ...filters, dateFrom: `${now.getFullYear()}-01-01`, dateTo: todayStr });
    }
  };

  const todayStr = toLocalYmd(new Date());
  const d7 = new Date();
  d7.setDate(d7.getDate() - 7);
  const d7Str = toLocalYmd(d7);
  const d30 = new Date();
  d30.setDate(d30.getDate() - 30);
  const d30Str = toLocalYmd(d30);
  const yearStartStr = `${new Date().getFullYear()}-01-01`;

  const activePreset =
    !filters.dateFrom && !filters.dateTo
      ? 'all'
      : filters.dateFrom === todayStr && filters.dateTo === todayStr
      ? 'today'
      : filters.dateFrom === d7Str && filters.dateTo === todayStr
      ? '7d'
      : filters.dateFrom === d30Str && filters.dateTo === todayStr
      ? '30d'
      : filters.dateFrom === yearStartStr && filters.dateTo === todayStr
      ? 'year'
      : 'custom';

  return (
    <div
      className={`bg-[#fcf8f3] border border-[#e8ded3] rounded-xl ${
        compact ? 'p-3' : 'p-3.5'
      } space-y-2.5`}
    >
      {/* Top Row: Section Header + Quick Date Presets + Clear */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[16px] text-[#680c0d]">filter_alt</span>
          <span className="text-[11px] font-bold text-[#1e1313]">
            Filtrado Avanzado de Folios
          </span>
          <span className="text-[10.5px] text-[#7d6967] tabular-nums">
            · {matchedCount} de {totalCount} expedientes
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 bg-[#f4ece1] p-0.5 rounded-lg">
            {[
              { id: 'all' as const, label: 'Todas las fechas' },
              { id: 'today' as const, label: 'Hoy' },
              { id: '7d' as const, label: '7 días' },
              { id: '30d' as const, label: '30 días' },
              { id: 'year' as const, label: 'Año actual' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-2 py-1 rounded-md text-[10px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  activePreset === p.id
                    ? 'bg-[#ffffff] text-[#450003] shadow-2xs'
                    : 'text-[#6e5a57] hover:text-[#1e1313]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => onChange(INITIAL_FOLIO_FILTER)}
              className="px-2.5 py-1 rounded-lg bg-[#fff0f1] hover:bg-[#fee2e2] text-[#680c0d] text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[13px]">restart_alt</span>
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Grid: Date From, Date To, Notarial Procedure Type */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-[#523d3a] flex items-center gap-1">
            <span className="material-symbols-outlined text-[13px] text-[#735c00]">calendar_today</span>
            <span>Desde (Fecha de radicación)</span>
          </label>
          <input
            type="date"
            value={filters.dateFrom}
            max={filters.dateTo || undefined}
            onChange={(e) => onChange({ ...filters, dateFrom: e.target.value })}
            className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e2d6c7] focus:border-[#680c0d] rounded-lg text-[11px] font-mono text-[#1e1313] outline-none"
          />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-[#523d3a] flex items-center gap-1">
            <span className="material-symbols-outlined text-[13px] text-[#735c00]">event</span>
            <span>Hasta (Fecha límite)</span>
          </label>
          <input
            type="date"
            value={filters.dateTo}
            min={filters.dateFrom || undefined}
            onChange={(e) => onChange({ ...filters, dateTo: e.target.value })}
            className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e2d6c7] focus:border-[#680c0d] rounded-lg text-[11px] font-mono text-[#1e1313] outline-none"
          />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-[#523d3a] flex items-center gap-1">
            <span className="material-symbols-outlined text-[13px] text-[#680c0d]">gavel</span>
            <span>Tipo de trámite notarial</span>
          </label>
          <select
            value={filters.notarialType}
            onChange={(e) => onChange({ ...filters, notarialType: e.target.value })}
            className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e2d6c7] focus:border-[#680c0d] rounded-lg text-[11px] font-semibold text-[#1e1313] outline-none cursor-pointer"
          >
            <option value="Todos">Todos los trámites notariales</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
