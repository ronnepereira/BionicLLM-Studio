// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ModelFallbackSettings } from '../ModelFallbackSettings'
import { useSettingsStore } from '../../../stores/settingsStore'

describe('ModelFallbackSettings', () => {
  it('renders without looping (React #185) and shows one empty slot', () => {
    useSettingsStore.getState().updateSettings({ modelFallbackChain: [] })
    render(<ModelFallbackSettings />)
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
  })
  it('shows a slot per saved model plus one free, up to five', () => {
    useSettingsStore.getState().updateSettings({ modelFallbackChain: ['a', 'b', 'c', 'd', 'e'] })
    render(<ModelFallbackSettings />)
    expect(screen.getAllByRole('combobox')).toHaveLength(5)
  })
})
