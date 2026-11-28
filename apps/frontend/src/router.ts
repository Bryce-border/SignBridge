import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', alias: '/index.html', name: 'home', component: () => import('./pages/HomePage.vue') },
    { path: '/showcase/index.html', redirect: { name: 'home' } },
    {
      path: '/app',
      component: () => import('./components/WorkspaceLayout.vue'),
      children: [
        { path: '', name: 'console', component: () => import('./pages/ConsolePage.vue') },
        { path: '/context', name: 'context', component: () => import('./pages/ContextPage.vue') },
        { path: '/dictionary', name: 'dictionary', component: () => import('./pages/DictionaryPage.vue') },
        { path: '/learn', name: 'learn', component: () => import('./pages/LearnPage.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/app' },
  ],
  scrollBehavior(to, from, saved) {
    if (to.name !== 'home') return { top: 0 };
    if (saved) return saved;
    if (to.hash && document.getElementById(to.hash.slice(1))) return { el: to.hash, top: 80 };
    if (to.path !== from.path) return { top: 0 };
  },
});
