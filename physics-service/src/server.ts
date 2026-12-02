import { DEFAULT_CONFIG } from '@pachinko/physics'
import { createApp } from './app'
import { PORT } from './config'
import { testnetClient } from './onchain'

// The testnet client lets /wallet/verify check zkLogin signatures too (other schemes need no client).
createApp(DEFAULT_CONFIG, { suiClient: testnetClient() }).listen(PORT, () => {
  console.info(`physics-service listening on :${PORT}`)
})
