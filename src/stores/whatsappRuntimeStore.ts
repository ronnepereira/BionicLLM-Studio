import { createMessageRuntime } from './createMessageRuntime'
import { discardWhatsapp, finishWhatsapp, pollWhatsapp, presenceWhatsapp, sendWhatsapp, setWhatsappAuto, startWhatsapp, stopWhatsapp, whatsappAvailable, whatsappRuntime } from '../api/studio-whatsapp'
export const useWhatsappRuntimeStore = createMessageRuntime<string>('WhatsApp', {
  available: whatsappAvailable, runtime: whatsappRuntime, start: startWhatsapp, stop: stopWhatsapp, setAuto: setWhatsappAuto,
  poll: pollWhatsapp, presence: presenceWhatsapp, finish: finishWhatsapp, send: sendWhatsapp, discard: discardWhatsapp,
})
