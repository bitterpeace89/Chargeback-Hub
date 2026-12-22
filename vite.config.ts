import { defineConfig, loadEnv, type IndexHtmlTransformContext, type IndexHtmlTransformResult, type ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'path'
import react from '@vitejs/plugin-react'
// @ts-ignore
import { servePackageTgz } from '@cribl/apps/package'
// @ts-ignore
import { backendPreviewPlugin, backendWatchPlugin } from '@cribl/apps/preview'
import { apiAudience, CLOUD_ENVS, type CloudEnv, gatewayOrigin, loginTokenUrl } from './shared/cloudEnv.js'

const packageEndpointPlugin = () => ({
  name: 'vite-plugin-package-endpoint',
  configureServer(server: ViteDevServer) {
    server.middlewares.use('/package.tgz', (req: IncomingMessage, res: ServerResponse) => {
      void servePackageTgz(req, res, server.config.root)
    })
  },
})

const WATCHED_CONFIG_FILES = ['package.json', 'config/proxies.yml', 'config/policies.yml', 'config/schedules.yml', 'config/backend.yml'];
const CONFIG_CHANGED_HMR_EVENT = 'cribl:config-changed';

const CONFIG_CHANGED_BRIDGE = `
import { createHotContext } from '/@vite/client';
const hot = createHotContext('cribl:config-watcher');
hot.on('${CONFIG_CHANGED_HMR_EVENT}', (data) => {
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'CRIBL_APP_CONFIG_CHANGED', file: data && data.file }, '*');
  }
  window.location.reload();
});
`;

const injectScriptFromQueryPlugin = () => {
  let initScriptUrl: string | null = null;
  return {
    name: 'inject-script-from-query',
    configureServer(server: ViteDevServer) {
      const root = server.config.root;
      const watched = WATCHED_CONFIG_FILES.map((rel) => join(root, rel));
      server.watcher.add(watched);
      server.watcher.on('change', (file) => {
        const idx = watched.indexOf(file);
        if (idx === -1) return;
        server.ws.send(CONFIG_CHANGED_HMR_EVENT, { file: WATCHED_CONFIG_FILES[idx] });
      });
    },
    transformIndexHtml(html: string, ctx: IndexHtmlTransformContext): IndexHtmlTransformResult{
      const url = new URL(ctx.originalUrl ?? '/', 'https://localhost');
      initScriptUrl = initScriptUrl || url.searchParams.get('init');
      const root = process.cwd();
      let appName;
      try {
        const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as { name?: string };
        appName = pkg.name;
      } catch {
        /* ignore missing or invalid package.json */
      }
      appName = appName || 'unknown';
      const tags: Array<{ tag: string; attrs?: Record<string, string>; children?: string; injectTo: 'head-prepend' }> = [];
      tags.push({
        tag: 'script',
        children: `window.CRIBL_APP_ID = '__dev__${appName}';`,
        injectTo: 'head-prepend' as const,
      });
      if (ctx.server) {
        tags.push({
          tag: 'script',
          attrs: { type: 'module' },
          children: CONFIG_CHANGED_BRIDGE,
          injectTo: 'head-prepend' as const,
        });
      }
      if (initScriptUrl) {
        tags.push({
          tag: 'script',
          attrs: { src: initScriptUrl, type: 'text/javascript' },
          injectTo: 'head-prepend' as const,
        });
      }
      return { html, tags };
    },
  };
};

/**
 * Dev-only stand-in for the Cribl app proxy in front of the Cribl.Cloud Billing API, one route
 * per environment. The browser calls `/gateway/<env>/v1/...`; we fetch an OAuth token server-side
 * with that environment's credentials (from .env.local) and forward to gateway.<domain>.
 * Secrets never reach the browser, mirroring `headers.inject` in config/proxies.yml.
 *
 *   production: CRIBL_CLIENT_ID / CRIBL_CLIENT_SECRET          (or CRIBL_BILLING_TOKEN)
 *   staging:    CRIBL_STAGING_CLIENT_ID / CRIBL_STAGING_CLIENT_SECRET (or CRIBL_STAGING_BILLING_TOKEN)
 */
const DEV_ENV_PREFIX: Record<CloudEnv, string> = { production: 'CRIBL_', staging: 'CRIBL_STAGING_' };

const gatewayAuthPlugin = (env: Record<string, string>) => {
  const cached = new Map<CloudEnv, { token: string; expiresAt: number }>();
  const getToken = async (cloudEnv: CloudEnv): Promise<string | undefined> => {
    const prefix = DEV_ENV_PREFIX[cloudEnv];
    if (env[`${prefix}BILLING_TOKEN`]) return env[`${prefix}BILLING_TOKEN`];
    const clientId = env[`${prefix}CLIENT_ID`];
    const clientSecret = env[`${prefix}CLIENT_SECRET`];
    if (!clientId || !clientSecret) return undefined;
    const hit = cached.get(cloudEnv);
    if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
    const res = await fetch(loginTokenUrl(cloudEnv), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        audience: apiAudience(cloudEnv),
      }),
    });
    if (!res.ok) throw new Error(`Cribl ${cloudEnv} token request failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached.set(cloudEnv, { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 });
    return body.access_token;
  };
  return {
    name: 'dev-gateway-auth',
    apply: 'serve' as const,
    configureServer(server: ViteDevServer) {
      // Runs before Vite's proxy middleware, so the header is forwarded upstream.
      for (const cloudEnv of Object.keys(CLOUD_ENVS) as CloudEnv[]) {
        server.middlewares.use(`/gateway/${cloudEnv}`, (req: IncomingMessage, res: ServerResponse, next: () => void) => {
          getToken(cloudEnv).then((token) => {
            if (token) req.headers.authorization = `Bearer ${token}`;
            next();
          }, (err: unknown) => {
            res.statusCode = 502;
            res.end(err instanceof Error ? err.message : String(err));
          });
        });
      }
    },
  };
};

/** `/gateway/<env>` → gateway.<domain>, for plain `npm run dev` outside Cribl. */
const gatewayProxies = Object.fromEntries(
  (Object.keys(CLOUD_ENVS) as CloudEnv[]).map((cloudEnv) => [
    `/gateway/${cloudEnv}`,
    {
      target: gatewayOrigin(cloudEnv),
      changeOrigin: true,
      secure: true,
      rewrite: (path: string) => path.replace(new RegExp(`^/gateway/${cloudEnv}`), ''),
    },
  ]),
);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CRIBL_');
  return {
    plugins: [react(), packageEndpointPlugin(), injectScriptFromQueryPlugin(), gatewayAuthPlugin(env), backendWatchPlugin(), backendPreviewPlugin()],
    base: './',
    server: {
      cors: true,
      proxy: gatewayProxies,
    },
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
    }
  };
})
