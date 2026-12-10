import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { User } from '../types.ts';
import { ProtocolLogosBar } from './ProtocolLogosBar.tsx';

interface RoleConfig {
  title: string;
  pliegoTag: string;
  badge: string;
  email: string;
  emailLabel: string;
  tokenRequired: boolean;
  tokenLabel: string;
  tokenBadge: string;
  tokenIcon: string;
  tokenPlaceholder: string;
  tokenValue: string;
  tokenMaxlength: number;
  terminalScope: string;
  headerIcon: string;
  modalRole: string;
  modalLevel: string;
  modalMsg: string;
}

const roleConfigs: Record<string, RoleConfig> = {
  supervisor: {
    title: 'Autenticación • Dirección y Administración',
    pliegoTag: 'Administración General y Tecnologías',
    badge: 'Administración y Control',
    email: 'jefe.tecnologia@aragua.gob.ve',
    emailLabel: 'Correo Sectorial',
    tokenRequired: true,
    tokenLabel: 'PIN Notarial de 4 Dígitos',
    tokenBadge: 'REQUERIDO',
    tokenIcon: 'pin',
    tokenPlaceholder: '••••',
    tokenValue: '4829',
    tokenMaxlength: 4,
    terminalScope: 'Consola de Administración • Control Global',
    headerIcon: 'shield_person',
    modalRole: 'Ing. Valentina Salcedo (Administrador)',
    modalLevel: 'Acceso de Administración Global',
    modalMsg:
      'Bienvenida a la Administración General del Sistema. Cuenta con facultades globales para administrar y auditar los módulos de Jefatura de Área y Estaciones Operativas.',
  },
  jefe_area: {
    title: 'Autenticación • Jefatura de Área',
    pliegoTag: 'Despacho de Jefatura y Aprobación',
    badge: 'Jefatura Sectorial',
    email: 'jefe.despacho@aragua.gob.ve',
    emailLabel: 'Correo Sectorial',
    tokenRequired: true,
    tokenLabel: 'PIN Notarial de Firma Digital',
    tokenBadge: 'REQUERIDO',
    tokenIcon: 'pin',
    tokenPlaceholder: '••••',
    tokenValue: '4829',
    tokenMaxlength: 4,
    terminalScope: 'Secretaría General de Gobierno • Despacho Sectorial',
    headerIcon: 'gavel',
    modalRole: 'Dr. Ricardo A. Menéndez (Encargado / Jefe de Área)',
    modalLevel: 'Jefatura Sectorial',
    modalMsg:
      'Bienvenido al Despacho de Jefatura de Área. Autorizado para gestión y aprobación con PIN de firma digital, custodia del fondo documental y control de lapsos de respuesta.',
  },
  trabajador_normal: {
    title: 'Autenticación • Operación Documental',
    pliegoTag: 'Usuario Operativo de Sede',
    badge: 'Operación Documental',
    email: 'carlos.briceno@aragua.gob.ve',
    emailLabel: 'Correo Sectorial',
    tokenRequired: true,
    tokenLabel: 'Estación de Trabajo #02 (Mesa de Entrada)',
    tokenBadge: 'ESTACIÓN ACTIVA',
    tokenIcon: 'badge',
    tokenPlaceholder: 'EST-OP02',
    tokenValue: 'EST-OP02',
    tokenMaxlength: 10,
    terminalScope: 'Mesa de Entrada & Archivo Operativo de Área',
    headerIcon: 'assignment_ind',
    modalRole: 'Lcdo. Carlos E. Briceño (Trabajador Operativo)',
    modalLevel: 'Estación Operativa de Área',
    modalMsg:
      'Bienvenido a su estación operativa. Dispone de bandeja de trabajo (entradas, salidas y archivados activos), radicación con carga de PDF y búsqueda rápida por #Tags.',
  },
};

interface SovereignAuthScreenProps {
  onLoginSuccess: (user: User) => void;
}

export const SovereignAuthScreen: React.FC<SovereignAuthScreenProps> = ({ onLoginSuccess }) => {
  const [selectedRole, setSelectedRole] = useState<'supervisor' | 'jefe_area' | 'trabajador_normal'>('supervisor');
  const [userId, setUserId] = useState(roleConfigs.supervisor.email);
  const [password, setPassword] = useState('•SGD•2025*ARAGUA•');
  const [tokenValue, setTokenValue] = useState(roleConfigs.supervisor.tokenValue);
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [authenticatedUser, setAuthenticatedUser] = useState<User | null>(null);

  const currentConfig = roleConfigs[selectedRole];

  const handleRoleSelect = (roleKey: 'supervisor' | 'jefe_area' | 'trabajador_normal') => {
    setSelectedRole(roleKey);
    const cfg = roleConfigs[roleKey];
    setUserId(cfg.email);
    setTokenValue(cfg.tokenValue);
    setErrorMessage('');
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!userId.trim() || !password.trim() || !tokenValue.trim()) {
      setErrorMessage('Por favor complete los campos obligatorios del pliego notarial.');
      return;
    }

    setLoading(true);
    setFeedbackText('Autenticando credenciales notariales...');

    try {
      await new Promise((r) => setTimeout(r, 450));
      setFeedbackText('Verificando firma criptográfica SHA-256 en Aragua-Core...');

      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: selectedRole,
          email: userId.trim(),
          password: password.trim(),
          token: tokenValue.trim(),
          terminal: currentConfig.terminalScope,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Credenciales rechazadas.');
      }

      const data = await response.json();
      setFeedbackText('¡Rúbrica comprobada con éxito! Concediendo acceso...');
      setAuthenticatedUser(data.user);
      onLoginSuccess(data.user);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error en la verificación notarial de acceso.');
    } finally {
      setLoading(false);
    }
  };

  const _handleGoogleLogin = async () => {
    try {
      setLoading(true);
      setFeedbackText('Conectando con Servicio Notarial de Cuentas Google...');
      const result = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await result.user.getIdToken();

      const response = await fetch('/api/auth/google-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error('No se pudo sincronizar la credencial con PostgreSQL.');
      }

      const data = await response.json();
      setAuthenticatedUser(data.user);
      setModalOpen(true);
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err.message || 'Error al iniciar sesión con Google.');
    } finally {
      setLoading(false);
    }
  };
  void _handleGoogleLogin;

  const proceedToWorkspace = () => {
    if (authenticatedUser) {
      onLoginSuccess(authenticatedUser);
    }
  };

  return (
    <div className="bg-[#f9f3ea] text-[#1d1b16] min-h-screen flex flex-col justify-between selection:bg-[#ffdad6] selection:text-[#410002] font-['Plus_Jakarta_Sans',sans-serif]">
      {/* Minimalist Institutional Top Header */}
      <header className="w-full bg-[#680c0d] text-[#fff8ef] px-4 md:px-10 py-2 border-b border-[#e9c349]/25">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <span className="text-[10.5px] font-semibold tracking-wider uppercase text-[#fff8ef] whitespace-nowrap truncate">
            Gobernación del Estado Bolivariano de Aragua
          </span>
          <span className="text-[10px] font-medium tracking-wider uppercase text-[#ffe088]/90 whitespace-nowrap shrink-0">
            Canal Notarial • Bicentenario
          </span>
        </div>
      </header>

      {/* Main Horizontal Split-Screen Container with Coquette Scrapbook Backdrop */}
      <main className="relative flex-1 flex items-center justify-center px-4 sm:px-8 lg:px-12 py-6 lg:py-8 overflow-hidden bg-gradient-to-br from-[#fcf7ef] via-[#f9f3ea] to-[#f1e4d3]">
        {/* Archival Double-Filigree Lace Frame Vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2.5 sm:inset-4 rounded-[26px] border border-[#680c0d]/12"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3.5 sm:inset-5 rounded-[22px] border border-dashed border-[#735c00]/20"
        />

        {/* Coquette Background Flourish 1: Top-Left Botanical Vine, Rosebuds & Ribbon */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 320"
          fill="none"
          className="pointer-events-none absolute -top-6 -left-6 w-64 sm:w-88 lg:w-[400px] h-auto text-[#680c0d] opacity-[0.20]"
        >
          <path
            d="M12 24 C 86 38, 124 92, 168 134 C 210 174, 265 186, 326 238"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M36 6 C 72 68, 52 130, 96 184 C 134 230, 118 272, 152 304"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeDasharray="3 4"
            strokeLinecap="round"
          />
          {/* Leaves & Blossoms */}
          <path d="M98 62 C 118 46, 134 52, 128 72 C 114 78, 100 72, 98 62 Z" fill="currentColor" fillOpacity="0.35" />
          <path d="M144 114 C 122 108, 114 122, 126 136 C 142 138, 150 126, 144 114 Z" fill="currentColor" fillOpacity="0.3" />
          <path d="M214 166 C 234 150, 252 158, 244 176 C 228 182, 214 176, 214 166 Z" fill="currentColor" fillOpacity="0.3" />
          <path d="M76 154 C 54 146, 48 164, 62 176 C 76 178, 84 166, 76 154 Z" fill="currentColor" fillOpacity="0.28" />
          {/* Rosebuds */}
          <circle cx="82" cy="48" r="11" fill="#8f3b3c" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="82" cy="48" r="4.5" fill="#b88b26" fillOpacity="0.7" />
          <circle cx="168" cy="134" r="13" fill="#8f3b3c" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="168" cy="134" r="5" fill="#b88b26" fillOpacity="0.7" />
          <circle cx="272" cy="202" r="9" fill="#8f3b3c" fillOpacity="0.26" stroke="currentColor" strokeWidth="1.1" />
          <circle cx="272" cy="202" r="3.5" fill="#b88b26" fillOpacity="0.65" />
          {/* Dainty Coquette Bow in Top-Left */}
          <path
            d="M46 92 C 26 78, 16 96, 36 102 C 18 112, 30 128, 48 110 C 66 128, 78 112, 60 102 C 80 96, 70 78, 50 92 Z"
            fill="currentColor"
            fillOpacity="0.28"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path d="M46 108 L 36 138 M 50 108 L 62 136" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="48" cy="101" r="3.5" fill="#b88b26" />
        </svg>

        {/* Coquette Background Flourish 2: Bottom-Right Botanical Vine & Rose Garland */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 320"
          fill="none"
          className="pointer-events-none absolute -bottom-6 -right-6 w-64 sm:w-88 lg:w-[400px] h-auto text-[#680c0d] opacity-[0.20] rotate-180"
        >
          <path
            d="M12 24 C 86 38, 124 92, 168 134 C 210 174, 265 186, 326 238"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M36 6 C 72 68, 52 130, 96 184 C 134 230, 118 272, 152 304"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeDasharray="3 4"
            strokeLinecap="round"
          />
          <path d="M98 62 C 118 46, 134 52, 128 72 C 114 78, 100 72, 98 62 Z" fill="currentColor" fillOpacity="0.35" />
          <path d="M144 114 C 122 108, 114 122, 126 136 C 142 138, 150 126, 144 114 Z" fill="currentColor" fillOpacity="0.3" />
          <path d="M214 166 C 234 150, 252 158, 244 176 C 228 182, 214 176, 214 166 Z" fill="currentColor" fillOpacity="0.3" />
          <circle cx="82" cy="48" r="11" fill="#8f3b3c" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="82" cy="48" r="4.5" fill="#b88b26" fillOpacity="0.7" />
          <circle cx="168" cy="134" r="13" fill="#8f3b3c" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="168" cy="134" r="5" fill="#b88b26" fillOpacity="0.7" />
          <circle cx="272" cy="202" r="9" fill="#8f3b3c" fillOpacity="0.26" stroke="currentColor" strokeWidth="1.1" />
          <circle cx="272" cy="202" r="3.5" fill="#b88b26" fillOpacity="0.65" />
          <path
            d="M46 92 C 26 78, 16 96, 36 102 C 18 112, 30 128, 48 110 C 66 128, 78 112, 60 102 C 80 96, 70 78, 50 92 Z"
            fill="currentColor"
            fillOpacity="0.28"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path d="M46 108 L 36 138 M 50 108 L 62 136" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="48" cy="101" r="3.5" fill="#b88b26" />
        </svg>

        {/* Coquette Background Flourish 3: Top-Right & Bottom-Left Corner Bow Lace */}
        <svg
          aria-hidden="true"
          viewBox="0 0 180 180"
          fill="none"
          className="pointer-events-none hidden md:block absolute top-4 right-5 w-36 h-36 text-[#680c0d] opacity-[0.18]"
        >
          <path d="M36 20 C 90 22, 152 60, 162 134" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" />
          <path d="M126 38 C 108 24, 96 42, 116 48 C 98 58, 110 72, 128 56 C 146 72, 156 58, 140 48 C 158 42, 146 24, 130 38 Z" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.1" />
          <circle cx="128" cy="48" r="3" fill="#b88b26" />
          <circle cx="72" cy="28" r="4" fill="#b88b26" fillOpacity="0.6" />
          <circle cx="152" cy="96" r="4.5" fill="#8f3b3c" fillOpacity="0.45" />
        </svg>

        <svg
          aria-hidden="true"
          viewBox="0 0 180 180"
          fill="none"
          className="pointer-events-none hidden md:block absolute bottom-4 left-5 w-36 h-36 text-[#680c0d] opacity-[0.18] rotate-180"
        >
          <path d="M36 20 C 90 22, 152 60, 162 134" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" />
          <path d="M126 38 C 108 24, 96 42, 116 48 C 98 58, 110 72, 128 56 C 146 72, 156 58, 140 48 C 158 42, 146 24, 130 38 Z" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.1" />
          <circle cx="128" cy="48" r="3" fill="#b88b26" />
          <circle cx="72" cy="28" r="4" fill="#b88b26" fillOpacity="0.6" />
          <circle cx="152" cy="96" r="4.5" fill="#8f3b3c" fillOpacity="0.45" />
        </svg>

        {/* Panoramic Flowing Ribbon Curve Connecting Both Columns in Backdrop */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1400 220"
          preserveAspectRatio="none"
          fill="none"
          className="pointer-events-none hidden lg:block absolute inset-x-0 top-1/2 -translate-y-1/2 w-full h-44 text-[#680c0d] opacity-[0.10]"
        >
          <path
            d="M-40 160 C 260 20, 480 210, 720 110 C 960 10, 1180 190, 1440 60"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="6 6"
          />
          <path
            d="M-40 140 C 280 210, 510 15, 740 115 C 970 215, 1160 30, 1440 130"
            stroke="#b88b26"
            strokeWidth="1.1"
          />
        </svg>

        <div className="relative z-10 w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* LEFT COLUMN: Identidad Institucional (Despejada y Armónica) */}
          <section className="lg:col-span-6 flex flex-col items-center lg:items-start text-center lg:text-left space-y-5 px-2 sm:px-4">
            {/* Aragua Gobierno Bolivariano Logo Above Institutional Text */}
            <div className="w-full flex justify-center lg:justify-start pb-1">
              <ProtocolLogosBar variant="login" />
            </div>

            {/* Institutional Emblem / Wax Seal with Coquette Gold Halo */}
            <div className="flex items-center gap-4">
              <div className="w-13 h-13 rounded-full bg-[#680c0d] shadow-[0_6px_18px_rgba(104,12,13,0.28)] ring-2 ring-[#e9c349]/60 ring-offset-2 ring-offset-[#f9f3ea] flex items-center justify-center p-0.5 shrink-0">
                <div className="w-full h-full rounded-full bg-gradient-to-br from-[#601723] via-[#680c0d] to-[#450003] flex flex-col items-center justify-center text-[#fff8ef] border border-[#e9c349]/35">
                  <span className="material-symbols-outlined text-[18px] text-[#ffe088]">shield_with_house</span>
                  <span className="font-['Playfair_Display',serif] text-[7.5px] tracking-widest text-[#ffdadb] leading-none mt-0.5 font-bold">
                    ARAGUA
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-start text-left">
                <span className="text-[10px] uppercase tracking-[0.22em] text-[#735c00] font-bold">
                  República Bolivariana de Venezuela
                </span>
                <span className="text-[11px] font-semibold text-[#57423f] tracking-wide mt-0.5">
                  Canal Notarial • Bicentenario
                </span>
              </div>
            </div>

            {/* Primary Institutional Titles */}
            <div className="space-y-2.5 max-w-xl">
              <h2 className="font-['Playfair_Display',serif] text-[16px] sm:text-[18px] text-[#680c0d] uppercase tracking-wide font-bold">
                Gobernación del Estado Bolivariano de Aragua
              </h2>
              <h1 className="font-['Playfair_Display',serif] text-[30px] sm:text-[38px] lg:text-[42px] text-[#43010f] font-bold leading-[1.12] tracking-tight text-balance">
                Sistema de Gestión Documental
              </h1>
              <p className="text-[13px] sm:text-[14px] text-[#57423f] leading-relaxed max-w-lg pt-1">
                Plataforma soberana de radicación, trazabilidad criptográfica y custodia digital del archivo central del Palacio de Gobierno.
              </p>
            </div>

            {/* Coquette Delicate Satin Bow & Filigree Divider */}
            <div className="w-full max-w-md flex items-center gap-3">
              <div className="flex-1 h-px bg-gradient-to-r from-[#680c0d]/25 to-[#e9c349]/50" />
              <svg
                aria-hidden="true"
                viewBox="0 0 40 24"
                fill="none"
                className="w-7 h-4 text-[#680c0d] shrink-0 opacity-80"
              >
                <path
                  d="M19 10 C 11 2, 4 7, 13 12 C 4 17, 11 22, 19 14 C 27 22, 34 17, 25 12 C 34 7, 27 2, 19 10 Z"
                  fill="#680c0d"
                  fillOpacity="0.22"
                  stroke="#680c0d"
                  strokeWidth="1.2"
                />
                <circle cx="19" cy="12" r="2.2" fill="#b88b26" />
              </svg>
              <div className="flex-1 h-px bg-gradient-to-l from-[#680c0d]/25 to-[#e9c349]/50" />
            </div>

            <span className="text-[10.5px] uppercase tracking-[0.16em] text-[#735c00] font-bold">
              SGD • Despacho Soberano • Aragua
            </span>
          </section>

          {/* RIGHT COLUMN: Tarjeta Exclusiva de Formulario de Acceso con Lazo Coquette */}
          <section className="lg:col-span-6 w-full flex justify-center lg:justify-end">
            <div className="w-full max-w-[495px] bg-[#ffffff] rounded-[22px] shadow-[0_14px_38px_rgba(69,0,3,0.12)] border border-[#dec0bc]/65 ring-1 ring-[#e9c349]/20 relative">
              {/* Coquette Archival Velvet Ribbon Bow Bookmark Notch */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-2.5 right-6 z-20 drop-shadow-sm"
              >
                <svg viewBox="0 0 56 54" fill="none" className="w-12 h-11">
                  {/* Flowing notched ribbon tails */}
                  <path d="M22 22 L14 50 L21 44 L26 51 L27 23 Z" fill="#680c0d" />
                  <path d="M34 22 L42 50 L35 44 L30 51 L29 23 Z" fill="#450003" />
                  {/* Left & Right satin bow loops */}
                  <path
                    d="M27 18 C 14 4, 3 10, 12 20 C 17 25, 24 23, 27 19 Z"
                    fill="#680c0d"
                    stroke="#450003"
                    strokeWidth="1"
                  />
                  <path
                    d="M29 18 C 42 4, 53 10, 44 20 C 39 25, 32 23, 29 19 Z"
                    fill="#680c0d"
                    stroke="#450003"
                    strokeWidth="1"
                  />
                  {/* Delicate blush satin inner highlights */}
                  <path d="M13 15 C 17 12, 22 14, 24 17" stroke="#f3746a" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
                  <path d="M43 15 C 39 12, 34 14, 32 17" stroke="#f3746a" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
                  {/* Center gold knot */}
                  <circle cx="28" cy="19" r="4.5" fill="#e9c349" stroke="#450003" strokeWidth="1" />
                </svg>
              </div>

              {/* Top Double Fillet Accent clipped cleanly inside top border radius */}
              <div className="rounded-t-[21px] overflow-hidden">
                <div className="h-1.5 w-full bg-gradient-to-r from-[#450003] via-[#680c0d] to-[#450003]" />
                <div className="mx-6 h-[1px] bg-[#e9c349]/50" />
              </div>

              {/* Card Body with Generous Whitespace */}
              <div className="p-6 sm:p-8 space-y-5">
                {/* Form Card Header (extra right padding so role icon clears the velvet bow) */}
                <div className="flex items-start justify-between gap-3 pb-4 pr-11 border-b border-[#dec0bc]/35">
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-[#735c00] font-bold block">
                      {currentConfig.pliegoTag}
                    </span>
                    <h3 className="font-['Playfair_Display',serif] text-[19px] sm:text-[21px] text-[#43010f] font-bold mt-0.5 leading-snug">
                      {currentConfig.title}
                    </h3>
                  </div>
                  <div className="w-9 h-9 rounded-full bg-[#f9f3ea] border border-[#dec0bc]/60 flex items-center justify-center text-[#450003] shrink-0 shadow-2xs">
                    <span className="material-symbols-outlined text-[18px]">
                      {currentConfig.headerIcon}
                    </span>
                  </div>
                </div>

                {/* Form Fields */}
                <form className="space-y-4" onSubmit={handleFormSubmit} noValidate>
                  {/* Perfil de Ingreso */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] text-[#1d1b16] font-semibold flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-[#450003]">badge</span>
                        <span>Perfil de Ingreso</span>
                      </label>
                      <span className="text-[10px] text-[#735c00] font-semibold">
                        {currentConfig.badge}
                      </span>
                    </div>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#8a716e]">
                        <span className="material-symbols-outlined text-[18px]">manage_accounts</span>
                      </div>
                      <select
                        className="w-full pl-9 pr-9 py-2.5 bg-[#fcf8f3] text-[#1d1b16] text-[12.5px] font-medium rounded-xl outline-none focus:bg-[#ffffff] focus:border-[#680c0d] transition-all border border-[#dec0bc]/60 appearance-none cursor-pointer"
                        value={selectedRole}
                        onChange={(e) => handleRoleSelect(e.target.value as any)}
                      >
                        <option value="supervisor">Administrador</option>
                        <option value="jefe_area">Encargado / Jefe de Área</option>
                        <option value="trabajador_normal">Trabajador Operativo</option>
                      </select>
                      <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-[#450003]">
                        <span className="material-symbols-outlined text-[18px]">unfold_more</span>
                      </div>
                    </div>
                  </div>

                  {/* Correo Sectorial */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] text-[#1d1b16] font-semibold">
                        {currentConfig.emailLabel}
                      </label>
                      <span className="text-[10px] text-[#8a716e]">Credencial institucional</span>
                    </div>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#8a716e]">
                        <span className="material-symbols-outlined text-[18px]">alternate_email</span>
                      </div>
                      <input
                        type="text"
                        className="w-full pl-9 pr-3.5 py-2.5 bg-[#fcf8f3] text-[#1d1b16] text-[12.5px] rounded-xl outline-none focus:bg-[#ffffff] focus:border-[#680c0d] transition-all placeholder:text-[#8a716e] border border-[#dec0bc]/60"
                        value={userId}
                        onChange={(e) => setUserId(e.target.value)}
                        placeholder={currentConfig.email}
                        required
                      />
                    </div>
                  </div>

                  {/* Clave Notarial */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] text-[#1d1b16] font-semibold">
                        Clave Notarial
                      </label>
                      <button
                        type="button"
                        className="text-[10.5px] text-[#450003] hover:text-[#680c0d] font-bold transition-colors underline decoration-[#735c00] underline-offset-2 cursor-pointer"
                        onClick={() =>
                          alert(
                            'Para restitución de clave comuníquese con la Mesa Técnica SGD: ext. 4200 Palacio de Gobierno.'
                          )
                        }
                      >
                        ¿Olvidó sus credenciales?
                      </button>
                    </div>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#8a716e]">
                        <span className="material-symbols-outlined text-[18px]">lock</span>
                      </div>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        className="w-full pl-9 pr-10 py-2.5 bg-[#fcf8f3] text-[#1d1b16] text-[12.5px] rounded-xl outline-none focus:bg-[#ffffff] focus:border-[#680c0d] transition-all placeholder:text-[#8a716e] border border-[#dec0bc]/60"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••••••••"
                        required
                      />
                      <button
                        type="button"
                        aria-label="Mostrar o esconder clave"
                        className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#8a716e] hover:text-[#450003] transition-colors cursor-pointer"
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          {showPassword ? 'visibility_off' : 'visibility'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* PIN Notarial / Estación */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] text-[#1d1b16] font-semibold flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-[#735c00]">
                          {currentConfig.tokenIcon}
                        </span>
                        <span>{currentConfig.tokenLabel}</span>
                      </label>
                      <span className="text-[9.5px] uppercase tracking-wider text-[#735c00] font-bold">
                        {currentConfig.tokenBadge}
                      </span>
                    </div>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#8a716e]">
                        <span className="material-symbols-outlined text-[18px]">vpn_key</span>
                      </div>
                      <input
                        type="text"
                        maxLength={currentConfig.tokenMaxlength}
                        className="w-full pl-9 pr-3.5 py-2.5 bg-[#fcf8f3] text-[#1d1b16] text-[13.5px] font-bold tracking-widest rounded-xl outline-none focus:bg-[#ffffff] focus:border-[#680c0d] transition-all placeholder:text-[#8a716e] border border-[#dec0bc]/60 font-mono"
                        value={tokenValue}
                        onChange={(e) => setTokenValue(e.target.value)}
                        placeholder={currentConfig.tokenPlaceholder}
                      />
                    </div>
                  </div>

                  {/* Error Banner */}
                  {errorMessage && (
                    <div className="p-3 rounded-xl bg-[#ffdad6]/60 border border-[#ba1a1a]/30 text-[#ba1a1a] text-[12px] flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-[18px] text-[#ba1a1a] shrink-0">error</span>
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {/* Submit CTA Button */}
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3 px-6 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-['Playfair_Display',serif] text-[16.5px] tracking-wide shadow-md hover:shadow-lg transition-all duration-200 flex items-center justify-center gap-3 cursor-pointer disabled:opacity-80"
                    >
                      <span className="material-symbols-outlined text-[20px] text-[#ffe088]">
                        history_edu
                      </span>
                      <span className="font-bold">
                        {loading ? 'Verificando Notarialmente...' : 'Ingresar al Despacho'}
                      </span>
                      <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                    </button>
                  </div>

                  {/* Verification Feedback */}
                  {loading && (
                    <div className="p-2.5 rounded-xl bg-[#f3ede4] border border-[#450003]/15 text-[#450003] text-[11px] font-semibold flex items-center justify-center gap-2">
                      <span className="material-symbols-outlined text-[17px] animate-spin text-[#735c00]">sync</span>
                      <span>{feedbackText}</span>
                    </div>
                  )}
                </form>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Modal Scrapbook de Acceso Concedido Notarial */}
      {modalOpen && authenticatedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="relative bg-[#ffffff] max-w-md w-full rounded-2xl shadow-2xl border border-[#dec0bc]/60 p-6 sm:p-8 overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#450003] via-[#735c00] to-[#450003]"></div>

            <div className="text-center pt-2">
              <div className="w-14 h-14 mx-auto rounded-full bg-gradient-to-br from-[#680c0d] to-[#450003] shadow-[0_4px_16px_rgba(104,12,13,0.35)] flex items-center justify-center text-[#ffe088] mb-3 ring-3 ring-[#e9c349]/40">
                <span className="material-symbols-outlined text-[28px]">verified</span>
              </div>

              <span className="inline-block px-3 py-0.5 rounded-full bg-[#ede7de] text-[#450003] text-[11px] uppercase tracking-wider font-bold mb-2">
                Acreditación Notarial Plena
              </span>

              <h3 className="font-['Playfair_Display',serif] text-[22px] text-[#43010f] font-bold mb-1">
                ¡Acceso Concedido al SGD!
              </h3>
              <p className="text-[13px] text-[#57423f] max-w-xs mx-auto mb-4 leading-normal">
                {currentConfig.modalMsg}
              </p>

              <div className="bg-[#f9f3ea] rounded-xl p-3.5 text-left border border-[#dec0bc]/30 space-y-2 mb-4 shadow-inner">
                <div className="flex items-center justify-between text-xs border-b border-[#dec0bc]/20 pb-1.5">
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold">Investidura:</span>
                  <span className="font-bold text-[#450003]">{authenticatedUser.fullName}</span>
                </div>
                <div className="flex items-center justify-between text-xs border-b border-[#dec0bc]/20 pb-1.5">
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold">Identidad Validada:</span>
                  <span className="font-mono text-[#1d1b16] font-semibold truncate max-w-[200px]">
                    {authenticatedUser.email}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs border-b border-[#dec0bc]/20 pb-1.5">
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold">Perfil Asignado:</span>
                  <span className="font-bold text-[#735c00]">{authenticatedUser.level}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold">Trazabilidad SHA-256:</span>
                  <span className="font-mono text-[10px] text-[#43010f] font-semibold">REG-#AR-77492-OK</span>
                </div>
              </div>

              <button
                type="button"
                onClick={proceedToWorkspace}
                className="w-full py-3 px-5 rounded-xl bg-[#450003] hover:bg-[#43010f] text-[#ffffff] text-[13px] font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">menu_book</span>
                <span>Abrir Despacho Notarial</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Horizontal Continuous & Symmetrical Footer Bar */}
      <footer className="w-full bg-[#f3ede4] border-t border-[#dec0bc]/45 px-4 md:px-10 py-3">
        <div className="max-w-6xl mx-auto text-center">
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10.5px] text-[#57423f]">
            <span className="font-medium text-[#1d1b16]">Certificación Criptográfica Notarial</span>
            <span aria-hidden="true" className="text-[#dec0bc]">·</span>
            <span>Palacio de Gobierno • Maracay</span>
            <span aria-hidden="true" className="text-[#dec0bc]">·</span>
            <span>Mesa Técnica de Soporte SGD</span>
            <span aria-hidden="true" className="text-[#dec0bc]">·</span>
            <span>Cifrado SHA-256 Protocolo Archival</span>
            <span aria-hidden="true" className="text-[#dec0bc]">·</span>
            <span>Soberanía Documental</span>
            <span aria-hidden="true" className="text-[#dec0bc]">·</span>
            <span>© Sistema de Gestión de Archivo y Documentación Soberana • Estado Aragua</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
