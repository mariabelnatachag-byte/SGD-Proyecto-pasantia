import React from 'react';

interface ProtocolLogosBarProps {
  variant?: 'login' | 'header' | 'document';
  className?: string;
}

export const ProtocolLogosBar: React.FC<ProtocolLogosBarProps> = ({
  variant = 'header',
  className = '',
}) => {
  const isLogin = variant === 'login';
  const isDoc = variant === 'document';

  const sealFilterStyle: React.CSSProperties = {
    filter: 'grayscale(15%) contrast(1.16) brightness(1.08) opacity(0.94)',
  };

  const heightClass = isLogin
    ? 'h-14 sm:h-[68px]'
    : isDoc
    ? 'h-11 sm:h-12'
    : 'h-9 sm:h-10';

  return (
    <div
      className={`inline-flex items-center justify-center bg-transparent ${
        isLogin ? 'px-0 py-0.5' : isDoc ? 'px-2 py-1' : 'px-0 py-0'
      } ${className}`}
      aria-label="Identidad Protocolar Institucional • Aragua Gobierno Bolivariano"
    >
      <img
        src="/assets/aistudio/WhatsApp_Image_2026-11-15_at_12.25.06__1__d4ba4319.jpeg"
        alt="Aragua Gobierno Bolivariano"
        draggable={false}
        style={sealFilterStyle}
        className={`w-auto object-contain mix-blend-multiply select-none transition-opacity duration-200 hover:opacity-100 ${heightClass}`}
      />
    </div>
  );
};
