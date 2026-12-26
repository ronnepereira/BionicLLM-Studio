// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ComponentUpdateBadge, activityLabel } from '../ComponentUpdateBadge'
import { useComponentUpdateStore } from '../../../stores/componentUpdateStore'

afterEach(() => {
  cleanup()
  useComponentUpdateStore.setState({ activity: null, progress: null })
})

describe('ComponentUpdateBadge', () => {
  it('não aparece quando não há nada em andamento nem disponível', () => {
    const { container } = render(<ComponentUpdateBadge />)
    expect(container.firstChild).toBeNull()
  })

  it('mostra só um ícone, com o texto no tooltip, durante a atualização', () => {
    useComponentUpdateStore.setState({ activity: { name: 'BU Engine b9950', phase: 'download' }, progress: 42 })
    render(<ComponentUpdateBadge />)
    const button = screen.getByRole('button', { name: 'Baixando BU Engine b9950 · 42%' })
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg circle')).not.toBeNull()
  })

  it('o texto do tooltip acompanha a fase', () => {
    expect(activityLabel('download', 'X', null)).toBe('Baixando X…')
    expect(activityLabel('download', 'X', 100)).toBe('Validando X…')
    expect(activityLabel('validate', 'X', null)).toBe('Validando X…')
    expect(activityLabel('activate', 'X', null)).toBe('Atualizando X…')
  })

  it('fica antes do botão do painel lateral no cabeçalho', () => {
    const header = readFileSync(join(__dirname, '..', 'Header.tsx'), 'utf8')
    const badge = header.indexOf('<ComponentUpdateBadge />')
    expect(badge).toBeGreaterThan(0)
    expect(badge).toBeLessThan(header.indexOf('aria-label="Painel lateral"'))
    expect(badge).toBeLessThan(header.indexOf('<DownloadBadge />'))
  })
})
