import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type LocaleCode = 'en' | 'es' | 'fr' | 'ja';

export const LOCALE_OPTIONS: Array<{ code: LocaleCode; label: string; short: string }> = [
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'es', label: 'Español', short: 'ES' },
  { code: 'fr', label: 'Français', short: 'FR' },
  { code: 'ja', label: '日本語', short: 'JA' },
];

type TranslationDict = {
  skipToMain: string;
  navResearch: string;
  navOperations: string;
  navManuscript: string;
  navGraph: string;
  navPipelines: string;
  navNotebook: string;
  navVisuals: string;
  navDatasets: string;
  navCompliance: string;
  navMarketplace: string;
  navLedger: string;
  navIntegrations: string;
  navCopilot: string;
  actionRun: string;
  actionExport: string;
  actionNewStudy: string;
  actionTemplates: string;
  actionInvite: string;
  actionInstallApp: string;
  statusValid: string;
  statusDrifted: string;
  statusBroken: string;
  offlineBanner: string;
  syncNow: string;
  queuedLabel: string;
  searchPlaceholder: string;
  languageLabel: string;
  themeLabel: string;
  accountLabel: string;
};

const DICTIONARIES: Record<LocaleCode, TranslationDict> = {
  en: {
    skipToMain: 'Skip to main content',
    navResearch: 'Research',
    navOperations: 'Operations',
    navManuscript: 'Manuscript',
    navGraph: 'Evidence Graph',
    navPipelines: 'Pipelines',
    navNotebook: 'Notebook',
    navVisuals: 'Visuals',
    navDatasets: 'Datasets',
    navCompliance: 'Compliance & Security',
    navMarketplace: 'Plugins',
    navLedger: 'Negative Ledger',
    navIntegrations: 'API & Sharing',
    navCopilot: 'Co-Pilot',
    actionRun: 'Run',
    actionExport: 'Export',
    actionNewStudy: 'New Study',
    actionTemplates: 'Templates',
    actionInvite: 'Invite',
    actionInstallApp: 'Install App',
    statusValid: 'Valid',
    statusDrifted: 'Drifted',
    statusBroken: 'Broken',
    offlineBanner: 'Offline mode — showing cached local workspace',
    syncNow: 'Sync now',
    queuedLabel: 'queued',
    searchPlaceholder: 'Search',
    languageLabel: 'Language',
    themeLabel: 'Toggle theme',
    accountLabel: 'Account',
  },
  es: {
    skipToMain: 'Saltar al contenido principal',
    navResearch: 'Investigación',
    navOperations: 'Operaciones',
    navManuscript: 'Manuscrito',
    navGraph: 'Grafo de Evidencia',
    navPipelines: 'Pipelines',
    navNotebook: 'Cuaderno',
    navVisuals: 'Visualizaciones',
    navDatasets: 'Conjuntos de datos',
    navCompliance: 'Cumplimiento y Seguridad',
    navMarketplace: 'Complementos',
    navLedger: 'Registro Negativo',
    navIntegrations: 'API y Colaboración',
    navCopilot: 'Copiloto',
    actionRun: 'Ejecutar',
    actionExport: 'Exportar',
    actionNewStudy: 'Nuevo estudio',
    actionTemplates: 'Plantillas',
    actionInvite: 'Invitar',
    actionInstallApp: 'Instalar app',
    statusValid: 'Válido',
    statusDrifted: 'Desviado',
    statusBroken: 'Roto',
    offlineBanner: 'Modo sin conexión — usando datos locales en caché',
    syncNow: 'Sincronizar',
    queuedLabel: 'en cola',
    searchPlaceholder: 'Buscar',
    languageLabel: 'Idioma',
    themeLabel: 'Cambiar tema',
    accountLabel: 'Cuenta',
  },
  fr: {
    skipToMain: 'Aller au contenu principal',
    navResearch: 'Recherche',
    navOperations: 'Opérations',
    navManuscript: 'Manuscrit',
    navGraph: 'Graphe de preuves',
    navPipelines: 'Pipelines',
    navNotebook: 'Cahier',
    navVisuals: 'Visuels',
    navDatasets: 'Données',
    navCompliance: 'Conformité & Sécurité',
    navMarketplace: 'Extensions',
    navLedger: 'Registre négatif',
    navIntegrations: 'API & Partage',
    navCopilot: 'Copilote',
    actionRun: 'Lancer',
    actionExport: 'Exporter',
    actionNewStudy: 'Nouvelle étude',
    actionTemplates: 'Modèles',
    actionInvite: 'Inviter',
    actionInstallApp: 'Installer',
    statusValid: 'Valide',
    statusDrifted: 'Dérivé',
    statusBroken: 'Invalide',
    offlineBanner: 'Mode hors ligne — affichage des données en cache',
    syncNow: 'Synchroniser',
    queuedLabel: 'en file',
    searchPlaceholder: 'Rechercher',
    languageLabel: 'Langue',
    themeLabel: 'Changer le thème',
    accountLabel: 'Compte',
  },
  ja: {
    skipToMain: 'メインコンテンツへスキップ',
    navResearch: '研究',
    navOperations: '運用',
    navManuscript: '原稿',
    navGraph: 'エビデンスグラフ',
    navPipelines: 'パイプライン',
    navNotebook: 'ノートブック',
    navVisuals: '可視化',
    navDatasets: 'データセット',
    navCompliance: 'コンプライアンス',
    navMarketplace: 'プラグイン',
    navLedger: 'ネガティブ台帳',
    navIntegrations: 'APIと共有',
    navCopilot: 'コパイロット',
    actionRun: '実行',
    actionExport: 'エクスポート',
    actionNewStudy: '新規研究',
    actionTemplates: 'テンプレート',
    actionInvite: '招待',
    actionInstallApp: 'アプリをインストール',
    statusValid: '有効',
    statusDrifted: '変化あり',
    statusBroken: '無効',
    offlineBanner: 'オフラインモード — ローカルキャッシュを表示中',
    syncNow: '今すぐ同期',
    queuedLabel: '件待機中',
    searchPlaceholder: '検索',
    languageLabel: '言語',
    themeLabel: 'テーマ切替',
    accountLabel: 'アカウント',
  },
};

const STORAGE_KEY = 'bioos-locale';

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (code: LocaleCode) => void;
  t: TranslationDict;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: DICTIONARIES.en,
});

function readInitialLocale(): LocaleCode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'es' || saved === 'fr' || saved === 'ja') return saved;
    const nav = navigator.language.slice(0, 2).toLowerCase();
    if (nav === 'es' || nav === 'fr' || nav === 'ja') return nav;
  } catch {
    // default en
  }
  return 'en';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(readInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // ignore
    }
  }, [locale]);

  const setLocale = useCallback((code: LocaleCode) => {
    setLocaleState(code);
  }, []);

  return (
    <I18nContext.Provider value={{ locale, setLocale, t: DICTIONARIES[locale] }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
