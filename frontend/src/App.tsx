import { useMemo } from 'react'
import './styles/index.css'
import { scoreSystemAddress } from './blockchain/contract'
import { chain, hasWallet } from './blockchain/viem'
import { BodyComponent } from './components/body/BodyComponent'
import { HeaderComponent } from './components/header/HeaderComponent'
import { StepFocusContext, useStepFocusFlag } from './components/onboarding/stepFocus'
import { useNetwork } from './hooks/useNetwork'
import { useWallet } from './hooks/useWallet'
import { SceneMount } from './scene/SceneMount'
import { scenePreviewRequested } from './scene/scenePreview'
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

  // Whether a step's action had keyboard focus as it went away (stepFocus).
  // Here, above the account-keyed body: connecting remounts that subtree.
  const stepFocus = useStepFocusFlag()

  return <WriteGateContext value={writeGate}>
  <StepFocusContext value={stepFocus}>
  {/* Without an account the connect step, by its button, shows the notice. */}
  <HeaderComponent
    address={address}
    connecting={connecting}
    notice={address ? notice : undefined}
    onConnect={connect}
    network={network}
  ></HeaderComponent>
  {/* The 3D slot holds a placeholder until the board (#39): only with ?scene */}
  {scenePreviewRequested(window.location.search) && <SceneMount />}
  {/* Keyed by account so results and errors reset when the wallet switches */}
  <BodyComponent
    key={address}
    address={address}
    walletInstalled={hasWallet()}
    network={network}
    connecting={connecting}
    onConnect={connect}
    walletNotice={notice}
  ></BodyComponent>
  <footer className='footer'>
    <span>
      Contract <code title={scoreSystemAddress}>{shortenAddress(scoreSystemAddress)}</code>
    </span>
    <span className='footerDot' aria-hidden='true' />
    <span>{chain.name} (chain {chain.id})</span>
  </footer>
  </StepFocusContext>
  </WriteGateContext>
}

export default App
