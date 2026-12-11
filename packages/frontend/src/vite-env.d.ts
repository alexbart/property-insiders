/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_HOSTED_UAT?: string;
  readonly VITE_WATER_METER_ENABLED?: string;
  readonly VITE_WATER_METER_REVIEW_ENABLED?: string;
  readonly VITE_WATER_METER_REVIEW_UAT?: string;
  readonly VITE_APP_NAME: string;
  readonly VITE_APP_VERSION: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
