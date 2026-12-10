import React from 'react';

export interface AppToast {
  id: string;
  type: 'nuevo_folio' | 'trazabilidad_critica' | 'alerta_sla' | 'exito';
  title: string;
  message: string;
  folioNumber?: string;
  timestamp: string;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastNotificationsProps {
  toasts: AppToast[];
  onDismiss: (id: string) => void;
}

export const ToastNotifications: React.FC<ToastNotificationsProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-[70] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const styleMap = {
          nuevo_folio: {
            border: 'border-l-[#680c0d]',
            badgeBg: 'bg-[#fff0f1] text-[#680c0d]',
            badgeText: 'NUEVO FOLIO RECIBIDO',
            iconBg: 'bg-[#680c0d] text-[#ffe088]',
            icon: 'mark_email_unread',
            bar: 'bg-[#680c0d]',
          },
          trazabilidad_critica: {
            border: 'border-l-[#b45309]',
            badgeBg: 'bg-[#fef3c7] text-[#92400e]',
            badgeText: 'CAMBIO CRÍTICO TRAZABILIDAD',
            iconBg: 'bg-[#b45309] text-[#ffffff]',
            icon: 'alt_route',
            bar: 'bg-[#b45309]',
          },
          alerta_sla: {
            border: 'border-l-[#ba1a1a]',
            badgeBg: 'bg-[#fee2e2] text-[#991b1b]',
            badgeText: 'ALERTA DE PLAZO / URGENTE',
            iconBg: 'bg-[#ba1a1a] text-[#ffffff]',
            icon: 'notification_important',
            bar: 'bg-[#ba1a1a]',
          },
          exito: {
            border: 'border-l-[#2d6a4f]',
            badgeBg: 'bg-[#eaf4ed] text-[#2d6a4f]',
            badgeText: 'REGISTRO CONFIRMADO',
            iconBg: 'bg-[#2d6a4f] text-[#ffffff]',
            icon: 'verified',
            bar: 'bg-[#2d6a4f]',
          },
        }[toast.type];

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto bg-[#ffffff] rounded-2xl shadow-xl border border-[#e8ded3] border-l-4 ${styleMap.border} overflow-hidden animate-in fade-in slide-in-from-right-4 duration-300`}
          >
            <div className="p-3.5 flex items-start gap-3">
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-2xs ${styleMap.iconBg}`}>
                <span className="material-symbols-outlined text-[18px]">{styleMap.icon}</span>
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className={`px-2 py-0.5 rounded-full text-[8.5px] font-extrabold tracking-wider uppercase ${styleMap.badgeBg}`}>
                    {styleMap.badgeText}
                  </span>
                  <span className="text-[9px] font-mono text-[#8a716e] shrink-0">{toast.timestamp}</span>
                </div>

                <h4 className="font-bold text-[12px] text-[#1e1313] leading-snug">{toast.title}</h4>
                <p className="text-[11px] text-[#523d3a] leading-snug">{toast.message}</p>

                <div className="flex items-center justify-between gap-2 pt-1">
                  {toast.folioNumber ? (
                    <span className="font-mono text-[10px] font-bold text-[#680c0d] bg-[#fcf8f3] px-2 py-0.5 rounded border border-[#e8ded3]">
                      {toast.folioNumber}
                    </span>
                  ) : (
                    <span />
                  )}

                  {toast.actionLabel && toast.onAction && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.onAction?.();
                        onDismiss(toast.id);
                      }}
                      className="text-[10.5px] font-bold text-[#450003] hover:text-[#680c0d] underline cursor-pointer flex items-center gap-0.5"
                    >
                      <span>{toast.actionLabel}</span>
                      <span className="material-symbols-outlined text-[13px]">arrow_forward</span>
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="text-[#8a716e] hover:text-[#1e1313] p-0.5 rounded-lg hover:bg-[#f4ece1] cursor-pointer shrink-0"
                title="Cerrar notificación"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>

            {/* Auto-dismiss indicator bar */}
            <div className="h-1 w-full bg-[#f1eae0]">
              <div
                className={`h-full ${styleMap.bar} opacity-75`}
                style={{
                  animation: `shrinkToastBar ${toast.durationMs || 6000}ms linear forwards`,
                }}
              />
            </div>
          </div>
        );
      })}
      <style>{`
        @keyframes shrinkToastBar {
          from { width: 100%; }
          to { width: 0%; }
        }
      `}</style>
    </div>
  );
};
