import { registerLocaleData } from '@angular/common';
import en from '@angular/common/locales/en';
import { provideZoneChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import Aura from '@primeuix/themes/aura';
import { en_US, provideNzI18n } from 'ng-zorro-antd/i18n';
import { provideEnvironmentNgxMask } from 'ngx-mask';
import { providePrimeNG } from 'primeng/config';
import { readBugs } from './app/bugs';
import { OrdersPage } from './app/orders-page';

readBugs();
registerLocaleData(en);

bootstrapApplication(OrdersPage, {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideAnimationsAsync(),
    provideNzI18n(en_US),
    provideEnvironmentNgxMask(),
    providePrimeNG({ theme: { preset: Aura, options: { darkModeSelector: '.dark' } } }),
  ],
}).catch((error: unknown) => console.error(error));
