// SPDX-License-Identifier: AGPL-3.0-only
import { run } from './network.js'
self.onmessage = ({ data: { p, ids } }) => {
  try {
    const results = run(p, ids, (step, total) => self.postMessage({ step, total }))
    self.postMessage({ results })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
