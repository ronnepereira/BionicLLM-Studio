// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ContextPanel } from '../ContextPanel'
import { useSidePanelStore } from '../../../stores/sidePanelStore'

describe('ContextPanel', () => {
  it('renders the sections without a conversation and without looping', () => {
    render(<ContextPanel />)
    expect(screen.getByText('Contexto usado')).toBeTruthy()
    expect(screen.getByText('Sessão')).toBeTruthy()
    expect(screen.getByText('Configuração e regras')).toBeTruthy()
    expect(screen.getByText('Adicionados ao longo do tempo')).toBeTruthy()
  })
  it('the side panel can open the context tab', () => {
    useSidePanelStore.getState().show('context')
    expect(useSidePanelStore.getState().active).toBe('context')
    expect(useSidePanelStore.getState().open).toBe(true)
  })
})
