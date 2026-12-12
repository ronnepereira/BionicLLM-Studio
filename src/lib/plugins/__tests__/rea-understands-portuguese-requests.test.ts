/**
 * O roteamento do REA (lib/plugins/rea-tools.ts) só conhecia palavras em
 * inglês: um pedido em português ("use o Ghidra para analisar o executável")
 * não recebia nenhuma ferramenta do REA e o modelo respondia que o REA não
 * existia (execução real de 12.12.2026). Este teste fixa os termos em PT-BR.
 *
 * Run: npx vitest run src/lib/plugins/__tests__/rea-understands-portuguese-requests.test.ts
 */
import { describe, it, expect } from 'vitest'
import { reaToolsFor } from '../rea-tools'

const ALL = ['open_binary', 'binary_session', 'close_binary', 'inspect_artifact', 'binary_overview', 'extract_artifact',
  'list_unknowns', 'record_unknown', 'get_evidence_bundle', 'procedure_pseudo_code', 'list_procedures', 'inspect_managed_artifact',
  'inspect_electron_fuses', 'inspect_packet_capture']

describe('REA entende pedidos em português', () => {
  it.each([
    'Quais ferramentas de engenharia reversa estão disponíveis?',
    'Analise o arquivo C:\\teste\\app.exe',
    'Faça retroengenharia desse programa',
    'Descompile o executável e liste as funções',
    'Abra o binário no Ghidra',
    'O que faz este aplicativo?',
    'Inspecione o instalador',
  ])('"%s" recebe o núcleo do REA', (msg) => {
    expect(reaToolsFor(msg, ALL)).toEqual(expect.arrayContaining(['open_binary', 'inspect_artifact']))
  })

  it('descompilar traz as ferramentas de procedimentos', () => {
    expect(reaToolsFor('descompile a função main', ALL)).toEqual(expect.arrayContaining(['procedure_pseudo_code', 'list_procedures']))
  })

  it('conversa comum continua sem ferramentas do REA', () => {
    expect(reaToolsFor('escreva um poema sobre o outono', ALL)).toEqual([])
    expect(reaToolsFor('qual é a capital da França?', ALL)).toEqual([])
    expect(reaToolsFor('me ajude a montar um cronograma de estudos', ALL)).toEqual([])
  })
})
