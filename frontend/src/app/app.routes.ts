import { inject } from '@angular/core';
import type { Routes } from '@angular/router';
import { Auth } from './core';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: async () => ((await inject(Auth).restoreSession()) ? '/profile' : '/login'),
  },
  {
    path: 'login',
    title: 'Вход · Школьный портал',
    loadComponent: () => import('./features/login').then((module) => module.Login),
  },
  {
    path: 'profile',
    title: 'Профиль · Школьный портал',
    loadComponent: () => import('./features/profile').then((module) => module.Profile),
  },
  { path: '**', redirectTo: '/' },
];
