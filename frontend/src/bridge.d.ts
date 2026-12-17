export interface PywebviewBridgeResponse<T = any> {
  ok?: boolean;
  data?: T;
  error?: string;
  diagnostics?: unknown[];
  code?: string;
  stage?: string;
  open_url?: string;
  detail?: unknown;
  payload?: unknown;
}

export type PywebviewApiMethod = (...args: any[]) => Promise<any>;

export interface PywebviewApi {
  list_profiles?: PywebviewApiMethod;
  [method: string]: PywebviewApiMethod | undefined;
}

export interface PywebviewBridge {
  api?: PywebviewApi;
}

declare global {
  interface Window {
    pywebview?: PywebviewBridge;
  }
}
