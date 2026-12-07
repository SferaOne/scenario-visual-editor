import { createError, getHeader, getRequestURL, proxyRequest } from 'h3'

export default defineEventHandler(event => {
  const url = getRequestURL(event)
  const origin = getHeader(event, 'origin')
  if (origin && origin !== url.origin) throw createError({ statusCode: 403, statusMessage: 'Invalid origin' })

  const config = useRuntimeConfig(event)
  const manager = (config.scenarioApi || config.public.scenarioApi || 'http://127.0.0.1:8070').replace(/\/+$/, '')
  return proxyRequest(event, manager + url.pathname + url.search, {
    streamRequest: true,
    fetch: (request, options) => {
      const headers = new Headers(options?.headers)
      headers.delete('origin')
      return fetch(request, { ...options, headers, redirect: 'manual' })
    },
  })
})
