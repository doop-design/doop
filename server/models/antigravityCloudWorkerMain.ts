import { createAntigravityCloudWorker } from './antigravityCloudWorker.ts'

// Standalone Docker worker: ships without server/env.ts.
/* eslint-disable eslint-js/no-restricted-syntax */
const worker = createAntigravityCloudWorker({
  token: process.env.ANTIGRAVITY_WORKER_TOKEN ?? '',
  origin: process.env.DOOP_ORIGIN ?? '',
})
/* Express 5 hands a listen error (a port in use) to this callback instead of throwing it */
const server = worker.app.listen(Number(process.env.PORT || 4402), '0.0.0.0', (error) => {
  if (error) throw error
  console.log('Antigravity ACP cloud worker listening')
})
/* eslint-enable eslint-js/no-restricted-syntax */
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    worker.stop()
    server.close()
  })
}
