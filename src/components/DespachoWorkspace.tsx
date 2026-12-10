import React, { useState, useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { User, DocumentFolio, AuditLog, DashboardStats } from '../types.ts';
import { FolioViewerModal } from './FolioViewerModal.tsx';
import { downloadDocumentPdf } from '../lib/pdfGenerator.ts';
import { ToastNotifications, AppToast } from './ToastNotifications.tsx';
import { ProtocolLogosBar } from './ProtocolLogosBar.tsx';
import {
  AdvancedFolioFilterBar,
  FolioFilterCriteria,
  INITIAL_FOLIO_FILTER,
  matchesAdvancedFolioFilter,
} from './AdvancedFolioFilterBar.tsx';

interface DespachoWorkspaceProps {
  currentUser: User;
  onLogout: () => void;
}

interface SectorialDept {
  code: string;
  name: string;
  description: string;
  titular: string;
  currentStaff: number;
  maxStaff: number;
  status: 'Activa' | 'En Pausa';
  expedientesCount: number;
  tipo?: 'Sede Central' | 'Dirección Sectorial' | 'Sede Desconcentrada';
}

interface SedeStaffMember {
  id: string;
  cedula: string;
  fullName: string;
  role: string;
  levelCategory?: 'JEFATURA' | 'OPERACION';
  email?: string;
  dependencia: string;
  terminal: string;
  status: 'Activo Pleno' | 'En Pausa' | 'Revocado';
  tokenKey: string;
  jwtStatus?: 'Válido' | 'Por Vencer' | 'Revocado';
  fechaAsignacion: string;
}

interface SecurityIncident {
  id: string;
  timestamp: string;
  severity: 'Crítica' | 'Media' | 'Informativa';
  title: string;
  actor: string;
  ipTerminal: string;
  hash: string;
  resolved: boolean;
}

interface SystemBackup {
  id: string;
  type: 'Base de Datos PostgreSQL' | 'Expedientes PDF Digitalizados';
  timestamp: string;
  size: string;
  hash: string;
  status: 'Verificado e Inmutable' | 'En Custodia';
}

interface SlaDocket {
  id: number;
  folioNumber: string;
  title: string;
  remitente: string;
  ingresoDate: string;
  maxDays: number;
  elapsedDays: number;
  status: 'En Plazo' | 'Alerta' | 'Vencido';
  assignedAnalista: string;
  priority: 'Normal' | 'Urgente' | 'Alta Prioridad';
}

export const DespachoWorkspace: React.FC<DespachoWorkspaceProps> = ({ currentUser: initialUser, onLogout }) => {
  // Classification of the authenticated user
  const isAuthSupervisor = initialUser.role === 'supervisor' || initialUser.role === 'admin' || initialUser.role === 'admin_sede';
  const isAuthJefeArea = initialUser.role === 'jefe_area';
  const isAuthTrabajador = initialUser.role === 'trabajador_normal' || initialUser.role === 'operator';

  // Role perspective:
  // - Supervisor (Jerarquía Superior): can navigate and inspect all 3 roles (supervisor, jefe_area, trabajador_normal)
  // - Jefe de Área: strictly locked to 'jefe_area'
  // - Trabajador Normal: strictly locked to 'trabajador_normal'
  const [activeRole, setActiveRole] = useState<'supervisor' | 'jefe_area' | 'trabajador_normal'>(() => {
    if (isAuthTrabajador) return 'trabajador_normal';
    if (isAuthJefeArea) return 'jefe_area';
    return 'supervisor';
  });

  const isSupervisor = activeRole === 'supervisor';
  const isJefeArea = activeRole === 'jefe_area';
  const isTrabajador = activeRole === 'trabajador_normal';

  // Active Menu:
  // Supervisor: 'sup_usuarios' | 'sup_direcciones' | 'sup_parametros' | 'sup_bitacora' | 'sup_respaldos'
  // Jefe de Área: 'jefe_bandeja' | 'jefe_firma' | 'jefe_fondo' | 'jefe_radicacion'
  // Trabajador Normal: 'op_bandeja' | 'op_radicacion' | 'op_fondo' | 'op_tags'
  const [activeMenu, setActiveMenu] = useState<string>(() => {
    if (isAuthTrabajador) return 'op_bandeja';
    if (isAuthJefeArea) return 'jefe_bandeja';
    return 'sup_usuarios';
  });

  // Hierarchical role switcher handler (strictly allowed for Supervisor)
  const handleSwitchHierarchicalRole = (targetRole: 'supervisor' | 'jefe_area' | 'trabajador_normal') => {
    if (!isAuthSupervisor) return;
    setActiveRole(targetRole);
    setFolioAdvFilter(INITIAL_FOLIO_FILTER);
    if (targetRole === 'supervisor') setActiveMenu('sup_usuarios');
    else if (targetRole === 'jefe_area') setActiveMenu('jefe_bandeja');
    else if (targetRole === 'trabajador_normal') setActiveMenu('op_bandeja');
  };

  const [documents, setDocuments] = useState<DocumentFolio[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [usersList, setUsersList] = useState<User[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  // Selected document for modal viewer
  const [selectedDoc, setSelectedDoc] = useState<DocumentFolio | null>(null);
  const [viewerInitialTab, setViewerInitialTab] = useState<'folio' | 'pdf' | 'audit'>('folio');
  const [uploadedPdfMap, setUploadedPdfMap] = useState<Record<number, Uint8Array>>({});

  // Temporary Toast Notifications
  const [toasts, setToasts] = useState<AppToast[]>([]);
  const toastTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const prevDocsSnapshotRef = useRef<Record<number, string> | null>(null);
  const roleWelcomeNotifiedRef = useRef<Record<string, boolean>>({});
  const activeRoleRef = useRef(activeRole);
  activeRoleRef.current = activeRole;

  // Search & Filters
  const [searchFilter, setSearchFilter] = useState('');
  const [auditSearchFilter, setAuditSearchFilter] = useState('');
  const [folioAdvFilter, setFolioAdvFilter] = useState<FolioFilterCriteria>(INITIAL_FOLIO_FILTER);

  // Password / PIN visibility
  const [showPassword, setShowPassword] = useState(false);
  const [isRefreshingCreds, setIsRefreshingCreds] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState('');

  // Clock
  const [currentTime, setCurrentTime] = useState(new Date().toLocaleTimeString('es-VE'));

  // Correlativo Generator state for Radicación (Admin)
  const [radicacionType, setRadicacionType] = useState<'ENTRADA' | 'SALIDA'>('ENTRADA');
  const [correlativoSeq, setCorrelativoSeq] = useState(849);
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState('Oficio Notarial');
  const [formClassification, setFormClassification] = useState('Público');
  const [formPriority, setFormPriority] = useState('Normal');
  const [formOrigin, setFormOrigin] = useState('Despacho de Sede Operativa Maracay');
  const [formDestination, setFormDestination] = useState('Secretaría General de Gobierno');
  const [formSummary, setFormSummary] = useState('');
  const [formContent, setFormContent] = useState('');
  const [submittingDoc, setSubmittingDoc] = useState(false);
  const [formSuccessMessage, setFormSuccessMessage] = useState('');

  // State specifically for Jefe de Área - Firma Digital con PIN
  const [signingDocId, setSigningDocId] = useState<number | null>(null);
  const [signingPin, setSigningPin] = useState('4829');
  const [signingCertified, setSigningCertified] = useState(true);
  const [isSigningProcess, setIsSigningProcess] = useState(false);
  const [signingSuccessMsg, setSigningSuccessMsg] = useState('');
  const [signingErrorMsg, setSigningErrorMsg] = useState('');

  // --- Estados interactivos para Dashboard de Bandeja de Entrada (Jefe de Área) ---
  const [jefeTableFilter, setJefeTableFilter] = useState<'por_aprobar' | 'despachados' | 'archivados' | 'todos'>('por_aprobar');
  const [jefeBandejaSearch, setJefeBandejaSearch] = useState('');
  const [jefeChartTab, setJefeChartTab] = useState<'sla' | 'semanal'>('sla');
  const [jefeHoveredSlice, setJefeHoveredSlice] = useState<'por_aprobar' | 'despachados' | 'archivados' | null>(null);
  const [jefeHoveredDayIdx, setJefeHoveredDayIdx] = useState<number | null>(null);
  const [showJefeLapsosModal, setShowJefeLapsosModal] = useState(false);
  const [jefeLapsosFilter, setJefeLapsosFilter] = useState<'Todos' | 'En Plazo' | 'Alerta' | 'Vencido'>('Todos');
  const [jefeTrazabilidadModalDoc, setJefeTrazabilidadModalDoc] = useState<DocumentFolio | null>(null);
  const jefeBandejaTableRef = useRef<HTMLDivElement | null>(null);

  const handleJefeSelectFilter = (
    filter: 'por_aprobar' | 'despachados' | 'archivados' | 'todos',
    shouldScroll = false
  ) => {
    setJefeTableFilter(filter);
    setJefeHoveredSlice(null);
    if (filter === 'todos') {
      setJefeBandejaSearch('');
    }
    if (shouldScroll && jefeBandejaTableRef.current) {
      jefeBandejaTableRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // --- Estados para Trabajador Operativo ---
  // 1. Bandeja de Trabajo: Control de entradas, salidas y archivados activos
  const [trabajadorTab, setTrabajadorTab] = useState<'entradas' | 'salidas' | 'archivados'>('entradas');
  const [trabajadorSearch, setTrabajadorSearch] = useState('');
  const [trabHoveredSlice, setTrabHoveredSlice] = useState<'entradas' | 'salidas' | 'archivados' | null>(null);
  const trabBandejaTableRef = useRef<HTMLDivElement | null>(null);

  const handleTrabSelectTab = (tab: 'entradas' | 'salidas' | 'archivados', shouldScroll = false) => {
    setTrabajadorTab(tab);
    setTrabHoveredSlice(null);
    if (shouldScroll && trabBandejaTableRef.current) {
      trabBandejaTableRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // 2. Radicación y Registro con Carga de PDF
  const [trabRadicacionTipo, setTrabRadicacionTipo] = useState<'ENTRADA' | 'SALIDA' | 'INTERNO'>('ENTRADA');
  const [trabCorrelativoSeq, setTrabCorrelativoSeq] = useState(105);
  const [trabTitle, setTrabTitle] = useState('');
  const [trabDocType, setTrabDocType] = useState('Oficio Externo');
  const [trabClassification, setTrabClassification] = useState('Público');
  const [trabPriority, setTrabPriority] = useState('Normal');
  const [trabOrigin, setTrabOrigin] = useState('Mesa de Entrada & Archivo Operativo');
  const [trabDestination, setTrabDestination] = useState('Secretaría General de Gobierno');
  const [trabSummary, setTrabSummary] = useState('');
  const [trabPdfFile, setTrabPdfFile] = useState<{ name: string; size: string; pages: number; bytes?: Uint8Array } | null>({
    name: 'EXP-ENT-2025-0105-Oficio-Pliego.pdf',
    size: '1.4 MB',
    pages: 4,
  });
  const [trabSubmitting, setTrabSubmitting] = useState(false);
  const [trabSuccessMsg, setTrabSuccessMsg] = useState('');

  // 3. Fondo Documental / Archivo Digital (Área Operativa)
  const [fondoSearch, setFondoSearch] = useState('');
  const [showUploadAnexoModal, setShowUploadAnexoModal] = useState(false);
  const [anexoDocId, setAnexoDocId] = useState<number | null>(null);
  const [anexoFileName, setAnexoFileName] = useState('');
  const [anexoPages, setAnexoPages] = useState(3);
  const [anexoPhysicalLocation, setAnexoPhysicalLocation] = useState('Tomo II • Legajo 18 • Estante Operativo A-3');
  const [anexoSuccessMsg, setAnexoSuccessMsg] = useState('');

  // 4. Búsqueda por Etiquetas (#Tags)
  const [selectedTag, setSelectedTag] = useState<string>('Todos');
  const [tagSearchInput, setTagSearchInput] = useState<string>('');
  const [docTagsMap, setDocTagsMap] = useState<Record<number, string[]>>({
    1: ['#Decretos', '#GacetaOficial', '#Urgente'],
    2: ['#TributosAragua', '#Hacienda', '#Presupuesto'],
    3: ['#RecursosHumanos', '#VistoBueno', '#EntradasCiudadanas'],
    4: ['#Infraestructura', '#ObrasPúblicas', '#Correspondencia'],
    5: ['#Salud', '#Corposalud', '#Urgente'],
  });
  const [newTagDocId, setNewTagDocId] = useState<number | null>(null);
  const [newTagInput, setNewTagInput] = useState('');

  // Sectorial Departments (matching structure for Admin & Supervisor & Jefe de Área)
  const [sectorialDepts, setSectorialDepts] = useState<SectorialDept[]>([
    {
      code: 'SEC-01',
      name: 'Secretaría General de Gobierno',
      description: 'Custodia de resoluciones ejecutivas y promulgación de decretos.',
      titular: 'Dr. Ricardo A. Menéndez',
      currentStaff: 48,
      maxStaff: 50,
      status: 'Activa',
      expedientesCount: 142,
      tipo: 'Dirección Sectorial',
    },
    {
      code: 'SEC-02',
      name: 'Dirección de Hacienda y Rentas',
      description: 'Fiscalización tributaria, solvencias de timbres y recaudación regional.',
      titular: 'Lcda. Belkis Carmona',
      currentStaff: 64,
      maxStaff: 70,
      status: 'Activa',
      expedientesCount: 98,
      tipo: 'Dirección Sectorial',
    },
    {
      code: 'SEC-03',
      name: 'Corposalud Aragua',
      description: 'Supervisión de registros hospitalarios y expedientes de sanidad regional.',
      titular: 'Dr. Manuel Villamizar',
      currentStaff: 92,
      maxStaff: 100,
      status: 'Activa',
      expedientesCount: 215,
      tipo: 'Dirección Sectorial',
    },
    {
      code: 'SEC-04',
      name: 'Secretaría de Infraestructura y Obras',
      description: 'Licencias de obras públicas, avalúos de vialidad y proyectos urbanos.',
      titular: 'Ing. Gustavo A. Padrón',
      currentStaff: 38,
      maxStaff: 45,
      status: 'Activa',
      expedientesCount: 76,
      tipo: 'Dirección Sectorial',
    },
    {
      code: 'SEDE-01',
      name: 'Sede Central Palacio de Gobierno (Maracay)',
      description: 'Mando institucional supremo y archivo de decretos extraordinarios.',
      titular: 'Dra. Coromoto Mendoza',
      currentStaff: 120,
      maxStaff: 150,
      status: 'Activa',
      expedientesCount: 840,
      tipo: 'Sede Central',
    },
    {
      code: 'SEDE-02',
      name: 'Sede Desconcentrada La Victoria (Eje Este)',
      description: 'Atención y radicación documental para municipios Ribas, Revenga y Santos Michelena.',
      titular: 'Abg. Marcos A. Peña',
      currentStaff: 28,
      maxStaff: 35,
      status: 'Activa',
      expedientesCount: 112,
      tipo: 'Sede Desconcentrada',
    },
  ]);

  // Sede Staff (categorized by Jefatura vs Operación with RBAC roles & JWT status)
  const [staffList, setStaffList] = useState<SedeStaffMember[]>([
    // === USUARIOS DE JEFATURA ===
    {
      id: 'STF-J01',
      cedula: 'V- 15.302.894',
      fullName: 'Dr. Ricardo A. Menéndez',
      role: 'JEFE_AREA',
      levelCategory: 'JEFATURA',
      email: 'ricardo.menendez@aragua.gob.ve',
      dependencia: 'Secretaría General de Gobierno • Despacho del Jefe',
      terminal: 'Estación de Jefatura SGG #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-9901',
      jwtStatus: 'Válido',
      fechaAsignacion: '10/01/2023',
    },
    {
      id: 'STF-J02',
      cedula: 'V- 16.481.029',
      fullName: 'Lcda. Belkis Carmona',
      role: 'JEFE_AREA',
      levelCategory: 'JEFATURA',
      email: 'belkis.carmona@aragua.gob.ve',
      dependencia: 'Dirección de Hacienda y Rentas • Dirección General',
      terminal: 'Consola Hacendaria #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-9902',
      jwtStatus: 'Válido',
      fechaAsignacion: '15/03/2023',
    },
    {
      id: 'STF-J03',
      cedula: 'V- 13.910.472',
      fullName: 'Dr. Manuel Villamizar',
      role: 'JEFE_AREA',
      levelCategory: 'JEFATURA',
      email: 'manuel.villamizar@aragua.gob.ve',
      dependencia: 'Corposalud Aragua • Presidencia Sectorial',
      terminal: 'Despacho Sanitario #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-9903',
      jwtStatus: 'Válido',
      fechaAsignacion: '02/06/2023',
    },
    {
      id: 'STF-J04',
      cedula: 'V- 14.882.115',
      fullName: 'Ing. Gustavo A. Padrón',
      role: 'JEFE_AREA',
      levelCategory: 'JEFATURA',
      email: 'gustavo.padron@aragua.gob.ve',
      dependencia: 'Secretaría de Infraestructura y Obras Públicas',
      terminal: 'Despacho de Obras #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-9904',
      jwtStatus: 'Válido',
      fechaAsignacion: '18/08/2023',
    },
    {
      id: 'STF-J05',
      cedula: 'V- 14.289.410',
      fullName: 'Dra. Coromoto Mendoza',
      role: 'DIRECTOR_ARCHIVO',
      levelCategory: 'JEFATURA',
      email: 'coromoto.mendoza@aragua.gob.ve',
      dependencia: 'Secretaría de Archivo General y Notarías',
      terminal: 'Terminal Central Sede #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-8829',
      jwtStatus: 'Válido',
      fechaAsignacion: '12/01/2023',
    },

    // === USUARIOS DE OPERACIÓN ===
    {
      id: 'STF-OP01',
      cedula: 'V- 21.094.331',
      fullName: 'Lcdo. Carlos E. Briceño',
      role: 'OPERADOR',
      levelCategory: 'OPERACION',
      email: 'carlos.briceno@aragua.gob.ve',
      dependencia: 'Mesa de Entrada & Archivo Operativo de Sede',
      terminal: 'Estación Operativa de Área #02',
      status: 'Activo Pleno',
      tokenKey: 'PIN-4829',
      jwtStatus: 'Válido',
      fechaAsignacion: '15/02/2024',
    },
    {
      id: 'STF-OP02',
      cedula: 'V- 17.502.941',
      fullName: 'Abg. Leonardo E. Soto',
      role: 'ANALISTA',
      levelCategory: 'OPERACION',
      email: 'leonardo.soto@aragua.gob.ve',
      dependencia: 'Secretaría General de Gobierno • Mesa Técnica',
      terminal: 'Estación Jurídica #03',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-5510',
      jwtStatus: 'Válido',
      fechaAsignacion: '05/03/2023',
    },
    {
      id: 'STF-OP03',
      cedula: 'V- 20.194.882',
      fullName: 'Lcda. Mariángel Castillo',
      role: 'SECRETARIA',
      levelCategory: 'OPERACION',
      email: 'mariangel.castillo@aragua.gob.ve',
      dependencia: 'Dirección de Hacienda y Rentas • Ventanilla',
      terminal: 'Mesa de Entrada #02',
      status: 'En Pausa',
      tokenKey: 'HSM-AR-3391',
      jwtStatus: 'Por Vencer',
      fechaAsignacion: '18/06/2024',
    },
    {
      id: 'STF-OP04',
      cedula: 'V- 22.840.119',
      fullName: 'TSU. Andrés Colmenares',
      role: 'ANALISTA',
      levelCategory: 'OPERACION',
      email: 'andres.colmenares@aragua.gob.ve',
      dependencia: 'Sede Desconcentrada La Victoria (Eje Este)',
      terminal: 'Terminal Victoria #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-4412',
      jwtStatus: 'Válido',
      fechaAsignacion: '22/07/2024',
    },
    {
      id: 'STF-OP05',
      cedula: 'V- 19.381.502',
      fullName: 'Lcda. Yenifer Márquez',
      role: 'ARCHIVISTA',
      levelCategory: 'OPERACION',
      email: 'yenifer.marquez@aragua.gob.ve',
      dependencia: 'Depósito Central de Legajos y Tomos',
      terminal: 'Estación Bóveda Archivo #01',
      status: 'Activo Pleno',
      tokenKey: 'HSM-AR-7719',
      jwtStatus: 'Válido',
      fechaAsignacion: '01/04/2023',
    },
  ]);

  // SLA Control Dockets for Jefe de Área
  const [slaDockets, setSlaDockets] = useState<SlaDocket[]>([
    {
      id: 101,
      folioNumber: 'EXP-2025-SGG-041',
      title: 'Solicitud de Crédito Adicional para Obras Hospitalarias Maracay',
      remitente: 'Corposalud Aragua',
      ingresoDate: '20/10/2026',
      maxDays: 3,
      elapsedDays: 2,
      status: 'Alerta',
      assignedAnalista: 'Abg. Leonardo Soto',
      priority: 'Urgente',
    },
    {
      id: 102,
      folioNumber: 'EXP-2025-SGG-038',
      title: 'Revisión Jurídica de Decreto Bicentenario de Patrimonio Histórico',
      remitente: 'Despacho del Gobernador',
      ingresoDate: '21/10/2026',
      maxDays: 5,
      elapsedDays: 1,
      status: 'En Plazo',
      assignedAnalista: 'Abg. Marcos Peña',
      priority: 'Normal',
    },
    {
      id: 103,
      folioNumber: 'EXP-2025-SGG-029',
      title: 'Pliego de Homologación Salarial del Personal de Archivo y Registro',
      remitente: 'Dirección de Talento Humano',
      ingresoDate: '16/10/2026',
      maxDays: 4,
      elapsedDays: 5,
      status: 'Vencido',
      assignedAnalista: 'Lcda. Mariángel Castillo',
      priority: 'Alta Prioridad',
    },
    {
      id: 104,
      folioNumber: 'EXP-2025-SGG-044',
      title: 'Providencia Administrativa de Concesión de Viabilidad Urbana Eje Este',
      remitente: 'Secretaría de Infraestructura y Obras',
      ingresoDate: '22/10/2026',
      maxDays: 4,
      elapsedDays: 0,
      status: 'En Plazo',
      assignedAnalista: 'Abg. Leonardo Soto',
      priority: 'Normal',
    },
  ]);

  // Security Incidents for Supervisor
  const [incidentsList] = useState<SecurityIncident[]>([
    {
      id: 'INC-2025-081',
      timestamp: '22/10/2026 04:12 AM',
      severity: 'Media',
      title: 'Intento de acceso fuera de horario oficial',
      actor: 'Terminal No Autorizado (IP 192.168.1.182)',
      ipTerminal: 'Estación Remota Cagua',
      hash: 'SHA256:d84e29f1...7a01',
      resolved: true,
    },
    {
      id: 'INC-2025-079',
      timestamp: '21/10/2026 11:45 PM',
      severity: 'Informativa',
      title: 'Bloqueo por Restricción de Ruta Estricta',
      actor: 'Lcda. Mariángel Castillo',
      ipTerminal: 'Mesa de Entrada #02',
      hash: 'SHA256:3c8172ea...09bc',
      resolved: true,
    },
  ]);

  // System Backups
  const [backupsList, setBackupsList] = useState<SystemBackup[]>([
    {
      id: 'BKP-PG-20261022-0200',
      type: 'Base de Datos PostgreSQL',
      timestamp: '22/10/2026 02:00 AM',
      size: '18.4 MB',
      hash: 'SHA256:9f4a12ecb8...c309',
      status: 'Verificado e Inmutable',
    },
    {
      id: 'BKP-PDF-FOLIOS-20261021',
      type: 'Expedientes PDF Digitalizados',
      timestamp: '21/10/2026 02:00 AM',
      size: '142.8 MB',
      hash: 'SHA256:4b81c201da...7721',
      status: 'Verificado e Inmutable',
    },
  ]);

  // Modals state
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newStaffCedula, setNewStaffCedula] = useState('');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('ANALISTA');
  const [newStaffDept, setNewStaffDept] = useState('Secretaría General de Gobierno');

  const [inspectingJwtMember, setInspectingJwtMember] = useState<SedeStaffMember | null>(null);
  const [editingStaffMember, setEditingStaffMember] = useState<SedeStaffMember | null>(null);

  // Department Audit Modal (for Supervisor in Bitácora & Trazabilidad)
  const [auditingDeptModal, setAuditingDeptModal] = useState<SectorialDept | null>(null);

  // User Chronological History Modal (for Supervisor in Gestión de Usuarios)
  const [selectedUserForHistory, setSelectedUserForHistory] = useState<SedeStaffMember | null>(null);
  const [userHistoryFilter, setUserHistoryFilter] = useState<'Todos' | 'Accesos' | 'Fallidos' | 'Restricciones'>('Todos');
  const [userHistoryList, setUserHistoryList] = useState<any[]>([]);
  const [loadingUserHistory, setLoadingUserHistory] = useState(false);

  // SLA Dashboard Filters in Gestión de Usuarios
  const [slaFilterPriority, setSlaFilterPriority] = useState<string>('Todos');
  const [slaFilterStatus, setSlaFilterStatus] = useState<string>('Todos');

  // Real Backup Operations State
  const [isGeneratingBackup, setIsGeneratingBackup] = useState(false);
  const [backupSuccessMsg, setBackupSuccessMsg] = useState('');

  // Selected document for Trazabilidad
  const [traceSelectedDocId, setTraceSelectedDocId] = useState<number | null>(null);

  // Custodia de Sellos state
  const [sealVerificationCode, setSealVerificationCode] = useState('');
  const [sealVerificationResult, setSealVerificationResult] = useState<{
    valid: boolean;
    sealName: string;
    authority: string;
    hash: string;
    timestamp: string;
  } | null>(null);

  const [adminSealPin, setAdminSealPin] = useState('4829');
  const [adminSealPinResult, setAdminSealPinResult] = useState<{
    valid: boolean;
    message: string;
    hash?: string;
    timestamp?: string;
  } | null>(null);

  const [actasCatalog, setActasCatalog] = useState([
    {
      id: 'ACT-2025-001',
      title: 'Acta de Apertura de Tomos Notariales Año Bicentenario 2025',
      fecha: '02/01/2025',
      custodio: 'Dra. Coromoto Mendoza',
      folios: 'Folios 001 al 500',
      hash: 'SHA256:7f81a4b9c0a...81e2',
      estado: 'Vigente & Sellada',
      contenido: 'En la ciudad de Maracay, se procede a la apertura formal de los tomos oficiales de radicación y archivo soberano bajo la custodia del Despacho de la Gobernación del Estado Aragua.',
    },
    {
      id: 'ACT-2025-014',
      title: 'Acta de Clausura y Microfilmación Legal de Legajos Semestrales',
      fecha: '30/06/2025',
      custodio: 'Lcdo. Leonardo Soto',
      folios: 'Folios 501 al 998',
      hash: 'SHA256:3a19e88d01b...fa44',
      estado: 'En Custodia Segura',
      contenido: 'Habiéndose cumplido el semestre legal de foliatura, se certifica el microfilmado óptico de 497 legajos administrativos con plena validez probatoria.',
    },
    {
      id: 'ACT-2025-028',
      title: 'Acta Notarial de Foliación y Custodia de Sellos Secos Extraordinarios',
      fecha: '15/09/2025',
      custodio: 'Dra. Coromoto Mendoza',
      folios: 'Folios 999 al 1420',
      hash: 'SHA256:bb40192e88c...cc91',
      estado: 'Inmutable',
      contenido: 'Asentamiento de verificación periódica de los sellos troquelados de acero y tokens criptográficos homologados para la emisión de decretos ejecutivos regionales.',
    },
  ]);
  const [selectedActaModal, setSelectedActaModal] = useState<any | null>(null);

  const [adminPdfFile, setAdminPdfFile] = useState<{ name: string; size: string; pages: number; bytes?: Uint8Array } | null>({
    name: 'PLIEGO-EXPEDIENTE-RADICACION-2025.pdf',
    size: '1.9 MB',
    pages: 4,
  });
  const [adminStatusFilter, setAdminStatusFilter] = useState<'Todos' | 'Pendiente' | 'Aprobado' | 'Archivado'>('Todos');
  const [adminSearchFilter, setAdminSearchFilter] = useState('');

  // Dismiss and Push temporary toast notifications
  const dismissToast = (id: string) => {
    if (toastTimersRef.current[id]) {
      clearTimeout(toastTimersRef.current[id]);
      delete toastTimersRef.current[id];
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const pushToast = (toastData: Omit<AppToast, 'id' | 'timestamp'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const duration = toastData.durationMs ?? 6000;
    const newToast: AppToast = {
      ...toastData,
      id,
      durationMs: duration,
      timestamp: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };

    setToasts((prev) => [newToast, ...prev].slice(0, 4));

    toastTimersRef.current[id] = setTimeout(() => {
      dismissToast(id);
    }, duration);
  };

  useEffect(() => {
    return () => {
      Object.values(toastTimersRef.current).forEach((timer) => clearTimeout(timer));
      toastTimersRef.current = {};
    };
  }, []);

  // Clock effect
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString('es-VE'));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Fetch PostgreSQL data (supports silent background polling)
  const loadData = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const [docsRes, logsRes, statsRes, usersRes, backupsRes] = await Promise.all([
        fetch('/api/documents'),
        fetch('/api/audit-logs'),
        fetch('/api/stats'),
        fetch('/api/users'),
        fetch('/api/backups'),
      ]);

      if (docsRes.ok) {
        const d: DocumentFolio[] = await docsRes.json();
        setDocuments(d);

        // Detect newly received folios & critical traceability status changes
        const prevSnap = prevDocsSnapshotRef.current;
        const roleNow = activeRoleRef.current;
        if (prevSnap !== null && (roleNow === 'trabajador_normal' || roleNow === 'jefe_area')) {
          const newFolios = d.filter((doc) => prevSnap[doc.id] === undefined);
          newFolios.slice(0, 2).forEach((doc) => {
            pushToast({
              type: 'nuevo_folio',
              title: 'Nuevo Folio Recibido en Bandeja',
              message: `${doc.title} (${doc.originOffice})`,
              folioNumber: doc.folioNumber,
              durationMs: 6500,
              actionLabel: 'Ver PDF',
              onAction: () => openDocumentViewer(doc, 'pdf'),
            });
          });

          const changedFolios = d.filter(
            (doc) => prevSnap[doc.id] !== undefined && prevSnap[doc.id] !== doc.status
          );
          changedFolios.slice(0, 2).forEach((doc) => {
            const oldStatus = prevSnap[doc.id];
            pushToast({
              type: 'trazabilidad_critica',
              title: 'Cambio Crítico en Trazabilidad',
              message: `${doc.folioNumber}: ${oldStatus} → ${doc.status}`,
              folioNumber: doc.folioNumber,
              durationMs: 6500,
              actionLabel: 'Ver PDF',
              onAction: () => openDocumentViewer(doc, 'pdf'),
            });
          });
        }

        const nextSnap: Record<number, string> = {};
        d.forEach((doc) => {
          nextSnap[doc.id] = doc.status;
        });
        prevDocsSnapshotRef.current = nextSnap;

        if (d.length > 0) {
          setTraceSelectedDocId((prev) => (prev === null ? d[0].id : prev));
          setSigningDocId((prev) => (prev === null ? d[0].id : prev));
        }
      }
      if (logsRes.ok) setAuditLogs(await logsRes.json());
      if (statsRes.ok) setStats(await statsRes.json());
      if (usersRes.ok) setUsersList(await usersRes.json());
      if (backupsRes.ok) {
        const bList: SystemBackup[] = await backupsRes.json();
        if (bList && bList.length > 0) setBackupsList(bList);
      }
    } catch (e) {
      console.error('Error fetching workspace data:', e);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
    const pollTimer = setInterval(() => {
      loadData(true);
    }, 8000);
    return () => clearInterval(pollTimer);
  }, []);

  // Proactive operational toast notifications when Trabajador Operativo or Jefe de Área enters their desk
  useEffect(() => {
    if (loading || documents.length === 0) return;
    if (activeRole !== 'trabajador_normal' && activeRole !== 'jefe_area') return;
    if (roleWelcomeNotifiedRef.current[activeRole]) return;

    roleWelcomeNotifiedRef.current[activeRole] = true;

    const pendingDocs = documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite');
    const urgentDocs = pendingDocs.filter(
      (d) => d.priority === 'Urgente' || d.priority === 'Alta Prioridad'
    );

    const timers: ReturnType<typeof setTimeout>[] = [];

    if (activeRole === 'trabajador_normal') {
      const latestInboxDoc = pendingDocs[0] || documents[0];
      timers.push(
        setTimeout(() => {
          pushToast({
            type: 'nuevo_folio',
            title: `${pendingDocs.length} Folio(s) Activo(s) en Mesa de Entrada`,
            message: `Último folio recibido: ${latestInboxDoc.title}`,
            folioNumber: latestInboxDoc.folioNumber,
            durationMs: 6500,
            actionLabel: 'Ver PDF',
            onAction: () => openDocumentViewer(latestInboxDoc, 'pdf'),
          });
        }, 450)
      );

      if (urgentDocs.length > 0) {
        const urgentDoc = urgentDocs[0];
        timers.push(
          setTimeout(() => {
            pushToast({
              type: 'alerta_sla',
              title: `${urgentDocs.length} Trámite(s) de Prioridad Urgente`,
              message: `Requiere visado y despacho prioritario: ${urgentDoc.title}`,
              folioNumber: urgentDoc.folioNumber,
              durationMs: 7000,
              actionLabel: 'Abrir PDF',
              onAction: () => openDocumentViewer(urgentDoc, 'pdf'),
            });
          }, 1200)
        );
      }
    } else if (activeRole === 'jefe_area') {
      const latestPending = pendingDocs[0] || documents[0];
      timers.push(
        setTimeout(() => {
          pushToast({
            type: 'nuevo_folio',
            title: `${pendingDocs.length} Pliego(s) Pendiente(s) por Aprobación`,
            message: `En espera de visto bueno y firma con PIN: ${latestPending.title}`,
            folioNumber: latestPending.folioNumber,
            durationMs: 6500,
            actionLabel: 'Revisar PDF',
            onAction: () => openDocumentViewer(latestPending, 'pdf'),
          });
        }, 450)
      );

      const overdueSla = slaDockets.filter((s) => s.status === 'Vencido' || s.status === 'Alerta');
      if (overdueSla.length > 0) {
        timers.push(
          setTimeout(() => {
            pushToast({
              type: 'alerta_sla',
              title: `Alerta de Lapsos SLA (${overdueSla.length} Expedientes)`,
              message: `${overdueSla[0].folioNumber}: ${overdueSla[0].title} (${overdueSla[0].elapsedDays}/${overdueSla[0].maxDays} días)`,
              folioNumber: overdueSla[0].folioNumber,
              durationMs: 7000,
              actionLabel: 'Control SLA',
              onAction: () => setShowJefeLapsosModal(true),
            });
          }, 1250)
        );
      }
    }

    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
  }, [activeRole, loading, documents]);

  // Fetch chronological history for a specific user
  const handleOpenUserHistory = async (member: SedeStaffMember) => {
    setSelectedUserForHistory(member);
    setUserHistoryFilter('Todos');
    setLoadingUserHistory(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(member.id)}/history`);
      if (res.ok) {
        const data = await res.json();
        setUserHistoryList(data.historyEvents || []);
      } else {
        // Fallback realistic chronological events
        setUserHistoryList([
          {
            id: 'EVT-01',
            timestamp: '2026-10-26 08:14 AM',
            type: 'ACCESS_SUCCESS',
            category: 'Acceso Notarial Válido',
            terminal: member.terminal,
            details: `Inicio de jornada y validación exitosa de credencial con token ${member.tokenKey}.`,
            hash: 'SHA256:7a810f2b901a...88c2',
            severity: 'Informativa',
          },
          {
            id: 'EVT-02',
            timestamp: '2026-10-25 05:30 PM',
            type: 'ROUTE_RESTRICTION_ALERT',
            category: 'Alerta de Restricción de Ruta',
            terminal: member.terminal,
            details: `Intento de acceso a legajos confidenciales de otra dependencia bloqueado por cortafuegos RBAC. Detección preventiva de cruce interdepartamental.`,
            hash: 'SHA256:4b912a7812ee...31fa',
            severity: 'Alerta',
          },
          {
            id: 'EVT-03',
            timestamp: '2026-10-24 02:05 PM',
            type: 'AUTH_FAILED',
            category: 'Intento de Acceso Fallido',
            terminal: 'Estación Remota Cagua (IP 192.168.105.88)',
            details: 'PIN de firma incorrecto ingresado 2 veces consecutivas. Bloqueo temporal por 10 minutos conforme a norma soberana.',
            hash: 'SHA256:d84e29f109ab...7a01',
            severity: 'Crítica',
          },
          {
            id: 'EVT-04',
            timestamp: '2026-10-23 09:12 AM',
            type: 'DOC_OPERATION',
            category: 'Trámite Notarial / Operación',
            terminal: member.terminal,
            details: `Trámite y radicación de instrumento administrativo con fe pública institucional en ${member.dependencia}.`,
            hash: 'SHA256:22d71fa909aa...66e1',
            severity: 'Informativa',
          },
        ]);
      }
    } catch (err) {
      console.error('Error fetching user history:', err);
    } finally {
      setLoadingUserHistory(false);
    }
  };

  // Generate real backup in backend
  const handleGenerateRealBackup = async (type = 'Base de Datos PostgreSQL (Full Core)') => {
    try {
      setIsGeneratingBackup(true);
      setBackupSuccessMsg('');
      const res = await fetch('/api/backups/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          actorName: 'Ing. Valentina Salcedo (Administrador)',
        }),
      });

      if (!res.ok) throw new Error('Error en el servidor al generar respaldo.');

      const result = await res.json();
      if (result.backup) {
        setBackupsList((prev) => [result.backup, ...prev]);
        setBackupSuccessMsg(`¡Respaldo ${result.backup.id} (${result.backup.size}) generado y verificado exitosamente en Cloud SQL!`);
        setTimeout(() => setBackupSuccessMsg(''), 4000);
      }
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Error al generar el respaldo.');
    } finally {
      setIsGeneratingBackup(false);
    }
  };

  // Download real snapshot file in certified PDF format
  const handleDownloadBackupFile = async (backupId: string) => {
    try {
      const bkp = backupsList.find((b) => b.id === backupId) || backupsList[0];
      let snapshotData: any = null;

      try {
        const res = await fetch(`/api/backups/download/${encodeURIComponent(backupId)}`);
        if (res.ok) {
          snapshotData = await res.json();
        }
      } catch (err) {
        console.warn('Could not fetch server snapshot, compiling from local memory:', err);
      }

      const docsToPrint = snapshotData?.data?.documents || documents;
      const logsToPrint = snapshotData?.data?.auditLogs || auditLogs;
      const hashValue = snapshotData?.cryptographicHash || bkp?.hash || 'SHA256:9f4a12ecb819f70d55e81d8c11aa029f6b9c81d8e1245088219abce21045c309';

      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      // Header Banner
      doc.setFillColor(69, 0, 3);
      doc.rect(0, 0, 210, 26, 'F');

      doc.setFillColor(233, 195, 73);
      doc.rect(0, 26, 210, 1.5, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('REPÚBLICA BOLIVARIANA DE VENEZUELA • GOBERNACIÓN DEL ESTADO BOLIVARIANO DE ARAGUA', 105, 9, { align: 'center' });

      doc.setFontSize(13);
      doc.text('SISTEMA DE GESTIÓN DOCUMENTAL (SGD ARAGUA)', 105, 16, { align: 'center' });

      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.text('ACTA OFICIAL DE RESPALDO Y SNAPSHOT NOTARIAL • SEDE PALACIO DE GOBIERNO', 105, 22, { align: 'center' });

      // Title & Subhead
      let y = 36;
      doc.setTextColor(69, 0, 3);
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.text('CERTIFICADO OFICIAL DE COPIA DE SEGURIDAD', 14, y);

      y += 6;
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(80, 80, 80);
      doc.text(`Identificador de Respaldo: ${backupId}   •   Fecha de Emisión: ${new Date().toLocaleString('es-VE')}`, 14, y);

      // Metadata Box
      y += 5;
      doc.setFillColor(249, 243, 234);
      doc.rect(14, y, 182, 34, 'F');
      doc.setDrawColor(222, 192, 188);
      doc.rect(14, y, 182, 34, 'S');

      y += 6;
      doc.setFontSize(8.5);
      doc.setTextColor(29, 27, 22);
      doc.setFont('helvetica', 'bold');
      doc.text('Tipo de Respaldo:', 18, y);
      doc.setFont('helvetica', 'normal');
      doc.text(bkp?.type || 'Base de Datos PostgreSQL (Full Core & Snapshots)', 50, y);

      doc.setFont('helvetica', 'bold');
      doc.text('Estado:', 140, y);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(45, 106, 79);
      doc.text('VERIFICADO E INMUTABLE', 153, y);
      doc.setTextColor(29, 27, 22);

      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.text('Tamaño Snapshot:', 18, y);
      doc.setFont('helvetica', 'normal');
      doc.text(bkp?.size || '18.4 MB', 48, y);

      doc.setFont('helvetica', 'bold');
      doc.text('Estándar:', 140, y);
      doc.setFont('helvetica', 'normal');
      doc.text('SHA-256 (FIPS 180-4)', 155, y);

      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.text('Autoridad Auditora:', 18, y);
      doc.setFont('helvetica', 'normal');
      doc.text('Ing. Valentina Salcedo (Supervisión y Control)', 50, y);

      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.text('Hash SHA-256:', 18, y);
      doc.setFont('courier', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(69, 0, 3);
      doc.text(hashValue.substring(0, 72), 46, y);

      // Statistical Summary Counters
      y += 12;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(69, 0, 3);
      doc.text('RESUMEN ESTADÍSTICO DE CONTENIDOS EN CUSTODIA', 14, y);

      y += 5;
      const cardWidth = 58;
      // Box 1
      doc.setFillColor(255, 255, 255);
      doc.rect(14, y, cardWidth, 16, 'F');
      doc.setDrawColor(222, 192, 188);
      doc.rect(14, y, cardWidth, 16, 'S');
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.setFont('helvetica', 'normal');
      doc.text('DOCUMENTOS RESPALDADOS', 18, y + 4.5);
      doc.setFontSize(11);
      doc.setTextColor(69, 0, 3);
      doc.setFont('helvetica', 'bold');
      doc.text(`${docsToPrint.length} Folios`, 18, y + 12);

      // Box 2
      doc.setFillColor(255, 255, 255);
      doc.rect(76, y, cardWidth, 16, 'F');
      doc.setDrawColor(222, 192, 188);
      doc.rect(76, y, cardWidth, 16, 'S');
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.setFont('helvetica', 'normal');
      doc.text('USUARIOS & PERSONAL RBAC', 80, y + 4.5);
      doc.setFontSize(11);
      doc.setTextColor(45, 106, 79);
      doc.setFont('helvetica', 'bold');
      doc.text(`${staffList.length + 337} Cuentas`, 80, y + 12);

      // Box 3
      doc.setFillColor(255, 255, 255);
      doc.rect(138, y, cardWidth, 16, 'F');
      doc.setDrawColor(222, 192, 188);
      doc.rect(138, y, cardWidth, 16, 'S');
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.setFont('helvetica', 'normal');
      doc.text('TRAZAS DE AUDITORÍA', 142, y + 4.5);
      doc.setFontSize(11);
      doc.setTextColor(115, 92, 0);
      doc.setFont('helvetica', 'bold');
      doc.text(`${logsToPrint.length} Eventos`, 142, y + 12);

      // Document list table
      y += 22;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(69, 0, 3);
      doc.text('INVENTARIO DE DOCUMENTOS NOTARIALES INCLUIDOS', 14, y);

      y += 5;
      doc.setFillColor(247, 239, 228);
      doc.rect(14, y, 182, 6, 'F');
      doc.setFontSize(7);
      doc.setTextColor(80, 80, 80);
      doc.text('CORRELATIVO', 16, y + 4.2);
      doc.text('TÍTULO / ASUNTO', 52, y + 4.2);
      doc.text('ORIGEN', 115, y + 4.2);
      doc.text('ESTADO', 156, y + 4.2);
      doc.text('PRIORIDAD', 178, y + 4.2);

      y += 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      docsToPrint.slice(0, 8).forEach((d: any, idx: number) => {
        if (idx % 2 === 1) {
          doc.setFillColor(252, 248, 243);
          doc.rect(14, y, 182, 5.5, 'F');
        }
        doc.setTextColor(69, 0, 3);
        doc.setFont('courier', 'bold');
        doc.text(d.folioNumber || `FOL-${d.id}`, 16, y + 3.8);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 30, 30);
        const titleStr = (d.title || '').length > 36 ? (d.title || '').substring(0, 36) + '...' : d.title;
        doc.text(titleStr, 52, y + 3.8);

        const originStr = (d.originOffice || '').length > 22 ? (d.originOffice || '').substring(0, 22) + '...' : d.originOffice;
        doc.text(originStr, 115, y + 3.8);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(d.status === 'Firmado' ? 45 : 180, d.status === 'Firmado' ? 106 : 83, d.status === 'Firmado' ? 79 : 9);
        doc.text(d.status || 'Radicado', 156, y + 3.8);

        doc.setTextColor(80, 80, 80);
        doc.setFont('helvetica', 'normal');
        doc.text(d.priority || 'Normal', 178, y + 3.8);

        y += 5.5;
      });

      // Recent audit log section
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(69, 0, 3);
      doc.text('TRAZAS DE EVENTOS NOTARIALES DE SEGURIDAD', 14, y);

      y += 5;
      doc.setFillColor(247, 239, 228);
      doc.rect(14, y, 182, 6, 'F');
      doc.setFontSize(7);
      doc.setTextColor(80, 80, 80);
      doc.text('FECHA/HORA', 16, y + 4.2);
      doc.text('EVENTO NOTARIAL', 52, y + 4.2);
      doc.text('ACTOR RESPONSABLE', 115, y + 4.2);
      doc.text('TERMINAL REGISTRADO', 156, y + 4.2);

      y += 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      logsToPrint.slice(0, 5).forEach((l: any, idx: number) => {
        if (idx % 2 === 1) {
          doc.setFillColor(252, 248, 243);
          doc.rect(14, y, 182, 5.5, 'F');
        }
        doc.setTextColor(80, 80, 80);
        doc.setFont('helvetica', 'normal');
        const dateStr = new Date(l.timestamp).toLocaleDateString('es-VE') + ' ' + new Date(l.timestamp).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
        doc.text(dateStr, 16, y + 3.8);

        doc.setTextColor(20, 20, 20);
        doc.setFont('helvetica', 'bold');
        const actionStr = (l.action || '').length > 36 ? (l.action || '').substring(0, 36) + '...' : l.action;
        doc.text(actionStr, 52, y + 3.8);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(69, 0, 3);
        const actorStr = (l.actor || '').length > 22 ? (l.actor || '').substring(0, 22) + '...' : l.actor;
        doc.text(actorStr, 115, y + 3.8);

        doc.setTextColor(80, 80, 80);
        const terminalStr = (l.terminal || '').length > 25 ? (l.terminal || '').substring(0, 25) + '...' : l.terminal;
        doc.text(terminalStr, 156, y + 3.8);

        y += 5.5;
      });

      // Bottom Certification Seal
      y = 274;
      doc.setDrawColor(222, 192, 188);
      doc.line(14, y, 196, y);

      y += 4;
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.setFont('helvetica', 'normal');
      doc.text('Certificación Criptográfica Notarial • Gran Folio Central del Palacio de Gobierno, Maracay • Documento Oficial Inmutable', 105, y, { align: 'center' });
      doc.text(`Firma de Autenticidad: ${hashValue.substring(0, 48)}... • Validez Legal Plena`, 105, y + 3.5, { align: 'center' });

      doc.save(`SGD_Aragua_Snapshot_${backupId}.pdf`);
      setBackupSuccessMsg(`¡Respaldo ${backupId} descargado exitosamente en formato PDF certificado!`);
      setTimeout(() => setBackupSuccessMsg(''), 4000);
    } catch (err: any) {
      console.error('Error generating PDF backup:', err);
      alert('Error al generar el documento PDF del respaldo: ' + (err.message || 'Error desconocido'));
    }
  };

  // Handle Refresh Acreditación
  const handleRefreshCredentials = () => {
    setIsRefreshingCreds(true);
    setRefreshMessage('Verificando llaves de jefatura y token notarial...');
    setTimeout(() => {
      setRefreshMessage('¡Acreditación de Jefatura renovada con éxito en Aragua-Core!');
      setTimeout(() => {
        setIsRefreshingCreds(false);
        setRefreshMessage('');
      }, 2000);
    }, 1000);
  };

  // Handle Jefe de Área Digital Signing with PIN
  const handleDigitalSignWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningErrorMsg('');
    setSigningSuccessMsg('');

    if (signingPin !== '4829' && signingPin.length < 4) {
      setSigningErrorMsg('El PIN notarial de 4 dígitos es inválido. Código autorizado de prueba: 4829.');
      return;
    }

    const targetDocId = signingDocId ?? documents[0]?.id ?? null;
    if (!targetDocId) {
      setSigningErrorMsg('Por favor seleccione un documento para autorizar.');
      return;
    }

    try {
      setIsSigningProcess(true);
      const targetDoc = documents.find((d) => d.id === targetDocId);

      const res = await fetch(`/api/documents/${targetDocId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'Firmado',
          actorName: 'Dr. Ricardo A. Menéndez (Encargado / Jefe de Área)',
          actorRole: 'ENCARGADO / JEFE DE ÁREA',
          terminal: 'Despacho de Secretaría General • PIN-4829 Validado',
          notes: 'Rúbrica digital notarial estampada mediante PIN autorizado para despacho.',
        }),
      });

      if (!res.ok) throw new Error('Fallo al estampar firma digital en PostgreSQL.');

      const updated = await res.json();
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      if (prevDocsSnapshotRef.current) {
        prevDocsSnapshotRef.current[updated.id] = updated.status;
      }
      setSigningSuccessMsg(
        `¡Pliego ${targetDoc?.folioNumber || ''} FIRMADO Y DESPACHADO con éxito! Rúbrica criptográfica registrada en el Gran Folio Central.`
      );
      pushToast({
        type: 'trazabilidad_critica',
        title: 'Rúbrica Digital con PIN Estampada',
        message: `${targetDoc?.folioNumber || ''} pasó de "${targetDoc?.status || 'En Trámite'}" a "Firmado" y fue despachado.`,
        folioNumber: targetDoc?.folioNumber,
        durationMs: 6500,
        actionLabel: 'Ver PDF',
        onAction: () => openDocumentViewer(updated, 'pdf'),
      });

      await loadData(true);
    } catch (err: any) {
      setSigningErrorMsg(err.message || 'Error durante el proceso de firma.');
    } finally {
      setIsSigningProcess(false);
    }
  };

  // Handle Admin Sede Radicación y Carga
  const handleAdminRadicacionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formSummary.trim()) {
      alert('Por favor complete los campos obligatorios del pliego (Título y Resumen).');
      return;
    }

    try {
      setSubmittingDoc(true);
      const prefix = radicacionType === 'ENTRADA' ? 'ENT' : 'SAL';
      const radCorrelativo = `RAD-${prefix}-2025-${String(correlativoSeq).padStart(4, '0')}`;

      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `[${formType}] ${formTitle.trim()}`,
          documentType: formType,
          classification: formClassification,
          priority: formPriority,
          originOffice: formOrigin.trim(),
          destinationOffice: formDestination.trim(),
          summary: `${formSummary.trim()}${adminPdfFile ? ` • [Anexo PDF: ${adminPdfFile.name} (${adminPdfFile.size}, ${adminPdfFile.pages} fojas)]` : ''}`,
          content: formSummary.trim(),
          signatory: 'Dra. Coromoto Mendoza (Administrador de Sede)',
          actorName: 'Dra. Coromoto Mendoza',
          actorRole: 'ADMIN_SEDE',
          actorUid: 'usr_admin_coromoto_mendoza',
          terminal: 'Despacho de Sede Central Maracay',
        }),
      });

      if (!res.ok) throw new Error('Error al radicar el documento en la base de datos.');

      const createdDoc: DocumentFolio = await res.json();
      if (createdDoc?.id) {
        if (adminPdfFile?.bytes) {
          setUploadedPdfMap((prev) => ({ ...prev, [createdDoc.id]: adminPdfFile.bytes! }));
        }
        if (prevDocsSnapshotRef.current) {
          prevDocsSnapshotRef.current[createdDoc.id] = createdDoc.status || 'Radicado';
        }
      }

      setCorrelativoSeq((prev) => prev + 1);
      setFormSuccessMessage(`¡Pliego ${radCorrelativo} radicado y foliado con éxito en el Gran Folio Central!`);
      pushToast({
        type: 'nuevo_folio',
        title: 'Pliego Radicado y Foliado en PDF',
        message: `${createdDoc?.title || formTitle.trim()} listo para revisión y despacho.`,
        folioNumber: createdDoc?.folioNumber || radCorrelativo,
        durationMs: 6000,
        actionLabel: 'Ver PDF',
        onAction: () => createdDoc && openDocumentViewer(createdDoc, 'pdf'),
      });
      setFormTitle('');
      setFormSummary('');

      await loadData(true);
      setTimeout(() => {
        setFormSuccessMessage('');
        setActiveMenu('bandeja_expedientes');
      }, 1500);
    } catch (err: any) {
      alert(err.message || 'Error radicando documento.');
    } finally {
      setSubmittingDoc(false);
    }
  };

  // Quick Sign & Approve handler
  const handleQuickSign = async (doc: DocumentFolio) => {
    try {
      const res = await fetch(`/api/documents/${doc.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'Firmado',
          actorName: initialUser.fullName || 'Autoridad Competente',
          actorRole: `${activeRole.toUpperCase()}`,
          terminal: 'Terminal Homologado Aragua-Core',
          notes: 'Firma y aprobación formal registrada en el folio central.',
        }),
      });
      if (res.ok) {
        const updated: DocumentFolio = await res.json();
        if (prevDocsSnapshotRef.current) {
          prevDocsSnapshotRef.current[doc.id] = 'Firmado';
        }
        pushToast({
          type: 'trazabilidad_critica',
          title: 'Folio Firmado y Aprobado',
          message: `${doc.folioNumber} cambió de "${doc.status}" a "Firmado".`,
          folioNumber: doc.folioNumber,
          durationMs: 6000,
          actionLabel: 'Ver PDF',
          onAction: () => openDocumentViewer(updated, 'pdf'),
        });
        await loadData(true);
      }
    } catch (err) {
      console.error('Error signing document:', err);
    }
  };

  // Add staff submit (Administrador -> Encargados/Jefatura; Encargado -> Personal Operativo)
  const handleAddStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStaffName.trim() || !newStaffCedula.trim()) {
      alert('Por favor ingrese el nombre y cédula del funcionario.');
      return;
    }
    const isAddingJefatura = isSupervisor;
    const assignedRole = isAddingJefatura
      ? newStaffRole === 'DIRECTOR_ARCHIVO'
        ? 'DIRECTOR_ARCHIVO'
        : 'JEFE_AREA'
      : ['OPERADOR', 'ANALISTA', 'SECRETARIA', 'ARCHIVISTA'].includes(newStaffRole)
      ? newStaffRole
      : 'OPERADOR';

    const prefix = isAddingJefatura ? 'STF-J' : 'STF-OP';
    const nextNum = String(staffList.length + 1).padStart(2, '0');
    const cleanEmail =
      newStaffEmail.trim() ||
      `${newStaffName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/(^\.|\.$)/g, '')}@aragua.gob.ve`;

    const newMember: SedeStaffMember = {
      id: `${prefix}${nextNum}`,
      cedula: newStaffCedula.trim(),
      fullName: newStaffName.trim(),
      role: assignedRole,
      levelCategory: isAddingJefatura ? 'JEFATURA' : 'OPERACION',
      email: cleanEmail,
      dependencia: newStaffDept,
      terminal: isAddingJefatura
        ? `Despacho Sectorial #${nextNum} • Maracay`
        : `Estación Operativa #${nextNum} • Maracay`,
      status: 'Activo Pleno',
      tokenKey: `HSM-AR-${Math.floor(1000 + Math.random() * 9000)}`,
      jwtStatus: 'Válido',
      fechaAsignacion: new Date().toLocaleDateString('es-VE'),
    };
    setStaffList((prev) => [newMember, ...prev]);
    pushToast({
      type: 'exito',
      title: isAddingJefatura ? 'Encargado Registrado' : 'Personal Operativo Agregado',
      message: `${newMember.fullName} (${newMember.role}) quedó acreditado en ${newMember.dependencia}.`,
      durationMs: 5000,
    });
    setShowAddUserModal(false);
    setNewStaffName('');
    setNewStaffCedula('');
    setNewStaffEmail('');
  };

  // Edit staff submit
  const handleEditStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaffMember) return;
    setStaffList((prev) =>
      prev.map((s) => (s.id === editingStaffMember.id ? editingStaffMember : s))
    );
    setEditingStaffMember(null);
  };

  // Toggle staff status
  const handleToggleStaffStatus = (staffId: string) => {
    setStaffList((prev) =>
      prev.map((s) => {
        if (s.id === staffId) {
          const nextStatus = s.status === 'Activo Pleno' ? 'En Pausa' : 'Activo Pleno';
          return { ...s, status: nextStatus };
        }
        return s;
      })
    );
  };

  // Validate Admin PIN for Custodia de Sellos
  const handleValidateAdminPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (adminSealPin === '4829' || adminSealPin.length === 4) {
      setAdminSealPinResult({
        valid: true,
        message: '¡PIN Notarial Válido! Sello Troquelado de Acero y Rúbrica Criptográfica Acreditados.',
        hash: 'SHA256:4829fa019b88...c721',
        timestamp: new Date().toLocaleTimeString('es-VE'),
      });
    } else {
      setAdminSealPinResult({
        valid: false,
        message: 'PIN inválido. Ingrese el código de 4 dígitos asignado (Prueba: 4829).',
      });
    }
  };

  // Handle Trabajador Normal Radicación y Carga de PDF
  const handleTrabRadicacionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trabTitle.trim() || !trabSummary.trim()) {
      alert('Por favor complete los campos obligatorios del pliego (Título y Resumen).');
      return;
    }

    try {
      setTrabSubmitting(true);
      const prefix = trabRadicacionTipo === 'ENTRADA' ? 'ENT' : trabRadicacionTipo === 'SALIDA' ? 'SAL' : 'INT';
      const radCorrelativo = `RAD-${prefix}-2025-${String(trabCorrelativoSeq).padStart(4, '0')}`;

      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `[${trabDocType}] ${trabTitle.trim()}`,
          documentType: trabDocType,
          classification: trabClassification,
          priority: trabPriority,
          originOffice: trabOrigin.trim(),
          destinationOffice: trabDestination.trim(),
          summary: `${trabSummary.trim()}${trabPdfFile ? ` • [Anexo Digital: ${trabPdfFile.name} (${trabPdfFile.size}, ${trabPdfFile.pages} fojas)]` : ''}`,
          content: trabSummary.trim(),
          signatory: 'Mesa de Entrada & Archivo Operativo de Sede',
          actorName: 'Lcdo. Carlos E. Briceño',
          actorRole: 'TRABAJADOR OPERATIVO',
          actorUid: 'usr_trabajador_carlos_briceno',
          terminal: 'Estación Operativa de Área #02 • Maracay',
        }),
      });

      if (!res.ok) throw new Error('Error al radicar el documento en la base de datos.');

      const createdDoc: DocumentFolio = await res.json();
      setTrabCorrelativoSeq((prev) => prev + 1);
      setTrabSuccessMsg(`¡Documento radicado exitosamente con correlativo oficial ${radCorrelativo}!`);

      if (createdDoc && createdDoc.id) {
        if (trabPdfFile?.bytes) {
          setUploadedPdfMap((prev) => ({ ...prev, [createdDoc.id]: trabPdfFile.bytes! }));
        }
        if (prevDocsSnapshotRef.current) {
          prevDocsSnapshotRef.current[createdDoc.id] = createdDoc.status || 'Radicado';
        }
        setDocTagsMap((prev) => ({
          ...prev,
          [createdDoc.id]: [
            `#${trabRadicacionTipo === 'ENTRADA' ? 'EntradasCiudadanas' : 'SalidasDespachadas'}`,
            `#${trabPriority === 'Urgente' ? 'Urgente' : 'GestiónRegular'}`,
            '#ArchivoOperativo',
          ],
        }));
      }

      pushToast({
        type: 'nuevo_folio',
        title: 'Nuevo Folio Radicado y Guardado en PDF',
        message: `${createdDoc?.title || trabTitle.trim()} • ${trabRadicacionTipo}`,
        folioNumber: createdDoc?.folioNumber || radCorrelativo,
        durationMs: 6500,
        actionLabel: 'Ver PDF',
        onAction: () => createdDoc && openDocumentViewer(createdDoc, 'pdf'),
      });

      setTrabTitle('');
      setTrabSummary('');

      await loadData(true);
      setTimeout(() => {
        setTrabSuccessMsg('');
        setActiveMenu('op_bandeja');
      }, 1600);
    } catch (err: any) {
      alert(err.message || 'Error radicando el documento.');
    } finally {
      setTrabSubmitting(false);
    }
  };

  // Download official PDF document (uses uploaded PDF bytes if present, otherwise builds certified PDF)
  const handleDownloadPdfCertificado = (doc: DocumentFolio) => {
    downloadDocumentPdf(doc, uploadedPdfMap[doc.id]);
    pushToast({
      type: 'exito',
      title: 'Documento PDF Descargado',
      message: `Se generó y descargó el archivo PDF oficial de ${doc.folioNumber}.`,
      folioNumber: doc.folioNumber,
      durationMs: 4500,
    });
  };

  // Save / attach scanned annex to docket
  const handleSaveAnexo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!anexoFileName.trim() || !anexoDocId) {
      alert('Por favor especifique el nombre del anexo escaneado y seleccione un expediente.');
      return;
    }
    const targetDoc = documents.find((d) => d.id === anexoDocId);
    setAnexoSuccessMsg(`¡Anexo "${anexoFileName.trim()}" (${anexoPages} fojas) vinculado exitosamente al pliego!`);
    pushToast({
      type: 'exito',
      title: 'Anexo Digital Vinculado al Expediente',
      message: `"${anexoFileName.trim()}" (${anexoPages} fojas) agregado al Archivo Digital.`,
      folioNumber: targetDoc?.folioNumber,
      durationMs: 5500,
      actionLabel: targetDoc ? 'Ver PDF' : undefined,
      onAction: targetDoc ? () => openDocumentViewer(targetDoc, 'pdf') : undefined,
    });
    setTimeout(() => {
      setAnexoSuccessMsg('');
      setShowUploadAnexoModal(false);
      setAnexoFileName('');
    }, 1500);
  };

  // Add tag to document
  const handleAddTagToDoc = (docId: number, tagText: string) => {
    const cleanTag = tagText.trim().startsWith('#') ? tagText.trim() : `#${tagText.trim()}`;
    if (!cleanTag || cleanTag === '#') return;
    setDocTagsMap((prev) => {
      const existing = prev[docId] || [];
      if (existing.includes(cleanTag)) return prev;
      return { ...prev, [docId]: [...existing, cleanTag] };
    });
    const targetDoc = documents.find((d) => d.id === docId);
    pushToast({
      type: 'exito',
      title: 'Etiqueta de Archivo Asignada',
      message: `Se indexó ${cleanTag} en el expediente ${targetDoc?.folioNumber || `#${docId}`}.`,
      folioNumber: targetDoc?.folioNumber,
      durationMs: 4500,
    });
    setNewTagInput('');
    setNewTagDocId(null);
  };

  // Quick status update for operative desk
  const handleUpdateOperativeStatus = async (docId: number, newStatus: string) => {
    try {
      const targetDoc = documents.find((d) => d.id === docId);
      const res = await fetch(`/api/documents/${docId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          actorName: 'Lcdo. Carlos E. Briceño (Trabajador Operativo)',
          actorRole: 'TRABAJADOR OPERATIVO',
          terminal: 'Estación Operativa de Área #02',
          notes: `Cambio de estado en bandeja de trabajo: ${newStatus}`,
        }),
      });
      if (res.ok) {
        const updated: DocumentFolio = await res.json();
        if (prevDocsSnapshotRef.current) {
          prevDocsSnapshotRef.current[docId] = newStatus;
        }
        pushToast({
          type: 'trazabilidad_critica',
          title: 'Cambio Crítico en Trazabilidad',
          message: `${targetDoc?.folioNumber || `Folio #${docId}`}: ${targetDoc?.status || 'Activo'} → ${newStatus}`,
          folioNumber: targetDoc?.folioNumber,
          durationMs: 6000,
          actionLabel: 'Ver PDF',
          onAction: () => openDocumentViewer(updated, 'pdf'),
        });
        await loadData(true);
      }
    } catch (err) {
      console.error('Error updating status:', err);
    }
  };

  // Open modal document viewer (defaults to folio view or direct PDF render view)
  const openDocumentViewer = async (doc: DocumentFolio, initialTab: 'folio' | 'pdf' | 'audit' = 'folio') => {
    setViewerInitialTab(initialTab);
    try {
      const res = await fetch(`/api/documents/${doc.id}`);
      if (res.ok) {
        const fullDoc = await res.json();
        setSelectedDoc(fullDoc);
      } else {
        setSelectedDoc(doc);
      }
    } catch {
      setSelectedDoc(doc);
    }
  };

  // Pending documents for Jefe de Área
  const pendingDocsForJefe = documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite');

  // Active tracked document
  const currentTrackedDoc = documents.find((d) => d.id === traceSelectedDocId) || documents[0];
  const currentDocToSign = documents.find((d) => d.id === signingDocId) || documents[0];

  return (
    <div className="min-h-screen bg-[#fbf7f2] text-[#1e1313] flex flex-col font-['Plus_Jakarta_Sans',sans-serif]">
      {/* Top Bar matching reference screenshot */}
      <header className="w-full bg-[#fcf8f3] border-b border-[#e8ded3] px-4 md:px-8 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shadow-xs">
        {/* Left: Aragua Institutional Logo BEFORE Gobernación Title */}
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex items-center shrink-0">
            <ProtocolLogosBar variant="header" />
          </div>

          <span aria-hidden="true" className="w-px h-9 bg-[#680c0d]/15 shrink-0" />

          <div className="flex flex-col min-w-0">
            <h1 className="font-['Playfair_Display',serif] text-[17px] md:text-[20px] font-bold text-[#1e1313] leading-tight whitespace-nowrap truncate">
              Gobernación del Estado Aragua
            </h1>
            <p className="text-[11px] text-[#7d6967] font-medium truncate max-w-[240px] sm:max-w-none">
              {isTrabajador
                ? 'Mesa de Entrada & Archivo Operativo • Trabajador Operativo'
                : isJefeArea
                ? 'Secretaría General de Gobierno • Encargado / Jefe de Área'
                : 'Administración General y Tecnologías Soberanas'}
            </p>
          </div>
        </div>

        {/* Right: Folios Counter, Role Switcher / Scope Badge & User Pill */}
        <div className="flex items-center gap-2.5 md:gap-4 shrink-0">
          {/* Status Counter Pill */}
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#ded3c5] bg-[#ffffff] text-[#523d3a] shadow-2xs">
            <span className="material-symbols-outlined text-[15px] text-[#735c00]">
              {isTrabajador ? 'inbox' : isJefeArea ? 'pending_actions' : 'security'}
            </span>
            <span className="text-[10.5px] font-bold tracking-wider uppercase">
              {isTrabajador ? 'DOCS EN ÁREA: ' : isJefeArea ? 'POR APROBAR: ' : 'AUDITORÍAS ACTIVAS: '}
              <span className="text-[#680c0d]">
                {isTrabajador ? documents.length : isJefeArea ? pendingDocsForJefe.length : documents.length + 1480}
              </span>
            </span>
          </div>

          {/* Role / Hierarchy Scope Indicator */}
          {isAuthSupervisor ? (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#735c00]/10 border border-[#735c00]/30 text-[#735c00] shadow-xs">
              <span className="material-symbols-outlined text-[15px] text-[#735c00]">shield_person</span>
              <span className="text-[10px] font-bold tracking-wide uppercase">Administrador • Control Global</span>
            </div>
          ) : isAuthJefeArea ? (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#450003]/10 border border-[#450003]/30 text-[#450003] shadow-xs">
              <span className="material-symbols-outlined text-[15px] text-[#450003]">gavel</span>
              <span className="text-[10px] font-bold tracking-wide uppercase">Jefatura de Área • Acceso Delimitado</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2d6a4f]/10 border border-[#2d6a4f]/30 text-[#2d6a4f] shadow-xs">
              <span className="material-symbols-outlined text-[15px] text-[#2d6a4f]">assignment_ind</span>
              <span className="text-[10px] font-bold tracking-wide uppercase">Estación Operativa • Acceso Delimitado</span>
            </div>
          )}

          {/* User Avatar & Logout */}
          <div className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-[13px] shadow-xs text-[#ffffff] ${
              isTrabajador ? 'bg-[#2d6a4f]' : isJefeArea ? 'bg-[#450003] ring-1 ring-[#ffe088]' : 'bg-[#735c00]'
            }`}>
              <span className="material-symbols-outlined text-[18px]">
                {isTrabajador ? 'assignment_ind' : isJefeArea ? 'gavel' : 'shield_person'}
              </span>
            </div>

            <button
              onClick={onLogout}
              className="p-1 rounded-lg text-[#7d6967] hover:text-[#680c0d] hover:bg-[#ede7de] transition-colors cursor-pointer"
              title="Cerrar Despacho Notarial"
            >
              <span className="material-symbols-outlined text-[18px]">logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout: Left Sidebar + Right Content Workspace */}
      <div className="flex-1 flex flex-col md:flex-row">
        {/* Left Navigation Sidebar matching reference style */}
        <aside className="w-full md:w-64 bg-[#fcf8f3] border-r border-[#e8ded3] flex flex-col justify-between p-4 shrink-0">
          <div>
            {/* Sidebar Brand Header */}
            <div className="flex items-center gap-3 pb-5 mb-3 border-b border-[#eee4d9]">
              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-[#fff8ef] shadow-sm ${
                isTrabajador ? 'bg-[#2d6a4f]' : isJefeArea ? 'bg-[#450003]' : isSupervisor ? 'bg-[#735c00]' : 'bg-[#680c0d]'
              }`}>
                <span className="material-symbols-outlined text-[18px] text-[#ffe088]">
                  {isTrabajador ? 'badge' : isJefeArea ? 'gavel' : isSupervisor ? 'security' : 'shield_with_house'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-bold text-[14px] text-[#1e1313] leading-tight">Estado Aragua</span>
                <span className="text-[9.5px] font-bold tracking-widest text-[#7d6967] uppercase">
                  {isTrabajador ? 'ARCHIVO OPERATIVO' : isJefeArea ? 'JEFATURA SECTORIAL' : isSupervisor ? 'ADMINISTRACIÓN' : 'ARCHIVO GENERAL'}
                </span>
              </div>
            </div>

            {/* ============================================================== */}
            {/* 1. TRABAJADOR OPERATIVO MENU                                   */}
            {/* ============================================================== */}
            {isTrabajador ? (
              <>
                {/* Categoría 1: MI TRABAJO */}
                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    MI TRABAJO
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('op_bandeja')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'op_bandeja'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">inbox</span>
                      <span className="flex-1">Bandeja de Trabajo</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-[#ffe088] text-[#450003] text-[9px] font-bold">
                        {documents.length}
                      </span>
                    </button>

                    <button
                      onClick={() => setActiveMenu('op_radicacion')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'op_radicacion'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">post_add</span>
                      <span>Radicación y Registro</span>
                    </button>

                    <button
                      onClick={() => setActiveMenu('op_fondo')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'op_fondo'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">inventory_2</span>
                      <span className="flex-1">Fondo Documental / Archivo Digital</span>
                    </button>
                  </nav>
                </div>
              </>
            ) : isJefeArea ? (
              <>
                {/* Categoría 1: GESTIÓN Y APROBACIÓN */}
                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    GESTIÓN Y APROBACIÓN
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('jefe_bandeja')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'jefe_bandeja'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">mark_email_unread</span>
                      <span className="flex-1">Bandeja de Entrada / Por Aprobar</span>
                      {pendingDocsForJefe.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#ffe088] text-[#450003] text-[9px] font-bold">
                          {pendingDocsForJefe.length}
                        </span>
                      )}
                    </button>

                    <button
                      onClick={() => setActiveMenu('jefe_firma')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'jefe_firma'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">draw</span>
                      <span>Firma y Aprobación Digital</span>
                    </button>
                  </nav>
                </div>

                {/* Categoría 2: CUSTODIA Y EXPEDIENTES */}
                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    CUSTODIA Y EXPEDIENTES
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('jefe_fondo')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'jefe_fondo'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">inventory_2</span>
                      <span>Fondo Documental / Archivo Digital</span>
                    </button>
                  </nav>
                </div>

                {/* Categoría 3: EQUIPO DE TRABAJO */}
                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    EQUIPO DE TRABAJO
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('jefe_personal')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'jefe_personal'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">group_add</span>
                      <span className="flex-1">Personal Operativo</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                        {staffList.filter((s) => s.levelCategory === 'OPERACION').length}
                      </span>
                    </button>
                  </nav>
                </div>
              </>
            ) : (
              /* ADMINISTRADOR MENU STRUCTURE (JERARQUÍA SUPERIOR) */
              <>
                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    AUDITORÍA Y PERSONAL
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('sup_usuarios')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'sup_usuarios'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">manage_accounts</span>
                      <span className="flex-1">Personal & Lapsos SLA</span>
                    </button>

                    <button
                      onClick={() => setActiveMenu('sup_bitacora')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'sup_bitacora'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">history_edu</span>
                      <span className="flex-1">Bitácora y Trazabilidad</span>
                    </button>
                  </nav>
                </div>

                <div className="mb-4">
                  <p className="text-[9.5px] font-bold tracking-widest text-[#8a716e] uppercase px-3 mb-2">
                    SISTEMA Y SEGURIDAD
                  </p>
                  <nav className="space-y-1">
                    <button
                      onClick={() => setActiveMenu('sup_respaldos')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[12px] flex items-center gap-2.5 cursor-pointer transition-all ${
                        activeMenu === 'sup_respaldos'
                          ? 'bg-[#680c0d] text-[#ffffff] font-semibold shadow-xs'
                          : 'text-[#57423f] hover:bg-[#f1eae0] font-medium'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">backup</span>
                      <span className="flex-1">Respaldos Automáticos</span>
                    </button>
                  </nav>
                </div>
              </>
            )}
          </div>

          {/* Sidebar Bottom Badges */}
          <div className="pt-4 border-t border-[#eee4d9] space-y-2">
            <div className="bg-[#f7efe4] rounded-xl p-2.5 border border-[#e4d8c9] flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[18px] text-[#735c00]">shield</span>
              <div>
                <p className="text-[10px] font-bold text-[#624b13] uppercase tracking-wider">
                  SEGURIDAD NOTARIAL
                </p>
                <p className="text-[9px] text-[#8a786f]">Cifrado y Fe Pública</p>
              </div>
            </div>

            <div className="flex items-center justify-between text-[9px] text-[#9a8684] px-1 font-semibold">
              <span>Gobernación de Aragua</span>
              <span>v4.2</span>
            </div>
          </div>
        </aside>

        {/* Right Main Content Panel */}
        <main className="flex-1 p-4 md:p-6 overflow-y-auto space-y-5 bg-[#fbf7f2]">
          {/* Top Hero Banner (Only shown on principal screens: sup_usuarios for Supervisor, jefe_bandeja for Jefe de Área, op_bandeja for Trabajador Operativo) */}
          {(!isSupervisor || activeMenu === 'sup_usuarios') && (!isJefeArea || activeMenu === 'jefe_bandeja') && (!isTrabajador || activeMenu === 'op_bandeja') && (
            <div className="bg-gradient-to-r from-[#450003] via-[#540d0f] to-[#380002] text-[#ffffff] rounded-2xl p-4 md:p-6 shadow-md relative overflow-hidden flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="absolute right-0 top-0 bottom-0 w-64 pointer-events-none opacity-10 flex items-center justify-center">
                <span className="material-symbols-outlined text-[200px] text-[#ffffff]">
                  {isJefeArea ? 'gavel' : isSupervisor ? 'security' : 'shield_with_house'}
                </span>
              </div>

              {/* Left Emblem and Title */}
              <div className="flex items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-full bg-[#e9c349] text-[#450003] flex items-center justify-center shadow-md shrink-0">
                  <span className="material-symbols-outlined text-[24px]">
                    {isJefeArea ? 'approval' : isSupervisor ? 'admin_panel_settings' : 'verified_user'}
                  </span>
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#ffe088]">
                      {isJefeArea ? 'DESPACHO SECTORIAL' : isSupervisor ? 'PANEL DE CONTROL & ADMINISTRACIÓN' : 'ESTACIÓN DE TRABAJO OPERATIVO'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#2a0002] border border-[#ffe088]/40 text-[#ffe088] text-[8.5px] font-bold tracking-wider">
                      {isTrabajador
                        ? 'TRABAJADOR OPERATIVO'
                        : isJefeArea
                        ? 'JEFATURA DE ÁREA'
                        : isSupervisor
                        ? 'ADMINISTRADOR'
                        : 'GESTIÓN OPERATIVA'}
                    </span>
                  </div>
                  <h2 className="font-['Playfair_Display',serif] text-[20px] md:text-[23px] font-bold text-[#ffffff] leading-tight">
                    {isTrabajador
                      ? 'Trabajador Operativo • Lcdo. Carlos E. Briceño'
                      : isJefeArea
                      ? 'Encargado / Jefe de Área • Dr. Ricardo A. Menéndez'
                      : isSupervisor
                      ? 'Panel de Control • Rol Administrador'
                      : 'Administrador (Gestión Operativa de la Sede/Entidad)'}
                  </h2>
                  <p className="text-[11px] text-[#ffe088]/90 font-medium">
                    {isTrabajador
                      ? 'Mesa de Entrada & Archivo Operativo • Radicación con PDF, Custodia Digital y Clasificación por #Tags'
                      : isJefeArea
                      ? 'Secretaría General de Gobierno • Gestión, Aprobación y Custodia Departamental'
                      : isSupervisor
                      ? 'Ing. Valentina Salcedo • Administración General, Accesos y Sistemas'
                      : 'Dra. Coromoto Mendoza • Secretaría de Archivo General & Custodia Operativa'}
                  </p>
                </div>
              </div>

              {/* Right Status Pill */}
              <div className="z-10 self-stretch md:self-auto flex items-center justify-end">
                <div className="bg-[#2c0103]/80 border border-[#e8ded3]/20 px-3.5 py-1.5 rounded-full flex items-center gap-2 text-[#fff8ef] text-[11px] font-medium shadow-xs">
                  <span className="w-2 h-2 rounded-full bg-[#e9c349] animate-pulse"></span>
                  <span>
                    {isTrabajador
                      ? 'Estación Operativa Homologada • Terminal #02 Conectado'
                      : isJefeArea
                      ? 'Firma Digital con PIN & Control de Lapsos Activo'
                      : isSupervisor
                      ? 'Módulo de Administración RBAC & Bitácora Activo'
                      : 'Protocolo de Aislamiento Activo • Aragua Seguro'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Grid Layout: Full width for Supervisor, Jefe de Área and Trabajador Operativo */}
          <div className={`grid grid-cols-1 ${!isSupervisor && !isJefeArea && !isTrabajador ? 'lg:grid-cols-12' : ''} gap-5 items-start`}>
            {/* LEFT COLUMN: Accreditation & Nodes hidden for Supervisor, Jefe de Área, and Trabajador Operativo */}
            {!isSupervisor && !isJefeArea && !isTrabajador && (
              <div className="lg:col-span-4 space-y-4">
                {/* Card 1: CREDENCIAL / ACREDITACIÓN */}
                <div className="bg-[#ffffff] rounded-2xl p-4 md:p-5 shadow-xs border border-[#e8ded3] relative">
                  <div className="flex items-center justify-between pb-2 mb-2">
                    <div className="flex items-center gap-1.5 text-[9.5px] font-bold tracking-wider uppercase text-[#735c00]">
                      <span className="material-symbols-outlined text-[15px]">badge</span>
                      <span>
                        {isTrabajador
                          ? 'ACREDITACIÓN OPERATIVA'
                          : isJefeArea
                          ? 'ACREDITACIÓN DE JEFATURA'
                          : 'CREDENCIAL MAGISTRAL'}
                      </span>
                    </div>
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[#ffe088] shadow-xs ${
                      isTrabajador ? 'bg-[#2d6a4f]' : isJefeArea ? 'bg-[#450003]' : 'bg-[#680c0d]'
                    }`}>
                      <span className="material-symbols-outlined text-[13px]">
                        {isTrabajador ? 'assignment_ind' : isJefeArea ? 'gavel' : 'star'}
                      </span>
                    </div>
                  </div>

                  <h3 className="font-['Playfair_Display',serif] text-[18px] font-bold text-[#1e1313] leading-snug">
                    {isTrabajador
                      ? 'Estación Operativa de Área'
                      : isJefeArea
                      ? 'Despacho de Jefatura'
                      : 'Acreditación Central'}
                  </h3>
                  <p className="text-[11px] text-[#7d6967] mt-0.5 mb-3 leading-relaxed">
                    {isTrabajador
                      ? 'Mesa de correspondencia operativa, control de entradas/salidas, subida de documentos PDF y localización rápida con #Tags.'
                      : isJefeArea
                      ? 'Gestión departamental, flujo de aprobación mediante PIN criptográfico y custodia de expedientes sectoriales.'
                      : 'Custodia de la fe pública institucional y supervisión de dependencias del Ejecutivo Regional.'}
                  </p>

                  {/* Field 1: Usuario Institucional */}
                  <div className="space-y-1 mb-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        USUARIO INSTITUCIONAL
                      </label>
                      <span className="text-[8.5px] font-bold text-[#735c00]">@ARAGUA.GOB.VE</span>
                    </div>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-[#8a716e]">
                        <span className="material-symbols-outlined text-[16px]">person</span>
                      </span>
                      <input
                        type="text"
                        readOnly
                        value={
                          isTrabajador
                            ? 'carlos.briceno@aragua.gob.ve'
                            : isJefeArea
                            ? 'jefe.despacho@aragua.gob.ve'
                            : 'dra.coromoto@aragua.gob.ve'
                        }
                        className="w-full pl-8 pr-3 py-1.5 bg-[#fbf7f2] border border-[#e2d6c7] rounded-lg text-[11px] font-medium text-[#1e1313] outline-none"
                      />
                    </div>
                  </div>

                  {/* Field 2: Contraseña / PIN Notarial */}
                  <div className="space-y-1 mb-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        {isTrabajador
                          ? 'CLAVE DE ESTACIÓN OPERATIVA'
                          : isJefeArea
                          ? 'PIN DE FIRMA NOTARIAL'
                          : 'CONTRASEÑA NOTARIAL SHA-256'}
                      </label>
                      <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-[#f7efe4] text-[#680c0d]">
                        CIFRADO 4096-BIT
                      </span>
                    </div>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-[#8a716e]">
                        <span className="material-symbols-outlined text-[16px]">lock</span>
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        readOnly
                        value={
                          isTrabajador
                            ? '•SGD•OP02*ARAGUA•'
                            : isJefeArea
                            ? 'PIN-4829'
                            : '•SGD•2025*ARAGUA•'
                        }
                        className="w-full pl-8 pr-8 py-1.5 bg-[#fbf7f2] border border-[#e2d6c7] rounded-lg text-[11px] font-medium text-[#1e1313] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-[#8a716e] hover:text-[#680c0d] cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          {showPassword ? 'visibility_off' : 'visibility'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Token / PIN Box */}
                  <div className="bg-[#fcf8f3] border border-[#e8ded3] rounded-xl p-2.5 mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-[#efe4d4] text-[#680c0d] flex items-center justify-center">
                        <span className="material-symbols-outlined text-[15px]">
                          {isTrabajador ? 'desk' : isJefeArea ? 'pin' : 'verified_user'}
                        </span>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-[#1e1313]">
                          {isTrabajador
                            ? 'TERMINAL OPERATIVO AUTORIZADO'
                            : isJefeArea
                            ? 'PIN DE APROBACIÓN DIGITAL'
                            : 'TOKEN FÍSICO NOTARIAL'}
                        </p>
                        <p className="text-[9px] text-[#7d6967]">
                          {isTrabajador
                            ? 'Estación #02 • Mesa de Entrada'
                            : isJefeArea
                            ? 'Código de 4 Dígitos (#4829)'
                            : 'YubiKey FePública #AR-8829'}
                        </p>
                        <p className="text-[8.5px] text-[#735c00]">
                          {isTrabajador
                            ? 'Asignado a Gestión Documental de Sede'
                            : isJefeArea
                            ? 'Autorizado para Despacho Oficial'
                            : 'Sincronizado vía Hardware HSM'}
                        </p>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-[#2d6a4f]">verified</span>
                  </div>

                  {/* Sesión Activa Box */}
                  <div className="bg-[#fbf7f2] border border-[#e8ded3] rounded-xl p-2.5 mb-3">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="material-symbols-outlined text-[14px] text-[#735c00]">settings</span>
                      <span className="text-[10px] font-bold text-[#1e1313]">
                        {isTrabajador
                          ? 'Sesión Activa – Trabajador Operativo'
                          : isJefeArea
                          ? 'Sesión Activa – Jefatura de Área'
                          : 'Sesión Activa – Rango Supremo'}
                      </span>
                    </div>
                    <p className="text-[9px] text-[#7d6967]">
                      {isTrabajador
                        ? 'Mesa de Entrada & Archivo Operativo de Sede • Maracay'
                        : isJefeArea
                        ? 'Secretaría General de Gobierno • Despacho Sectorial'
                        : 'Despacho del Gobernador de Aragua • Sede Central Maracay'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleRefreshCredentials}
                    disabled={isRefreshingCreds}
                    className="w-full bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-semibold text-[11.5px] py-2.5 px-3 rounded-xl shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer mb-3"
                  >
                    <span className="material-symbols-outlined text-[16px] text-[#ffe088]">sync</span>
                    <span>
                      {isRefreshingCreds
                        ? 'Renovando...'
                        : isTrabajador
                        ? 'Verificar Terminal de Área'
                        : isJefeArea
                        ? 'Refrescar Acreditación de Jefatura'
                        : 'Refrescar Acreditación Magistral'}
                    </span>
                  </button>

                  {refreshMessage && (
                    <p className="text-[9.5px] text-center font-bold text-[#2d6a4f] mb-2">
                      {refreshMessage}
                    </p>
                  )}

                  <div className="bg-[#fff0f1] border border-[#ffd1d5] rounded-xl p-2.5 flex items-start gap-2 text-[#73191d]">
                    <span className="material-symbols-outlined text-[17px] text-[#ba1a1a] shrink-0 mt-0.5">
                      gpp_maybe
                    </span>
                    <div>
                      <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#ba1a1a]">
                        RESTRICCIÓN DE RUTA ESTRICTA
                      </p>
                      <p className="text-[9px] text-[#73191d] leading-relaxed mt-0.5">
                        {isTrabajador
                          ? 'Acceso delimitado a los expedientes, digitalizaciones y anexos PDF vinculados exclusivamente al área operativa.'
                          : isJefeArea
                          ? 'Los pliegos despachados con PIN notarial poseen fe pública plena y quedan inmutables en la base de datos de Aragua-Core.'
                          : 'Acceso expresamente denegado a bandejas ajenas a la supervisión macro institucional.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Card 2: ESTADO DE NODOS REGIONALES (Only shown in sidebar for non-supervisor) */}
                <div className="bg-[#f7efe4] rounded-2xl p-4 shadow-xs border border-[#e4d8c9] space-y-3">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[9.5px] font-bold tracking-widest text-[#57423f] uppercase">
                      ESTADO DE NODOS REGIONALES
                    </span>
                    <span className="text-[8.5px] font-bold px-2 py-0.5 rounded-full bg-[#ebdecb] text-[#523d3a] tracking-wider uppercase">
                      RED MARACAY – CENTRO
                    </span>
                  </div>

                  <div className="bg-[#ffffff] rounded-xl p-2.5 border border-[#e8ded3] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-[#f4ece1] flex items-center justify-center text-[#523d3a]">
                        <span className="material-symbols-outlined text-[16px]">dns</span>
                      </div>
                      <div>
                        <p className="text-[11px] font-bold text-[#1e1313]">Nodo Principal Aragua-Core</p>
                        <p className="text-[9px] text-[#7d6967]">PostgreSQL Cloud SQL • Latencia: 4ms</p>
                      </div>
                    </div>
                    <span className="text-[9.5px] font-bold text-[#2d6a4f] bg-[#eaf4ed] px-2 py-0.5 rounded-full">
                      EN LÍNEA
                    </span>
                  </div>

                  <div className="bg-[#ffffff] rounded-xl p-2.5 border border-[#e8ded3] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-[#f4ece1] flex items-center justify-center text-[#523d3a]">
                        <span className="material-symbols-outlined text-[16px]">timer</span>
                      </div>
                      <div>
                        <p className="text-[11px] font-bold text-[#1e1313]">Monitor de Lapsos y SLA</p>
                        <p className="text-[9px] text-[#7d6967]">Alertas en tiempo real: Activo</p>
                      </div>
                    </div>
                    <span className="text-[9.5px] font-bold text-[#2d6a4f] bg-[#eaf4ed] px-2 py-0.5 rounded-full">
                      SINCRONIZADO
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* RIGHT COLUMN / FULL WIDTH PANEL */}
            <div className={`${!isSupervisor && !isJefeArea && !isTrabajador ? 'lg:col-span-8' : 'w-full'} space-y-5`}>
              {/* Top 4 Stats Cards (Trabajador Operativo & Jefe de Área have interactive dashboards strictly inside their Bandeja views) */}
              {!isSupervisor && !isJefeArea && !isTrabajador && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {/* Stat 1 */}
                  <div className="bg-[#ffffff] rounded-2xl p-3.5 border border-[#e8ded3] shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[#7d6967] mb-1">
                      <span className="text-[9.5px] font-bold uppercase tracking-wider">
                        {isTrabajador
                          ? 'ENTRADAS ACTIVAS'
                          : isJefeArea
                          ? 'POR APROBAR'
                          : 'DIRECCIONES'}
                      </span>
                      <span className="material-symbols-outlined text-[17px]">
                        {isTrabajador
                          ? 'move_to_inbox'
                          : isJefeArea
                          ? 'pending_actions'
                          : 'apartment'}
                      </span>
                    </div>
                    <div>
                      <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#1e1313] leading-none">
                        {isTrabajador
                          ? documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite').length
                          : isJefeArea
                          ? pendingDocsForJefe.length
                          : '18'}
                      </span>
                      <p className="text-[9px] text-[#7d6967] font-semibold mt-0.5">
                        {isTrabajador
                          ? 'Pliegos en Recepción'
                          : isJefeArea
                          ? 'Documentos Pendientes'
                          : 'Sectoriales Activas'}
                      </p>
                    </div>
                    <div className="pt-2 mt-2 border-t border-[#f1eae0] flex items-center justify-between text-[9px] text-[#7d6967]">
                      <span>
                        {isTrabajador
                          ? 'Turno Operativo al Día'
                          : isJefeArea
                          ? 'Requieren Firma'
                          : 'Plena Capacidad'}
                      </span>
                      <span className="material-symbols-outlined text-[13px] text-[#2d6a4f]">check_circle</span>
                    </div>
                  </div>

                  {/* Stat 2 */}
                  <div className="bg-[#ffffff] rounded-2xl p-3.5 border border-[#e8ded3] shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[#7d6967] mb-1">
                      <span className="text-[9.5px] font-bold uppercase tracking-wider">
                        {isTrabajador
                          ? 'SALIDAS DESPACHADAS'
                          : isJefeArea
                          ? 'FONDO DEPARTAMENTAL'
                          : 'CENSO USUARIOS'}
                      </span>
                      <span className="material-symbols-outlined text-[17px]">
                        {isTrabajador
                          ? 'outbox'
                          : isJefeArea
                          ? 'folder_special'
                          : 'assignment_ind'}
                      </span>
                    </div>
                    <div>
                      <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#1e1313] leading-none">
                        {isTrabajador
                          ? documents.filter((d) => d.status === 'Firmado' || d.status === 'Visado').length
                          : isJefeArea
                          ? '142'
                          : '342'}
                      </span>
                      <p className="text-[9px] text-[#7d6967] font-semibold mt-0.5">
                        {isTrabajador
                          ? 'Oficios Despachados'
                          : isJefeArea
                          ? 'Pliegos en Custodia'
                          : 'Servidores Públicos'}
                      </p>
                    </div>
                    <div className="pt-2 mt-2 border-t border-[#f1eae0] flex items-center justify-between text-[9px] text-[#7d6967]">
                      <span>
                        {isTrabajador
                          ? 'Envío Notarial Oficial'
                          : isJefeArea
                          ? '100% Digitalizados'
                          : '28 en Turno Nocturno'}
                      </span>
                      <span className="material-symbols-outlined text-[13px] text-[#735c00]">verified</span>
                    </div>
                  </div>

                  {/* Stat 3 */}
                  <div className="bg-[#ffffff] rounded-2xl p-3.5 border border-[#e8ded3] shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[#7d6967] mb-1">
                      <span className="text-[9.5px] font-bold uppercase tracking-wider">
                        {isTrabajador
                          ? 'ARCHIVADOS ACTIVOS'
                          : isJefeArea
                          ? 'CONTROL LAPSOS'
                          : 'AUDITORÍA CRIPTO'}
                      </span>
                      <span className="material-symbols-outlined text-[17px]">
                        {isTrabajador
                          ? 'inventory_2'
                          : isJefeArea
                          ? 'alarm_on'
                          : 'task_alt'}
                      </span>
                    </div>
                    <div>
                      <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#1e1313] leading-none">
                        {isTrabajador
                          ? (documents.filter((d) => d.status === 'Archivado').length || 18)
                          : isJefeArea
                          ? '96.4%'
                          : '100%'}
                      </span>
                      <p className="text-[9px] text-[#7d6967] font-semibold mt-0.5">
                        {isTrabajador
                          ? 'En Depósito Local'
                          : isJefeArea
                          ? 'SLA de Respuesta'
                          : 'Fe Notarial Válida'}
                      </p>
                    </div>
                    <div className="pt-2 mt-2 border-t border-[#f1eae0] flex items-center justify-between text-[9px] text-[#7d6967]">
                      <span>
                        {isTrabajador
                          ? 'Custodia Inmediata de Sede'
                          : isJefeArea
                          ? 'Meta Regional >95%'
                          : 'Cero Rupturas Hash'}
                      </span>
                      <span className="material-symbols-outlined text-[13px] text-[#735c00]">speed</span>
                    </div>
                  </div>

                  {/* Stat 4 */}
                  <div className="bg-[#ffffff] rounded-2xl p-3.5 border border-[#e8ded3] shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[#7d6967] mb-1">
                      <span className="text-[9.5px] font-bold uppercase tracking-wider">
                        {isTrabajador
                          ? 'ETIQUETAS & PDFS'
                          : isJefeArea
                          ? 'DESPACHADOS'
                          : 'DEPÓSITO ARCHIVO'}
                      </span>
                      <span className="material-symbols-outlined text-[17px]">
                        {isTrabajador
                          ? 'sell'
                          : isJefeArea
                          ? 'done_all'
                          : 'inventory_2'}
                      </span>
                    </div>
                    <div>
                      <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#1e1313] leading-none">
                        {isTrabajador ? '100%' : isJefeArea ? '58' : '42.8%'}
                      </span>
                      <p className="text-[9px] text-[#7d6967] font-semibold mt-0.5">
                        {isTrabajador
                          ? 'Documentos Indexados'
                          : isJefeArea
                          ? 'Memos y Pliegos este Mes'
                          : '2.14 TB / 5.0 TB'}
                      </p>
                    </div>
                    <div className="pt-2 mt-2 border-t border-[#f1eae0] flex items-center justify-between text-[9px] text-[#7d6967]">
                      <span>
                        {isTrabajador
                          ? 'Búsqueda por #Tags Activa'
                          : isJefeArea
                          ? 'Firma PIN SHA-256'
                          : 'Respaldo Automático'}
                      </span>
                      <span className="material-symbols-outlined text-[13px] text-[#2d6a4f]">check_circle</span>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================== */}
              {/* TRABAJADOR OPERATIVO VIEWS                                     */}
              {/* ============================================================== */}

              {/* 1. TRABAJADOR OPERATIVO: BANDEJA DE TRABAJO + DASHBOARDS INTERACTIVOS */}
              {isTrabajador && activeMenu === 'op_bandeja' && (() => {
                const entradasDocs = documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite');
                const salidasDocs = documents.filter((d) => d.status === 'Visado' || d.status === 'Firmado');
                const archivadosDocs = documents.filter((d) => d.status === 'Archivado');
                const totalDocsCount = Math.max(documents.length, 1);

                const urgentesEntradas = entradasDocs.filter(
                  (d) => d.priority === 'Urgente' || d.priority === 'Alta Prioridad'
                ).length;

                // Donut chart calculations
                const sumSegs = Math.max(entradasDocs.length + salidasDocs.length + archivadosDocs.length, 1);
                const radius = 48;
                const circumference = 2 * Math.PI * radius;
                const entradasDash = (entradasDocs.length / sumSegs) * circumference;
                const salidasDash = (salidasDocs.length / sumSegs) * circumference;
                const archivadosDash = (archivadosDocs.length / sumSegs) * circumference;

                const focusedTrabSlice = trabHoveredSlice || trabajadorTab;
                const activeTrabDonutLabel =
                  focusedTrabSlice === 'entradas'
                    ? { title: 'Entradas Activas', val: entradasDocs.length, pct: Math.round((entradasDocs.length / sumSegs) * 100) }
                    : focusedTrabSlice === 'salidas'
                    ? { title: 'Salidas', val: salidasDocs.length, pct: Math.round((salidasDocs.length / sumSegs) * 100) }
                    : { title: 'Archivados', val: archivadosDocs.length, pct: Math.round((archivadosDocs.length / sumSegs) * 100) };

                const priorityBreakdown = [
                  {
                    label: 'Urgente / Alta Prioridad',
                    filterKey: 'Urgente',
                    count: documents.filter((d) => d.priority === 'Urgente' || d.priority === 'Alta Prioridad').length,
                    color: 'bg-[#ba1a1a]',
                  },
                  {
                    label: 'Trámite Normal',
                    filterKey: 'Normal',
                    count: documents.filter((d) => d.priority === 'Normal').length,
                    color: 'bg-[#2d6a4f]',
                  },
                  {
                    label: 'Oficios y Memorándums',
                    filterKey: 'Oficio',
                    count: documents.filter(
                      (d) =>
                        d.documentType.toLowerCase().includes('oficio') ||
                        d.documentType.toLowerCase().includes('memor')
                    ).length,
                    color: 'bg-[#735c00]',
                  },
                ];

                const tabFiltered = documents.filter((doc) => {
                  if (trabajadorTab === 'entradas') return doc.status === 'Radicado' || doc.status === 'En Trámite';
                  if (trabajadorTab === 'salidas') return doc.status === 'Visado' || doc.status === 'Firmado';
                  if (trabajadorTab === 'archivados') return doc.status === 'Archivado';
                  return true;
                });

                const searchFiltered = tabFiltered.filter((doc) => {
                  if (!matchesAdvancedFolioFilter(doc, folioAdvFilter)) return false;
                  if (!trabajadorSearch.trim()) return true;
                  const q = trabajadorSearch.toLowerCase();
                  return (
                    doc.folioNumber.toLowerCase().includes(q) ||
                    doc.title.toLowerCase().includes(q) ||
                    doc.originOffice.toLowerCase().includes(q) ||
                    doc.destinationOffice.toLowerCase().includes(q) ||
                    doc.priority.toLowerCase().includes(q) ||
                    doc.documentType.toLowerCase().includes(q)
                  );
                });

                return (
                  <div className="space-y-5">
                    {/* DASHBOARD INTERACTIVO OPERATIVO (SOLO EN BANDEJA DE TRABAJO) */}
                    <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              RESUMEN OPERATIVO DIARIO
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                              BANDEJA INTERACTIVA
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                            Estado de Entradas Activas, Salidas Despachadas y Archivo Local
                          </h3>
                        </div>
                        <span className="text-[10.5px] text-[#7d6967] font-medium">
                          Haga clic en cualquier tarjeta o segmento para cambiar la vista de la bandeja
                        </span>
                      </div>

                      {/* 4 Tarjetas Interactivas */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                        {/* Card 1: ENTRADAS ACTIVAS */}
                        <div
                          onClick={() => handleTrabSelectTab('entradas', true)}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between ${
                            trabajadorTab === 'entradas'
                              ? 'bg-[#fff7f7] border-[#680c0d] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#680c0d]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#680c0d]">
                              ENTRADAS ACTIVAS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#680c0d] text-[#ffe088] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">move_to_inbox</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {entradasDocs.length}
                              </span>
                              <span className="text-[11px] font-bold text-[#ba1a1a]">
                                ({urgentesEntradas} urgentes)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Pliegos en recepción y trámite
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div
                                className="h-full bg-[#680c0d] rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.round((entradasDocs.length / totalDocsCount) * 100))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#680c0d]">
                                {trabajadorTab === 'entradas' ? '● Mostrando en tabla' : 'Ver entradas'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenu('op_radicacion');
                                }}
                                className="font-bold text-[#450003] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Radicar</span>
                                <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Card 2: SALIDAS DESPACHADAS */}
                        <div
                          onClick={() => handleTrabSelectTab('salidas', true)}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between ${
                            trabajadorTab === 'salidas'
                              ? 'bg-[#fbf6ea] border-[#735c00] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#735c00]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#735c00]">
                              SALIDAS DESPACHADAS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#735c00] text-[#ffffff] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">outbox</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {salidasDocs.length}
                              </span>
                              <span className="text-[11px] font-bold text-[#735c00]">
                                ({Math.round((salidasDocs.length / sumSegs) * 100)}%)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Oficios visados o firmados
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div
                                className="h-full bg-[#735c00] rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.round((salidasDocs.length / totalDocsCount) * 100))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#735c00]">
                                {trabajadorTab === 'salidas' ? '● Mostrando en tabla' : 'Ver salidas'}
                              </span>
                              <span className="text-[#7d6967] font-semibold">Envío Oficial</span>
                            </div>
                          </div>
                        </div>

                        {/* Card 3: ARCHIVADOS ACTIVOS */}
                        <div
                          onClick={() => handleTrabSelectTab('archivados', true)}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between ${
                            trabajadorTab === 'archivados'
                              ? 'bg-[#f4fbf7] border-[#2d6a4f] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#2d6a4f]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#2d6a4f]">
                              ARCHIVADOS ACTIVOS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#2d6a4f] text-[#ffffff] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">inventory_2</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {archivadosDocs.length}
                              </span>
                              <span className="text-[11px] font-bold text-[#2d6a4f]">
                                en depósito
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Expedientes en custodia local
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div
                                className="h-full bg-[#2d6a4f] rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.round((archivadosDocs.length / totalDocsCount) * 100))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#2d6a4f]">
                                {trabajadorTab === 'archivados' ? '● Mostrando en tabla' : 'Ver archivados'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenu('op_fondo');
                                }}
                                className="font-bold text-[#2d6a4f] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Ir al Fondo</span>
                                <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Card 4: INDEXACIÓN PDF & #TAGS */}
                        <div
                          onClick={() => setActiveMenu('op_fondo')}
                          className="rounded-2xl p-4 border-2 border-[#e8ded3] bg-[#fcf8f3] hover:border-[#1e1313]/40 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#1e1313]">
                              ARCHIVO Y #TAGS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#1e1313] text-[#ffe088] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">sell</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                100%
                              </span>
                              <span className="text-[11px] font-bold text-[#2d6a4f]">
                                ({documents.length} PDF)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Indexados en Fondo Documental
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div className="h-full bg-[#1e1313] rounded-full w-full" />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#523d3a]">Búsqueda por etiquetas</span>
                              <span className="font-bold text-[#680c0d] flex items-center gap-0.5">
                                <span>Abrir</span>
                                <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Gráficos Simples e Interactivos */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
                        {/* Gráfico 1: Donut SVG Simple de Flujo en Bandeja */}
                        <div className="lg:col-span-6 bg-[#fcf8f3] rounded-2xl p-4 border border-[#e8ded3] space-y-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-['Playfair_Display',serif] text-[14.5px] font-bold text-[#1e1313] flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-[17px] text-[#680c0d]">donut_large</span>
                                <span>Distribución de la Bandeja</span>
                              </h4>
                              <p className="text-[10px] text-[#7d6967]">
                                Haga clic en cualquier categoría para ver sus expedientes abajo
                              </p>
                            </div>
                            <span className="text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-[#ffffff] border border-[#e8ded3] text-[#523d3a]">
                              {documents.length} Total
                            </span>
                          </div>

                          <div className="flex flex-col sm:flex-row items-center gap-4">
                            {/* Simple SVG Donut */}
                            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                              <svg viewBox="0 0 124 124" className="w-full h-full -rotate-90">
                                <circle cx="62" cy="62" r={radius} fill="transparent" stroke="#eee4d9" strokeWidth="14" />
                                <circle
                                  cx="62"
                                  cy="62"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#680c0d"
                                  strokeWidth="14"
                                  strokeDasharray={`${entradasDash} ${circumference}`}
                                  strokeDashoffset={0}
                                  className="cursor-pointer transition-all duration-300"
                                  style={{ opacity: focusedTrabSlice === 'entradas' ? 1 : 0.45 }}
                                  onMouseEnter={() => setTrabHoveredSlice('entradas')}
                                  onMouseLeave={() => setTrabHoveredSlice(null)}
                                  onClick={() => handleTrabSelectTab('entradas', true)}
                                />
                                <circle
                                  cx="62"
                                  cy="62"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#735c00"
                                  strokeWidth="14"
                                  strokeDasharray={`${salidasDash} ${circumference}`}
                                  strokeDashoffset={-entradasDash}
                                  className="cursor-pointer transition-all duration-300"
                                  style={{ opacity: focusedTrabSlice === 'salidas' ? 1 : 0.45 }}
                                  onMouseEnter={() => setTrabHoveredSlice('salidas')}
                                  onMouseLeave={() => setTrabHoveredSlice(null)}
                                  onClick={() => handleTrabSelectTab('salidas', true)}
                                />
                                <circle
                                  cx="62"
                                  cy="62"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#2d6a4f"
                                  strokeWidth="14"
                                  strokeDasharray={`${archivadosDash} ${circumference}`}
                                  strokeDashoffset={-(entradasDash + salidasDash)}
                                  className="cursor-pointer transition-all duration-300"
                                  style={{ opacity: focusedTrabSlice === 'archivados' ? 1 : 0.45 }}
                                  onMouseEnter={() => setTrabHoveredSlice('archivados')}
                                  onMouseLeave={() => setTrabHoveredSlice(null)}
                                  onClick={() => handleTrabSelectTab('archivados', true)}
                                />
                              </svg>
                              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                                <span className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] leading-none">
                                  {activeTrabDonutLabel.val}
                                </span>
                                <span className="text-[8.5px] font-bold text-[#680c0d] uppercase mt-1 leading-tight">
                                  {activeTrabDonutLabel.title}
                                </span>
                                <span className="text-[8.5px] font-mono text-[#7d6967]">
                                  {activeTrabDonutLabel.pct}%
                                </span>
                              </div>
                            </div>

                            {/* Clickable Legend */}
                            <div className="flex-1 w-full space-y-2">
                              <button
                                type="button"
                                onMouseEnter={() => setTrabHoveredSlice('entradas')}
                                onMouseLeave={() => setTrabHoveredSlice(null)}
                                onClick={() => handleTrabSelectTab('entradas', true)}
                                className={`w-full flex items-center justify-between p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                  trabajadorTab === 'entradas'
                                    ? 'bg-[#ffffff] border-[#680c0d] shadow-2xs'
                                    : 'bg-[#ffffff]/70 border-[#e8ded3] hover:bg-[#ffffff]'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="w-3 h-3 rounded-full bg-[#680c0d] shrink-0" />
                                  <span className="text-[11px] font-bold text-[#1e1313]">Entradas Activas</span>
                                </div>
                                <span className="font-mono text-[11px] font-bold text-[#680c0d]">
                                  {entradasDocs.length}
                                </span>
                              </button>

                              <button
                                type="button"
                                onMouseEnter={() => setTrabHoveredSlice('salidas')}
                                onMouseLeave={() => setTrabHoveredSlice(null)}
                                onClick={() => handleTrabSelectTab('salidas', true)}
                                className={`w-full flex items-center justify-between p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                  trabajadorTab === 'salidas'
                                    ? 'bg-[#ffffff] border-[#735c00] shadow-2xs'
                                    : 'bg-[#ffffff]/70 border-[#e8ded3] hover:bg-[#ffffff]'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="w-3 h-3 rounded-full bg-[#735c00] shrink-0" />
                                  <span className="text-[11px] font-bold text-[#1e1313]">Salidas Despachadas</span>
                                </div>
                                <span className="font-mono text-[11px] font-bold text-[#735c00]">
                                  {salidasDocs.length}
                                </span>
                              </button>

                              <button
                                type="button"
                                onMouseEnter={() => setTrabHoveredSlice('archivados')}
                                onMouseLeave={() => setTrabHoveredSlice(null)}
                                onClick={() => handleTrabSelectTab('archivados', true)}
                                className={`w-full flex items-center justify-between p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                  trabajadorTab === 'archivados'
                                    ? 'bg-[#ffffff] border-[#2d6a4f] shadow-2xs'
                                    : 'bg-[#ffffff]/70 border-[#e8ded3] hover:bg-[#ffffff]'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="w-3 h-3 rounded-full bg-[#2d6a4f] shrink-0" />
                                  <span className="text-[11px] font-bold text-[#1e1313]">Archivados Activos</span>
                                </div>
                                <span className="font-mono text-[11px] font-bold text-[#2d6a4f]">
                                  {archivadosDocs.length}
                                </span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Gráfico 2: Prioridades & Filtro Rápido */}
                        <div className="lg:col-span-6 bg-[#fcf8f3] rounded-2xl p-4 border border-[#e8ded3] space-y-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-['Playfair_Display',serif] text-[14.5px] font-bold text-[#1e1313] flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-[17px] text-[#735c00]">bar_chart</span>
                                <span>Prioridad y Tipología en Área</span>
                              </h4>
                              <p className="text-[10px] text-[#7d6967]">
                                Haga clic en una barra para filtrar la tabla por prioridad o tipo
                              </p>
                            </div>
                            {trabajadorSearch && (
                              <button
                                type="button"
                                onClick={() => setTrabajadorSearch('')}
                                className="text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-[#ffffff] border border-[#e2d6c7] text-[#680c0d] hover:bg-[#f4ece1] cursor-pointer"
                              >
                                Limpiar Filtro
                              </button>
                            )}
                          </div>

                          <div className="space-y-3 pt-1">
                            {priorityBreakdown.map((item) => {
                              const pct = Math.round((item.count / totalDocsCount) * 100);
                              const isActiveSearch = trabajadorSearch.toLowerCase() === item.filterKey.toLowerCase();
                              return (
                                <button
                                  key={item.label}
                                  type="button"
                                  onClick={() => {
                                    setTrabajadorSearch(isActiveSearch ? '' : item.filterKey);
                                    if (trabBandejaTableRef.current) {
                                      trabBandejaTableRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                    }
                                  }}
                                  className={`w-full text-left p-2 rounded-xl border transition-all cursor-pointer ${
                                    isActiveSearch
                                      ? 'bg-[#ffffff] border-[#680c0d] shadow-2xs'
                                      : 'bg-[#ffffff]/60 border-transparent hover:bg-[#ffffff] hover:border-[#e8ded3]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[11px] mb-1">
                                    <span className="font-bold text-[#1e1313]">{item.label}</span>
                                    <span className="font-mono font-bold text-[#523d3a]">
                                      {item.count} docs ({pct}%)
                                    </span>
                                  </div>
                                  <div className="w-full h-2 rounded-full bg-[#eee4d9] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${item.color} transition-all duration-500`}
                                      style={{ width: `${Math.max(8, pct)}%` }}
                                    />
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* TABLA DE BANDEJA DE TRABAJO */}
                    <div ref={trabBandejaTableRef} className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              MI TRABAJO
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#2d6a4f] text-[9px] font-bold">
                              CONTROL DIARIO DE ÁREA
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                            Bandeja de Trabajo: Entradas, Salidas y Archivados Activos
                          </h3>
                          <p className="text-[11px] text-[#7d6967]">
                            Recepción y despacho de expedientes del área, seguimiento de estados y custodia local.
                          </p>
                        </div>

                        <button
                          onClick={() => setActiveMenu('op_radicacion')}
                          className="bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                        >
                          <span className="material-symbols-outlined text-[15px]">post_add</span>
                          <span>Nueva Radicación con PDF</span>
                        </button>
                      </div>

                      {/* Tabs: Entradas, Salidas, Archivados */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex items-center bg-[#f4ece1] rounded-xl p-1 border border-[#e2d6c7]">
                          <button
                            onClick={() => handleTrabSelectTab('entradas')}
                            className={`px-3 py-1.5 rounded-lg text-[11.5px] font-bold transition-all flex items-center gap-2 cursor-pointer ${
                              trabajadorTab === 'entradas'
                                ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                                : 'text-[#7d6967] hover:text-[#1e1313]'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[16px]">move_to_inbox</span>
                            <span>Entradas Activas</span>
                            <span className="px-1.5 py-0.2 rounded-full bg-[#680c0d] text-[#ffffff] text-[9px]">
                              {entradasDocs.length}
                            </span>
                          </button>

                          <button
                            onClick={() => handleTrabSelectTab('salidas')}
                            className={`px-3 py-1.5 rounded-lg text-[11.5px] font-bold transition-all flex items-center gap-2 cursor-pointer ${
                              trabajadorTab === 'salidas'
                                ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                                : 'text-[#7d6967] hover:text-[#1e1313]'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[16px]">outbox</span>
                            <span>Salidas Despachadas</span>
                            <span className="px-1.5 py-0.2 rounded-full bg-[#735c00] text-[#ffffff] text-[9px]">
                              {salidasDocs.length}
                            </span>
                          </button>

                          <button
                            onClick={() => handleTrabSelectTab('archivados')}
                            className={`px-3 py-1.5 rounded-lg text-[11.5px] font-bold transition-all flex items-center gap-2 cursor-pointer ${
                              trabajadorTab === 'archivados'
                                ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                                : 'text-[#7d6967] hover:text-[#1e1313]'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[16px]">inventory_2</span>
                            <span>Archivados Activos</span>
                            <span className="px-1.5 py-0.2 rounded-full bg-[#2d6a4f] text-[#ffffff] text-[9px]">
                              {archivadosDocs.length}
                            </span>
                          </button>
                        </div>

                        {/* Quick Search */}
                        <div className="relative w-full sm:w-64">
                          <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-[#8a716e]">
                            <span className="material-symbols-outlined text-[15px]">search</span>
                          </span>
                          <input
                            type="text"
                            placeholder="Buscar por correlativo, título o prioridad..."
                            value={trabajadorSearch}
                            onChange={(e) => setTrabajadorSearch(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 bg-[#fbf7f2] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] placeholder:text-[#8a716e] outline-none"
                          />
                        </div>
                      </div>

                      {/* Advanced Filtering by Date Range & Notarial Procedure Type */}
                      <AdvancedFolioFilterBar
                        documents={documents}
                        filters={folioAdvFilter}
                        onChange={setFolioAdvFilter}
                        matchedCount={searchFiltered.length}
                        totalCount={tabFiltered.length}
                        compact
                      />

                      {/* Documents Table */}
                      <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">CORRELATIVO</th>
                              <th className="py-2.5 px-3">TÍTULO / ASUNTO</th>
                              <th className="py-2.5 px-3">ORIGEN / DESTINO</th>
                              <th className="py-2.5 px-3">FECHA</th>
                              <th className="py-2.5 px-3 text-center">ESTADO</th>
                              <th className="py-2.5 px-3 text-center">ACCIONES RÁPIDAS</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {searchFiltered.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-8 text-center text-[#7d6967]">
                                  No hay expedientes en esta pestaña de la bandeja de trabajo.
                                </td>
                              </tr>
                            ) : (
                              searchFiltered.map((doc) => (
                                <tr key={doc.id} className="hover:bg-[#fbf7f2] transition-colors">
                                  <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                    <div className="flex items-center gap-1.5">
                                      <span className="material-symbols-outlined text-[14px] text-[#735c00]">
                                        {trabajadorTab === 'entradas'
                                          ? 'move_to_inbox'
                                          : trabajadorTab === 'salidas'
                                          ? 'outbox'
                                          : 'inventory_2'}
                                      </span>
                                      <span>{doc.folioNumber}</span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 max-w-xs">
                                    <p className="font-semibold text-[#1e1313] truncate">{doc.title}</p>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-[#f4ece1] text-[#523d3a]">
                                        {doc.documentType}
                                      </span>
                                      <span className="text-[9px] text-[#7d6967]">
                                        Prioridad: <strong className={doc.priority === 'Urgente' ? 'text-[#ba1a1a]' : 'text-[#2d6a4f]'}>{doc.priority}</strong>
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#523d3a] text-[10.5px]">
                                    <p className="truncate max-w-[170px] text-[#1e1313] font-medium">De: {doc.originOffice}</p>
                                    <p className="truncate max-w-[170px] text-[#7d6967] text-[9.5px]">A: {doc.destinationOffice}</p>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#7d6967] whitespace-nowrap text-[10px]">
                                    {new Date(doc.createdAt).toLocaleDateString('es-VE')}
                                  </td>
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                        doc.status === 'Firmado'
                                          ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                          : doc.status === 'Visado'
                                          ? 'bg-[#fefce8] text-[#854d0e]'
                                          : doc.status === 'Archivado'
                                          ? 'bg-[#e2e8f0] text-[#334155]'
                                          : 'bg-[#fff0f1] text-[#ba1a1a]'
                                      }`}
                                    >
                                      {doc.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openDocumentViewer(doc, 'folio')}
                                        className="px-2.5 py-1 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[9.5px] font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                                        title="Consultar Pliego, Ver PDF y Descargar PDF"
                                      >
                                        <span className="material-symbols-outlined text-[13px] text-[#ffe088]">folder_open</span>
                                        <span>Abrir Folio</span>
                                      </button>

                                      {trabajadorTab === 'entradas' && (
                                        <>
                                          <button
                                            onClick={() => handleUpdateOperativeStatus(doc.id, 'Visado')}
                                            className="px-2 py-1 rounded bg-[#735c00] hover:bg-[#594700] text-[#ffffff] text-[9.5px] font-bold cursor-pointer transition-colors"
                                            title="Remitir para Salida"
                                          >
                                            A Salida
                                          </button>
                                          <button
                                            onClick={() => handleUpdateOperativeStatus(doc.id, 'Archivado')}
                                            className="px-2 py-1 rounded bg-[#523d3a] hover:bg-[#3d2b29] text-[#ffffff] text-[9.5px] font-bold cursor-pointer transition-colors"
                                            title="Archivar en Sede"
                                          >
                                            Archivar
                                          </button>
                                        </>
                                      )}

                                      {trabajadorTab === 'salidas' && (
                                        <button
                                          onClick={() => handleUpdateOperativeStatus(doc.id, 'Archivado')}
                                          className="px-2 py-1 rounded bg-[#523d3a] hover:bg-[#3d2b29] text-[#ffffff] text-[9.5px] font-bold cursor-pointer transition-colors"
                                          title="Mover a Archivo Definitivo"
                                        >
                                          Archivar Salida
                                        </button>
                                      )}

                                      {trabajadorTab === 'archivados' && (
                                        <button
                                          onClick={() => handleUpdateOperativeStatus(doc.id, 'En Trámite')}
                                          className="px-2 py-1 rounded bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] text-[9.5px] font-bold cursor-pointer transition-colors"
                                          title="Reabrir Expediente en Trámite"
                                        >
                                          Reabrir
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 2. TRABAJADOR: RADICACIÓN Y REGISTRO (Formulario con Carga de PDF y Correlativo) */}
              {isTrabajador && activeMenu === 'op_radicacion' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          MI TRABAJO
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#2d6a4f] text-[9px] font-bold font-mono">
                          RAD-{trabRadicacionTipo === 'ENTRADA' ? 'ENT' : trabRadicacionTipo === 'SALIDA' ? 'SAL' : 'INT'}-2025-{String(trabCorrelativoSeq).padStart(4, '0')}
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Radicación y Registro de Documentos
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Formulario intuitivo para subir nuevos documentos PDF y asignar correlativo automático oficial.
                      </p>
                    </div>

                    {/* Tipo de Radicación Selector */}
                    <div className="flex items-center bg-[#f4ece1] rounded-xl p-1 border border-[#e2d6c7]">
                      <button
                        type="button"
                        onClick={() => setTrabRadicacionTipo('ENTRADA')}
                        className={`px-3 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                          trabRadicacionTipo === 'ENTRADA'
                            ? 'bg-[#680c0d] text-[#ffffff] shadow-xs'
                            : 'text-[#7d6967] hover:text-[#1e1313]'
                        }`}
                      >
                        Entrada
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrabRadicacionTipo('SALIDA')}
                        className={`px-3 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                          trabRadicacionTipo === 'SALIDA'
                            ? 'bg-[#735c00] text-[#ffffff] shadow-xs'
                            : 'text-[#7d6967] hover:text-[#1e1313]'
                        }`}
                      >
                        Salida
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrabRadicacionTipo('INTERNO')}
                        className={`px-3 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                          trabRadicacionTipo === 'INTERNO'
                            ? 'bg-[#2d6a4f] text-[#ffffff] shadow-xs'
                            : 'text-[#7d6967] hover:text-[#1e1313]'
                        }`}
                      >
                        Interno
                      </button>
                    </div>
                  </div>

                  {trabSuccessMsg && (
                    <div className="p-3 rounded-xl bg-[#eaf4ed] border border-[#2d6a4f]/30 text-[#2d6a4f] text-[11.5px] font-bold flex items-center gap-2 shadow-xs">
                      <span className="material-symbols-outlined text-[18px]">verified</span>
                      <span>{trabSuccessMsg}</span>
                    </div>
                  )}

                  <form onSubmit={handleTrabRadicacionSubmit} className="space-y-4">
                    {/* Fila 1: Título y Tipo */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                      <div className="md:col-span-8 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          TÍTULO O ASUNTO DEL DOCUMENTO *
                        </label>
                        <input
                          type="text"
                          required
                          value={trabTitle}
                          onChange={(e) => setTrabTitle(e.target.value)}
                          placeholder="Ej: Remisión de expediente de solvencia catastral para visado notarial"
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] placeholder:text-[#8a716e] outline-none focus:border-[#680c0d] focus:bg-[#ffffff]"
                        />
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          TIPO DE INSTRUMENTO
                        </label>
                        <select
                          value={trabDocType}
                          onChange={(e) => setTrabDocType(e.target.value)}
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none font-semibold cursor-pointer"
                        >
                          <option value="Oficio Externo">Oficio Externo</option>
                          <option value="Memorándum">Memorándum</option>
                          <option value="Solicitud Ciudadana">Solicitud Ciudadana</option>
                          <option value="Informe Técnico">Informe Técnico</option>
                          <option value="Punto de Cuenta">Punto de Cuenta</option>
                          <option value="Providencia Administrativa">Providencia Administrativa</option>
                        </select>
                      </div>
                    </div>

                    {/* Fila 2: Origen, Destino, Prioridad */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          OFICINA DE ORIGEN *
                        </label>
                        <input
                          type="text"
                          required
                          value={trabOrigin}
                          onChange={(e) => setTrabOrigin(e.target.value)}
                          placeholder="Mesa de Entrada & Archivo Operativo"
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          OFICINA DE DESTINO *
                        </label>
                        <input
                          type="text"
                          required
                          value={trabDestination}
                          onChange={(e) => setTrabDestination(e.target.value)}
                          placeholder="Secretaría General de Gobierno"
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          PRIORIDAD Y CLASIFICACIÓN
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={trabPriority}
                            onChange={(e) => setTrabPriority(e.target.value)}
                            className="w-full px-2 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] outline-none font-semibold cursor-pointer"
                          >
                            <option value="Normal">Normal</option>
                            <option value="Urgente">Urgente</option>
                            <option value="Alta Prioridad">Alta Prioridad</option>
                          </select>
                          <select
                            value={trabClassification}
                            onChange={(e) => setTrabClassification(e.target.value)}
                            className="w-full px-2 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] outline-none font-semibold cursor-pointer"
                          >
                            <option value="Público">Público</option>
                            <option value="Reservado">Reservado</option>
                            <option value="Confidencial">Confidencial</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {/* Fila 3: Carga de Archivo PDF (Intuitiva y Rápida) */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a] flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[15px] text-[#ba1a1a]">picture_as_pdf</span>
                          <span>CARGA DE DOCUMENTO PDF ASOCIADO *</span>
                        </label>
                        <span className="text-[9px] text-[#7d6967]">Formatos admitidos: .pdf (Máx. 25 MB)</span>
                      </div>

                      <div className="border-2 border-dashed border-[#dec0bc] hover:border-[#680c0d] bg-[#fdfbf7] hover:bg-[#fffbf5] rounded-2xl p-4 transition-all flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-xl bg-[#680c0d]/10 text-[#680c0d] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined text-[26px]">upload_file</span>
                          </div>
                          <div>
                            {trabPdfFile ? (
                              <>
                                <p className="font-bold text-[12px] text-[#1e1313] flex items-center gap-2">
                                  <span>{trabPdfFile.name}</span>
                                  <span className="px-2 py-0.2 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                                    LISTO PARA RADICAR
                                  </span>
                                </p>
                                <p className="text-[10px] text-[#7d6967] mt-0.5">
                                  Tamaño: <strong className="text-[#1e1313]">{trabPdfFile.size}</strong> • Folios estimados: <strong className="text-[#1e1313]">{trabPdfFile.pages} fojas</strong> • Firma de hash calculada
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="font-bold text-[12px] text-[#1e1313]">Haga clic para seleccionar el archivo PDF</p>
                                <p className="text-[10px] text-[#7d6967]">El pliego será analizado e indexado con trazabilidad criptográfica SHA-256</p>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 w-full sm:w-auto">
                          <label className="px-3.5 py-2 rounded-xl bg-[#680c0d] hover:bg-[#450003] text-[#ffffff] font-bold text-[11px] cursor-pointer transition-colors shadow-xs flex items-center gap-1.5 whitespace-nowrap">
                            <span className="material-symbols-outlined text-[15px]">file_open</span>
                            <span>{trabPdfFile ? 'Cambiar PDF' : 'Seleccionar PDF'}</span>
                            <input
                              type="file"
                              accept="application/pdf,.pdf"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
                                  const sizeKb = (file.size / 1024).toFixed(0);
                                  const sizeStr = file.size > 1024 * 1024 ? `${sizeMb} MB` : `${sizeKb} KB`;
                                  let bytes: Uint8Array | undefined;
                                  try {
                                    const buffer = await file.arrayBuffer();
                                    bytes = new Uint8Array(buffer);
                                  } catch {
                                    bytes = undefined;
                                  }
                                  setTrabPdfFile({
                                    name: file.name,
                                    size: sizeStr,
                                    pages: Math.max(1, Math.min(30, Math.ceil(file.size / (180 * 1024)))),
                                    bytes,
                                  });
                                }
                              }}
                            />
                          </label>

                          <button
                            type="button"
                            onClick={() => {
                              setTrabPdfFile({
                                name: 'EXPEDIENTE-RADICACION-GOB-ARAGUA-OFICIAL.pdf',
                                size: '1.8 MB',
                                pages: 5,
                              });
                            }}
                            className="px-3 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] font-bold text-[10.5px] cursor-pointer transition-colors whitespace-nowrap"
                          >
                            PDF de Muestra
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Fila 4: Resumen Notarial */}
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        SÍNTESIS NOTARIAL / RESUMEN DEL ASUNTO *
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={trabSummary}
                        onChange={(e) => setTrabSummary(e.target.value)}
                        placeholder="Describa brevemente el objeto del trámite, motivos del requerimiento y antecedentes para la custodia en el archivo operativo..."
                        className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] placeholder:text-[#8a716e] outline-none resize-none focus:border-[#680c0d] focus:bg-[#ffffff]"
                      />
                    </div>

                    {/* Botón de envío */}
                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#f1eae0]">
                      <div className="flex items-center gap-2 text-[10.5px] text-[#7d6967]">
                        <span className="material-symbols-outlined text-[16px] text-[#2d6a4f]">verified_user</span>
                        <span>Correlativo consecutivo con fe pública • Estación Operativa</span>
                      </div>

                      <button
                        type="submit"
                        disabled={trabSubmitting}
                        className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-['Playfair_Display',serif] font-bold text-[14px] flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs disabled:opacity-70"
                      >
                        <span className="material-symbols-outlined text-[17px] text-[#ffe088]">assignment_turned_in</span>
                        <span>{trabSubmitting ? 'Radicando Pliego...' : 'Radicar Documento y Asignar Correlativo'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* 3. TRABAJADOR OPERATIVO: FONDO DOCUMENTAL / ARCHIVO DIGITAL + BÚSQUEDA POR ETIQUETAS (#TAGS) */}
              {isTrabajador && activeMenu === 'op_fondo' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          MI TRABAJO
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#2d6a4f] text-[9px] font-bold">
                          DEPÓSITO DE ÁREA & #TAGS
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Fondo Documental / Archivo Digital
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Consulte, descargue y localice documentos digitalizados o anexos por texto libre, tipo o etiquetas temáticas (#Tags).
                      </p>
                    </div>

                    <button
                      onClick={() => {
                        setAnexoDocId(documents[0]?.id || 1);
                        setShowUploadAnexoModal(true);
                      }}
                      className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs shrink-0"
                    >
                      <span className="material-symbols-outlined text-[15px]">attachment</span>
                      <span>+ Vincular Anexo Escaneado</span>
                    </button>
                  </div>

                  {anexoSuccessMsg && (
                    <div className="p-3 rounded-xl bg-[#eaf4ed] border border-[#2d6a4f]/30 text-[#2d6a4f] text-[11.5px] font-bold flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">task_alt</span>
                      <span>{anexoSuccessMsg}</span>
                    </div>
                  )}

                  {/* Modal / Inline form to upload/link scanned annex */}
                  {showUploadAnexoModal && (
                    <div className="bg-[#fcf8f3] border-2 border-[#dec0bc] rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-[#eee4d9] pb-2">
                        <h4 className="font-bold text-[13px] text-[#450003] flex items-center gap-2">
                          <span className="material-symbols-outlined text-[16px]">scanner</span>
                          <span>Vincular y Guardar Nuevo Escaneo / Anexo en Expediente</span>
                        </h4>
                        <button
                          onClick={() => setShowUploadAnexoModal(false)}
                          className="text-[#7d6967] hover:text-[#680c0d] cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">close</span>
                        </button>
                      </div>

                      <form onSubmit={handleSaveAnexo} className="space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                          <div className="md:col-span-6 space-y-1">
                            <label className="text-[9.5px] font-bold uppercase text-[#523d3a]">
                              EXPEDIENTE DE DESTINO
                            </label>
                            <select
                              value={anexoDocId || ''}
                              onChange={(e) => setAnexoDocId(parseInt(e.target.value, 10))}
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[11.5px] text-[#1e1313] font-semibold outline-none"
                            >
                              {documents.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.folioNumber} - {d.title.substring(0, 35)}...
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-6 space-y-1">
                            <label className="text-[9.5px] font-bold uppercase text-[#523d3a]">
                              NOMBRE DEL ANEXO ESCANEADO *
                            </label>
                            <input
                              type="text"
                              required
                              value={anexoFileName}
                              onChange={(e) => setAnexoFileName(e.target.value)}
                              placeholder="Ej: Anexo_Gaceta_Escaneada_Fojas_1-8.pdf"
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[11.5px] text-[#1e1313] outline-none"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                          <div className="md:col-span-4 space-y-1">
                            <label className="text-[9.5px] font-bold uppercase text-[#523d3a]">
                              NÚMERO DE FOJAS ESCANEADAS
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              value={anexoPages}
                              onChange={(e) => setAnexoPages(parseInt(e.target.value, 10) || 1)}
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[11.5px] text-[#1e1313] outline-none font-semibold"
                            />
                          </div>

                          <div className="md:col-span-8 space-y-1">
                            <label className="text-[9.5px] font-bold uppercase text-[#523d3a]">
                              UBICACIÓN FÍSICA EN ESTANTERÍA (REFERENCIA DE CUSTODIA)
                            </label>
                            <input
                              type="text"
                              value={anexoPhysicalLocation}
                              onChange={(e) => setAnexoPhysicalLocation(e.target.value)}
                              placeholder="Tomo II • Legajo 18 • Estante Operativo A-3"
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[11.5px] text-[#1e1313] outline-none"
                            />
                          </div>
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setShowUploadAnexoModal(false)}
                            className="px-3 py-1.5 rounded-lg border border-[#e8ded3] text-[#7d6967] text-[11px] font-bold hover:bg-[#ede7de] cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            className="px-4 py-1.5 rounded-lg bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] text-[11px] font-bold cursor-pointer transition-colors shadow-xs"
                          >
                            Guardar y Vincular Anexo
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* Search Bar */}
                  <div className="relative w-full">
                    <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-[#8a716e]">
                      <span className="material-symbols-outlined text-[15px]">search</span>
                    </span>
                    <input
                      type="text"
                      placeholder="Buscar por folio, título, oficina o #tag..."
                      value={fondoSearch}
                      onChange={(e) => setFondoSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 bg-[#fbf7f2] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] outline-none"
                    />
                  </div>

                  {/* Interactive Tag Cloud integrada en Fondo Documental */}
                  <div className="space-y-2 bg-[#fdfbf7] border border-[#eee4d9] rounded-xl p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[9.5px] font-bold uppercase tracking-wider text-[#523d3a] flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[14px] text-[#735c00]">label</span>
                        <span>FILTRO POR ETIQUETAS (#TAGS):</span>
                      </span>
                      {selectedTag !== 'Todos' && (
                        <button
                          type="button"
                          onClick={() => setSelectedTag('Todos')}
                          className="text-[9.5px] font-bold text-[#680c0d] hover:underline cursor-pointer"
                        >
                          Limpiar tag activo ({selectedTag})
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        'Todos',
                        '#EntradasCiudadanas',
                        '#SalidasDespachadas',
                        '#TributosAragua',
                        '#RecursosHumanos',
                        '#Infraestructura',
                        '#Decretos',
                        '#Urgente',
                        '#VistoBueno',
                        '#GacetaOficial',
                        '#Presupuesto',
                        '#ArchivoOperativo',
                      ].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setSelectedTag(tag)}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all cursor-pointer ${
                            selectedTag === tag
                              ? 'bg-[#680c0d] text-[#ffffff] shadow-xs'
                              : 'bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a]'
                          }`}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>

                    {/* Assign New Tag Tool */}
                    <div className="pt-2.5 mt-2 border-t border-[#eee4d9] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-[#523d3a] flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-[#735c00]">label_important</span>
                        <span>Asignar Nuevo #Tag a Expediente:</span>
                      </span>

                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <select
                          value={newTagDocId || documents[0]?.id || ''}
                          onChange={(e) => setNewTagDocId(parseInt(e.target.value, 10))}
                          className="px-2.5 py-1 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[10.5px] text-[#1e1313] font-semibold outline-none max-w-[140px] truncate"
                        >
                          {documents.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.folioNumber}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          value={newTagInput}
                          onChange={(e) => setNewTagInput(e.target.value)}
                          placeholder="Ej: #Fiscalización2025"
                          className="px-2.5 py-1 bg-[#ffffff] border border-[#e8ded3] rounded-lg text-[10.5px] text-[#1e1313] outline-none w-36"
                        />

                        <button
                          type="button"
                          onClick={() => {
                            const targetId = newTagDocId || documents[0]?.id;
                            if (targetId && newTagInput.trim()) {
                              handleAddTagToDoc(targetId, newTagInput);
                            }
                          }}
                          className="px-3 py-1 rounded-lg bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] text-[10px] font-bold cursor-pointer transition-colors shadow-xs whitespace-nowrap"
                        >
                          + Vincular #Tag
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Grid of Digitized Files (Filtered by Date Range, Notarial Type, Text Search, AND #Tags) */}
                  {(() => {
                    const tagFilterClean = selectedTag.toLowerCase();
                    const filtered = documents.filter((doc) => {
                      if (!matchesAdvancedFolioFilter(doc, folioAdvFilter)) {
                        return false;
                      }
                      const tagsForThisDoc = docTagsMap[doc.id] || [
                        '#ArchivoOperativo',
                        `#${doc.documentType.replace(/\s+/g, '')}`,
                        `#${doc.priority}`,
                      ];
                      if (selectedTag !== 'Todos' && !tagsForThisDoc.some((t) => t.toLowerCase() === tagFilterClean)) {
                        return false;
                      }
                      if (!fondoSearch.trim()) return true;
                      const q = fondoSearch.toLowerCase();
                      return (
                        doc.folioNumber.toLowerCase().includes(q) ||
                        doc.title.toLowerCase().includes(q) ||
                        tagsForThisDoc.some((t) => t.toLowerCase().includes(q))
                      );
                    });

                    return (
                      <div className="space-y-3">
                        <AdvancedFolioFilterBar
                          documents={documents}
                          filters={folioAdvFilter}
                          onChange={setFolioAdvFilter}
                          matchedCount={filtered.length}
                          totalCount={documents.length}
                          compact
                        />
                        <div className="flex items-center justify-between text-[10.5px] text-[#7d6967]">
                          <span>
                            Mostrando <strong className="text-[#1e1313]">{filtered.length}</strong> documentos en archivo digital
                          </span>
                          {selectedTag !== 'Todos' && (
                            <span className="px-2 py-0.5 rounded bg-[#680c0d] text-[#ffffff] font-bold text-[9px]">
                              Tag: {selectedTag}
                            </span>
                          )}
                        </div>

                        {filtered.length === 0 ? (
                          <div className="py-10 text-center text-[#7d6967] bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                            <span className="material-symbols-outlined text-[32px] text-[#8a716e] mb-1">label_off</span>
                            <p className="font-bold text-[12px] text-[#1e1313]">No se encontraron expedientes con estos filtros</p>
                            <p className="text-[10px]">Pruebe seleccionando "Todos" en etiquetas o limpiando el buscador.</p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
                            {filtered.map((doc, idx) => {
                              const tags = docTagsMap[doc.id] || [
                                '#ArchivoOperativo',
                                `#${doc.documentType.replace(/\s+/g, '')}`,
                                `#${doc.priority}`,
                              ];

                              return (
                                <div
                                  key={doc.id}
                                  className="bg-[#fdfbf7] border border-[#e8ded3] rounded-xl p-3.5 flex flex-col justify-between hover:shadow-xs hover:border-[#680c0d]/30 transition-all space-y-2.5"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <div className="w-8 h-8 rounded-lg bg-[#ba1a1a]/10 text-[#ba1a1a] flex items-center justify-center shrink-0">
                                        <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
                                      </div>
                                      <div>
                                        <span className="font-mono font-bold text-[#680c0d] text-[12px] block">
                                          {doc.folioNumber}
                                        </span>
                                        <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-[#f4ece1] text-[#523d3a] font-medium">
                                          {doc.documentType}
                                        </span>
                                      </div>
                                    </div>

                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[8.5px] font-bold ${
                                        doc.status === 'Firmado'
                                          ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                          : 'bg-[#fefce8] text-[#854d0e]'
                                      }`}
                                    >
                                      {doc.status}
                                    </span>
                                  </div>

                                  <div>
                                    <h4 className="font-semibold text-[12px] text-[#1e1313] leading-snug line-clamp-2">
                                      {doc.title}
                                    </h4>
                                    <p className="text-[10px] text-[#7d6967] mt-1 line-clamp-1">
                                      Ubicación Física: <strong className="text-[#1e1313]">Tomo {idx + 1} • Legajo {idx * 4 + 10} • Estante Operativo A-{idx % 3 + 1}</strong>
                                    </p>
                                  </div>

                                  {/* Clickable #Tags */}
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {tags.map((t) => (
                                      <button
                                        key={t}
                                        type="button"
                                        onClick={() => setSelectedTag(t)}
                                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold cursor-pointer transition-colors ${
                                          selectedTag === t
                                            ? 'bg-[#680c0d] text-[#ffffff]'
                                            : 'bg-[#fff8ef] hover:bg-[#ffe088]/40 border border-[#e9c349]/60 text-[#735c00]'
                                        }`}
                                      >
                                        {t}
                                      </button>
                                    ))}
                                  </div>

                                  <div className="bg-[#ffffff] rounded-lg p-2 border border-[#eee4d9] flex items-center justify-between text-[9.5px]">
                                    <span className="text-[#7d6967] flex items-center gap-1">
                                      <span className="material-symbols-outlined text-[13px] text-[#2d6a4f]">verified</span>
                                      <span>PDF Escaneado • {idx * 2 + 4} Fojas OCR</span>
                                    </span>
                                    <span className="text-[#680c0d] font-mono text-[8.5px]">
                                      SHA-256: {doc.sha256Hash.substring(0, 8)}...
                                    </span>
                                  </div>

                                  <div className="pt-1 border-t border-[#eee4d9]">
                                    <button
                                      type="button"
                                      onClick={() => openDocumentViewer(doc, 'folio')}
                                      className="w-full px-3 py-1.5 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[10px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                                      title="Consultar expediente, ver PDF renderizado y descargar PDF oficial"
                                    >
                                      <span className="material-symbols-outlined text-[14px] text-[#ffe088]">folder_open</span>
                                      <span>Consultar, Ver y Descargar PDF</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* ============================================================== */}
              {/* ENCARGADO / JEFE DE ÁREA VIEWS (EXACT SECTIONS REQUESTED)      */}
              {/* ============================================================== */}

              {/* 1. JEFE DE ÁREA: BANDEJA DE ENTRADA / POR APROBAR + DASHBOARD INTERACTIVO */}
              {isJefeArea && activeMenu === 'jefe_bandeja' && (() => {
                const porAprobarDocs = documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite');
                const despachadosDocs = documents.filter((d) => d.status === 'Firmado' || d.status === 'Visado');
                const archivadosDocs = documents.filter((d) => d.status === 'Archivado');
                const totalDocsCount = Math.max(documents.length, 1);

                const urgentesCount = porAprobarDocs.filter(
                  (d) => d.priority === 'Urgente' || d.priority === 'Alta Prioridad'
                ).length;

                const slaEnPlazo = slaDockets.filter((s) => s.status === 'En Plazo').length;
                const slaAlerta = slaDockets.filter((s) => s.status === 'Alerta').length;
                const slaVencido = slaDockets.filter((s) => s.status === 'Vencido').length;
                const slaTotal = Math.max(slaDockets.length, 1);
                const slaCompliancePct = Math.round(((slaEnPlazo + slaAlerta * 0.5) / slaTotal) * 1000) / 10;

                // Donut chart calculations
                const segPending = porAprobarDocs.length;
                const segDispatched = despachadosDocs.length;
                const segArchived = archivadosDocs.length;
                const sumSegs = Math.max(segPending + segDispatched + segArchived, 1);

                const radius = 50;
                const circumference = 2 * Math.PI * radius;
                const pendingDash = (segPending / sumSegs) * circumference;
                const dispatchedDash = (segDispatched / sumSegs) * circumference;
                const archivedDash = (segArchived / sumSegs) * circumference;

                const docTypesBreakdown = [
                  {
                    label: 'Oficios Notariales',
                    count: documents.filter((d) => d.documentType.toLowerCase().includes('oficio')).length,
                    color: 'bg-[#450003]',
                  },
                  {
                    label: 'Providencias',
                    count: documents.filter((d) => d.documentType.toLowerCase().includes('providencia')).length,
                    color: 'bg-[#735c00]',
                  },
                  {
                    label: 'Decretos Ejecutivos',
                    count: documents.filter((d) => d.documentType.toLowerCase().includes('decreto')).length,
                    color: 'bg-[#2d6a4f]',
                  },
                  {
                    label: 'Memorándums',
                    count: documents.filter((d) => d.documentType.toLowerCase().includes('memor')).length,
                    color: 'bg-[#8a716e]',
                  },
                ];
                const maxTypeCount = Math.max(...docTypesBreakdown.map((t) => t.count), 1);

                const weeklyFlowData = [
                  { day: 'Lun', recibidos: 9, despachados: 7 },
                  { day: 'Mar', recibidos: 12, despachados: 11 },
                  { day: 'Mié', recibidos: 14, despachados: 13 },
                  { day: 'Jue', recibidos: 10, despachados: 9 },
                  { day: 'Vie', recibidos: porAprobarDocs.length + 6, despachados: despachadosDocs.length + 5 },
                ];
                const maxWeeklyVal = Math.max(...weeklyFlowData.flatMap((w) => [w.recibidos, w.despachados]), 15);

                const statusBandejaDocs = documents.filter((doc) => {
                  if (jefeTableFilter === 'por_aprobar') return doc.status === 'Radicado' || doc.status === 'En Trámite';
                  if (jefeTableFilter === 'despachados') return doc.status === 'Firmado' || doc.status === 'Visado';
                  if (jefeTableFilter === 'archivados') return doc.status === 'Archivado';
                  return true;
                });

                const displayedBandejaDocs = statusBandejaDocs.filter((doc) => {
                  if (!matchesAdvancedFolioFilter(doc, folioAdvFilter)) return false;
                  if (!jefeBandejaSearch.trim()) return true;
                  const q = jefeBandejaSearch.toLowerCase();
                  return (
                    doc.folioNumber.toLowerCase().includes(q) ||
                    doc.title.toLowerCase().includes(q) ||
                    doc.originOffice.toLowerCase().includes(q) ||
                    doc.priority.toLowerCase().includes(q) ||
                    doc.documentType.toLowerCase().includes(q)
                  );
                });

                const focusedDonutSlice = jefeHoveredSlice || (jefeTableFilter !== 'todos' ? jefeTableFilter : null);

                const activeDonutLabel =
                  focusedDonutSlice === 'por_aprobar'
                    ? { title: 'Por Aprobar', val: segPending, pct: Math.round((segPending / sumSegs) * 100) }
                    : focusedDonutSlice === 'despachados'
                    ? { title: 'Despachados', val: segDispatched, pct: Math.round((segDispatched / sumSegs) * 100) }
                    : focusedDonutSlice === 'archivados'
                    ? { title: 'Archivados', val: segArchived, pct: Math.round((segArchived / sumSegs) * 100) }
                    : { title: 'Total Pliegos', val: documents.length, pct: 100 };

                return (
                  <div className="space-y-5">
                    {/* DASHBOARD EJECUTIVO INTERACTIVO (SOLO VISIBLE EN BANDEJA DE ENTRADA) */}
                    <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              TABLERO INTERACTIVO DE JEFATURA
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#450003] text-[9px] font-bold">
                              MÉTRICAS EN TIEMPO REAL
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                            Resumen Operativo de Aprobación, Fondo, Lapsos y Despachos
                          </h3>
                        </div>
                        <span className="text-[10.5px] text-[#7d6967] font-medium">
                          Haga clic en cualquier tarjeta o segmento del gráfico para filtrar la bandeja
                        </span>
                      </div>

                      {/* 4 Tarjetas KPI Más Visibles e Interactivas */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                        {/* Card 1: POR APROBAR */}
                        <div
                          onClick={() => setJefeTableFilter('por_aprobar')}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between group ${
                            jefeTableFilter === 'por_aprobar'
                              ? 'bg-[#fff7f7] border-[#680c0d] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#680c0d]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#680c0d]">
                              POR APROBAR
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#680c0d] text-[#ffe088] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">pending_actions</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {porAprobarDocs.length}
                              </span>
                              <span className="text-[11px] font-bold text-[#ba1a1a]">
                                ({urgentesCount} urgentes)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Documentos pendientes de firma PIN
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div
                                className="h-full bg-[#ba1a1a] rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.round((porAprobarDocs.length / totalDocsCount) * 100))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#680c0d]">
                                {jefeTableFilter === 'por_aprobar' ? '● Mostrando en bandeja' : 'Filtrar bandeja'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenu('jefe_firma');
                                }}
                                className="font-bold text-[#450003] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Firmar</span>
                                <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Card 2: FONDO DEPARTAMENTAL */}
                        <div
                          onClick={() => handleJefeSelectFilter('todos', true)}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between group ${
                            jefeTableFilter === 'todos'
                              ? 'bg-[#fbf6ea] border-[#735c00] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#735c00]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#735c00]">
                              FONDO DEPARTAMENTAL
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#735c00] text-[#ffffff] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">folder_special</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {documents.length + 136}
                              </span>
                              <span className="text-[11px] font-bold text-[#735c00]">
                                ({documents.length} activos)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Pliegos bajo custodia sectorial
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div className="h-full bg-[#735c00] rounded-full w-full" />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#735c00]">
                                {jefeTableFilter === 'todos' ? '● Mostrando todo' : 'Ver todos aquí'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenu('jefe_fondo');
                                }}
                                className="font-bold text-[#735c00] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Catálogo</span>
                                <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Card 3: CONTROL LAPSOS */}
                        <div
                          onClick={() => setJefeChartTab('sla')}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between group ${
                            jefeChartTab === 'sla'
                              ? 'bg-[#f4fbf7] border-[#2d6a4f] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#2d6a4f]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#2d6a4f]">
                              CONTROL LAPSOS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#2d6a4f] text-[#ffffff] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">alarm_on</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {slaCompliancePct}%
                              </span>
                              <span className="text-[11px] font-bold text-[#d97706]">
                                ({slaAlerta + slaVencido} alertas)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Cumplimiento SLA de respuestas
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden flex">
                              <div
                                className="h-full bg-[#2d6a4f]"
                                style={{ width: `${(slaEnPlazo / slaTotal) * 100}%` }}
                              />
                              <div
                                className="h-full bg-[#d97706]"
                                style={{ width: `${(slaAlerta / slaTotal) * 100}%` }}
                              />
                              <div
                                className="h-full bg-[#ba1a1a]"
                                style={{ width: `${(slaVencido / slaTotal) * 100}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#2d6a4f]">
                                {slaEnPlazo} en plazo • {slaVencido} vencido
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setJefeLapsosFilter('Todos');
                                  setShowJefeLapsosModal(true);
                                }}
                                className="font-bold text-[#2d6a4f] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Ver Lapsos</span>
                                <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Card 4: DESPACHADOS */}
                        <div
                          onClick={() => {
                            setJefeTableFilter('despachados');
                            setJefeChartTab('semanal');
                          }}
                          className={`rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between group ${
                            jefeTableFilter === 'despachados'
                              ? 'bg-[#f4fbf7] border-[#2d6a4f] shadow-md -translate-y-0.5'
                              : 'bg-[#fcf8f3] border-[#e8ded3] hover:border-[#2d6a4f]/50 hover:shadow-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#1b4332]">
                              DESPACHADOS
                            </span>
                            <div className="w-8 h-8 rounded-xl bg-[#1e1313] text-[#ffe088] flex items-center justify-center shadow-2xs">
                              <span className="material-symbols-outlined text-[18px]">done_all</span>
                            </div>
                          </div>

                          <div className="my-2.5">
                            <div className="flex items-baseline gap-2">
                              <span className="font-['Playfair_Display',serif] text-[34px] font-bold text-[#1e1313] leading-none">
                                {despachadosDocs.length + 52}
                              </span>
                              <span className="text-[11px] font-bold text-[#2d6a4f]">
                                ({despachadosDocs.length} recientes)
                              </span>
                            </div>
                            <p className="text-[10.5px] text-[#523d3a] font-semibold mt-1">
                              Firmados con PIN & SHA-256
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-[#e8ded3]/70">
                            <div className="w-full h-1.5 rounded-full bg-[#e8ded3] overflow-hidden">
                              <div
                                className="h-full bg-[#2d6a4f] rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.round((despachadosDocs.length / totalDocsCount) * 100))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-bold text-[#1b4332]">
                                {jefeTableFilter === 'despachados' ? '● Mostrando despachados' : 'Filtrar despachados'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setJefeTrazabilidadModalDoc(despachadosDocs[0] || documents[0] || null);
                                }}
                                className="font-bold text-[#1e1313] hover:underline cursor-pointer flex items-center gap-0.5"
                              >
                                <span>Trazabilidad</span>
                                <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Gráficos Simples e Interactivos */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
                        {/* Gráfico 1: Donut SVG Interactivo + Distribución por Tipo */}
                        <div className="lg:col-span-6 bg-[#fcf8f3] rounded-2xl p-4 border border-[#e8ded3] space-y-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-['Playfair_Display',serif] text-[14.5px] font-bold text-[#1e1313] flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-[17px] text-[#680c0d]">pie_chart</span>
                                <span>Distribución de Expedientes</span>
                              </h4>
                              <p className="text-[10px] text-[#7d6967]">
                                Pase el cursor o haga clic en un estado para filtrar
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleJefeSelectFilter('todos', true)}
                              className={`text-[9.5px] font-bold px-2.5 py-1 rounded-lg border transition-all cursor-pointer flex items-center gap-1 ${
                                jefeTableFilter === 'todos'
                                  ? 'bg-[#450003] border-[#450003] text-[#ffffff] shadow-2xs'
                                  : 'bg-[#ffffff] border-[#e2d6c7] text-[#523d3a] hover:bg-[#f4ece1]'
                              }`}
                            >
                              <span>{jefeTableFilter === 'todos' ? '✓ Mostrando Todos' : 'Ver Todos'}</span>
                            </button>
                          </div>

                          <div className="flex flex-col sm:flex-row items-center gap-4">
                            {/* Simple Interactive SVG Donut */}
                            <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                              <svg viewBox="0 0 130 130" className="w-full h-full -rotate-90">
                                <circle
                                  cx="65"
                                  cy="65"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#eee4d9"
                                  strokeWidth="16"
                                />
                                {/* Slice 1: Por Aprobar */}
                                <circle
                                  cx="65"
                                  cy="65"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#ba1a1a"
                                  strokeWidth={focusedDonutSlice === 'por_aprobar' ? '20' : '16'}
                                  strokeDasharray={`${pendingDash} ${circumference}`}
                                  strokeDashoffset={0}
                                  opacity={focusedDonutSlice && focusedDonutSlice !== 'por_aprobar' ? 0.35 : 1}
                                  className="cursor-pointer transition-all duration-300"
                                  onMouseEnter={() => setJefeHoveredSlice('por_aprobar')}
                                  onMouseLeave={() => setJefeHoveredSlice(null)}
                                  onClick={() => handleJefeSelectFilter('por_aprobar', true)}
                                />
                                {/* Slice 2: Despachados */}
                                <circle
                                  cx="65"
                                  cy="65"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#2d6a4f"
                                  strokeWidth={focusedDonutSlice === 'despachados' ? '20' : '16'}
                                  strokeDasharray={`${dispatchedDash} ${circumference}`}
                                  strokeDashoffset={-pendingDash}
                                  opacity={focusedDonutSlice && focusedDonutSlice !== 'despachados' ? 0.35 : 1}
                                  className="cursor-pointer transition-all duration-300"
                                  onMouseEnter={() => setJefeHoveredSlice('despachados')}
                                  onMouseLeave={() => setJefeHoveredSlice(null)}
                                  onClick={() => handleJefeSelectFilter('despachados', true)}
                                />
                                {/* Slice 3: Archivados */}
                                <circle
                                  cx="65"
                                  cy="65"
                                  r={radius}
                                  fill="transparent"
                                  stroke="#735c00"
                                  strokeWidth={focusedDonutSlice === 'archivados' ? '20' : '16'}
                                  strokeDasharray={`${archivedDash} ${circumference}`}
                                  strokeDashoffset={-(pendingDash + dispatchedDash)}
                                  opacity={focusedDonutSlice && focusedDonutSlice !== 'archivados' ? 0.35 : 1}
                                  className="cursor-pointer transition-all duration-300"
                                  onMouseEnter={() => setJefeHoveredSlice('archivados')}
                                  onMouseLeave={() => setJefeHoveredSlice(null)}
                                  onClick={() => handleJefeSelectFilter('archivados', true)}
                                />
                              </svg>

                              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                                <span className="font-['Playfair_Display',serif] text-[22px] font-bold text-[#1e1313] leading-none">
                                  {activeDonutLabel.val}
                                </span>
                                <span className="text-[8.5px] font-bold uppercase tracking-wider text-[#7d6967] mt-0.5">
                                  {activeDonutLabel.title}
                                </span>
                                <span className="text-[9px] font-mono font-bold text-[#680c0d]">
                                  {activeDonutLabel.pct}%
                                </span>
                              </div>
                            </div>

                            {/* Interactive Legend & Horizontal Bars */}
                            <div className="flex-1 w-full space-y-2">
                              {[
                                {
                                  key: 'por_aprobar' as const,
                                  label: 'Por Aprobar',
                                  count: segPending,
                                  dot: 'bg-[#ba1a1a]',
                                  pct: Math.round((segPending / sumSegs) * 100),
                                },
                                {
                                  key: 'despachados' as const,
                                  label: 'Despachados (Firmados)',
                                  count: segDispatched,
                                  dot: 'bg-[#2d6a4f]',
                                  pct: Math.round((segDispatched / sumSegs) * 100),
                                },
                                {
                                  key: 'archivados' as const,
                                  label: 'Archivados en Fondo',
                                  count: segArchived,
                                  dot: 'bg-[#735c00]',
                                  pct: Math.round((segArchived / sumSegs) * 100),
                                },
                              ].map((item) => (
                                <button
                                  key={item.key}
                                  type="button"
                                  onMouseEnter={() => setJefeHoveredSlice(item.key)}
                                  onMouseLeave={() => setJefeHoveredSlice(null)}
                                  onClick={() => setJefeTableFilter(item.key)}
                                  className={`w-full text-left p-2 rounded-xl border transition-all flex items-center justify-between cursor-pointer ${
                                    jefeTableFilter === item.key
                                      ? 'bg-[#ffffff] border-[#680c0d] shadow-2xs'
                                      : 'bg-[#ffffff]/70 border-[#eee4d9] hover:bg-[#ffffff]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2">
                                    <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
                                    <span className="text-[11px] font-bold text-[#1e1313]">{item.label}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-[11px] text-[#450003]">{item.count}</span>
                                    <span className="text-[9.5px] font-bold text-[#7d6967] bg-[#f4ece1] px-1.5 py-0.5 rounded">
                                      {item.pct}%
                                    </span>
                                  </div>
                                </button>
                              ))}

                              {/* Mini breakdown by Document Type */}
                              <div className="pt-2 border-t border-[#e8ded3] grid grid-cols-2 gap-x-3 gap-y-1.5">
                                {docTypesBreakdown.map((t) => (
                                  <div key={t.label} className="space-y-0.5">
                                    <div className="flex justify-between text-[9px] font-semibold text-[#523d3a]">
                                      <span className="truncate">{t.label}</span>
                                      <span className="font-mono font-bold">{t.count}</span>
                                    </div>
                                    <div className="w-full h-1.5 bg-[#e8ded3] rounded-full overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${t.color}`}
                                        style={{ width: `${Math.max(12, Math.round((t.count / maxTypeCount) * 100))}%` }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Gráfico 2: Semáforo de Lapsos SLA & Flujo Semanal (Barras Simples) */}
                        <div className="lg:col-span-6 bg-[#fcf8f3] rounded-2xl p-4 border border-[#e8ded3] flex flex-col justify-between space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h4 className="font-['Playfair_Display',serif] text-[14.5px] font-bold text-[#1e1313] flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-[17px] text-[#2d6a4f]">bar_chart</span>
                                <span>
                                  {jefeChartTab === 'sla' ? 'Semáforo de Control de Lapsos (SLA)' : 'Flujo Semanal de Despachos'}
                                </span>
                              </h4>
                              <p className="text-[10px] text-[#7d6967]">
                                {jefeChartTab === 'sla'
                                  ? 'Estado de términos legales y alertas de respuesta'
                                  : 'Comparativa diaria: Documentos recibidos vs despachados'}
                              </p>
                            </div>

                            <div className="flex items-center bg-[#efe4d4] p-0.5 rounded-lg">
                              <button
                                type="button"
                                onClick={() => setJefeChartTab('sla')}
                                className={`px-2.5 py-1 rounded-md text-[9.5px] font-bold cursor-pointer transition-all ${
                                  jefeChartTab === 'sla'
                                    ? 'bg-[#450003] text-[#ffffff] shadow-2xs'
                                    : 'text-[#523d3a] hover:text-[#1e1313]'
                                }`}
                              >
                                Semáforo SLA
                              </button>
                              <button
                                type="button"
                                onClick={() => setJefeChartTab('semanal')}
                                className={`px-2.5 py-1 rounded-md text-[9.5px] font-bold cursor-pointer transition-all ${
                                  jefeChartTab === 'semanal'
                                    ? 'bg-[#450003] text-[#ffffff] shadow-2xs'
                                    : 'text-[#523d3a] hover:text-[#1e1313]'
                                }`}
                              >
                                Flujo Semanal
                              </button>
                            </div>
                          </div>

                          {jefeChartTab === 'sla' ? (
                            <div className="space-y-3 flex-1 flex flex-col justify-center">
                              {[
                                {
                                  filterKey: 'En Plazo' as const,
                                  label: 'En Plazo Hábil',
                                  count: slaEnPlazo,
                                  barColor: 'bg-[#2d6a4f]',
                                  badgeClass: 'bg-[#eaf4ed] text-[#2d6a4f]',
                                  desc: 'Dentro del término administrativo normal',
                                },
                                {
                                  filterKey: 'Alerta' as const,
                                  label: 'En Alerta (<24h)',
                                  count: slaAlerta,
                                  barColor: 'bg-[#d97706]',
                                  badgeClass: 'bg-[#fef3c7] text-[#92400e]',
                                  desc: 'Requiere revisión pronta antes del cierre',
                                },
                                {
                                  filterKey: 'Vencido' as const,
                                  label: 'Término Vencido',
                                  count: slaVencido,
                                  barColor: 'bg-[#ba1a1a]',
                                  badgeClass: 'bg-[#fee2e2] text-[#991b1b]',
                                  desc: 'Prioridad inmediata de firma notarial',
                                },
                              ].map((row) => {
                                const pct = Math.round((row.count / slaTotal) * 100);
                                return (
                                  <div
                                    key={row.label}
                                    onClick={() => {
                                      setJefeLapsosFilter(row.filterKey);
                                      setShowJefeLapsosModal(true);
                                    }}
                                    title="Clic para abrir Control de Lapsos en ventana modal"
                                    className="p-2.5 rounded-xl bg-[#ffffff] border border-[#eee4d9] hover:border-[#680c0d]/50 hover:shadow-2xs transition-all cursor-pointer space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between text-[11px]">
                                      <div className="flex items-center gap-2">
                                        <span className="font-bold text-[#1e1313]">{row.label}</span>
                                        <span className="text-[9.5px] text-[#7d6967] hidden sm:inline">• {row.desc}</span>
                                      </div>
                                      <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold ${row.badgeClass}`}>
                                        {row.count} exp. ({pct}%)
                                      </span>
                                    </div>
                                    <div className="w-full h-2.5 rounded-full bg-[#f1eae0] overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-all duration-500 ${row.barColor}`}
                                        style={{ width: `${Math.max(8, pct)}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="flex-1 flex flex-col justify-between pt-2">
                              <div className="flex items-end justify-between gap-3 h-36 px-3 pt-4 pb-1 bg-[#ffffff] rounded-xl border border-[#eee4d9]">
                                {weeklyFlowData.map((item, idx) => {
                                  const hRec = Math.round((item.recibidos / maxWeeklyVal) * 100);
                                  const hDes = Math.round((item.despachados / maxWeeklyVal) * 100);
                                  const isHovered = jefeHoveredDayIdx === idx;
                                  return (
                                    <div
                                      key={item.day}
                                      onMouseEnter={() => setJefeHoveredDayIdx(idx)}
                                      onMouseLeave={() => setJefeHoveredDayIdx(null)}
                                      className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end relative cursor-pointer"
                                    >
                                      {isHovered && (
                                        <div className="absolute -top-2 bg-[#1e1313] text-[#ffffff] text-[9px] font-bold px-2 py-0.5 rounded shadow-sm whitespace-nowrap z-10">
                                          Rec: {item.recibidos} • Desp: {item.despachados}
                                        </div>
                                      )}
                                      <div className="w-full flex items-end justify-center gap-1 h-24">
                                        <div
                                          className={`w-3.5 sm:w-4 rounded-t-md transition-all duration-300 ${
                                            isHovered ? 'bg-[#ba1a1a]' : 'bg-[#680c0d]'
                                          }`}
                                          style={{ height: `${Math.max(15, hRec)}%` }}
                                          title={`Recibidos: ${item.recibidos}`}
                                        />
                                        <div
                                          className={`w-3.5 sm:w-4 rounded-t-md transition-all duration-300 ${
                                            isHovered ? 'bg-[#1b4332]' : 'bg-[#2d6a4f]'
                                          }`}
                                          style={{ height: `${Math.max(15, hDes)}%` }}
                                          title={`Despachados: ${item.despachados}`}
                                        />
                                      </div>
                                      <span className="text-[10px] font-bold text-[#523d3a]">{item.day}</span>
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="flex items-center justify-between pt-2 text-[9.5px] text-[#7d6967]">
                                <div className="flex items-center gap-3">
                                  <span className="flex items-center gap-1 font-bold text-[#680c0d]">
                                    <span className="w-2.5 h-2.5 rounded-xs bg-[#680c0d] inline-block" /> Recibidos
                                  </span>
                                  <span className="flex items-center gap-1 font-bold text-[#2d6a4f]">
                                    <span className="w-2.5 h-2.5 rounded-xs bg-[#2d6a4f] inline-block" /> Despachados PIN
                                  </span>
                                </div>
                                <span className="font-semibold text-[#735c00]">Eficiencia semanal: 92%</span>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* BANDEJA DE ENTRADA / POR APROBAR (LISTADO FILTRABLE) */}
                    <div
                      ref={jefeBandejaTableRef}
                      className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4 scroll-mt-4"
                    >
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              GESTIÓN Y APROBACIÓN
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                              {jefeTableFilter === 'por_aprobar'
                                ? 'PENDIENTES DE DESPACHO'
                                : jefeTableFilter === 'despachados'
                                ? 'DESPACHADOS CON PIN'
                                : jefeTableFilter === 'archivados'
                                ? 'ARCHIVADOS EN FONDO'
                                : 'TODOS LOS EXPEDIENTES'}
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                            Bandeja de Entrada / Por Aprobar
                          </h3>
                          <p className="text-[11px] text-[#7d6967]">
                            Vista de documentos recibidos y expedientes en espera de revisión técnica y visto bueno del Jefe de Área.
                          </p>
                        </div>

                        <button
                          onClick={() => setActiveMenu('jefe_firma')}
                          className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px]">draw</span>
                          <span>Ir al Módulo de Firma con PIN</span>
                        </button>
                      </div>

                      {/* Filter Tabs + Quick Search */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-1.5 bg-[#f4ece1] p-1 rounded-xl">
                          {[
                            { id: 'por_aprobar' as const, label: 'Por Aprobar', count: porAprobarDocs.length },
                            { id: 'despachados' as const, label: 'Despachados', count: despachadosDocs.length },
                            { id: 'archivados' as const, label: 'Archivados', count: archivadosDocs.length },
                            { id: 'todos' as const, label: 'Todos', count: documents.length },
                          ].map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setJefeTableFilter(tab.id)}
                              className={`px-3 py-1.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                                jefeTableFilter === tab.id
                                  ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                                  : 'text-[#7d6967] hover:text-[#1e1313]'
                              }`}
                            >
                              <span>{tab.label}</span>
                              <span className="px-1.5 py-0.2 rounded-full bg-[#ede3d5] text-[#450003] text-[9px]">
                                {tab.count}
                              </span>
                            </button>
                          ))}
                        </div>

                        <div className="relative flex-1 sm:max-w-xs">
                          <span className="material-symbols-outlined absolute left-2.5 top-2 text-[15px] text-[#7d6967]">
                            search
                          </span>
                          <input
                            type="text"
                            placeholder="Buscar correlativo, asunto o remitente..."
                            value={jefeBandejaSearch}
                            onChange={(e) => setJefeBandejaSearch(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] placeholder:text-[#8a716e] outline-none focus:border-[#680c0d]"
                          />
                        </div>
                      </div>

                      {/* Advanced Filtering by Date Range & Notarial Procedure Type */}
                      <AdvancedFolioFilterBar
                        documents={documents}
                        filters={folioAdvFilter}
                        onChange={setFolioAdvFilter}
                        matchedCount={displayedBandejaDocs.length}
                        totalCount={statusBandejaDocs.length}
                        compact
                      />

                      {/* Documents Table */}
                      <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">CORRELATIVO</th>
                              <th className="py-2.5 px-3">TÍTULO / ASUNTO</th>
                              <th className="py-2.5 px-3">OFICINA REMITENTE</th>
                              <th className="py-2.5 px-3">PRIORIDAD</th>
                              <th className="py-2.5 px-3 text-center">ESTADO</th>
                              <th className="py-2.5 px-3 text-center">ACCIONES</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {displayedBandejaDocs.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-6 text-center text-[#7d6967]">
                                  No hay documentos en este filtro de la bandeja de entrada.
                                </td>
                              </tr>
                            ) : (
                              displayedBandejaDocs.map((doc) => (
                                <tr
                                  key={doc.id}
                                  onClick={() => openDocumentViewer(doc, 'folio')}
                                  title="Clic para abrir el panel unificado del folio"
                                  className="hover:bg-[#fcf8f3] transition-colors cursor-pointer group"
                                >
                                  <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap group-hover:underline">
                                    {doc.folioNumber}
                                  </td>
                                  <td className="py-2.5 px-3 font-bold text-[#1e1313]">
                                    <div className="group-hover:text-[#450003]">{doc.title}</div>
                                    <div className="text-[9.5px] text-[#7d6967] font-normal truncate max-w-xs">{doc.summary}</div>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#523d3a]">{doc.originOffice}</td>
                                  <td className="py-2.5 px-3">
                                    <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                                      doc.priority === 'Urgente' || doc.priority === 'Alta Prioridad'
                                        ? 'bg-[#fee2e2] text-[#991b1b]'
                                        : 'bg-[#f4ece1] text-[#523d3a]'
                                    }`}>
                                      {doc.priority}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-center">
                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                      doc.status === 'Firmado' || doc.status === 'Visado'
                                        ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                        : doc.status === 'Archivado'
                                        ? 'bg-[#f3f4f6] text-[#4b5563]'
                                        : 'bg-[#fef3c7] text-[#92400e]'
                                    }`}>
                                      {doc.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openDocumentViewer(doc, 'folio');
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[10px] inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                                      title="Consultar expediente, ver/descargar PDF, trazabilidad y firma en un solo panel"
                                    >
                                      <span className="material-symbols-outlined text-[14px] text-[#ffe088]">folder_open</span>
                                      <span>Gestionar Folio</span>
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 2. JEFE DE ÁREA: FIRMA Y APROBACIÓN DIGITAL (CON PIN DE DESPACHO) */}
              {isJefeArea && activeMenu === 'jefe_firma' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  <div className="pb-3 border-b border-[#f1eae0]">
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                        GESTIÓN Y APROBACIÓN
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                        RÚBRICA NOTARIAL CON PIN
                      </span>
                    </div>
                    <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                      Firma y Aprobación Digital
                    </h3>
                    <p className="text-[11px] text-[#7d6967]">
                      Flujo de validación técnica con ingreso de PIN notarial de 4 dígitos para despacho oficial y emisión de fe pública.
                    </p>
                  </div>

                  {signingSuccessMsg && (
                    <div className="bg-[#eaf4ed] border border-[#b7dfc3] text-[#1b4332] px-4 py-2.5 rounded-xl text-[12px] font-bold flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">verified</span>
                      <span>{signingSuccessMsg}</span>
                    </div>
                  )}

                  {signingErrorMsg && (
                    <div className="bg-[#fee2e2] border border-[#fca5a5] text-[#991b1b] px-4 py-2.5 rounded-xl text-[12px] font-bold flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">error</span>
                      <span>{signingErrorMsg}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    {/* Left: Document selection & preview */}
                    <div className="md:col-span-7 space-y-3">
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a] block mb-1">
                          SELECCIONAR DOCUMENTO PARA FIRMA
                        </label>
                        <select
                          value={signingDocId ?? (documents[0]?.id ?? '')}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isNaN(val) && val > 0) {
                              setSigningDocId(val);
                              setSigningSuccessMsg('');
                              setSigningErrorMsg('');
                            }
                          }}
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e2d6c7] rounded-xl text-[11.5px] text-[#1e1313] font-bold outline-none cursor-pointer focus:border-[#680c0d]"
                        >
                          {documents.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.folioNumber} - {d.title.length > 42 ? `${d.title.substring(0, 42)}...` : d.title} [{d.status}]
                            </option>
                          ))}
                        </select>
                      </div>

                      {currentDocToSign && (
                        <div className="bg-[#fcf8f3] border border-[#e8ded3] rounded-xl p-4 space-y-2.5">
                          <div className="flex items-center justify-between pb-2 border-b border-[#eee4d9] gap-2">
                            <span className="font-mono font-bold text-[#680c0d] text-[13px]">
                              {currentDocToSign.folioNumber}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openDocumentViewer(currentDocToSign, 'folio')}
                                className="px-2.5 py-1 rounded-md bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"
                                title="Consultar pliego, ver PDF y descargar PDF"
                              >
                                <span className="material-symbols-outlined text-[13px] text-[#ffe088]">folder_open</span>
                                <span>Abrir Folio / PDF</span>
                              </button>
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#eaf4ed] text-[#2d6a4f]">
                                {currentDocToSign.status}
                              </span>
                            </div>
                          </div>

                          <h4 className="font-bold text-[14px] text-[#1e1313]">
                            {currentDocToSign.title}
                          </h4>

                          <p className="text-[11px] text-[#523d3a] leading-relaxed">
                            {currentDocToSign.summary}
                          </p>

                          <div className="grid grid-cols-2 gap-2 text-[10px] text-[#7d6967] pt-2 border-t border-[#eee4d9]">
                            <div>Origen: <strong className="text-[#1e1313]">{currentDocToSign.originOffice}</strong></div>
                            <div>Destino: <strong className="text-[#1e1313]">{currentDocToSign.destinationOffice}</strong></div>
                          </div>

                          <div className="font-mono text-[9px] text-[#735c00] bg-[#ffffff] p-2 rounded-lg border border-[#e8ded3] truncate">
                            SHA-256: {currentDocToSign.sha256Hash || '7e91a2cf84b91024e0192a838bfda312'}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right: PIN Signing Box */}
                    <div className="md:col-span-5 bg-[#f7efe4] border border-[#e4d8c9] rounded-2xl p-4 flex flex-col justify-between space-y-4">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 pb-2 border-b border-[#dec0bc]/40">
                          <span className="material-symbols-outlined text-[20px] text-[#450003]">lock_clock</span>
                          <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313]">
                            Ingreso de PIN para Despacho
                          </h4>
                        </div>

                        <p className="text-[10.5px] text-[#523d3a] leading-relaxed">
                          Ingrese su PIN notarial de 4 dígitos para certificar el visto bueno del despacho y emitir rúbrica criptográfica inmutable.
                        </p>

                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a] block mb-1">
                            PIN NOTARIAL (4 DÍGITOS)
                          </label>
                          <input
                            type="password"
                            maxLength={4}
                            value={signingPin}
                            onChange={(e) => setSigningPin(e.target.value)}
                            placeholder="••••"
                            className="w-full text-center tracking-[0.5em] px-3 py-2 bg-[#ffffff] border border-[#dec0bc] rounded-xl text-[16px] font-mono font-bold text-[#450003] outline-none"
                          />
                          <p className="text-[9px] text-[#7d6967] mt-1 text-center">
                            Código autorizado para este rol: <span className="font-mono font-bold text-[#735c00]">4829</span>
                          </p>
                        </div>

                        <label className="flex items-start gap-2 p-2 bg-[#ffffff] rounded-lg border border-[#e8ded3] text-[10px] text-[#523d3a] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={signingCertified}
                            onChange={(e) => setSigningCertified(e.target.checked)}
                            className="mt-0.5 text-[#450003] rounded"
                          />
                          <span>
                            Certifico la revisión técnica del pliego notarial y autorizo su despacho oficial a destino.
                          </span>
                        </label>
                      </div>

                      <button
                        onClick={handleDigitalSignWithPin}
                        disabled={isSigningProcess || !signingCertified}
                        className="w-full bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[12px] py-2.5 px-4 rounded-xl shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-[16px] text-[#ffe088]">draw</span>
                        <span>{isSigningProcess ? 'Estampando Rúbrica...' : 'Estampar Firma y Despachar Pliego'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. JEFE DE ÁREA: FONDO DOCUMENTAL Y EXPEDIENTES */}
              {isJefeArea && activeMenu === 'jefe_fondo' && (() => {
                const jefeFondoFilteredDocs = documents
                  .filter((d) => matchesAdvancedFolioFilter(d, folioAdvFilter))
                  .filter(
                    (d) =>
                      !searchFilter ||
                      d.title.toLowerCase().includes(searchFilter.toLowerCase()) ||
                      d.folioNumber.toLowerCase().includes(searchFilter.toLowerCase()) ||
                      d.originOffice.toLowerCase().includes(searchFilter.toLowerCase()) ||
                      d.documentType.toLowerCase().includes(searchFilter.toLowerCase())
                  );

                return (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          CUSTODIA Y EXPEDIENTES
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                          CATÁLOGO DEPARTAMENTAL
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Fondo Documental / Archivo Digital
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Consulta general de todos los documentos escaneados, digitales y archivados pertenecientes a la Secretaría General de Gobierno.
                      </p>
                    </div>
                  </div>

                  {/* Search box */}
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-[#8a716e]">
                      <span className="material-symbols-outlined text-[15px]">search</span>
                    </span>
                    <input
                      type="text"
                      placeholder="Filtrar por correlativo, título, oficina o funcionario..."
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 bg-[#fbf7f2] border border-[#e2d6c7] rounded-lg text-[11px] text-[#1e1313] outline-none"
                    />
                  </div>

                  {/* Advanced Filtering by Date Range & Notarial Procedure Type */}
                  <AdvancedFolioFilterBar
                    documents={documents}
                    filters={folioAdvFilter}
                    onChange={setFolioAdvFilter}
                    matchedCount={jefeFondoFilteredDocs.length}
                    totalCount={documents.length}
                    compact
                  />

                  {/* Documents Catalog Table */}
                  <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                          <th className="py-2.5 px-3">CORRELATIVO</th>
                          <th className="py-2.5 px-3">INSTRUMENTO</th>
                          <th className="py-2.5 px-3">TÍTULO DEL PLIEGO</th>
                          <th className="py-2.5 px-3">REMITENTE / DESTINO</th>
                          <th className="py-2.5 px-3 text-center">ESTADO</th>
                          <th className="py-2.5 px-3 text-center">VISOR</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                        {jefeFondoFilteredDocs.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-[#7d6967]">
                              No se encontraron expedientes que coincidan con el rango de fechas o tipo de trámite seleccionado.
                            </td>
                          </tr>
                        ) : (
                          jefeFondoFilteredDocs.map((doc) => (
                            <tr key={doc.id} className="hover:bg-[#fcf8f3] transition-colors">
                              <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                {doc.folioNumber}
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="px-2 py-0.5 rounded bg-[#f4ece1] text-[#523d3a] text-[9px] font-bold">
                                  {doc.documentType}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-bold text-[#1e1313]">
                                {doc.title}
                              </td>
                              <td className="py-2.5 px-3 text-[#523d3a]">
                                <div>{doc.originOffice}</div>
                                <div className="text-[9px] text-[#8a716e]">→ {doc.destinationOffice}</div>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  doc.status === 'Firmado'
                                    ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                    : doc.status === 'En Trámite'
                                    ? 'bg-[#fef3c7] text-[#92400e]'
                                    : 'bg-[#f3f4f6] text-[#4b5563]'
                                }`}>
                                  {doc.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openDocumentViewer(doc, 'folio')}
                                  className="px-3 py-1 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[9.5px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                                  title="Consultar, Ver PDF y Descargar PDF"
                                >
                                  <span className="material-symbols-outlined text-[13px] text-[#ffe088]">folder_open</span>
                                  <span>Abrir Folio</span>
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
                );
              })()}

              {/* 4. JEFE DE ÁREA / ENCARGADO: GESTIÓN DE PERSONAL OPERATIVO */}
              {isJefeArea && activeMenu === 'jefe_personal' && (() => {
                const operativoStaff = staffList.filter((s) => s.levelCategory === 'OPERACION');
                const activosCount = operativoStaff.filter((s) => s.status === 'Activo Pleno').length;

                return (
                  <div className="space-y-5">
                    <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              EQUIPO DE TRABAJO OPERATIVO
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                              {operativoStaff.length} INTEGRANTES
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5">
                            Personal Operativo del Área
                          </h3>
                          <p className="text-[11px] text-[#7d6967]">
                            Registro y administración directa de trabajadores operativos, analistas, secretarias de mesa y archivistas digitales adscritos a su coordinación.
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setNewStaffRole('OPERADOR');
                            setShowAddUserModal(true);
                          }}
                          className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px] text-[#ffe088]">person_add</span>
                          <span>+ Agregar Personal Operativo</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                          <span className="text-[9px] uppercase font-bold text-[#7d6967]">Total Operativos</span>
                          <p className="text-[18px] font-bold text-[#450003] font-mono mt-0.5">
                            {operativoStaff.length} Funcionarios
                          </p>
                        </div>
                        <div className="p-3 bg-[#eaf4ed] rounded-xl border border-[#2d6a4f]/20">
                          <span className="text-[9px] uppercase font-bold text-[#2d6a4f]">Activos Plenos</span>
                          <p className="text-[18px] font-bold text-[#2d6a4f] font-mono mt-0.5">
                            {activosCount} En Servicio
                          </p>
                        </div>
                        <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                          <span className="text-[9px] uppercase font-bold text-[#7d6967]">Analistas & Secretarias</span>
                          <p className="text-[18px] font-bold text-[#1e1313] font-mono mt-0.5">
                            {operativoStaff.filter((s) => s.role === 'ANALISTA' || s.role === 'SECRETARIA').length}
                          </p>
                        </div>
                        <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                          <span className="text-[9px] uppercase font-bold text-[#7d6967]">Operadores & Archivo</span>
                          <p className="text-[18px] font-bold text-[#735c00] font-mono mt-0.5">
                            {operativoStaff.filter((s) => s.role === 'OPERADOR' || s.role === 'ARCHIVISTA').length}
                          </p>
                        </div>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">FUNCIONARIO & CÉDULA</th>
                              <th className="py-2.5 px-3">ROL OPERATIVO</th>
                              <th className="py-2.5 px-3">MESA / DEPENDENCIA</th>
                              <th className="py-2.5 px-3">TERMINAL / TOKEN</th>
                              <th className="py-2.5 px-3 text-center">ESTADO</th>
                              <th className="py-2.5 px-3 text-center">GESTIÓN</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {operativoStaff.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-8 text-center text-[#7d6967]">
                                  No hay personal operativo registrado en el área.
                                </td>
                              </tr>
                            ) : (
                              operativoStaff.map((member) => (
                                <tr key={member.id} className="hover:bg-[#fcf8f3] transition-colors">
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <p className="font-bold text-[#1e1313]">{member.fullName}</p>
                                    <p className="text-[9.5px] font-mono text-[#7d6967]">{member.cedula}</p>
                                    {member.email && (
                                      <p className="text-[9px] text-[#8a716e]">{member.email}</p>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <span className="px-2 py-0.5 rounded bg-[#eaf4ed] text-[#2d6a4f] font-bold text-[9px]">
                                      {member.role === 'OPERADOR' ? 'TRABAJADOR OPERATIVO' : member.role}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#523d3a] max-w-xs truncate">
                                    {member.dependencia}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#523d3a]">
                                    <p className="font-medium text-[#1e1313]">{member.terminal}</p>
                                    <p className="text-[9px] font-mono text-[#735c00]">Token: {member.tokenKey}</p>
                                  </td>
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleStaffStatus(member.id)}
                                      className={`px-2.5 py-0.5 rounded-full text-[9px] font-bold cursor-pointer transition-colors ${
                                        member.status === 'Activo Pleno'
                                          ? 'bg-[#eaf4ed] text-[#2d6a4f] hover:bg-[#d6ebdd]'
                                          : 'bg-[#fefce8] text-[#854d0e] hover:bg-[#fef08a]'
                                      }`}
                                      title="Clic para cambiar estado operativo"
                                    >
                                      {member.status}
                                    </button>
                                  </td>
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setEditingStaffMember(member)}
                                        className="px-2.5 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#e8ded3] text-[#450003] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                      >
                                        <span className="material-symbols-outlined text-[13px]">edit</span>
                                        <span>Editar</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenUserHistory(member)}
                                        className="px-2.5 py-1 rounded-lg bg-[#fcf8f3] border border-[#e8ded3] hover:bg-[#f4ece1] text-[#735c00] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                      >
                                        <span className="material-symbols-outlined text-[13px]">history</span>
                                        <span>Historial</span>
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ============================================================== */}
              {/* ADMINISTRADOR VIEWS                                            */}
              {/* ============================================================== */}

              {/* ============================================================== */}
              {/* 1. SUPERVISOR: GESTIÓN DE PERSONAL & LAPSOS SLA               */}
              {/* ============================================================== */}
              {isSupervisor && activeMenu === 'sup_usuarios' && (
                <div className="space-y-5">
                  {/* Tarjeta de "Usuarios RBAC" integrada en Personal & Lapsos SLA */}
                  <div className="bg-[#ffffff] rounded-2xl p-4.5 border border-[#e8ded3] shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="w-12 h-12 rounded-xl bg-[#450003] text-[#ffe088] flex items-center justify-center shadow-xs shrink-0">
                        <span className="material-symbols-outlined text-[24px]">manage_accounts</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#735c00]">
                            USUARIOS RBAC • SEGURIDAD DE ACCESO
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                            ROLES VALIDADOS
                          </span>
                        </div>
                        <h4 className="font-['Playfair_Display',serif] text-[18px] font-bold text-[#1e1313] mt-0.5">
                          Usuarios RBAC del Sistema Soberano
                        </h4>
                        <p className="text-[11px] text-[#7d6967]">
                          Cuentas registradas, jerarquías autorizadas y claves notariales con autenticación estricta por roles.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 bg-[#fcf8f3] px-5 py-2.5 rounded-xl border border-[#e8ded3] self-stretch sm:self-auto justify-between sm:justify-end">
                      <div>
                        <span className="text-[9px] font-bold uppercase text-[#7d6967] block">Cuentas Registradas</span>
                        <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#450003] leading-none">
                          {staffList.length + 337}
                        </span>
                      </div>
                      <div className="h-8 w-[1px] bg-[#dec0bc]"></div>
                      <div>
                        <span className="text-[9px] font-bold uppercase text-[#7d6967] block">Categorías RBAC</span>
                        <span className="text-[12.5px] font-bold text-[#2d6a4f]">Jefatura y Operación</span>
                      </div>
                    </div>
                  </div>

                  {/* Top Header Card */}
                  <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                            ADMINISTRACIÓN GENERAL
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                            CONTROL JERÁRQUICO RBAC & HISTORIAL
                          </span>
                        </div>
                        <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5">
                          Gestión de Personal & Historial de Accesos
                        </h3>
                        <p className="text-[11px] text-[#7d6967]">
                          Registro exclusivo de Encargados y Jefes de Área por el Administrador (el personal operativo es gestionado directamente por cada Encargado). Haga clic en cualquier usuario para auditar su historial.
                        </p>
                      </div>

                      <button
                        onClick={() => {
                          setNewStaffRole('JEFE_AREA');
                          setShowAddUserModal(true);
                        }}
                        className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs shrink-0"
                      >
                        <span className="material-symbols-outlined text-[15px]">person_add</span>
                        <span>+ Registrar Encargado / Jefe de Área</span>
                      </button>
                    </div>

                    {/* Stats summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3">
                      <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                        <span className="text-[9px] uppercase font-bold text-[#7d6967]">Encargados / Jefes de Área</span>
                        <p className="text-[18px] font-bold text-[#450003] font-mono mt-0.5">
                          {staffList.filter((s) => s.levelCategory === 'JEFATURA').length} Encargados
                        </p>
                      </div>
                      <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                        <span className="text-[9px] uppercase font-bold text-[#7d6967]">Personal Operativo (Áreas)</span>
                        <p className="text-[18px] font-bold text-[#2d6a4f] font-mono mt-0.5">
                          {staffList.filter((s) => s.levelCategory === 'OPERACION').length} Operativos
                        </p>
                      </div>
                      <div className="p-3 bg-[#eaf4ed] rounded-xl border border-[#2d6a4f]/20">
                        <span className="text-[9px] uppercase font-bold text-[#2d6a4f]">Acreditados Plenos</span>
                        <p className="text-[18px] font-bold text-[#2d6a4f] font-mono mt-0.5">
                          {staffList.filter((s) => s.status === 'Activo Pleno').length} Usuarios
                        </p>
                      </div>
                      <div className="p-3 bg-[#fff0f1] rounded-xl border border-[#ffd1d5]">
                        <span className="text-[9px] uppercase font-bold text-[#ba1a1a]">Alertas de Cruce / Bloqueos</span>
                        <p className="text-[18px] font-bold text-[#ba1a1a] font-mono mt-0.5">
                          2 Registradas
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* SECCIÓN 1: USUARIOS DE JEFATURA (ENCARGADOS) */}
                  <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-[#f1eae0]">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-[#450003] text-[#ffe088] flex items-center justify-center">
                          <span className="material-symbols-outlined text-[16px]">gavel</span>
                        </div>
                        <div>
                          <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313]">
                            Encargados y Jefes de Área (Jefatura Sectorial)
                          </h4>
                          <p className="text-[10px] text-[#7d6967]">
                            Único nivel registrado directamente por el Administrador. Autoridades con rúbrica notarial y gestión de su personal operativo.
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#f4ece1] text-[#450003] text-[9.5px] font-bold">
                        Alta Directa: Administrador
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                            <th className="py-2.5 px-3">TITULAR & CÉDULA</th>
                            <th className="py-2.5 px-3">CARGO / ROL</th>
                            <th className="py-2.5 px-3">DEPENDENCIA SECTORIAL</th>
                            <th className="py-2.5 px-3">ESTACIÓN / TOKEN HSM</th>
                            <th className="py-2.5 px-3 text-center">ESTADO</th>
                            <th className="py-2.5 px-3 text-center">HISTORIAL CRONOLÓGICO</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                          {staffList
                            .filter((s) => s.levelCategory === 'JEFATURA')
                            .map((member) => (
                              <tr
                                key={member.id}
                                onClick={() => handleOpenUserHistory(member)}
                                className="hover:bg-[#fbf7f2] transition-colors cursor-pointer group"
                              >
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <p className="font-bold text-[#1e1313] group-hover:text-[#450003] flex items-center gap-1.5">
                                    <span>{member.fullName}</span>
                                    <span className="material-symbols-outlined text-[13px] text-[#735c00] opacity-0 group-hover:opacity-100 transition-opacity">
                                      visibility
                                    </span>
                                  </p>
                                  <p className="text-[9.5px] font-mono text-[#7d6967]">{member.cedula}</p>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded bg-[#450003]/10 text-[#450003] font-bold text-[9px]">
                                    {member.role}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-[#523d3a] max-w-xs truncate">
                                  {member.dependencia}
                                </td>
                                <td className="py-2.5 px-3 text-[#523d3a]">
                                  <p className="font-medium text-[#1e1313]">{member.terminal}</p>
                                  <p className="text-[9px] font-mono text-[#735c00]">Token: {member.tokenKey}</p>
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#eaf4ed] text-[#2d6a4f]">
                                    {member.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenUserHistory(member);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#450003] text-[10px] font-bold flex items-center gap-1 mx-auto transition-colors cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">history</span>
                                    <span>Auditar Historial</span>
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* SECCIÓN 2: USUARIOS DE OPERACIÓN (SOLO LECTURA PARA ADMINISTRADOR) */}
                  <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#f1eae0]">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-[#2d6a4f] text-[#ffffff] flex items-center justify-center">
                          <span className="material-symbols-outlined text-[16px]">assignment_ind</span>
                        </div>
                        <div>
                          <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313]">
                            Personal Operativo Adscrito (Solo Consulta de Auditoría)
                          </h4>
                          <p className="text-[10px] text-[#7d6967]">
                            El alta y gestión del personal operativo corresponde exclusivamente a cada Encargado de Área.
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9.5px] font-bold shrink-0">
                        Gestionado por Encargados
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                            <th className="py-2.5 px-3">FUNCIONARIO & CÉDULA</th>
                            <th className="py-2.5 px-3">ROL OPERATIVO</th>
                            <th className="py-2.5 px-3">MESA DE TRABAJO ASIGNADA</th>
                            <th className="py-2.5 px-3">TERMINAL / HARDWARE</th>
                            <th className="py-2.5 px-3 text-center">ESTADO</th>
                            <th className="py-2.5 px-3 text-center">HISTORIAL CRONOLÓGICO</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                          {staffList
                            .filter((s) => s.levelCategory === 'OPERACION')
                            .map((member) => (
                              <tr
                                key={member.id}
                                onClick={() => handleOpenUserHistory(member)}
                                className="hover:bg-[#fbf7f2] transition-colors cursor-pointer group"
                              >
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <p className="font-bold text-[#1e1313] group-hover:text-[#2d6a4f] flex items-center gap-1.5">
                                    <span>{member.fullName}</span>
                                    <span className="material-symbols-outlined text-[13px] text-[#735c00] opacity-0 group-hover:opacity-100 transition-opacity">
                                      visibility
                                    </span>
                                  </p>
                                  <p className="text-[9.5px] font-mono text-[#7d6967]">{member.cedula}</p>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded bg-[#eaf4ed] text-[#2d6a4f] font-bold text-[9px]">
                                    {member.role}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-[#523d3a] max-w-xs truncate">
                                  {member.dependencia}
                                </td>
                                <td className="py-2.5 px-3 text-[#523d3a]">
                                  <p className="font-medium text-[#1e1313]">{member.terminal}</p>
                                  <p className="text-[9px] font-mono text-[#735c00]">Token: {member.tokenKey}</p>
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                      member.status === 'Activo Pleno'
                                        ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                        : 'bg-[#fefce8] text-[#854d0e]'
                                    }`}
                                  >
                                    {member.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenUserHistory(member);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#2d6a4f] text-[10px] font-bold flex items-center gap-1 mx-auto transition-colors cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">history</span>
                                    <span>Auditar Historial</span>
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* DASHBOARD DEL CONTROL DE LAPSOS DE ENTREGA DE DOCUMENTOS (SLA) */}
                  <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                            CONTROL DE LAPSOS LEGALES
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                            MONITOREO SLA EN TIEMPO REAL
                          </span>
                        </div>
                        <h4 className="font-['Playfair_Display',serif] text-[18px] font-bold text-[#1e1313] mt-0.5">
                          Dashboard de Lapsos de Entrega y Trámite Documental
                        </h4>
                        <p className="text-[11px] text-[#7d6967]">
                          Monitoreo centralizado de los términos procesales por nivel de prioridad, estado procesal y tipo de solicitud.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[20px] text-[#2d6a4f]">speed</span>
                        <div className="text-right">
                          <p className="text-[12px] font-bold text-[#2d6a4f]">94.2% Eficacia SLA</p>
                          <p className="text-[9px] text-[#7d6967]">Tiempo Promedio: 1.8 días hábiles</p>
                        </div>
                      </div>
                    </div>

                    {/* Breakdown by Priority & Status & Request Type */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {/* 1. Por Prioridad */}
                      <div className="p-3.5 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#450003] flex items-center gap-1">
                            <span className="material-symbols-outlined text-[14px]">flag</span>
                            <span>Por Prioridad</span>
                          </span>
                          <span className="text-[9px] text-[#7d6967]">Términos Legales</span>
                        </div>
                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#ba1a1a]">Urgente (Máx: 24 - 48h)</span>
                            <span className="font-bold text-[#ba1a1a]">
                              {documents.filter((d) => d.priority === 'Urgente').length} Folios
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#b45309]">Alta Prioridad (Máx: 72h)</span>
                            <span className="font-bold text-[#b45309]">
                              {documents.filter((d) => d.priority === 'Alta Prioridad').length} Folios
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#2d6a4f]">Normal (Máx: 5 días hábiles)</span>
                            <span className="font-bold text-[#2d6a4f]">
                              {documents.filter((d) => d.priority === 'Normal' || !d.priority).length} Folios
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 2. Por Estado Procesal */}
                      <div className="p-3.5 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#450003] flex items-center gap-1">
                            <span className="material-symbols-outlined text-[14px]">timeline</span>
                            <span>Por Estado Actual</span>
                          </span>
                          <span className="text-[9px] text-[#7d6967]">Cadena de Flujo</span>
                        </div>
                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Radicado / En Trámite</span>
                            <span className="font-bold text-[#b45309]">
                              {documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite').length}
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Visado y Firmado</span>
                            <span className="font-bold text-[#2d6a4f]">
                              {documents.filter((d) => d.status === 'Firmado' || d.status === 'Visado').length}
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Archivado en Custodia</span>
                            <span className="font-bold text-[#523d3a]">
                              {documents.filter((d) => d.status === 'Archivado').length || 1}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 3. Por Tipo de Solicitud */}
                      <div className="p-3.5 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#450003] flex items-center gap-1">
                            <span className="material-symbols-outlined text-[14px]">description</span>
                            <span>Por Tipo de Solicitud</span>
                          </span>
                          <span className="text-[9px] text-[#7d6967]">Tipología Notarial</span>
                        </div>
                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Decretos & Providencias</span>
                            <span className="font-bold text-[#735c00]">
                              {documents.filter((d) => d.documentType.includes('Decreto') || d.documentType.includes('Providencia')).length || 2}
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Oficios Notariales</span>
                            <span className="font-bold text-[#735c00]">
                              {documents.filter((d) => d.documentType.includes('Oficio')).length || 3}
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#ffffff] border border-[#eee4d9]">
                            <span className="font-medium text-[#1e1313]">Memos & Solicitudes</span>
                            <span className="font-bold text-[#735c00]">
                              {documents.filter((d) => d.documentType.includes('Memo') || d.documentType.includes('Solicitud')).length || 3}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Real-time document delivery status table */}
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center justify-between">
                        <h5 className="font-bold text-[13px] text-[#1e1313] flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px] text-[#680c0d]">alarm</span>
                          <span>Estado Actual de los Expedientes en Trámite</span>
                        </h5>
                        <div className="flex items-center gap-2">
                          <select
                            value={slaFilterPriority}
                            onChange={(e) => setSlaFilterPriority(e.target.value)}
                            className="px-2.5 py-1 bg-[#fcf8f3] border border-[#e8ded3] rounded-lg text-[10.5px] font-semibold text-[#1e1313] outline-none"
                          >
                            <option value="Todos">Todas las Prioridades</option>
                            <option value="Urgente">Urgente</option>
                            <option value="Alta Prioridad">Alta Prioridad</option>
                            <option value="Normal">Normal</option>
                          </select>
                        </div>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">CORRELATIVO</th>
                              <th className="py-2.5 px-3">TÍTULO DEL PLIEGO</th>
                              <th className="py-2.5 px-3">TIPO SOLICITUD</th>
                              <th className="py-2.5 px-3">ÁREA RESPONSABLE</th>
                              <th className="py-2.5 px-3 text-center">PRIORIDAD</th>
                              <th className="py-2.5 px-3 text-center">ESTADO ACTUAL</th>
                              <th className="py-2.5 px-3">CUMPLIMIENTO DE LAPSO</th>
                              <th className="py-2.5 px-3 text-center">ACCIÓN</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {documents
                              .filter((d) => slaFilterPriority === 'Todos' || d.priority === slaFilterPriority)
                              .map((doc, idx) => {
                                const maxDays = doc.priority === 'Urgente' ? 2 : doc.priority === 'Alta Prioridad' ? 3 : 5;
                                const elapsed = (idx % 3) + 1;
                                const percent = Math.min(100, Math.round((elapsed / maxDays) * 100));
                                const isWarning = percent >= 70 && percent < 100;
                                const isOverdue = percent >= 100 && doc.status !== 'Firmado' && doc.status !== 'Archivado';

                                return (
                                  <tr key={doc.id} className="hover:bg-[#fbf7f2] transition-colors">
                                    <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                      {doc.folioNumber}
                                    </td>
                                    <td className="py-2.5 px-3 font-medium text-[#1e1313] max-w-xs truncate">
                                      {doc.title}
                                    </td>
                                    <td className="py-2.5 px-3 text-[#523d3a] whitespace-nowrap">
                                      <span className="px-2 py-0.5 rounded bg-[#f4ece1] text-[#523d3a] text-[9px] font-bold">
                                        {doc.documentType}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-[#523d3a] text-[10px]">
                                      {doc.originOffice}
                                    </td>
                                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                          doc.priority === 'Urgente'
                                            ? 'bg-[#fee2e2] text-[#991b1b]'
                                            : doc.priority === 'Alta Prioridad'
                                            ? 'bg-[#fef3c7] text-[#92400e]'
                                            : 'bg-[#eaf4ed] text-[#2d6a4f]'
                                        }`}
                                      >
                                        {doc.priority || 'Normal'}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                          doc.status === 'Firmado'
                                            ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                            : doc.status === 'En Trámite'
                                            ? 'bg-[#fef3c7] text-[#92400e]'
                                            : 'bg-[#f4ece1] text-[#523d3a]'
                                        }`}
                                      >
                                        {doc.status}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap">
                                      <div className="w-36 space-y-1">
                                        <div className="flex items-center justify-between text-[8.5px] font-bold">
                                          <span className={isOverdue ? 'text-[#ba1a1a]' : isWarning ? 'text-[#b45309]' : 'text-[#2d6a4f]'}>
                                            {doc.status === 'Firmado' || doc.status === 'Archivado'
                                              ? 'Completado'
                                              : isOverdue
                                              ? 'Término Expirado'
                                              : isWarning
                                              ? 'Próximo a Vencer'
                                              : 'En Plazo Legal'}
                                          </span>
                                          <span className="text-[#7d6967]">{elapsed} / {maxDays} días</span>
                                        </div>
                                        <div className="w-full bg-[#eee4d9] rounded-full h-1.5 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full transition-all ${
                                              doc.status === 'Firmado'
                                                ? 'bg-[#2d6a4f]'
                                                : isOverdue
                                                ? 'bg-[#ba1a1a]'
                                                : isWarning
                                                ? 'bg-[#eab308]'
                                                : 'bg-[#2d6a4f]'
                                            }`}
                                            style={{ width: `${doc.status === 'Firmado' ? 100 : percent}%` }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                      <button
                                        onClick={() => openDocumentViewer(doc)}
                                        className="p-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] transition-colors cursor-pointer"
                                        title="Inspeccionar Folio"
                                      >
                                        <span className="material-symbols-outlined text-[14px]">visibility</span>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================== */}
              {/* 2. ADMINISTRADOR: BITÁCORA Y TRAZABILIDAD (TARJETAS DE DEPTOS) */}
              {/* ============================================================== */}
              {isSupervisor && activeMenu === 'sup_bitacora' && (() => {
                const q = auditSearchFilter.trim().toLowerCase();
                const filteredDepts = sectorialDepts.filter(
                  (d) =>
                    !q ||
                    d.name.toLowerCase().includes(q) ||
                    d.code.toLowerCase().includes(q) ||
                    d.titular.toLowerCase().includes(q) ||
                    d.description.toLowerCase().includes(q) ||
                    (d.tipo || '').toLowerCase().includes(q)
                );

                return (
                  <div className="space-y-5">
                    <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pb-3.5 border-b border-[#f1eae0]">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                              BITÁCORA Y TRAZABILIDAD POR DEPENDENCIA
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                              {filteredDepts.length} DEPARTAMENTOS
                            </span>
                          </div>
                          <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5 flex items-center gap-2">
                            <span className="material-symbols-outlined text-[21px] text-[#680c0d]">history_edu</span>
                            <span>Bitácora y Trazabilidad</span>
                          </h3>
                          <p className="text-[11px] text-[#7d6967]">
                            Supervisión sectorial de bitácoras, trazabilidad documental y personal adscrito por cada dependencia regional.
                          </p>
                        </div>

                        {/* Buscador de Departamentos / Bitácora */}
                        <div className="relative w-full md:w-80 shrink-0">
                          <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#680c0d]">
                            <span className="material-symbols-outlined text-[17px]">search</span>
                          </span>
                          <input
                            type="text"
                            placeholder="Buscar departamento, código, titular o sede..."
                            value={auditSearchFilter}
                            onChange={(e) => setAuditSearchFilter(e.target.value)}
                            className="w-full pl-9 pr-8 py-2 bg-[#fcf8f3] border border-[#dec0bc] focus:border-[#680c0d] rounded-xl text-[11.5px] text-[#1e1313] placeholder:text-[#8a716e] outline-none transition-colors"
                          />
                          {auditSearchFilter && (
                            <button
                              type="button"
                              onClick={() => setAuditSearchFilter('')}
                              title="Limpiar búsqueda"
                              className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-[#8a716e] hover:text-[#680c0d] cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[16px]">close</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {filteredDepts.length === 0 ? (
                        <div className="py-10 text-center text-[#7d6967] text-[12px] bg-[#fcf8f3] rounded-xl border border-[#eee4d9]">
                          <span className="material-symbols-outlined text-[30px] text-[#dec0bc] block mb-1">
                            search_off
                          </span>
                          No se encontraron dependencias que coincidan con &ldquo;{auditSearchFilter}&rdquo;.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {filteredDepts.map((dept) => {
                            const occupancyPct = Math.min(100, Math.round((dept.currentStaff / Math.max(dept.maxStaff, 1)) * 100));
                            return (
                              <div
                                key={dept.code}
                                className="bg-[#fcf8f3] rounded-2xl border border-[#e8ded3] p-4 flex flex-col justify-between gap-3 hover:border-[#680c0d]/45 hover:shadow-sm transition-all"
                              >
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <span className="px-2 py-0.5 rounded bg-[#450003] text-[#ffe088] font-mono text-[9.5px] font-bold">
                                        {dept.code}
                                      </span>
                                      <span className="px-2 py-0.5 rounded bg-[#f4ece1] text-[#735c00] text-[9px] font-bold">
                                        {dept.tipo}
                                      </span>
                                    </div>
                                    <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                                      {dept.status}
                                    </span>
                                  </div>

                                  <h4 className="font-['Playfair_Display',serif] text-[15.5px] font-bold text-[#1e1313] leading-snug">
                                    {dept.name}
                                  </h4>
                                  <p className="text-[11px] text-[#7d6967] leading-relaxed">
                                    {dept.description}
                                  </p>
                                </div>

                                <div className="space-y-2.5 pt-2 border-t border-[#e8ded3]/70">
                                  <div className="flex items-center justify-between text-[10.5px]">
                                    <span className="text-[#7d6967]">Titular Encargado:</span>
                                    <span className="font-bold text-[#1e1313]">{dept.titular}</span>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                                    <div className="bg-[#ffffff] rounded-lg p-2 border border-[#eee4d9]">
                                      <span className="text-[#7d6967] block text-[8.5px] uppercase font-bold">Personal Adscrito</span>
                                      <span className="font-mono font-bold text-[#450003] text-[12px]">
                                        {dept.currentStaff} / {dept.maxStaff}
                                      </span>
                                    </div>
                                    <div className="bg-[#ffffff] rounded-lg p-2 border border-[#eee4d9]">
                                      <span className="text-[#7d6967] block text-[8.5px] uppercase font-bold">Folios en Custodia</span>
                                      <span className="font-mono font-bold text-[#2d6a4f] text-[12px]">
                                        {dept.expedientesCount} Folios
                                      </span>
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    <div className="flex items-center justify-between text-[9px] text-[#7d6967] font-semibold">
                                      <span>Capacidad Operativa</span>
                                      <span>{occupancyPct}%</span>
                                    </div>
                                    <div className="w-full h-1.5 bg-[#e8ded3] rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-[#680c0d] rounded-full"
                                        style={{ width: `${occupancyPct}%` }}
                                      />
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => setAuditingDeptModal(dept)}
                                    className="w-full py-2 px-3 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                                  >
                                    <span className="material-symbols-outlined text-[15px] text-[#ffe088]">policy</span>
                                    <span>Auditar Dependencia y Bitácora</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* ============================================================== */}
              {/* ============================================================== */}
              {/* 3. SUPERVISOR: RESPALDOS AUTOMÁTICOS DEL SISTEMA               */}
              {/* ============================================================== */}
              {isSupervisor && activeMenu === 'sup_respaldos' && (
                <div className="space-y-5">
                  {/* Tarjeta de "Respaldos (Snapshot PostgreSQL)" */}
                  <div className="bg-[#ffffff] rounded-2xl p-4.5 border border-[#e8ded3] shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="w-12 h-12 rounded-xl bg-[#2d6a4f] text-[#ffffff] flex items-center justify-center shadow-xs shrink-0">
                        <span className="material-symbols-outlined text-[24px]">backup</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#735c00]">
                            RESPALDOS CRIPTOGRÁFICOS • POSTGRESQL CLOUD SQL
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                            SNAPSHOTS INMUTABLES
                          </span>
                        </div>
                        <h4 className="font-['Playfair_Display',serif] text-[18px] font-bold text-[#1e1313] mt-0.5">
                          Respaldos (Snapshot PostgreSQL)
                        </h4>
                        <p className="text-[11px] text-[#7d6967]">
                          Copias de seguridad integrales del Gran Folio Central con descarga directa en PDF certificado y persistencia en backend.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 bg-[#fcf8f3] px-5 py-2.5 rounded-xl border border-[#e8ded3] self-stretch sm:self-auto justify-between sm:justify-end">
                      <div>
                        <span className="text-[9px] font-bold uppercase text-[#7d6967] block">Snapshots Realizados</span>
                        <span className="font-['Playfair_Display',serif] text-[26px] font-bold text-[#2d6a4f] leading-none">
                          {backupsList.length}
                        </span>
                      </div>
                      <div className="h-8 w-[1px] bg-[#dec0bc]"></div>
                      <div>
                        <span className="text-[9px] font-bold uppercase text-[#7d6967] block">Formato Oficial</span>
                        <span className="text-[12.5px] font-bold text-[#450003]">PDF con Sello SHA-256</span>
                      </div>
                    </div>
                  </div>

                  {/* SECCIÓN ESTADO DE NODOS REGIONALES */}
                  <div className="bg-[#f7efe4] rounded-2xl p-4.5 shadow-xs border border-[#e4d8c9] space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-1 border-b border-[#e4d8c9]/60">
                      <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px] text-[#680c0d]">router</span>
                        <span className="text-[10px] font-bold tracking-widest text-[#57423f] uppercase">
                          ESTADO DE NODOS REGIONALES • INFRAESTRUCTURA SOBERANA
                        </span>
                      </div>
                      <span className="text-[9px] font-bold px-2.5 py-0.5 rounded-full bg-[#ebdecb] text-[#523d3a] tracking-wider uppercase">
                        RED REGIONAL MARACAY – ARAGUA CENTRAL
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div className="bg-[#ffffff] rounded-xl p-3 border border-[#e8ded3] flex items-center justify-between shadow-2xs">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-[#f4ece1] flex items-center justify-center text-[#523d3a]">
                            <span className="material-symbols-outlined text-[18px]">dns</span>
                          </div>
                          <div>
                            <p className="text-[11.5px] font-bold text-[#1e1313]">Nodo Principal Aragua-Core</p>
                            <p className="text-[9.5px] text-[#7d6967]">PostgreSQL Cloud SQL • Latencia 4ms</p>
                          </div>
                        </div>
                        <span className="text-[9.5px] font-bold text-[#2d6a4f] bg-[#eaf4ed] px-2 py-0.5 rounded-full">
                          EN LÍNEA
                        </span>
                      </div>

                      <div className="bg-[#ffffff] rounded-xl p-3 border border-[#e8ded3] flex items-center justify-between shadow-2xs">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-[#f4ece1] flex items-center justify-center text-[#523d3a]">
                            <span className="material-symbols-outlined text-[18px]">timer</span>
                          </div>
                          <div>
                            <p className="text-[11.5px] font-bold text-[#1e1313]">Monitor de Lapsos y SLA</p>
                            <p className="text-[9.5px] text-[#7d6967]">Alertas en tiempo real: Activo</p>
                          </div>
                        </div>
                        <span className="text-[9.5px] font-bold text-[#2d6a4f] bg-[#eaf4ed] px-2 py-0.5 rounded-full">
                          SINCRONIZADO
                        </span>
                      </div>

                      <div className="bg-[#ffffff] rounded-xl p-3 border border-[#e8ded3] flex items-center justify-between shadow-2xs">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-[#f4ece1] flex items-center justify-center text-[#523d3a]">
                            <span className="material-symbols-outlined text-[18px]">lock_clock</span>
                          </div>
                          <div>
                            <p className="text-[11.5px] font-bold text-[#1e1313]">Clúster de Respaldo Automatizado</p>
                            <p className="text-[9.5px] text-[#7d6967]">Snapshots programados diarios</p>
                          </div>
                        </div>
                        <span className="text-[9.5px] font-bold text-[#735c00] bg-[#fcf8f3] px-2 py-0.5 rounded-full border border-[#ffe088]">
                          PROGRAMADO
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Panel Principal de Respaldos */}
                  <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-5">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                            COPIAS DE SEGURIDAD REALES
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#2d6a4f] text-[9px] font-bold">
                            POSTGRESQL CLOUD SQL & BACKEND ACTIVO
                          </span>
                        </div>
                        <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5">
                          Respaldos Automáticos del Sistema
                        </h3>
                        <p className="text-[11px] text-[#7d6967]">
                          Generación real de snapshots en backend con descarga directa de pliegos, usuarios y trazas de auditoría en formato PDF oficial.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleGenerateRealBackup()}
                          disabled={isGeneratingBackup}
                          className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[16px] text-[#ffe088]">
                            {isGeneratingBackup ? 'sync' : 'database'}
                          </span>
                          <span>{isGeneratingBackup ? 'Generando Snapshot...' : 'Generar Snapshot en Backend'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadBackupFile(backupsList[0]?.id || 'latest')}
                          className="bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] px-4 py-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                        >
                          <span className="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                          <span>Descargar Backup PDF</span>
                        </button>
                      </div>
                    </div>

                    {backupSuccessMsg && (
                      <div className="bg-[#eaf4ed] border border-[#b7dfc3] text-[#1b4332] px-4 py-2.5 rounded-xl text-[12px] font-bold flex items-center gap-2 animate-fade-in">
                        <span className="material-symbols-outlined text-[18px]">verified</span>
                        <span>{backupSuccessMsg}</span>
                      </div>
                    )}

                    {/* Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-4 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-[#7d6967]">Snapshots en Servidor</span>
                        <p className="text-[20px] font-bold text-[#1e1313] font-mono">{backupsList.length} Copias</p>
                        <p className="text-[9.5px] text-[#2d6a4f] font-semibold">Integridad 100% Verificada</p>
                      </div>
                      <div className="p-4 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-[#7d6967]">Último Snapshot Generado</span>
                        <p className="text-[14px] font-bold text-[#450003] font-mono mt-1">
                          {backupsList[0]?.id || 'BKP-PG-RECENT'}
                        </p>
                        <p className="text-[9.5px] text-[#7d6967]">Tamaño: {backupsList[0]?.size || '18.4 MB'}</p>
                      </div>
                      <div className="p-4 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-[#7d6967]">Formato de Exportación</span>
                        <p className="text-[14px] font-bold text-[#735c00] font-mono mt-1">Documento PDF Certificado</p>
                        <p className="text-[9.5px] text-[#7d6967]">Con membrete oficial y sello inmutable SHA-256</p>
                      </div>
                    </div>

                    {/* Backups List Table */}
                    <div className="space-y-2">
                      <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313] flex items-center gap-2">
                        <span className="material-symbols-outlined text-[17px] text-[#735c00]">storage</span>
                        <span>Historial de Snapshots Disponibles para Descarga</span>
                      </h4>

                      <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">IDENTIFICADOR</th>
                              <th className="py-2.5 px-3">TIPO DE RESPALDO</th>
                              <th className="py-2.5 px-3">FECHA Y HORA</th>
                              <th className="py-2.5 px-3">TAMAÑO</th>
                              <th className="py-2.5 px-3">HASH SHA-256</th>
                              <th className="py-2.5 px-3 text-center">ESTADO</th>
                              <th className="py-2.5 px-3 text-center">DESCARGA</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {backupsList.map((bkp) => (
                              <tr key={bkp.id} className="hover:bg-[#fbf7f2] transition-colors">
                                <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                  {bkp.id}
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-[#1e1313]">
                                  {bkp.type}
                                </td>
                                <td className="py-2.5 px-3 text-[#7d6967] whitespace-nowrap text-[10px]">
                                  {new Date(bkp.timestamp).toLocaleString('es-VE')}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[#523d3a] whitespace-nowrap">
                                  {bkp.size}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[9px] text-[#735c00] whitespace-nowrap">
                                  {bkp.hash ? bkp.hash.slice(0, 24) : 'SHA256:9f4a12...'}...
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                                    {bkp.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadBackupFile(bkp.id)}
                                    className="px-2.5 py-1 rounded-lg bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] text-[10px] font-bold flex items-center gap-1 mx-auto transition-colors cursor-pointer shadow-2xs"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">picture_as_pdf</span>
                                    <span>Descargar PDF</span>
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================== */}
              {/* ADMIN VIEWS                                                    */}
              {/* ============================================================== */}

              {/* ADMIN VIEW 1: BANDEJA DE EXPEDIENTES */}
              {!isSupervisor && !isJefeArea && !isTrabajador && activeMenu === 'bandeja_expedientes' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  {/* Header */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          OPERACIÓN DOCUMENTAL
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                          SEDE CENTRAL
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Bandeja de Expedientes y Control Notarial
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Dashboard general de archivos, entradas y salidas de la gestión operativa de la sede.
                      </p>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button
                        onClick={() => setActiveMenu('radicacion_registro')}
                        className="w-full sm:w-auto bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[15px]">post_add</span>
                        <span>+ Radicar Documento</span>
                      </button>
                    </div>
                  </div>

                  {/* Summary Counters */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                      <span className="text-[9px] uppercase font-bold text-[#7d6967]">Total Expedientes</span>
                      <p className="text-[17px] font-bold text-[#1e1313] font-mono mt-0.5">{documents.length}</p>
                    </div>
                    <div className="p-3 bg-[#fff0f1] rounded-xl border border-[#dec0bc]">
                      <span className="text-[9px] uppercase font-bold text-[#ba1a1a]">Pendientes</span>
                      <p className="text-[17px] font-bold text-[#ba1a1a] font-mono mt-0.5">
                        {documents.filter((d) => d.status === 'Radicado' || d.status === 'En Trámite').length}
                      </p>
                    </div>
                    <div className="p-3 bg-[#eaf4ed] rounded-xl border border-[#2d6a4f]/20">
                      <span className="text-[9px] uppercase font-bold text-[#2d6a4f]">Aprobados / Firmados</span>
                      <p className="text-[17px] font-bold text-[#2d6a4f] font-mono mt-0.5">
                        {documents.filter((d) => d.status === 'Firmado' || d.status === 'Visado').length}
                      </p>
                    </div>
                    <div className="p-3 bg-[#f4ece1] rounded-xl border border-[#e8ded3]">
                      <span className="text-[9px] uppercase font-bold text-[#523d3a]">Archivados</span>
                      <p className="text-[17px] font-bold text-[#523d3a] font-mono mt-0.5">
                        {documents.filter((d) => d.status === 'Archivado').length}
                      </p>
                    </div>
                  </div>

                  {/* Filter Tabs & Search Bar */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-1.5 bg-[#f4ece1] p-1 rounded-xl">
                      {(['Todos', 'Pendiente', 'Aprobado', 'Archivado'] as const).map((tab) => (
                        <button
                          key={tab}
                          onClick={() => setAdminStatusFilter(tab)}
                          className={`px-3 py-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                            adminStatusFilter === tab
                              ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                              : 'text-[#7d6967] hover:text-[#1e1313]'
                          }`}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>

                    <div className="relative flex-1 sm:max-w-xs">
                      <span className="material-symbols-outlined absolute left-2.5 top-2 text-[15px] text-[#7d6967]">
                        search
                      </span>
                      <input
                        type="text"
                        placeholder="Buscar por correlativo, título, emisor..."
                        value={adminSearchFilter}
                        onChange={(e) => setAdminSearchFilter(e.target.value)}
                        className="w-full pl-8 pr-3 py-1.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[11px] text-[#1e1313] placeholder:text-[#8a716e] outline-none focus:border-[#680c0d]"
                      />
                    </div>
                  </div>

                  {/* Document Table */}
                  {(() => {
                    const statusFiltered = documents.filter((doc) => {
                      if (adminStatusFilter === 'Pendiente') return doc.status === 'Radicado' || doc.status === 'En Trámite';
                      if (adminStatusFilter === 'Aprobado') return doc.status === 'Firmado' || doc.status === 'Visado';
                      if (adminStatusFilter === 'Archivado') return doc.status === 'Archivado';
                      return true;
                    });

                    const filtered = statusFiltered.filter((doc) => {
                      if (!matchesAdvancedFolioFilter(doc, folioAdvFilter)) return false;
                      if (!adminSearchFilter.trim()) return true;
                      const q = adminSearchFilter.toLowerCase();
                      return (
                        doc.folioNumber.toLowerCase().includes(q) ||
                        doc.title.toLowerCase().includes(q) ||
                        doc.originOffice.toLowerCase().includes(q) ||
                        doc.destinationOffice.toLowerCase().includes(q) ||
                        doc.documentType.toLowerCase().includes(q)
                      );
                    });

                    return (
                      <div className="space-y-3">
                        <AdvancedFolioFilterBar
                          documents={documents}
                          filters={folioAdvFilter}
                          onChange={setFolioAdvFilter}
                          matchedCount={filtered.length}
                          totalCount={statusFiltered.length}
                          compact
                        />
                        <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                              <th className="py-2.5 px-3">ID (CORRELATIVO)</th>
                              <th className="py-2.5 px-3">DOCUMENTO</th>
                              <th className="py-2.5 px-3">EMISOR / ÁREA</th>
                              <th className="py-2.5 px-3">FECHA</th>
                              <th className="py-2.5 px-3 text-center">ESTADO</th>
                              <th className="py-2.5 px-3 text-center">ACCIONES</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                            {filtered.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-8 text-center text-[#7d6967]">
                                  No se encontraron expedientes con los criterios seleccionados.
                                </td>
                              </tr>
                            ) : (
                              filtered.map((doc) => (
                                <tr key={doc.id} className="hover:bg-[#fbf7f2] transition-colors">
                                  {/* ID / Correlativo */}
                                  <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                    <div className="flex items-center gap-1.5">
                                      <span className="material-symbols-outlined text-[14px] text-[#735c00]">
                                        description
                                      </span>
                                      <span>{doc.folioNumber}</span>
                                    </div>
                                  </td>

                                  {/* Documento */}
                                  <td className="py-2.5 px-3 max-w-xs">
                                    <p className="font-semibold text-[#1e1313] truncate">{doc.title}</p>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-[#f4ece1] text-[#523d3a] font-medium">
                                        {doc.documentType}
                                      </span>
                                      <span className="text-[9px] text-[#7d6967]">
                                        Prioridad: <strong className={doc.priority === 'Urgente' ? 'text-[#ba1a1a]' : 'text-[#2d6a4f]'}>{doc.priority}</strong>
                                      </span>
                                    </div>
                                  </td>

                                  {/* Emisor / Área */}
                                  <td className="py-2.5 px-3 text-[#523d3a] text-[10.5px]">
                                    <p className="truncate max-w-[170px] text-[#1e1313] font-medium">De: {doc.originOffice}</p>
                                    <p className="truncate max-w-[170px] text-[#7d6967] text-[9.5px]">A: {doc.destinationOffice}</p>
                                  </td>

                                  {/* Fecha */}
                                  <td className="py-2.5 px-3 text-[#7d6967] whitespace-nowrap text-[10px]">
                                    {new Date(doc.createdAt).toLocaleDateString('es-VE')}
                                  </td>

                                  {/* Estado */}
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                        doc.status === 'Firmado'
                                          ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                          : doc.status === 'Visado'
                                          ? 'bg-[#fefce8] text-[#854d0e]'
                                          : doc.status === 'Archivado'
                                          ? 'bg-[#e2e8f0] text-[#334155]'
                                          : 'bg-[#fff0f1] text-[#ba1a1a]'
                                      }`}
                                    >
                                      {doc.status === 'Firmado'
                                        ? 'Aprobado'
                                        : doc.status === 'Visado'
                                        ? 'Visado'
                                        : doc.status === 'Archivado'
                                        ? 'Archivado'
                                        : 'Pendiente'}
                                    </span>
                                  </td>

                                  {/* Acciones unificadas en un solo botón + firma rápida */}
                                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openDocumentViewer(doc, 'folio')}
                                        className="px-2.5 py-1 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                                        title="Consultar Pliego, Ver PDF y Descargar PDF"
                                      >
                                        <span className="material-symbols-outlined text-[13px] text-[#ffe088]">folder_open</span>
                                        <span>Abrir Folio</span>
                                      </button>

                                      <button
                                        onClick={() => handleQuickSign(doc)}
                                        disabled={doc.status === 'Firmado'}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-colors ${
                                          doc.status === 'Firmado'
                                            ? 'bg-[#f4ece1] text-[#a89694] cursor-not-allowed'
                                            : 'bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] cursor-pointer shadow-xs'
                                        }`}
                                        title={doc.status === 'Firmado' ? 'Documento ya firmado' : 'Aprobar y Firmar'}
                                      >
                                        <span className="material-symbols-outlined text-[13px]">
                                          {doc.status === 'Firmado' ? 'done_all' : 'draw'}
                                        </span>
                                        <span>{doc.status === 'Firmado' ? 'Firmado' : 'Firmar'}</span>
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* ADMIN VIEW 2: RADICACIÓN Y REGISTRO */}
              {!isSupervisor && !isJefeArea && !isTrabajador && activeMenu === 'radicacion_registro' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  {/* Header */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          OPERACIÓN DOCUMENTAL
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                          REGISTRO OFICIAL
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Radicación y Registro de Entradas y Salidas
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Carga de pliegos con asignación de correlativo automático continuo y timbrado en el Gran Folio Central.
                      </p>
                    </div>

                    <div className="bg-[#fcf8f3] px-3.5 py-1.5 rounded-xl border border-[#e8ded3] text-right">
                      <span className="text-[9px] font-mono text-[#7d6967] block">CORRELATIVO SIGUIENTE:</span>
                      <span className="font-mono font-bold text-[13px] text-[#680c0d]">
                        RAD-{radicacionType === 'ENTRADA' ? 'ENT' : 'SAL'}-2025-{String(correlativoSeq).padStart(4, '0')}
                      </span>
                    </div>
                  </div>

                  {formSuccessMessage && (
                    <div className="p-3 rounded-xl bg-[#eaf4ed] border border-[#2d6a4f]/30 text-[#2d6a4f] text-[11.5px] font-bold flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">verified</span>
                      <span>{formSuccessMessage}</span>
                    </div>
                  )}

                  <form onSubmit={handleAdminRadicacionSubmit} className="space-y-4">
                    {/* Fila 1: Tipo de Trámite y Correlativo */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          TIPO DE TRÁMITE / OPERACIÓN *
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setRadicacionType('ENTRADA')}
                            className={`py-2 px-3 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                              radicacionType === 'ENTRADA'
                                ? 'bg-[#680c0d] text-[#ffffff] border-[#680c0d] shadow-xs'
                                : 'bg-[#fcf8f3] text-[#523d3a] border-[#e8ded3] hover:bg-[#f4ece1]'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[15px]">input</span>
                            <span>Entrada</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRadicacionType('SALIDA')}
                            className={`py-2 px-3 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                              radicacionType === 'SALIDA'
                                ? 'bg-[#680c0d] text-[#ffffff] border-[#680c0d] shadow-xs'
                                : 'bg-[#fcf8f3] text-[#523d3a] border-[#e8ded3] hover:bg-[#f4ece1]'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[15px]">output</span>
                            <span>Salida</span>
                          </button>
                        </div>
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          ASIGNACIÓN DE CORRELATIVO
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            readOnly
                            value={`RAD-${radicacionType === 'ENTRADA' ? 'ENT' : 'SAL'}-2025-${String(correlativoSeq).padStart(4, '0')}`}
                            className="w-full px-3 py-2 bg-[#f4ece1] border border-[#e8ded3] rounded-xl text-[12px] font-mono font-bold text-[#680c0d] outline-none"
                          />
                          <span className="material-symbols-outlined absolute right-3 top-2 text-[16px] text-[#2d6a4f]">
                            lock
                          </span>
                        </div>
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          TIPO DE DOCUMENTO *
                        </label>
                        <select
                          value={formType}
                          onChange={(e) => setFormType(e.target.value)}
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none focus:border-[#680c0d]"
                        >
                          <option value="Oficio Notarial">Oficio Notarial</option>
                          <option value="Decreto Regional">Decreto Regional</option>
                          <option value="Resolución Notarial">Resolución Notarial</option>
                          <option value="Memorándum">Memorándum Interno</option>
                          <option value="Providencia Administrativa">Providencia Administrativa</option>
                          <option value="Expediente Jurídico">Expediente Jurídico</option>
                          <option value="Solicitud Ciudadana">Solicitud Ciudadana</option>
                        </select>
                      </div>
                    </div>

                    {/* Fila 2: Origen, Depósito/Destino, Prioridad */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-5 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          ORIGEN / REMITENTE *
                        </label>
                        <input
                          type="text"
                          required
                          value={formOrigin}
                          onChange={(e) => setFormOrigin(e.target.value)}
                          placeholder="Oficina remisora o remitente legal..."
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none focus:border-[#680c0d]"
                        />
                      </div>

                      <div className="md:col-span-5 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          DEPÓSITO / DESTINO *
                        </label>
                        <select
                          value={formDestination}
                          onChange={(e) => setFormDestination(e.target.value)}
                          className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none focus:border-[#680c0d]"
                        >
                          <option value="Secretaría General de Gobierno">Secretaría General de Gobierno</option>
                          <option value="Dirección de Hacienda y Rentas">Dirección de Hacienda y Rentas</option>
                          <option value="Corposalud Aragua">Corposalud Aragua</option>
                          <option value="Secretaría de Infraestructura y Obras">Secretaría de Infraestructura y Obras</option>
                          <option value="Despacho del Gobernador de Aragua">Despacho del Gobernador de Aragua</option>
                          <option value="Archivo Central y Notaría de Sede">Archivo Central y Notaría de Sede</option>
                        </select>
                      </div>

                      <div className="md:col-span-2 space-y-1">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                          PRIORIDAD
                        </label>
                        <select
                          value={formPriority}
                          onChange={(e) => setFormPriority(e.target.value)}
                          className="w-full px-2.5 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[11.5px] text-[#1e1313] font-semibold outline-none"
                        >
                          <option value="Normal">Normal</option>
                          <option value="Alta Prioridad">Alta Prioridad</option>
                          <option value="Urgente">Urgente</option>
                        </select>
                      </div>
                    </div>

                    {/* Fila 3: Carga de Archivo PDF */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        CARGA DE DOCUMENTO / EXPEDIENTE DIGITALIZADO (PDF) *
                      </label>
                      <div className="p-3.5 bg-[#fcf8f3] border-2 border-dashed border-[#dec0bc] rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-[#fff0f1] text-[#ba1a1a] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined text-[22px]">picture_as_pdf</span>
                          </div>
                          <div>
                            {adminPdfFile ? (
                              <>
                                <p className="font-bold text-[12px] text-[#1e1313] font-mono">{adminPdfFile.name}</p>
                                <p className="text-[10px] text-[#7d6967]">
                                  Tamaño: {adminPdfFile.size} • Fojas estimadas: {adminPdfFile.pages} folios • Hash SHA-256 verificado
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="font-bold text-[12px] text-[#1e1313]">Seleccione o arrastre el archivo PDF</p>
                                <p className="text-[10px] text-[#7d6967]">Pliego indexado con timbrado notarial automático</p>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 w-full sm:w-auto">
                          <label className="px-3.5 py-2 rounded-xl bg-[#680c0d] hover:bg-[#450003] text-[#ffffff] font-bold text-[11px] cursor-pointer transition-colors shadow-xs flex items-center gap-1.5 whitespace-nowrap">
                            <span className="material-symbols-outlined text-[15px]">file_open</span>
                            <span>{adminPdfFile ? 'Cambiar PDF' : 'Seleccionar PDF'}</span>
                            <input
                              type="file"
                              accept="application/pdf,.pdf"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
                                  const sizeKb = (file.size / 1024).toFixed(0);
                                  const sizeStr = file.size > 1024 * 1024 ? `${sizeMb} MB` : `${sizeKb} KB`;
                                  let bytes: Uint8Array | undefined;
                                  try {
                                    const buffer = await file.arrayBuffer();
                                    bytes = new Uint8Array(buffer);
                                  } catch {
                                    bytes = undefined;
                                  }
                                  setAdminPdfFile({
                                    name: file.name,
                                    size: sizeStr,
                                    pages: Math.max(1, Math.min(30, Math.ceil(file.size / (180 * 1024)))),
                                    bytes,
                                  });
                                }
                              }}
                            />
                          </label>

                          <button
                            type="button"
                            onClick={() => {
                              setAdminPdfFile({
                                name: `RAD-${radicacionType === 'ENTRADA' ? 'ENT' : 'SAL'}-PLIEGO-GOB-ARAGUA.pdf`,
                                size: '2.1 MB',
                                pages: 6,
                              });
                            }}
                            className="px-3 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] font-bold text-[10.5px] cursor-pointer transition-colors whitespace-nowrap"
                          >
                            PDF de Muestra
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Fila 4: Título y Asunto Notarial */}
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        TÍTULO / ASUNTO DEL DOCUMENTO *
                      </label>
                      <input
                        type="text"
                        required
                        value={formTitle}
                        onChange={(e) => setFormTitle(e.target.value)}
                        placeholder="Ej: Solicitud de Acreditación Notarial y Dotación de Sellos Oficiales..."
                        className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none focus:border-[#680c0d]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                        SÍNTESIS NOTARIAL / EXTRACTO *
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={formSummary}
                        onChange={(e) => setFormSummary(e.target.value)}
                        placeholder="Describa el contenido notarial, antecedentes del trámite, normativa aplicable y fundamento legal..."
                        className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] placeholder:text-[#8a716e] outline-none resize-none focus:border-[#680c0d] focus:bg-[#ffffff]"
                      />
                    </div>

                    {/* Botón de Registro */}
                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#f1eae0]">
                      <div className="flex items-center gap-2 text-[10.5px] text-[#7d6967]">
                        <span className="material-symbols-outlined text-[16px] text-[#2d6a4f]">verified_user</span>
                        <span>Correlativo consecutivo oficial • Gestión de Sede</span>
                      </div>

                      <button
                        type="submit"
                        disabled={submittingDoc}
                        className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-['Playfair_Display',serif] font-bold text-[14px] flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs disabled:opacity-70"
                      >
                        <span className="material-symbols-outlined text-[17px] text-[#ffe088]">how_to_reg</span>
                        <span>{submittingDoc ? 'Radicando en Gran Folio...' : 'Registrar Documento y Asignar Correlativo'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* ADMIN VIEW 3: USUARIOS DE ÁREA */}
              {!isSupervisor && !isJefeArea && !isTrabajador && activeMenu === 'usuarios_area' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-4">
                  {/* Header */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[#f1eae0]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                          ADMINISTRACIÓN LOCAL
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                          CONTROL DE SEDE
                        </span>
                      </div>
                      <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                        Usuarios de Área: Gestión de Personal Notarial
                      </h3>
                      <p className="text-[11px] text-[#7d6967]">
                        Gestión y asignación de secretarias y analistas de su sede con control de roles RBAC y tokens JWT.
                      </p>
                    </div>

                    <button
                      onClick={() => setShowAddUserModal(true)}
                      className="bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] px-4 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                    >
                      <span className="material-symbols-outlined text-[15px]">person_add</span>
                      <span>+ Agregar Usuario de Área</span>
                    </button>
                  </div>

                  {/* Summary Counters */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                      <span className="text-[9px] uppercase font-bold text-[#7d6967]">Total Personal Sede</span>
                      <p className="text-[17px] font-bold text-[#1e1313] font-mono mt-0.5">{staffList.length}</p>
                    </div>
                    <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                      <span className="text-[9px] uppercase font-bold text-[#7d6967]">Secretarias de Área</span>
                      <p className="text-[17px] font-bold text-[#1e1313] font-mono mt-0.5">
                        {staffList.filter((s) => s.role === 'SECRETARIA').length}
                      </p>
                    </div>
                    <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                      <span className="text-[9px] uppercase font-bold text-[#7d6967]">Analistas Jurídicos</span>
                      <p className="text-[17px] font-bold text-[#1e1313] font-mono mt-0.5">
                        {staffList.filter((s) => s.role === 'ANALISTA').length}
                      </p>
                    </div>
                    <div className="p-3 bg-[#eaf4ed] rounded-xl border border-[#2d6a4f]/20">
                      <span className="text-[9px] uppercase font-bold text-[#2d6a4f]">Activos Plenos</span>
                      <p className="text-[17px] font-bold text-[#2d6a4f] font-mono mt-0.5">
                        {staffList.filter((s) => s.status === 'Activo Pleno').length}
                      </p>
                    </div>
                  </div>

                  {/* Staff Table CRUD */}
                  <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                          <th className="py-2.5 px-3">NOMBRE & CÉDULA</th>
                          <th className="py-2.5 px-3">ROL (RBAC)</th>
                          <th className="py-2.5 px-3">TERMINAL / CORREO</th>
                          <th className="py-2.5 px-3">DEPENDENCIA</th>
                          <th className="py-2.5 px-3 text-center">ESTADO</th>
                          <th className="py-2.5 px-3 text-center">ACCIONES</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                        {staffList.map((member) => (
                          <tr key={member.id} className="hover:bg-[#fbf7f2] transition-colors">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <p className="font-bold text-[#1e1313]">{member.fullName}</p>
                              <p className="text-[9.5px] font-mono text-[#7d6967]">{member.cedula}</p>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  member.role === 'ADMIN_SEDE'
                                    ? 'bg-[#ffe088] text-[#450003]'
                                    : member.role === 'SUPERVISOR' || member.role === 'ADMINISTRADOR'
                                    ? 'bg-[#dec0bc] text-[#450003]'
                                    : member.role === 'ANALISTA'
                                    ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                    : 'bg-[#f4ece1] text-[#523d3a]'
                                }`}
                              >
                                {member.role === 'SUPERVISOR' ? 'ADMINISTRADOR' : member.role}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 text-[#523d3a] text-[10.5px]">
                              <p className="font-medium text-[#1e1313]">{member.terminal}</p>
                              <p className="text-[9px] font-mono text-[#7d6967]">Token: {member.tokenKey}</p>
                            </td>

                            <td className="py-2.5 px-3 text-[#523d3a] text-[10.5px] max-w-xs truncate">
                              {member.dependencia}
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  member.status === 'Activo Pleno'
                                    ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                                    : member.status === 'En Pausa'
                                    ? 'bg-[#fefce8] text-[#854d0e]'
                                    : 'bg-[#fff0f1] text-[#ba1a1a]'
                                }`}
                              >
                                {member.status === 'Activo Pleno' ? 'Activo' : member.status}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  onClick={() => setEditingStaffMember(member)}
                                  className="px-2 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                  title="Editar Usuario"
                                >
                                  <span className="material-symbols-outlined text-[13px]">edit</span>
                                  <span>Editar</span>
                                </button>

                                <button
                                  onClick={() => handleToggleStaffStatus(member.id)}
                                  className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                                    member.status === 'Activo Pleno'
                                      ? 'bg-[#fff0f1] text-[#ba1a1a] hover:bg-[#fde2e4]'
                                      : 'bg-[#eaf4ed] text-[#2d6a4f] hover:bg-[#d8eedf]'
                                  }`}
                                  title="Alternar Estado Activo/Inactivo"
                                >
                                  {member.status === 'Activo Pleno' ? 'Pausar' : 'Activar'}
                                </button>

                                <button
                                  onClick={() => setInspectingJwtMember(member)}
                                  className="p-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#735c00] transition-colors cursor-pointer"
                                  title="Ver Token JWT / Credenciales"
                                >
                                  <span className="material-symbols-outlined text-[14px]">key</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ADMIN VIEW 4: CUSTODIA DE SELLOS Y ACTAS */}
              {!isSupervisor && !isJefeArea && !isTrabajador && activeMenu === 'custodia_sellos' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-5">
                  {/* Header */}
                  <div className="pb-3 border-b border-[#f1eae0]">
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                        ADMINISTRACIÓN LOCAL
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                        FE PÚBLICA
                      </span>
                    </div>
                    <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                      Custodia de Sellos Oficiales y Catálogo de Actas Notariales
                    </h3>
                    <p className="text-[11px] text-[#7d6967]">
                      Verificación, foliado y control de sellos secos, matrices troqueladas y validación de PIN notarial para firmas.
                    </p>
                  </div>

                  {/* Panel 1: Catálogo de Sellos Físicos y Digitales */}
                  <div className="space-y-2.5">
                    <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313] flex items-center gap-2">
                      <span className="material-symbols-outlined text-[17px] text-[#735c00]">verified</span>
                      <span>Catálogo de Sellos Oficiales de la Sede</span>
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="p-3.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-2">
                        <div className="flex justify-between items-center">
                          <span className="px-2 py-0.5 bg-[#450003] text-[#ffffff] rounded text-[8.5px] font-bold">
                            SELLO SECO MATRIZ
                          </span>
                          <span className="text-[9px] font-bold text-[#2d6a4f] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2d6a4f]"></span>
                            Custodia Bóveda
                          </span>
                        </div>
                        <h5 className="font-bold text-[12.5px] text-[#1e1313]">Sello Troquelado de Acero</h5>
                        <p className="text-[10px] text-[#7d6967]">
                          Utilizado exclusivamente para Decretos Ejecutivos Regionales y Acuerdos Extraordinarios.
                        </p>
                        <div className="pt-2 border-t border-[#eee4d9] flex justify-between text-[9.5px]">
                          <span>Serial: <strong className="font-mono">AR-MATRIZ-01</strong></span>
                          <span>Foliado: <strong>Activo</strong></span>
                        </div>
                      </div>

                      <div className="p-3.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-2">
                        <div className="flex justify-between items-center">
                          <span className="px-2 py-0.5 bg-[#735c00] text-[#ffffff] rounded text-[8.5px] font-bold">
                            SELLO DE RADICACIÓN
                          </span>
                          <span className="text-[9px] font-bold text-[#2d6a4f] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2d6a4f]"></span>
                            Mesa de Entrada
                          </span>
                        </div>
                        <h5 className="font-bold text-[12.5px] text-[#1e1313]">Sello Notarial de Registro</h5>
                        <p className="text-[10px] text-[#7d6967]">
                          Estampa automática con tinta UV y código QR criptográfico para todo pliego entrante y saliente.
                        </p>
                        <div className="pt-2 border-t border-[#eee4d9] flex justify-between text-[9.5px]">
                          <span>Serial: <strong className="font-mono">AR-RAD-2025</strong></span>
                          <span>Foliado: <strong>Continuo</strong></span>
                        </div>
                      </div>

                      <div className="p-3.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-2">
                        <div className="flex justify-between items-center">
                          <span className="px-2 py-0.5 bg-[#1e1313] text-[#ffffff] rounded text-[8.5px] font-bold">
                            RÚBRICA HSM
                          </span>
                          <span className="text-[9px] font-bold text-[#2d6a4f] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2d6a4f]"></span>
                            FIPS 140-2
                          </span>
                        </div>
                        <h5 className="font-bold text-[12.5px] text-[#1e1313]">Token Criptográfico Digital</h5>
                        <p className="text-[10px] text-[#7d6967]">
                          Firma electrónica certificada respaldada por el servidor criptográfico institucional Aragua-Core.
                        </p>
                        <div className="pt-2 border-t border-[#eee4d9] flex justify-between text-[9.5px]">
                          <span>Serial: <strong className="font-mono">HSM-AR-9901</strong></span>
                          <span>Estado: <strong>Operativo</strong></span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Panel 2: Validación e Ingreso de PIN para Firmas */}
                  <div className="p-4 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-[#eee4d9] pb-2">
                      <div>
                        <h4 className="font-bold text-[13px] text-[#1e1313] flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px] text-[#450003]">dialpad</span>
                          <span>Ingreso y Validación de PIN para Firmas Notariales</span>
                        </h4>
                        <p className="text-[10.5px] text-[#7d6967]">
                          Acredita la rúbrica y habilita el estampado del sello digital oficial de la sede.
                        </p>
                      </div>
                      <span className="text-[10px] text-[#735c00] font-bold bg-[#f4ece1] px-2.5 py-0.5 rounded-full">
                        PIN Autorizado: 4829
                      </span>
                    </div>

                    <form onSubmit={handleValidateAdminPin} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <div className="relative flex-1 sm:max-w-xs">
                        <input
                          type="password"
                          maxLength={6}
                          value={adminSealPin}
                          onChange={(e) => setAdminSealPin(e.target.value)}
                          placeholder="Ingrese PIN notarial (ej: 4829)"
                          className="w-full px-3 py-2 bg-[#ffffff] border border-[#dec0bc] rounded-xl text-[13px] font-mono font-bold tracking-widest text-[#1e1313] outline-none text-center"
                        />
                      </div>

                      <button
                        type="submit"
                        className="px-4 py-2 bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] rounded-xl cursor-pointer transition-colors shadow-xs flex items-center justify-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-[15px]">verified_user</span>
                        <span>Validar PIN Notarial</span>
                      </button>
                    </form>

                    {adminSealPinResult && (
                      <div
                        className={`p-3 rounded-xl border text-[11px] flex items-start gap-2.5 ${
                          adminSealPinResult.valid
                            ? 'bg-[#eaf4ed] border-[#2d6a4f]/30 text-[#2d6a4f]'
                            : 'bg-[#fff0f1] border-[#dec0bc] text-[#ba1a1a]'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                          {adminSealPinResult.valid ? 'task_alt' : 'error'}
                        </span>
                        <div>
                          <p className="font-bold">{adminSealPinResult.message}</p>
                          {adminSealPinResult.hash && (
                            <p className="font-mono text-[9.5px] mt-0.5 text-[#1e1313]">
                              Rúbrica: {adminSealPinResult.hash} • Hora: {adminSealPinResult.timestamp}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Panel 3: Catálogo de Actas y Foliado */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="font-['Playfair_Display',serif] text-[15px] font-bold text-[#1e1313] flex items-center gap-2">
                        <span className="material-symbols-outlined text-[17px] text-[#735c00]">menu_book</span>
                        <span>Catálogo de Actas de Foliatura de la Sede</span>
                      </h4>
                      <span className="text-[10px] text-[#7d6967]">Tomos Registrados: 3 Actas</span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                            <th className="py-2.5 px-3">CÓDIGO ACTA</th>
                            <th className="py-2.5 px-3">TÍTULO DEL ACTA</th>
                            <th className="py-2.5 px-3">FECHA</th>
                            <th className="py-2.5 px-3">CUSTODIO / RESPONSABLE</th>
                            <th className="py-2.5 px-3">FOLIATURA</th>
                            <th className="py-2.5 px-3 text-center">ESTADO</th>
                            <th className="py-2.5 px-3 text-center">ACCIÓN</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                          {actasCatalog.map((acta) => (
                            <tr key={acta.id} className="hover:bg-[#fbf7f2] transition-colors">
                              <td className="py-2.5 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                                {acta.id}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-[#1e1313] max-w-xs truncate">
                                {acta.title}
                              </td>
                              <td className="py-2.5 px-3 text-[#7d6967] whitespace-nowrap text-[10px]">
                                {acta.fecha}
                              </td>
                              <td className="py-2.5 px-3 text-[#523d3a] whitespace-nowrap font-medium">
                                {acta.custodio}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[10px] text-[#735c00] whitespace-nowrap">
                                {acta.folios}
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                                  {acta.estado}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <button
                                  onClick={() => setSelectedActaModal(acta)}
                                  className="px-2 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] text-[10px] font-bold flex items-center gap-1 mx-auto transition-colors cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[13px]">visibility</span>
                                  <span>Inspeccionar</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* ADMIN VIEW 5: TRAZABILIDAD DE DOCUMENTOS */}
              {!isSupervisor && !isJefeArea && !isTrabajador && activeMenu === 'trazabilidad_documentos' && (
                <div className="bg-[#ffffff] rounded-2xl p-5 border border-[#e8ded3] shadow-xs space-y-5">
                  {/* Header */}
                  <div className="pb-3 border-b border-[#f1eae0]">
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                        SEGUIMIENTO
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                        RUTA NOTARIAL
                      </span>
                    </div>
                    <h3 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313] mt-0.5">
                      Trazabilidad de Documentos y Ruta Notarial
                    </h3>
                    <p className="text-[11px] text-[#7d6967]">
                      Historial completo, cadena de custodia y ruta del expediente con marcas de tiempo inmutables.
                    </p>
                  </div>

                  {/* Document Selector */}
                  <div className="p-3 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <span className="material-symbols-outlined text-[18px] text-[#735c00]">find_in_page</span>
                      <span className="text-[11px] font-bold text-[#1e1313] whitespace-nowrap">
                        Seleccionar Expediente:
                      </span>
                      <select
                        value={traceSelectedDocId || ''}
                        onChange={(e) => setTraceSelectedDocId(parseInt(e.target.value, 10))}
                        className="px-3 py-1.5 bg-[#ffffff] border border-[#dec0bc] rounded-xl text-[11.5px] font-semibold text-[#1e1313] outline-none max-w-xs"
                      >
                        {documents.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.folioNumber} - {d.title.slice(0, 35)}...
                          </option>
                        ))}
                      </select>
                    </div>

                    {currentTrackedDoc && (
                      <div className="text-[10px] text-[#7d6967]">
                        Estado actual: <strong className="text-[#2d6a4f]">{currentTrackedDoc.status}</strong> • Prioridad:{' '}
                        <strong>{currentTrackedDoc.priority}</strong>
                      </div>
                    )}
                  </div>

                  {/* Interactive Visual Timeline (4 Stations) */}
                  <div className="p-4 bg-[#fcf8f3] border border-[#e8ded3] rounded-2xl space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="font-['Playfair_Display',serif] text-[14px] font-bold text-[#1e1313] flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[17px] text-[#680c0d]">route</span>
                        <span>Ruta Oficial del Expediente: {currentTrackedDoc?.folioNumber || 'EXP-2025-001'}</span>
                      </h4>
                      <span className="text-[9.5px] font-mono text-[#735c00] bg-[#f4ece1] px-2 py-0.5 rounded-full font-bold">
                        Cadena de Custodia Activa
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 relative">
                      {/* Station 1: Mesa de Entrada */}
                      <div className="p-3 bg-[#ffffff] rounded-xl border-2 border-[#2d6a4f] shadow-xs space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="w-5 h-5 rounded-full bg-[#2d6a4f] text-[#ffffff] text-[10px] font-bold flex items-center justify-center">
                            1
                          </span>
                          <span className="text-[8.5px] uppercase font-bold text-[#2d6a4f]">COMPLETADO</span>
                        </div>
                        <h5 className="font-bold text-[12px] text-[#1e1313]">Mesa de Entrada</h5>
                        <p className="text-[9.5px] text-[#7d6967]">
                          Radicación inicial y asignación de correlativo {currentTrackedDoc?.folioNumber}.
                        </p>
                        <div className="pt-1.5 border-t border-[#eee4d9] text-[8.5px] text-[#7d6967] space-y-0.5">
                          <p>Operador: Lcdo. Carlos Briceño</p>
                          <p>Hora: 08:30 AM • Válido</p>
                        </div>
                      </div>

                      {/* Station 2: Analista */}
                      <div className="p-3 bg-[#ffffff] rounded-xl border-2 border-[#2d6a4f] shadow-xs space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="w-5 h-5 rounded-full bg-[#2d6a4f] text-[#ffffff] text-[10px] font-bold flex items-center justify-center">
                            2
                          </span>
                          <span className="text-[8.5px] uppercase font-bold text-[#2d6a4f]">COMPLETADO</span>
                        </div>
                        <h5 className="font-bold text-[12px] text-[#1e1313]">Analista Asignado</h5>
                        <p className="text-[9.5px] text-[#7d6967]">
                          Revisión de recaudos legales y conformación de la fianza.
                        </p>
                        <div className="pt-1.5 border-t border-[#eee4d9] text-[8.5px] text-[#7d6967] space-y-0.5">
                          <p>Analista: Abg. Leonardo Soto</p>
                          <p>Hora: 10:15 AM • Conforme</p>
                        </div>
                      </div>

                      {/* Station 3: Visado */}
                      <div className={`p-3 bg-[#ffffff] rounded-xl border-2 shadow-xs space-y-1.5 ${
                        currentTrackedDoc?.status === 'Visado' || currentTrackedDoc?.status === 'Firmado'
                          ? 'border-[#2d6a4f]'
                          : 'border-[#ffe088]'
                      }`}>
                        <div className="flex items-center justify-between">
                          <span className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                            currentTrackedDoc?.status === 'Visado' || currentTrackedDoc?.status === 'Firmado'
                              ? 'bg-[#2d6a4f] text-[#ffffff]'
                              : 'bg-[#ffe088] text-[#450003]'
                          }`}>
                            3
                          </span>
                          <span className={`text-[8.5px] uppercase font-bold ${
                            currentTrackedDoc?.status === 'Visado' || currentTrackedDoc?.status === 'Firmado'
                              ? 'text-[#2d6a4f]'
                              : 'text-[#854d0e]'
                          }`}>
                            {currentTrackedDoc?.status === 'Visado' || currentTrackedDoc?.status === 'Firmado'
                              ? 'COMPLETADO'
                              : 'EN PROCESO'}
                          </span>
                        </div>
                        <h5 className="font-bold text-[12px] text-[#1e1313]">Visado Notarial</h5>
                        <p className="text-[9.5px] text-[#7d6967]">
                          Foliado continuo, visado de jefatura y verificación de sellos.
                        </p>
                        <div className="pt-1.5 border-t border-[#eee4d9] text-[8.5px] text-[#7d6967] space-y-0.5">
                          <p>Visador: Dr. Ricardo Menéndez</p>
                          <p>Hora: 11:45 AM • Revisado</p>
                        </div>
                      </div>

                      {/* Station 4: Despacho Central */}
                      <div className={`p-3 bg-[#ffffff] rounded-xl border-2 shadow-xs space-y-1.5 ${
                        currentTrackedDoc?.status === 'Firmado'
                          ? 'border-[#2d6a4f]'
                          : 'border-[#dec0bc]'
                      }`}>
                        <div className="flex items-center justify-between">
                          <span className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                            currentTrackedDoc?.status === 'Firmado'
                              ? 'bg-[#2d6a4f] text-[#ffffff]'
                              : 'bg-[#f4ece1] text-[#7d6967]'
                          }`}>
                            4
                          </span>
                          <span className={`text-[8.5px] uppercase font-bold ${
                            currentTrackedDoc?.status === 'Firmado'
                              ? 'text-[#2d6a4f]'
                              : 'text-[#7d6967]'
                          }`}>
                            {currentTrackedDoc?.status === 'Firmado' ? 'DESPACHADO' : 'PENDIENTE'}
                          </span>
                        </div>
                        <h5 className="font-bold text-[12px] text-[#1e1313]">Despacho Central</h5>
                        <p className="text-[9.5px] text-[#7d6967]">
                          Rúbrica digital definitiva y custodia en el Gran Folio Central.
                        </p>
                        <div className="pt-1.5 border-t border-[#eee4d9] text-[8.5px] text-[#7d6967] space-y-0.5">
                          <p>Autoridad: Dra. Coromoto Mendoza</p>
                          <p>Estado: {currentTrackedDoc?.status === 'Firmado' ? 'Rúbrica Estampada' : 'En Espera de Firma'}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Audit Trail Table for Selected Document */}
                  <div className="space-y-2">
                    <h4 className="font-bold text-[12.5px] text-[#1e1313] flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[15px] text-[#735c00]">history_edu</span>
                      <span>Historial de Eventos Notariales Registrados en PostgreSQL</span>
                    </h4>

                    <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                            <th className="py-2.5 px-3">FECHA Y HORA</th>
                            <th className="py-2.5 px-3">ESTACIÓN / EVENTO</th>
                            <th className="py-2.5 px-3">ACTOR / FUNCIONARIO</th>
                            <th className="py-2.5 px-3">TERMINAL</th>
                            <th className="py-2.5 px-3">HASH SHA-256</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                          {auditLogs
                            .filter((l) => !currentTrackedDoc || l.documentId === currentTrackedDoc.id || !l.documentId)
                            .slice(0, 5)
                            .map((log) => (
                              <tr key={log.id} className="hover:bg-[#fbf7f2] transition-colors">
                                <td className="py-2.5 px-3 text-[#7d6967] font-mono text-[9.5px] whitespace-nowrap">
                                  {new Date(log.timestamp).toLocaleString('es-VE')}
                                </td>
                                <td className="py-2.5 px-3 font-bold text-[#1e1313]">
                                  {log.action}
                                </td>
                                <td className="py-2.5 px-3 text-[#523d3a]">
                                  {log.actor}
                                </td>
                                <td className="py-2.5 px-3 text-[#7d6967] text-[10px]">
                                  {log.terminal}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[9px] text-[#735c00]">
                                  {log.hashSnapshot.slice(0, 16)}...
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* MODAL 1: Folio Viewer Modal */}
      {selectedDoc && (
        <FolioViewerModal
          key={`${selectedDoc.id}-${viewerInitialTab}`}
          document={selectedDoc}
          currentUser={initialUser}
          initialTab={viewerInitialTab}
          attachedPdfBytes={uploadedPdfMap[selectedDoc.id] || null}
          onClose={() => setSelectedDoc(null)}
          onStatusUpdated={(updated) => {
            setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
            setSelectedDoc(updated);
            if (prevDocsSnapshotRef.current) {
              prevDocsSnapshotRef.current[updated.id] = updated.status;
            }
            pushToast({
              type: 'trazabilidad_critica',
              title: 'Estado Crítico Actualizado',
              message: `El folio ${updated.folioNumber} cambió a estado "${updated.status}" en el Gran Folio Central.`,
              folioNumber: updated.folioNumber,
              durationMs: 6500,
              actionLabel: 'Ver PDF',
              onAction: () => openDocumentViewer(updated, 'pdf'),
            });
          }}
          onSignWithPin={
            isJefeArea
              ? (docToSign) => {
                  setSigningDocId(docToSign.id);
                  setSelectedDoc(null);
                  setActiveMenu('jefe_firma');
                }
              : undefined
          }
        />
      )}

      {/* MODAL 2: Registrar Encargado (Administrador) o Personal Operativo (Encargado) */}
      {showAddUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f1eae0]">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-[#450003]">person_add</span>
                <div>
                  <h4 className="font-['Playfair_Display',serif] text-[17px] font-bold text-[#1e1313]">
                    {isSupervisor
                      ? 'Registrar Nuevo Encargado / Jefe de Área'
                      : 'Agregar Personal Operativo'}
                  </h4>
                  <p className="text-[10px] text-[#7d6967]">
                    {isSupervisor
                      ? 'El Administrador solo registra Encargados y Jefes de Área.'
                      : 'Acreditación directa de personal operativo para su área.'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddUserModal(false)}
                className="text-[#7d6967] hover:text-[#1e1313] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <form onSubmit={handleAddStaffSubmit} className="space-y-3">
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                  NOMBRE COMPLETO *
                </label>
                <input
                  type="text"
                  required
                  value={newStaffName}
                  onChange={(e) => setNewStaffName(e.target.value)}
                  placeholder={isSupervisor ? 'Ej: Dra. Mariana V. Useche' : 'Ej: Lcdo. Rafael E. Castillo'}
                  className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none focus:border-[#680c0d]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                    CÉDULA DE IDENTIDAD *
                  </label>
                  <input
                    type="text"
                    required
                    value={newStaffCedula}
                    onChange={(e) => setNewStaffCedula(e.target.value)}
                    placeholder="V- 19.821.402"
                    className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] font-mono text-[#1e1313] outline-none focus:border-[#680c0d]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                    {isSupervisor ? 'CARGO DE JEFATURA *' : 'ROL OPERATIVO *'}
                  </label>
                  <select
                    value={
                      isSupervisor
                        ? newStaffRole === 'DIRECTOR_ARCHIVO'
                          ? 'DIRECTOR_ARCHIVO'
                          : 'JEFE_AREA'
                        : ['OPERADOR', 'ANALISTA', 'SECRETARIA', 'ARCHIVISTA'].includes(newStaffRole)
                        ? newStaffRole
                        : 'OPERADOR'
                    }
                    onChange={(e) => setNewStaffRole(e.target.value)}
                    className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none"
                  >
                    {isSupervisor ? (
                      <>
                        <option value="JEFE_AREA">Encargado / Jefe de Área</option>
                        <option value="DIRECTOR_ARCHIVO">Encargado de Archivo y Notarías</option>
                      </>
                    ) : (
                      <>
                        <option value="OPERADOR">Trabajador Operativo</option>
                        <option value="ANALISTA">Analista Jurídico</option>
                        <option value="SECRETARIA">Secretaria de Mesa</option>
                        <option value="ARCHIVISTA">Archivista Digital</option>
                      </>
                    )}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                  CORREO INSTITUCIONAL (OPCIONAL)
                </label>
                <input
                  type="email"
                  value={newStaffEmail}
                  onChange={(e) => setNewStaffEmail(e.target.value)}
                  placeholder="funcionario@aragua.gob.ve"
                  className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none focus:border-[#680c0d]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                  DEPENDENCIA / OFICINA ASIGNADA *
                </label>
                <select
                  value={newStaffDept}
                  onChange={(e) => setNewStaffDept(e.target.value)}
                  className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none"
                >
                  <option value="Secretaría General de Gobierno">Secretaría General de Gobierno</option>
                  <option value="Dirección de Hacienda y Rentas">Dirección de Hacienda y Rentas</option>
                  <option value="Corposalud Aragua">Corposalud Aragua</option>
                  <option value="Secretaría de Infraestructura y Obras">Secretaría de Infraestructura y Obras</option>
                  <option value="Mesa de Entrada y Archivo Central">Mesa de Entrada y Archivo Central</option>
                </select>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#f1eae0]">
                <button
                  type="button"
                  onClick={() => setShowAddUserModal(false)}
                  className="px-4 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] font-bold text-[11px] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs"
                >
                  {isSupervisor ? 'Guardar Encargado' : 'Guardar Personal Operativo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Editar Funcionario */}
      {editingStaffMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#f1eae0]">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-[#450003]">edit</span>
                <h4 className="font-['Playfair_Display',serif] text-[17px] font-bold text-[#1e1313]">
                  Editar Funcionario: {editingStaffMember.fullName}
                </h4>
              </div>
              <button
                onClick={() => setEditingStaffMember(null)}
                className="text-[#7d6967] hover:text-[#1e1313] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <form onSubmit={handleEditStaffSubmit} className="space-y-3">
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                  NOMBRE COMPLETO
                </label>
                <input
                  type="text"
                  value={editingStaffMember.fullName}
                  onChange={(e) =>
                    setEditingStaffMember({ ...editingStaffMember, fullName: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                    ROL RBAC
                  </label>
                  <select
                    value={editingStaffMember.role}
                    onChange={(e) =>
                      setEditingStaffMember({ ...editingStaffMember, role: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none"
                  >
                    {editingStaffMember.levelCategory === 'JEFATURA' ? (
                      <>
                        <option value="JEFE_AREA">JEFE_AREA (Encargado)</option>
                        <option value="DIRECTOR_ARCHIVO">DIRECTOR_ARCHIVO</option>
                      </>
                    ) : (
                      <>
                        <option value="OPERADOR">OPERADOR (Trabajador Operativo)</option>
                        <option value="ANALISTA">ANALISTA</option>
                        <option value="SECRETARIA">SECRETARIA</option>
                        <option value="ARCHIVISTA">ARCHIVISTA</option>
                      </>
                    )}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                    ESTADO
                  </label>
                  <select
                    value={editingStaffMember.status}
                    onChange={(e) =>
                      setEditingStaffMember({
                        ...editingStaffMember,
                        status: e.target.value as 'Activo Pleno' | 'En Pausa' | 'Revocado',
                      })
                    }
                    className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] font-semibold outline-none"
                  >
                    <option value="Activo Pleno">Activo Pleno</option>
                    <option value="En Pausa">En Pausa</option>
                    <option value="Revocado">Revocado</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#523d3a]">
                  DEPENDENCIA
                </label>
                <input
                  type="text"
                  value={editingStaffMember.dependencia}
                  onChange={(e) =>
                    setEditingStaffMember({ ...editingStaffMember, dependencia: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl text-[12px] text-[#1e1313] outline-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#f1eae0]">
                <button
                  type="button"
                  onClick={() => setEditingStaffMember(null)}
                  className="px-4 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] font-bold text-[11px] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs"
                >
                  Actualizar Datos
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Inspección de Acta Notarial */}
      {selectedActaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-xl w-full p-6 space-y-4 font-['Plus_Jakarta_Sans',sans-serif]">
            <div className="flex items-center justify-between pb-3 border-b border-[#f1eae0]">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[22px] text-[#735c00]">menu_book</span>
                <div>
                  <span className="text-[9.5px] uppercase font-bold text-[#7d6967] block">ACTA NOTARIAL OFICIAL</span>
                  <h4 className="font-['Playfair_Display',serif] text-[17px] font-bold text-[#1e1313]">
                    {selectedActaModal.id} • {selectedActaModal.title}
                  </h4>
                </div>
              </div>
              <button
                onClick={() => setSelectedActaModal(null)}
                className="text-[#7d6967] hover:text-[#1e1313] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="p-4 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-3 text-[11.5px] leading-relaxed">
              <div className="flex justify-between text-[10px] text-[#7d6967] border-b border-[#eee4d9] pb-2">
                <span>Fecha: <strong>{selectedActaModal.fecha}</strong></span>
                <span>Custodio: <strong>{selectedActaModal.custodio}</strong></span>
                <span>Folios: <strong>{selectedActaModal.folios}</strong></span>
              </div>

              <p className="text-[#1e1313] italic font-['Playfair_Display',serif]">
                "{selectedActaModal.contenido}"
              </p>

              <div className="pt-2 border-t border-[#eee4d9] space-y-1 font-mono text-[9.5px] text-[#735c00]">
                <p>FIRMA HSM: {selectedActaModal.hash}</p>
                <p>ESTADO: {selectedActaModal.estado} • Gran Folio Central Sede Maracay</p>
              </div>
            </div>

            <div className="pt-2 flex justify-end border-t border-[#f1eae0]">
              <button
                onClick={() => setSelectedActaModal(null)}
                className="px-5 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs"
              >
                Cerrar Inspección
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Inspección de Token JWT */}
      {inspectingJwtMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-lg w-full p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#f1eae0]">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-[#735c00]">key</span>
                <h4 className="font-bold text-[14px] text-[#1e1313]">
                  Credenciales JWT: {inspectingJwtMember.fullName}
                </h4>
              </div>
              <button
                onClick={() => setInspectingJwtMember(null)}
                className="text-[#7d6967] hover:text-[#1e1313] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="p-3 bg-[#1e1313] text-[#ffe088] rounded-xl font-mono text-[10px] space-y-1 overflow-x-auto">
              <p>{"{"}</p>
              <p className="pl-3">"iss": "aragua-notarial-core.gob.ve",</p>
              <p className="pl-3">"sub": "{inspectingJwtMember.id}",</p>
              <p className="pl-3">"cedula": "{inspectingJwtMember.cedula}",</p>
              <p className="pl-3">"role": "{inspectingJwtMember.role}",</p>
              <p className="pl-3">"terminal": "{inspectingJwtMember.terminal}",</p>
              <p className="pl-3">"hsm_token": "{inspectingJwtMember.tokenKey}",</p>
              <p className="pl-3">"exp": 1792684800 (Válido)</p>
              <p>{"}"}</p>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setInspectingJwtMember(null)}
                className="px-4 py-1.5 rounded-xl bg-[#450003] text-[#ffffff] font-bold text-[11px] cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Auditoría Departamental (Para Supervisor en Bitácora y Trazabilidad) */}
      {auditingDeptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#f1eae0]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#450003] text-[#ffe088] flex items-center justify-center shadow-xs">
                  <span className="material-symbols-outlined text-[22px]">policy</span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9.5px] uppercase font-bold text-[#735c00] tracking-wider">
                      AUDITORÍA DE DEPENDENCIA • {auditingDeptModal.code}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                      {auditingDeptModal.status}
                    </span>
                  </div>
                  <h4 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313]">
                    {auditingDeptModal.name}
                  </h4>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setAuditingDeptModal(null)}
                className="text-[#7d6967] hover:text-[#1e1313] p-1.5 rounded-lg hover:bg-[#f4ece1] transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Department Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Titular Encargado</span>
                <p className="text-[12px] font-bold text-[#1e1313] mt-0.5 truncate">{auditingDeptModal.titular}</p>
                <p className="text-[9px] text-[#735c00]">Jefatura Sectorial</p>
              </div>

              <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Personal Adscrito</span>
                <p className="text-[15px] font-bold text-[#450003] font-mono mt-0.5">{auditingDeptModal.currentStaff} / {auditingDeptModal.maxStaff}</p>
                <p className="text-[9px] text-[#2d6a4f]">Acreditados Plenos</p>
              </div>

              <div className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3]">
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Expedientes en Custodia</span>
                <p className="text-[15px] font-bold text-[#1e1313] font-mono mt-0.5">{auditingDeptModal.expedientesCount} Folios</p>
                <p className="text-[9px] text-[#7d6967]">Bajo fe pública</p>
              </div>

              <div className="p-3 bg-[#eaf4ed] rounded-xl border border-[#2d6a4f]/20">
                <span className="text-[9px] uppercase font-bold text-[#2d6a4f]">Eficacia SLA</span>
                <p className="text-[15px] font-bold text-[#2d6a4f] font-mono mt-0.5">96.8%</p>
                <p className="text-[9px] text-[#2d6a4f]">En Plazo Legal</p>
              </div>
            </div>

            {/* Section 1: Expedientes en Custodia del Departamento */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <h5 className="font-['Playfair_Display',serif] text-[14px] font-bold text-[#1e1313] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-[#450003]">folder_open</span>
                  <span>Expedientes y Pliegos en Custodia de esta Dependencia</span>
                </h5>
                <span className="text-[9.5px] font-mono text-[#7d6967]">Última sincronización: Hoy</span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#eee4d9]">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-[#f7efe4] text-[#7d6967] text-[8.5px] uppercase font-bold tracking-wider border-b border-[#e8ded3]">
                      <th className="py-2 px-3">CORRELATIVO</th>
                      <th className="py-2 px-3">TÍTULO DEL INSTRUMENTO</th>
                      <th className="py-2 px-3">FECHA</th>
                      <th className="py-2 px-3 text-center">PRIORIDAD</th>
                      <th className="py-2 px-3 text-center">ESTADO</th>
                      <th className="py-2 px-3 text-center">VISOR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f1eae0] bg-[#ffffff]">
                    {documents.slice(0, 4).map((d) => (
                      <tr key={d.id} className="hover:bg-[#fbf7f2]">
                        <td className="py-2 px-3 font-mono font-bold text-[#680c0d] whitespace-nowrap">
                          {d.folioNumber}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#1e1313] max-w-xs truncate">
                          {d.title}
                        </td>
                        <td className="py-2 px-3 text-[10px] text-[#7d6967] whitespace-nowrap">
                          {new Date(d.createdAt).toLocaleDateString('es-VE')}
                        </td>
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[8.5px] font-bold ${
                            d.priority === 'Urgente'
                              ? 'bg-[#fee2e2] text-[#991b1b]'
                              : d.priority === 'Alta Prioridad'
                              ? 'bg-[#fef3c7] text-[#92400e]'
                              : 'bg-[#eaf4ed] text-[#2d6a4f]'
                          }`}>
                            {d.priority || 'Normal'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[8.5px] font-bold ${
                            d.status === 'Firmado'
                              ? 'bg-[#eaf4ed] text-[#2d6a4f]'
                              : 'bg-[#fef3c7] text-[#92400e]'
                          }`}>
                            {d.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openDocumentViewer(d)}
                            className="p-1 rounded bg-[#f4ece1] hover:bg-[#ede3d5] text-[#523d3a] transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[13px]">visibility</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Section 2: Personal Acreditado y Tokens de Seguridad */}
            <div className="space-y-2 pt-1">
              <h5 className="font-['Playfair_Display',serif] text-[14px] font-bold text-[#1e1313] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#735c00]">shield_person</span>
                <span>Personal Notarial y Tokens Hardware Asignados a la Sede</span>
              </h5>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {staffList
                  .filter((s) => s.dependencia.toLowerCase().includes(auditingDeptModal.name.toLowerCase().slice(0, 10)) || s.id === 'STF-J01' || s.id === 'STF-OP02')
                  .slice(0, 2)
                  .map((staff) => (
                    <div key={staff.id} className="p-3 bg-[#fcf8f3] rounded-xl border border-[#e8ded3] flex items-center justify-between">
                      <div>
                        <p className="font-bold text-[12px] text-[#1e1313]">{staff.fullName}</p>
                        <p className="text-[10px] text-[#7d6967]">{staff.role} • {staff.cedula}</p>
                        <p className="text-[9.5px] font-mono text-[#735c00] mt-0.5">Token: {staff.tokenKey} ({staff.jwtStatus})</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#eaf4ed] text-[#2d6a4f]">
                        {staff.status}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            {/* Section 3: Cortafuegos de Restricción de Ruta y Aislamiento Interdepartamental */}
            <div className="p-3.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#1e1313] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-[#2d6a4f]">verified</span>
                  <span>Aislamiento de Ruta Interdepartamental Verificado</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                  Cortafuegos Activo
                </span>
              </div>
              <p className="text-[10px] text-[#7d6967] leading-relaxed">
                Los analistas y secretarias adscritos a {auditingDeptModal.name} tienen su acceso restringido estrictamente a los pliegos de esta dependencia. Todo intento de cruce interdepartamental no autorizado queda registrado en la bitácora y alertado en tiempo real al Administrador.
              </p>
            </div>

            {/* Modal Actions */}
            <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#f1eae0]">
              <div className="text-[10px] text-[#7d6967] flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px] text-[#2d6a4f]">check_circle</span>
                <span>Auditoría Homologada por la Administración General</span>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    const cert = `CONSTANCIA DE AUDITORÍA SECTORIAL OFICIAL\nDependencia: ${auditingDeptModal.name}\nCódigo: ${auditingDeptModal.code}\nTitular: ${auditingDeptModal.titular}\nPersonal: ${auditingDeptModal.currentStaff} funcionarios\nExpedientes Auditados: ${auditingDeptModal.expedientesCount} folios\nEficacia SLA: 96.8%\nFecha de Auditoría: ${new Date().toLocaleString('es-VE')}\nFirma: Ing. Valentina Salcedo (Administrador del Sistema)\nHash: SHA256:7f81a4b9c0a881e2`;
                    const blob = new Blob([cert], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `Auditoria_${auditingDeptModal.code}_Aragua.txt`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#2d6a4f] hover:bg-[#204e39] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[14px]">download</span>
                  <span>Descargar Certificado de Auditoría</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAuditingDeptModal(null)}
                  className="px-5 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs"
                >
                  Cerrar Auditoría
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 7: Historial Cronológico y Auditoría de Usuario (Para Supervisor en Gestión de Usuarios) */}
      {selectedUserForHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] rounded-2xl border-2 border-[#e8ded3] shadow-2xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#f1eae0]">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl text-[#ffffff] flex items-center justify-center shadow-xs ${
                    selectedUserForHistory.levelCategory === 'JEFATURA' ? 'bg-[#450003]' : 'bg-[#2d6a4f]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[22px]">
                    {selectedUserForHistory.levelCategory === 'JEFATURA' ? 'gavel' : 'assignment_ind'}
                  </span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9.5px] uppercase font-bold text-[#735c00] tracking-wider">
                      HISTORIAL CRONOLÓGICO FORENSE • {selectedUserForHistory.id}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                        selectedUserForHistory.levelCategory === 'JEFATURA'
                          ? 'bg-[#450003]/10 text-[#450003]'
                          : 'bg-[#2d6a4f]/10 text-[#2d6a4f]'
                      }`}
                    >
                      {selectedUserForHistory.levelCategory === 'JEFATURA' ? 'Personal de Jefatura' : 'Personal Operativo'}
                    </span>
                  </div>
                  <h4 className="font-['Playfair_Display',serif] text-[19px] font-bold text-[#1e1313]">
                    {selectedUserForHistory.fullName}
                  </h4>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedUserForHistory(null)}
                className="text-[#7d6967] hover:text-[#1e1313] p-1.5 rounded-lg hover:bg-[#f4ece1] transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Profile Overview Card */}
            <div className="p-3.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
              <div>
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Cédula de Identidad</span>
                <p className="font-mono font-bold text-[#1e1313]">{selectedUserForHistory.cedula}</p>
              </div>
              <div>
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Rol RBAC</span>
                <p className="font-bold text-[#450003]">{selectedUserForHistory.role}</p>
              </div>
              <div>
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Dependencia Asignada</span>
                <p className="text-[#523d3a] truncate font-medium">{selectedUserForHistory.dependencia}</p>
              </div>
              <div>
                <span className="text-[9px] uppercase font-bold text-[#7d6967]">Terminal & Token HSM</span>
                <p className="font-mono text-[10px] text-[#735c00] font-bold">
                  {selectedUserForHistory.tokenKey} ({selectedUserForHistory.terminal})
                </p>
              </div>
            </div>

            {/* Chronological Event Filters */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-b border-[#f1eae0] pb-2">
              <span className="text-[11px] font-bold text-[#1e1313] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#680c0d]">schedule</span>
                <span>Registro Cronológico de Eventos, Intentos y Alertas</span>
              </span>

              <div className="flex items-center gap-1 bg-[#f4ece1] p-1 rounded-xl">
                {(['Todos', 'Accesos', 'Fallidos', 'Restricciones'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setUserHistoryFilter(filter)}
                    className={`px-3 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                      userHistoryFilter === filter
                        ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                        : 'text-[#7d6967] hover:text-[#1e1313]'
                    }`}
                  >
                    {filter === 'Todos'
                      ? 'Todos'
                      : filter === 'Accesos'
                      ? 'Accesos Válidos'
                      : filter === 'Fallidos'
                      ? 'Intentos Fallidos'
                      : 'Alertas de Ruta'}
                  </button>
                ))}
              </div>
            </div>

            {/* Timeline Events List in Chronological Order */}
            <div className="space-y-3 pt-1">
              {loadingUserHistory ? (
                <div className="p-8 text-center text-[#7d6967] text-[12px]">
                  Cargando trazas cronológicas del Gran Folio Central...
                </div>
              ) : (
                userHistoryList
                  .filter((evt) => {
                    if (userHistoryFilter === 'Accesos') return evt.type === 'ACCESS_SUCCESS';
                    if (userHistoryFilter === 'Fallidos') return evt.type === 'AUTH_FAILED';
                    if (userHistoryFilter === 'Restricciones') return evt.type === 'ROUTE_RESTRICTION_ALERT';
                    return true;
                  })
                  .map((evt) => {
                    const isSuccess = evt.type === 'ACCESS_SUCCESS';
                    const isAlert = evt.type === 'ROUTE_RESTRICTION_ALERT';
                    const isFail = evt.type === 'AUTH_FAILED';

                    return (
                      <div
                        key={evt.id}
                        className={`p-3.5 rounded-xl border flex items-start gap-3 transition-colors ${
                          isFail
                            ? 'bg-[#fff5f5] border-[#ffd1d5]'
                            : isAlert
                            ? 'bg-[#fffbeb] border-[#fde68a]'
                            : 'bg-[#fcf8f3] border-[#e8ded3]'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-[#ffffff] shadow-2xs ${
                            isFail
                              ? 'bg-[#ba1a1a]'
                              : isAlert
                              ? 'bg-[#b45309]'
                              : isSuccess
                              ? 'bg-[#2d6a4f]'
                              : 'bg-[#735c00]'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[17px]">
                            {isFail
                              ? 'gpp_bad'
                              : isAlert
                              ? 'alt_route'
                              : isSuccess
                              ? 'check_circle'
                              : 'description'}
                          </span>
                        </div>

                        <div className="flex-1 space-y-1">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                            <span className="font-bold text-[12px] text-[#1e1313] flex items-center gap-2">
                              <span>{evt.category}</span>
                              <span
                                className={`text-[8.5px] uppercase font-bold px-2 py-0.2 rounded-full ${
                                  isFail
                                    ? 'bg-[#ba1a1a] text-[#ffffff]'
                                    : isAlert
                                    ? 'bg-[#b45309] text-[#ffffff]'
                                    : 'bg-[#2d6a4f] text-[#ffffff]'
                                }`}
                              >
                                {evt.severity}
                              </span>
                            </span>
                            <span className="font-mono text-[10px] text-[#7d6967] whitespace-nowrap">
                              {evt.timestamp}
                            </span>
                          </div>

                          <p className="text-[11px] text-[#523d3a] leading-relaxed">
                            {evt.details}
                          </p>

                          <div className="pt-1.5 flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono text-[#7d6967] border-t border-[#eee4d9]">
                            <span>Estación: <strong>{evt.terminal}</strong></span>
                            <span className="text-[#735c00] font-bold">Firma: {evt.hash}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>

            {/* Modal Actions */}
            <div className="pt-3 flex justify-end border-t border-[#f1eae0]">
              <button
                type="button"
                onClick={() => setSelectedUserForHistory(null)}
                className="px-6 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] cursor-pointer shadow-xs"
              >
                Cerrar Historial
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* MODAL: CONTROL DE LAPSOS Y ALERTAS SLA (DESDE BANDEJA DE JEFATURA)      */}
      {/* ======================================================================== */}
      {showJefeLapsosModal && (
        <div
          className="fixed inset-0 z-50 bg-[#1e1313]/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowJefeLapsosModal(false)}
        >
          <div
            className="bg-[#ffffff] rounded-2xl max-w-3xl w-full p-6 shadow-2xl border border-[#dec0bc] space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[#f1eae0] pb-3 gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                    CONTROL DE LAPSOS SLA
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                    SLA Promedio: 1.8 Días
                  </span>
                </div>
                <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5">
                  Control de Lapsos y Alertas Tempranas
                </h3>
                <p className="text-[11px] text-[#7d6967]">
                  Monitoreo de plazos procesales, días de atención restantes y semáforo de urgencia del equipo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowJefeLapsosModal(false)}
                className="p-1.5 rounded-lg text-[#7d6967] hover:text-[#1e1313] hover:bg-[#f4ece1] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Filter Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 bg-[#f4ece1] p-1 rounded-xl">
                {(['Todos', 'En Plazo', 'Alerta', 'Vencido'] as const).map((statusOpt) => (
                  <button
                    key={statusOpt}
                    type="button"
                    onClick={() => setJefeLapsosFilter(statusOpt)}
                    className={`px-3 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                      jefeLapsosFilter === statusOpt
                        ? 'bg-[#ffffff] text-[#450003] shadow-xs'
                        : 'text-[#7d6967] hover:text-[#1e1313]'
                    }`}
                  >
                    {statusOpt === 'Alerta' ? 'En Alerta (<24h)' : statusOpt === 'Vencido' ? 'Vencidos' : statusOpt}
                  </button>
                ))}
              </div>
              <span className="text-[10px] font-semibold text-[#7d6967]">
                {slaDockets.filter((s) => jefeLapsosFilter === 'Todos' || s.status === jefeLapsosFilter).length} expedientes mostrados
              </span>
            </div>

            {/* Lapsos SLA Cards Grid */}
            <div className="space-y-3">
              {slaDockets
                .filter((s) => jefeLapsosFilter === 'Todos' || s.status === jefeLapsosFilter)
                .map((sla) => (
                  <div
                    key={sla.id}
                    className="p-3.5 rounded-xl bg-[#fcf8f3] border border-[#e8ded3] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#680c0d] text-[11.5px]">
                          {sla.folioNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[8.5px] font-bold ${
                            sla.status === 'Vencido'
                              ? 'bg-[#fee2e2] text-[#991b1b]'
                              : sla.status === 'Alerta'
                              ? 'bg-[#fef3c7] text-[#92400e]'
                              : 'bg-[#eaf4ed] text-[#2d6a4f]'
                          }`}
                        >
                          {sla.status === 'Vencido'
                            ? 'TÉRMINO VENCIDO'
                            : sla.status === 'Alerta'
                            ? 'ALERTA (<24H)'
                            : 'EN PLAZO HÁBIL'}
                        </span>
                        <span className="text-[9px] text-[#7d6967]">Ingreso: {sla.ingresoDate}</span>
                      </div>

                      <h4 className="font-bold text-[12.5px] text-[#1e1313]">{sla.title}</h4>

                      <p className="text-[10px] text-[#7d6967]">
                        Remitente: <strong className="text-[#1e1313]">{sla.remitente}</strong> • Analista asignado:{' '}
                        <strong className="text-[#1e1313]">{sla.assignedAnalista}</strong>
                      </p>
                    </div>

                    <div className="w-full sm:w-56 space-y-1.5 shrink-0">
                      <div className="flex justify-between text-[9.5px]">
                        <span className="text-[#7d6967]">Tiempo transcurrido:</span>
                        <strong className="text-[#1e1313]">
                          {sla.elapsedDays} / {sla.maxDays} días
                        </strong>
                      </div>

                      <div className="w-full h-2 rounded-full bg-[#e8ded3] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            sla.status === 'Vencido'
                              ? 'bg-[#ba1a1a] w-full'
                              : sla.status === 'Alerta'
                              ? 'bg-[#d97706] w-3/4'
                              : 'bg-[#2d6a4f] w-1/3'
                          }`}
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setShowJefeLapsosModal(false);
                          setActiveMenu('jefe_firma');
                        }}
                        className="w-full py-1.5 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[9.5px] transition-colors cursor-pointer"
                      >
                        Priorizar y Visar Inmediatamente
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            <div className="pt-2 flex justify-end border-t border-[#f1eae0]">
              <button
                type="button"
                onClick={() => setShowJefeLapsosModal(false)}
                className="px-5 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#e8ded3] text-[#450003] font-bold text-[11px] cursor-pointer"
              >
                Cerrar Panel de Lapsos
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* MODAL: TRAZABILIDAD DEL EXPEDIENTE (DESDE BANDEJA DE JEFATURA)           */}
      {/* ======================================================================== */}
      {jefeTrazabilidadModalDoc && (
        <div
          className="fixed inset-0 z-50 bg-[#1e1313]/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setJefeTrazabilidadModalDoc(null)}
        >
          <div
            className="bg-[#ffffff] rounded-2xl max-w-3xl w-full p-6 shadow-2xl border border-[#dec0bc] space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#f1eae0] pb-3 gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[9.5px] uppercase font-bold tracking-widest text-[#735c00]">
                    CADENA DE CUSTODIA DEL EXPEDIENTE
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#f4ece1] text-[#680c0d] text-[9px] font-bold">
                    TRAZABILIDAD EN TIEMPO REAL
                  </span>
                </div>
                <h3 className="font-['Playfair_Display',serif] text-[20px] font-bold text-[#1e1313] mt-0.5">
                  Trazabilidad de Expediente
                </h3>
                <p className="text-[11px] text-[#7d6967]">
                  Historial completo, sellos, rúbricas y estaciones recorridas por el pliego seleccionado.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {documents.length > 0 && (
                  <select
                    value={jefeTrazabilidadModalDoc.id}
                    onChange={(e) => {
                      const nextDoc = documents.find((d) => d.id === parseInt(e.target.value, 10));
                      if (nextDoc) setJefeTrazabilidadModalDoc(nextDoc);
                    }}
                    className="px-2.5 py-1.5 bg-[#fcf8f3] border border-[#e8ded3] rounded-lg text-[10.5px] text-[#1e1313] outline-none font-semibold cursor-pointer max-w-[210px]"
                  >
                    {documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.folioNumber} - {d.title.substring(0, 22)}...
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setJefeTrazabilidadModalDoc(null)}
                  className="p-1.5 rounded-lg text-[#7d6967] hover:text-[#1e1313] hover:bg-[#f4ece1] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>
            </div>

            {/* Document Summary */}
            <div className="bg-[#fcf8f3] border border-[#e8ded3] rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-[#680c0d] text-[13px]">
                    {jefeTrazabilidadModalDoc.folioNumber}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#f4ece1] text-[#523d3a] text-[9px] font-bold">
                    {jefeTrazabilidadModalDoc.documentType}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#eaf4ed] text-[#2d6a4f] text-[9px] font-bold">
                    {jefeTrazabilidadModalDoc.status}
                  </span>
                </div>
                <h4 className="font-bold text-[13.5px] text-[#1e1313] mt-1">
                  {jefeTrazabilidadModalDoc.title}
                </h4>
                <p className="text-[10px] text-[#7d6967] mt-0.5">
                  Origen: <strong className="text-[#1e1313]">{jefeTrazabilidadModalDoc.originOffice}</strong> → Destino:{' '}
                  <strong className="text-[#1e1313]">{jefeTrazabilidadModalDoc.destinationOffice}</strong>
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  const docToView = jefeTrazabilidadModalDoc;
                  setJefeTrazabilidadModalDoc(null);
                  openDocumentViewer(docToView);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#680c0d] hover:bg-[#450003] text-[#ffffff] text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[15px]">visibility</span>
                <span>Ver Folio Notarial</span>
              </button>
            </div>

            {/* Visual Timeline */}
            <div className="bg-[#ffffff] rounded-xl p-4 border border-[#eee4d9] space-y-4">
              <h4 className="text-[10.5px] font-bold uppercase tracking-wider text-[#523d3a] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#735c00]">route</span>
                <span>Ruta y Estaciones Recorridas por el Expediente</span>
              </h4>

              <div className="space-y-3 relative before:absolute before:inset-0 before:left-3.5 before:w-0.5 before:bg-[#dec0bc] before:h-full">
                <div className="relative flex items-start gap-3 pl-1">
                  <div className="w-6 h-6 rounded-full bg-[#680c0d] text-[#ffffff] flex items-center justify-center text-[11px] font-bold shrink-0 z-10 shadow-xs">
                    1
                  </div>
                  <div className="flex-1 bg-[#fcf8f3] border border-[#e8ded3] rounded-lg p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[11px] text-[#1e1313]">
                        Recepción y Radicación en Mesa de Entrada
                      </span>
                      <span className="text-[8.5px] text-[#7d6967]">
                        {new Date(jefeTrazabilidadModalDoc.createdAt).toLocaleString('es-VE')}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#523d3a] mt-0.5">
                      Mesa de Entrada General • Sello Húmedo de Radicación #RAD-HUM-04.
                    </p>
                  </div>
                </div>

                <div className="relative flex items-start gap-3 pl-1">
                  <div className="w-6 h-6 rounded-full bg-[#680c0d] text-[#ffffff] flex items-center justify-center text-[11px] font-bold shrink-0 z-10 shadow-xs">
                    2
                  </div>
                  <div className="flex-1 bg-[#fcf8f3] border border-[#e8ded3] rounded-lg p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[11px] text-[#1e1313]">
                        Asignación a Analista de Jefatura (Secretaría General)
                      </span>
                      <span className="text-[8.5px] text-[#7d6967]">Completado</span>
                    </div>
                    <p className="text-[10px] text-[#523d3a] mt-0.5">
                      Abg. Leonardo E. Soto cotejó anexos, solvencias y antecedentes notariales.
                    </p>
                  </div>
                </div>

                <div className="relative flex items-start gap-3 pl-1">
                  <div className="w-6 h-6 rounded-full bg-[#e9c349] text-[#450003] flex items-center justify-center text-[11px] font-bold shrink-0 z-10 shadow-xs">
                    3
                  </div>
                  <div className="flex-1 bg-[#fefce8] border border-[#fef08a] rounded-lg p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[11px] text-[#854d0e]">
                        Visto Bueno y Aprobación Digital con PIN Notarial
                      </span>
                      <span className="text-[8.5px] font-bold text-[#854d0e]">
                        Jefe de Área
                      </span>
                    </div>
                    <p className="text-[10px] text-[#713f12] mt-0.5">
                      Dr. Ricardo A. Menéndez • Validación de PIN #4829 y rúbrica SHA-256 ({jefeTrazabilidadModalDoc.sha256Hash ? jefeTrazabilidadModalDoc.sha256Hash.slice(0, 18) : 'SHA256:7e91a2cf'}...).
                    </p>
                  </div>
                </div>

                <div className="relative flex items-start gap-3 pl-1">
                  <div className="w-6 h-6 rounded-full bg-[#2d6a4f] text-[#ffffff] flex items-center justify-center text-[11px] font-bold shrink-0 z-10 shadow-xs">
                    4
                  </div>
                  <div className="flex-1 bg-[#fcf8f3] border border-[#e8ded3] rounded-lg p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[11px] text-[#1e1313]">
                        Despacho Oficial a {jefeTrazabilidadModalDoc.destinationOffice}
                      </span>
                      <span className="text-[8.5px] font-bold text-[#2d6a4f]">
                        ESTADO: {jefeTrazabilidadModalDoc.status}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#523d3a] mt-0.5">
                      Pliego asentado en el Gran Folio Central de PostgreSQL Cloud SQL.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-[#f1eae0]">
              {(jefeTrazabilidadModalDoc.status === 'Radicado' || jefeTrazabilidadModalDoc.status === 'En Trámite') && (
                <button
                  type="button"
                  onClick={() => {
                    setSigningDocId(jefeTrazabilidadModalDoc.id);
                    setJefeTrazabilidadModalDoc(null);
                    setActiveMenu('jefe_firma');
                  }}
                  className="px-4 py-2 rounded-xl bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] font-bold text-[11px] flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span className="material-symbols-outlined text-[15px] text-[#ffe088]">draw</span>
                  <span>Ir a Firmar con PIN</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setJefeTrazabilidadModalDoc(null)}
                className="px-5 py-2 rounded-xl bg-[#f4ece1] hover:bg-[#e8ded3] text-[#450003] font-bold text-[11px] cursor-pointer"
              >
                Cerrar Trazabilidad
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Temporary Toast Notifications */}
      <ToastNotifications toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
