export default defineNuxtConfig({
  compatibilityDate: '2026-11-30',
  ssr: false,
  devtools: { enabled: false },
  runtimeConfig: { scenarioApi: '', public: { scenarioApi: '' } },
  css: ['~/assets/editor.css'],
  app: {
    head: {
      title: 'Редактор сценариев',
      htmlAttrs: { lang: 'ru' },
      meta: [{ name: 'description', content: 'Визуальный редактор YAML-сценариев Temporal' }],
    },
  },
})
