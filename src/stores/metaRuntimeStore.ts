import { createMessageRuntime } from './createMessageRuntime'
import { discardMeta, finishMeta, metaAvailable, metaRuntime, pollMeta, presenceMeta, sendMeta, setMetaAuto, startMeta, stopMeta } from '../api/studio-whatsapp-meta'
export const useMetaRuntimeStore = createMessageRuntime<string>('WhatsApp oficial', {
  available: metaAvailable, runtime: metaRuntime, start: startMeta, stop: stopMeta, setAuto: setMetaAuto,
  poll: pollMeta, presence: presenceMeta, finish: finishMeta, send: sendMeta, discard: discardMeta,
})
