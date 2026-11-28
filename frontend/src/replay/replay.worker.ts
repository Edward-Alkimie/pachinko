/// <reference lib="webworker" />
/**
 * The physics check's Web Worker (created by checker.ts `defaultChecker`): loads Rapier once and
 * answers replay / self-test requests, so a ~3 s v2 replay never freezes the page.
 */
import { handleRequest, type CheckRequest } from './checker'

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async (e: MessageEvent<CheckRequest>) => {
  scope.postMessage(await handleRequest(e.data))
}
