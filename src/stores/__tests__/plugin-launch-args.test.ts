import { describe, expect, it } from 'vitest'
import { pluginLaunchArgs } from '../componentUpdateStore'

const tgz = 'C:\\data\\plugins\\memory\\versions\\2.2.3\\package.tgz'

describe('pluginLaunchArgs', () => {
  it('npm: the .tgz is a --package, never the command', () => {
    const args = pluginLaunchArgs(['-y', '@modelcontextprotocol/server-memory'], 'npm', '@modelcontextprotocol/server-memory', tgz, 'mcp-server-memory')
    expect(args).toEqual(['--yes', `--package=${tgz}`, '--', 'mcp-server-memory'])
    expect(args[0]).not.toBe(tgz)
  })
  it('npm: keeps the arguments after the package name', () => {
    expect(pluginLaunchArgs(['-y', 'pkg@1.0.0', '--stdio', 'x'], 'npm', 'pkg', tgz, 'pkg')).toEqual(['--yes', `--package=${tgz}`, '--', 'pkg', '--stdio', 'x'])
  })
  it('npm: without a known bin it uses the unscoped package name', () => {
    expect(pluginLaunchArgs(['-y', '@scope/tool'], 'npm', '@scope/tool', tgz)).toEqual(['--yes', `--package=${tgz}`, '--', 'tool'])
  })
  it('npm: an already converted server only gets the new file', () => {
    const old = ['--yes', '--package=C:\\old\\package.tgz', '--', 'tool', '--x']
    expect(pluginLaunchArgs(old, 'npm', 'tool', tgz, 'tool')).toEqual(['--yes', `--package=${tgz}`, '--', 'tool', '--x'])
  })
  it('pypi: --from carries the file', () => {
    expect(pluginLaunchArgs(['mcp-for-blender'], 'pypi', 'mcp-for-blender', 'C:\\w.whl')).toEqual(['--from', 'C:\\w.whl', 'mcp-for-blender'])
    expect(pluginLaunchArgs(['--from', 'old.whl', 'x'], 'pypi', 'x', 'new.whl')).toEqual(['--from', 'new.whl', 'x'])
  })
})
