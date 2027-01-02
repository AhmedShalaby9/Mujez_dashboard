import { bootstrapApplication } from '@angular/platform-browser';
import * as Sentry from '@sentry/angular';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { loadRuntimeConfig, RUNTIME_CONFIG } from './app/runtime-config';

loadRuntimeConfig()
  .then((config) => {
    // A missing DSN (local dev) leaves this a no-op.
    if (config.sentryDsn) Sentry.init({ dsn: config.sentryDsn });
    return bootstrapApplication(App, {
      ...appConfig,
      providers: [...appConfig.providers, { provide: RUNTIME_CONFIG, useValue: config }],
    });
  })
  .catch((err) => console.error(err));
