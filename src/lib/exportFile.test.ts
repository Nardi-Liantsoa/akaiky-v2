import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const share = vi.fn()
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    rmdir: vi.fn(async (o: { path: string }) => { calls.push(`rmdir ${o.path}`); throw new Error('absent') }),
    writeFile: vi.fn(async (o: { path: string; data: string; directory: string }) => { calls.push(`write ${o.directory}/${o.path} ${o.data}`); return { uri: `file:///cache/${o.path}` } })
  }
}))
vi.mock('@capacitor/share', () => ({ Share: { share: (o: unknown) => { calls.push(`share ${JSON.stringify(o)}`); return share() } } }))

const { exportFileName, shareExport } = await import('./exportFile')

beforeEach(() => { calls.length = 0; share.mockReset() })

describe('exportFile', () => {
  it('nom daté du jour UTC', () => {
    expect(exportFileName(new Date('2026-12-02T23:30:00Z'))).toBe('akaiky-famille-2026-12-02.json')
  })

  it('efface l’export précédent, écrit dans le cache privé puis ouvre la feuille de partage avec ce fichier', async () => {
    share.mockResolvedValue({})
    await expect(shareExport('{"a":1}', 'f.json', 'Exporter')).resolves.toBe(true)
    expect(calls).toEqual([
      'rmdir exports',
      'write CACHE/exports/f.json {"a":1}',
      'share {"title":"f.json","files":["file:///cache/exports/f.json"],"dialogTitle":"Exporter"}'
    ])
  })

  it('feuille refermée sans choix : pas une erreur', async () => {
    share.mockRejectedValue(new Error('Share canceled'))
    await expect(shareExport('{}', 'f.json', 'x')).resolves.toBe(false)
  })

  it('autre échec du partage : remonté', async () => {
    share.mockRejectedValue(new Error('No Activity found'))
    await expect(shareExport('{}', 'f.json', 'x')).rejects.toThrow('No Activity found')
  })
})
