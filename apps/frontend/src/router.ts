import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/app', name: 'console', component: () => import('./pages/ConsolePage.vue') },
    { path: '/context', name: 'context', component: () => import('./pages/ContextPage.vue') },
    { path: '/dictionary', name: 'dictionary', component: () => import('./pages/DictionaryPage.vue') },
    { path: '/learn', name: 'learn', component: () => import('./pages/LearnPage.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/app' },
  ],
});
