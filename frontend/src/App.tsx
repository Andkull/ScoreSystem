import { useMemo } from 'react'
import './App.css'
import { scoreSystemAddress } from './blockchain/contract'
import { chain } from './blockchain/viem'
import { BodyComponent } from './components/body/BodyComponent'
import { HeaderComponent } from './components/header/HeaderComponent'
import { useNetwork } from './hooks/useNetwork'
import { useWallet } from './hooks/useWallet'
import { SceneMount } from './scene/SceneMount'
import { WRONG_NETWORK_HINT_ID, WriteGateContext, type WriteGate } from './hooks/writeGate'
import { shortenAddress } from './utils/format'

function App() {
  const { address, connecting, notice, connect } = useWallet()
  const network = useNetwork()

  // Sending is paused on the wrong network; the banner says why.
  const { wrongChain } = network
  const writeGate = useMemo<WriteGate>(
    () =>
      wrongChain
        ? { blocked: true, reasonId: WRONG_NETWORK_HINT_ID }
        : { blocked: false },
    [wrongChain],
  )

  return <WriteGateContext value={writeGate}>
  <HeaderComponent
    address={address}
    connecting={connecting}
    notice={notice}
    onConnect={connect}
    network={network}
  ></HeaderComponent>
  {/* Placeholder for the 3D board (#39): proves the lazy chunk and fallbacks */}
  <SceneMount />
  {/* Keyed by account so results and errors reset when the wallet switches */}
  <BodyComponent key={address} address={address}></BodyComponent>
  <footer className='footer'>
    <span>
      Contract <code title={scoreSystemAddress}>{shortenAddress(scoreSystemAddress)}</code>
    </span>
    <span className='footerDot' aria-hidden='true' />
    <span>{chain.name} (chain {chain.id})</span>
  </footer>
  </WriteGateContext>
}

export default App
