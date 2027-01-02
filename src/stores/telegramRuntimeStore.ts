import { deleteTelegramDelivery, discardTelegram, finishTelegram, pollTelegram, presenceTelegram, sendTelegram, setTelegramAuto, startTelegram, stopTelegram, telegramAvailable, telegramRuntime } from '../api/studio-telegram'
import { createMessageRuntime } from './createMessageRuntime'
export const useTelegramRuntimeStore = createMessageRuntime<number>('Telegram', {
  available: telegramAvailable, runtime: telegramRuntime, start: startTelegram, stop: stopTelegram, setAuto: setTelegramAuto,
  poll: pollTelegram, presence: presenceTelegram, finish: finishTelegram, send: sendTelegram, discard: discardTelegram, deleteDelivery: deleteTelegramDelivery,
})
